/**
 * 联调用例: 真判别链叠加（TASKS 第 9 项 / PLAN 3.8）。
 *
 * 判据: import 批次 1 的 `BoundaryRegistry` 与 `runPreExecuteChain`, 叠一个 c-tool 同形判别
 *   （`c-tool:unrevealed`）, 断言: 名单内拦且原因逐字符相等、`judgeId` 为 `c-constrain:tool-list`;
 *   名单外放行; 同一工具既未揭示又在名单内时 c-tool 先短路（第 1 位）; 已揭示且在名单内时
 *   本包命中; 多包登记同一工具时提示按登记顺序拼接; 注销后回到放行; `list` 位次为第 2。
 * 边界: 本包不 import 依赖包私有文件, 只用其包入口的公共导出; 不起宿主进程。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { BoundaryRegistry, runPreExecuteChain } from "@dsh-toolset/c-boundary";
import type { BoundaryContext, ChainDeps } from "@dsh-toolset/c-boundary";

import { apply, JUDGE_ID } from "../src/index.ts";
import type { BoundaryFaceLike, CConstrain } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 已揭示的工具（c-tool 门禁对它们弃权）。 */
const REVEALED = new Set<string>(["read", "edit"]);

/** c-tool 同形的未揭示门禁（判别 id 与文案按 `c-tool/src/gate.ts`）。 */
const C_TOOL_ID = "c-tool:unrevealed";

/** 把真注册表包成本包用到的 cBoundary 结构面。 */
function faceOf(registry: BoundaryRegistry): BoundaryFaceLike {
  return {
    register(registration): unknown {
      return registry.register(registration);
    },
  };
}

/** 造一份 cBoundary 上下文（执行前时机, 只填必需字段）。 */
function contextOf(toolName: string): BoundaryContext {
  return {
    stage: "pre-execute",
    toolName,
    summary: toolName,
    time: 0,
  };
}

/** 装配: 假 ctx + 真注册表; 本包判别经 apply 接线, c-tool 判别后注册。 */
function setup(): {
  ctx: FakeCtx;
  registry: BoundaryRegistry;
  deps: ChainDeps;
  service: CConstrain;
  dispose: () => void;
} {
  const ctx = new FakeCtx({ withBoundary: false });
  const registry = new BoundaryRegistry();
  ctx.services.set("cBoundary", faceOf(registry));

  const warnings: string[] = [];
  const deps: ChainDeps = {
    registry,
    warn: (message: string): void => {
      warnings.push(message);
    },
    warnOnce: (key: string, message: string): void => {
      warnings.push(`${key}:${message}`);
    },
  };

  const dispose = apply(ctx);
  const service = ctx.service() as unknown as CConstrain;

  // 后注册 c-tool 的门禁: 位次表把它排在第 1 位（注册序不决定判别序）
  registry.register({
    id: C_TOOL_ID,
    use: "judge",
    stage: "pre-execute",
    callback: (context: BoundaryContext) =>
      REVEALED.has(context.toolName)
        ? undefined
        : {
            verdict: "deny",
            reason: `tool ${context.toolName} 未在当前会话揭示, 请先经 c_tool_query 查询后再调用`,
          },
  });

  return { ctx, registry, deps, service, dispose };
}

test("名单内工具经真判别链被拦且提示逐字符相等", async () => {
  const { deps, service } = setup();
  service.register({
    tools: ["read"],
    message: "禁止 read: 请改用 c_file_search",
  });

  const outcome = await runPreExecuteChain(deps, contextOf("read"));
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.reason, "禁止 read: 请改用 c_file_search");
  assert.equal(outcome.judgeId, JUDGE_ID);
});

test("名单外工具经真判别链放行", async () => {
  const { deps, service } = setup();
  service.register({ tools: ["bash"], message: "禁用 bash" });

  const outcome = await runPreExecuteChain(deps, contextOf("edit"));
  assert.equal(outcome.verdict, "allow");
  assert.equal(outcome.reason, undefined);
  assert.equal(outcome.judgeId, undefined);
});

test("同一工具既未揭示又在名单内: c-tool 第 1 位先短路", async () => {
  const { deps, service } = setup();
  service.register({ tools: ["bash"], message: "禁用 bash" });

  const outcome = await runPreExecuteChain(deps, contextOf("bash"));
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.judgeId, C_TOOL_ID, "第 1 位先短路, 本包提示不出现");
  assert.match(outcome.reason ?? "", /未在当前会话揭示/);
});

test("已揭示且在名单内: 本包命中（不判断揭示状态）", async () => {
  const { deps, service } = setup();
  service.register({ tools: ["read"], message: "禁止 read" });

  const outcome = await runPreExecuteChain(deps, contextOf("read"));
  assert.equal(outcome.judgeId, JUDGE_ID, "c-tool 弃权后由本包拦");
  assert.equal(outcome.reason, "禁止 read");
});

test("多包登记同一工具: 都拦, 提示按登记顺序拼接（先登记者在前）", async () => {
  const { deps, service } = setup();
  service.register({ tools: ["read"], message: "第一条: 项目规定" });
  service.register({ tools: ["read"], message: "第二条: 安全规定" });

  const outcome = await runPreExecuteChain(deps, contextOf("read"));
  assert.equal(outcome.verdict, "deny");
  assert.equal(outcome.judgeId, JUDGE_ID);
  assert.equal(outcome.reason, "第一条: 项目规定\n第二条: 安全规定");
});

test("注销后经真判别链回到放行", async () => {
  const { deps, service } = setup();
  const off = service.register({ tools: ["read"], message: "禁止 read" });
  assert.equal(
    (await runPreExecuteChain(deps, contextOf("read"))).verdict,
    "deny",
  );

  off();
  const outcome = await runPreExecuteChain(deps, contextOf("read"));
  assert.equal(outcome.verdict, "allow");
  assert.equal(outcome.judgeId, undefined, "c-tool 对已揭示工具弃权");
});

test("判别链位次: c-tool 第 1、c-constrain 第 2", () => {
  const { registry, dispose } = setup();
  const entries = registry
    .listEntries()
    .filter((entry) => entry.stage === "pre-execute" && entry.use === "judge");
  assert.deepEqual(
    entries.map((entry) => [entry.id, entry.order]),
    [
      [C_TOOL_ID, 1],
      [JUDGE_ID, 2],
    ],
  );
  dispose();
});

test("卸载后判别摘除: 链上只剩 c-tool, 名单内工具放行", async () => {
  const { deps, service, dispose, registry } = setup();
  service.register({ tools: ["read"], message: "禁止 read" });
  dispose();
  assert.equal(registry.listEntries().length, 1);
  const outcome = await runPreExecuteChain(deps, contextOf("read"));
  assert.equal(outcome.verdict, "allow");
});
