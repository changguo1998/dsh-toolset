import assert from "node:assert/strict";
import test from "node:test";

import {
  runApprovalChain,
  runPostExecuteChain,
  runPreExecuteChain,
} from "../src/chain.ts";
import type { ChainDeps } from "../src/chain.ts";
import { BoundaryRegistry } from "../src/registry.ts";
import type { BoundaryContext, BoundaryStage } from "../src/types.ts";

/** 假上下文。 */
function contextOf(stage: BoundaryStage): BoundaryContext {
  return {
    stage,
    callId: "call-1",
    toolName: "bash",
    arguments: "rm -rf build",
    summary: "bash rm -rf build",
    time: 1_000,
  };
}

/** 判定链依赖: 注册表加两个告警出口（都记账, 便于断言只报一次）。 */
function deps(): ChainDeps & {
  warnings: string[];
  onceWarnings: string[];
} {
  const warnings: string[] = [];
  const onceWarnings: string[] = [];
  const seen = new Set<string>();
  return {
    registry: new BoundaryRegistry(),
    warn: (message) => warnings.push(message),
    warnOnce: (key, message) => {
      if (seen.has(key)) return;
      seen.add(key);
      onceWarnings.push(message);
    },
    warnings,
    onceWarnings,
  };
}

test("执行前: 拦短路, 后续判别者不再执行, 原因取该拦者", async () => {
  const d = deps();
  const called: string[] = [];
  d.registry.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => {
      called.push("c-constrain:list");
      return { verdict: "deny", reason: "命中静态名单" };
    },
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => {
      called.push("c-flow:gate");
      return { verdict: "deny", reason: "阶段不允许" };
    },
  });
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.deepEqual(called, ["c-constrain:list"]);
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "命中静态名单");
  assert.equal(outcome.judgeId, "c-constrain:list");
});

test("执行前: 放不否决, 全部放行才放行", async () => {
  const d = deps();
  const called: string[] = [];
  for (const owner of ["c-constrain", "c-run", "c-flow"]) {
    d.registry.register({
      id: `${owner}:judge`,
      stage: "pre-execute",
      callback: () => {
        called.push(owner);
        return { verdict: "allow" };
      },
    });
  }
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.deepEqual(called, ["c-constrain", "c-run", "c-flow"]);
  assert.deepEqual(outcome, {
    verdict: "allow",
    reason: undefined,
    judgeId: undefined,
  });
});

test("执行前: 末位判别者返回送审即送审", async () => {
  const d = deps();
  d.registry.register({
    id: "c-run:interpreter",
    stage: "pre-execute",
    callback: () => ({ verdict: "allow" }),
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "review", reason: "阶段需确认" }),
  });
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.equal(outcome.verdict, "review");
  assert.equal(outcome.reason, "阶段需确认");
  assert.deepEqual(d.onceWarnings, []);
});

test("执行前: 非末位返回送审按拦处理并告警一次（已定裁定）", async () => {
  const d = deps();
  d.registry.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "review", reason: "名单需确认" }),
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "allow" }),
  });
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "名单需确认");
  assert.equal(d.onceWarnings.length, 1);
  assert.match(d.onceWarnings[0] ?? "", /非末位.*按拦处理/);
  // 再跑一次不重复告警
  await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.equal(d.onceWarnings.length, 1);
});

test("执行前: 多处命中原因取先注册者（按位次表）", async () => {
  const d = deps();
  d.registry.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "deny", reason: "阶段不允许" }),
  });
  d.registry.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "deny", reason: "命中静态名单" }),
  });
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.equal(outcome.reason, "命中静态名单");
});

test("观察者先于判别链收到同一份上下文, 回调完成后才继续", async () => {
  const d = deps();
  const order: string[] = [];
  const context = contextOf("approval");
  let observed: BoundaryContext | undefined;
  d.registry.register({
    id: "TUI:observe",
    use: "observe",
    stage: "approval",
    callback: async (ctx) => {
      observed = ctx;
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("observer-done");
    },
  });
  d.registry.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => {
      order.push("judge");
      return { verdict: "allow" };
    },
  });
  await runApprovalChain(d, context);
  assert.equal(observed, context);
  assert.deepEqual(order, ["observer-done", "judge"]);
});

test("观察者异常只记日志, 不影响判定", async () => {
  const d = deps();
  const context = contextOf("post-execute");
  d.registry.register({
    id: "TUI:observe",
    use: "observe",
    stage: "post-execute",
    callback: () => {
      throw new Error("观察者崩了");
    },
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => ({ verdict: "allow" }),
  });
  const outcome = await runPostExecuteChain(d, context);
  assert.equal(outcome.verdict, "allow");
  assert.equal(d.warnings.length, 1);
  assert.match(d.warnings[0] ?? "", /观察者 TUI:observe 回调异常/);
});

test("判别者异常按弃权处理（执行前放行）", async () => {
  const d = deps();
  d.registry.register({
    id: "broken:judge",
    stage: "pre-execute",
    callback: () => {
      throw new Error("判别者崩了");
    },
  });
  const outcome = await runPreExecuteChain(d, contextOf("pre-execute"));
  assert.equal(outcome.verdict, "allow");
  assert.equal(d.warnings.length, 1);
  assert.match(d.warnings[0] ?? "", /按弃权处理/);
});

test("判别者返回非法值按弃权处理", async () => {
  const d = deps();
  d.registry.register({
    id: "weird:judge",
    stage: "approval",
    // @ts-expect-error 故意返回非法判定词, 验证运行期兜底
    callback: () => ({ verdict: "maybe" }),
  });
  const outcome = await runApprovalChain(d, contextOf("approval"));
  assert.equal(outcome.verdict, "allow");
  assert.match(d.warnings[0] ?? "", /非法判定词/);
});

test("时机隔离: 只跑本时机的判别者", async () => {
  const d = deps();
  const called: string[] = [];
  for (const stage of ["pre-execute", "approval", "post-execute"] as const) {
    d.registry.register({
      id: `x:${stage}`,
      stage,
      callback: () => {
        called.push(stage);
        return { verdict: "allow" };
      },
    });
  }
  await runApprovalChain(d, contextOf("approval"));
  assert.deepEqual(called, ["approval"]);
});

test("审批时: 放与送审不否决, 全部无拦交下一应答者（放行）", async () => {
  const d = deps();
  const called: string[] = [];
  d.registry.register({
    id: "c-tool:hidden",
    stage: "approval",
    callback: () => {
      called.push("allow");
      return { verdict: "allow" };
    },
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "approval",
    callback: () => {
      called.push("review");
      return { verdict: "review", reason: "留给面板" };
    },
  });
  const outcome = await runApprovalChain(d, contextOf("approval"));
  assert.deepEqual(called, ["allow", "review"]);
  assert.equal(outcome.verdict, "allow");
});

test("审批时: 任一拦即拒绝, 原因取首个拦者, 后续不再执行", async () => {
  const d = deps();
  const called: string[] = [];
  d.registry.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => {
      called.push("c-constrain");
      return { verdict: "deny", reason: "静态名单禁止" };
    },
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "approval",
    callback: () => {
      called.push("c-flow");
      return { verdict: "deny", reason: "阶段禁止" };
    },
  });
  const outcome = await runApprovalChain(d, contextOf("approval"));
  assert.deepEqual(called, ["c-constrain"]);
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "静态名单禁止");
});

test("执行后: 放不短路, 拦与送审即拦下", async () => {
  const d = deps();
  const called: string[] = [];
  d.registry.register({
    id: "c-constrain:list",
    stage: "post-execute",
    callback: () => {
      called.push("allow");
      return { verdict: "allow" };
    },
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => {
      called.push("deny");
      return { verdict: "deny", reason: "结果不合阶段要求" };
    },
  });
  d.registry.register({
    id: "zzz:late",
    stage: "post-execute",
    callback: () => {
      called.push("late");
      return { verdict: "allow" };
    },
  });
  const outcome = await runPostExecuteChain(d, contextOf("post-execute"));
  assert.deepEqual(called, ["allow", "deny"]);
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "结果不合阶段要求");
});

test("执行后: 送审按拦下处理并告警一次", async () => {
  const d = deps();
  d.registry.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => ({ verdict: "review", reason: "结果需确认" }),
  });
  const outcome = await runPostExecuteChain(d, contextOf("post-execute"));
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "结果需确认");
  assert.equal(d.onceWarnings.length, 1);
  assert.match(d.onceWarnings[0] ?? "", /送审.*按拦下处理/);
  await runPostExecuteChain(d, contextOf("post-execute"));
  assert.equal(d.onceWarnings.length, 1);
});

test("执行后: 全部放才接受", async () => {
  const d = deps();
  d.registry.register({
    id: "c-constrain:list",
    stage: "post-execute",
    callback: () => ({ verdict: "allow" }),
  });
  d.registry.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => undefined,
  });
  const outcome = await runPostExecuteChain(d, contextOf("post-execute"));
  assert.equal(outcome.verdict, "allow");
});

test("无判别者时三个时机都放行（审批时不误绕过面板之外的东西）", async () => {
  const d = deps();
  for (const run of [
    runPreExecuteChain,
    runApprovalChain,
    runPostExecuteChain,
  ]) {
    const stage: BoundaryStage =
      run === runApprovalChain
        ? "approval"
        : run === runPostExecuteChain
          ? "post-execute"
          : "pre-execute";
    const outcome = await run(d, contextOf(stage));
    assert.equal(outcome.verdict, "allow");
  }
});
