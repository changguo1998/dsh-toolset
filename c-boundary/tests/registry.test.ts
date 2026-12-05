import assert from "node:assert/strict";
import test from "node:test";

import { BoundaryRegistry, ownerOf, PRIORITY_OWNERS } from "../src/registry.ts";
import type { BoundaryContext, BoundaryStage } from "../src/types.ts";

/** 最小假上下文（注册表用例不关心上下文内容）。 */
const CONTEXT: BoundaryContext = {
  stage: "pre-execute",
  toolName: "bash",
  summary: "bash ls",
  time: 1,
};

test("list 投影: 判别 id / 注册者 / 用途 / 时机 / 顺序", () => {
  const registry = new BoundaryRegistry();
  registry.register({
    id: "c-constrain:static-list",
    stage: "pre-execute",
    callback: () => undefined,
  });
  registry.register({
    id: "c-flow:stage-gate",
    use: "judge",
    stage: "pre-execute",
    callback: () => undefined,
  });
  registry.register({
    id: "TUI:observe",
    use: "observe",
    stage: "pre-execute",
    callback: () => undefined,
  });
  const entries = registry.listEntries();
  assert.equal(entries.length, 3);
  const [constrain, flow, tui] = entries;
  assert.ok(constrain && flow && tui);
  assert.deepEqual(constrain, {
    kind: "registration",
    id: "c-constrain:static-list",
    owner: "c-constrain",
    use: "judge",
    stage: "pre-execute",
    order: 1,
  });
  assert.deepEqual(flow, {
    kind: "registration",
    id: "c-flow:stage-gate",
    owner: "c-flow",
    use: "judge",
    stage: "pre-execute",
    order: 2,
  });
  // 观察者顺序为空, 且不计入判别顺序（上面判别者仍从 1 起）
  assert.equal(tui.use, "observe");
  assert.equal(tui.order, null);
  assert.equal(
    registry.judges("pre-execute")[0]?.id,
    "c-constrain:static-list",
  );
});

test("判别链按预留位次表排序: c-tool → c-constrain → c-run → c-flow", () => {
  const registry = new BoundaryRegistry();
  // 故意按倒序登记, 排序结果仍应按位次表
  for (const owner of [...PRIORITY_OWNERS].reverse()) {
    registry.register({
      id: `${owner}:judge`,
      stage: "approval",
      callback: () => undefined,
    });
  }
  assert.deepEqual(
    registry.judges("approval").map((entry) => entry.owner),
    [...PRIORITY_OWNERS],
  );
});

test("表外判别者排末位, 同一位次按注册序, 同一 id 可多次登记", () => {
  const registry = new BoundaryRegistry();
  registry.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => undefined,
  });
  registry.register({
    id: "c-constrain:list",
    stage: "post-execute",
    callback: () => undefined,
  });
  registry.register({
    id: "custom:first",
    stage: "post-execute",
    callback: () => undefined,
  });
  registry.register({
    id: "custom:second",
    stage: "post-execute",
    callback: () => undefined,
  });
  assert.deepEqual(
    registry.judges("post-execute").map((entry) => entry.id),
    ["c-constrain:list", "c-flow:gate", "custom:first", "custom:second"],
  );
});

test("观察者只按注册序, 不参与位次表", () => {
  const registry = new BoundaryRegistry();
  registry.register({
    id: "c-flow:watch",
    use: "observe",
    stage: "approval",
    callback: () => undefined,
  });
  registry.register({
    id: "aaa:watch",
    use: "observe",
    stage: "approval",
    callback: () => undefined,
  });
  assert.deepEqual(
    registry.observers("approval").map((entry) => entry.id),
    ["c-flow:watch", "aaa:watch"],
  );
});

test("注销即从链上摘除, 之后不再回调", () => {
  const called: string[] = [];
  const registry = new BoundaryRegistry();
  const remove = registry.register({
    id: "c-run:interpreter",
    stage: "pre-execute",
    callback: () => {
      called.push("c-run:interpreter");
      return undefined;
    },
  });
  registry.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => {
      called.push("c-flow:gate");
      return undefined;
    },
  });
  remove();
  // 二次注销是幂等的
  remove();
  for (const entry of registry.judges("pre-execute")) {
    void entry.callback(CONTEXT);
  }
  assert.deepEqual(called, ["c-flow:gate"]);
  assert.deepEqual(
    registry.listEntries().map((entry) => entry.id),
    ["c-flow:gate"],
  );
});

test("owner 取 id 中冒号之前部分, 无冒号时与 id 同值", () => {
  assert.equal(ownerOf("c-constrain:static-list"), "c-constrain");
  assert.equal(ownerOf("custom"), "custom");
});

test("时机分段: list 按执行前 / 审批时 / 执行后顺序分段", () => {
  const registry = new BoundaryRegistry();
  const stages: readonly BoundaryStage[] = [
    "post-execute",
    "approval",
    "pre-execute",
  ];
  for (const stage of stages) {
    registry.register({ id: `x:${stage}`, stage, callback: () => undefined });
  }
  assert.deepEqual(
    registry.listEntries().map((entry) => entry.stage),
    ["pre-execute", "approval", "post-execute"],
  );
});

test("非法注册直接抛 TypeError", () => {
  const registry = new BoundaryRegistry();
  assert.throws(
    () =>
      registry.register({
        // 空 id 不合注册约定: 类型层面是合法 string, 运行期抛 TypeError
        id: "",
        stage: "pre-execute",
        callback: () => undefined,
      }),
    TypeError,
  );
  assert.throws(
    () =>
      registry.register({
        id: "x:bad-stage",
        // @ts-expect-error 故意传非法时机触发校验
        stage: "before-tool",
        callback: () => undefined,
      }),
    TypeError,
  );
  assert.throws(
    () =>
      registry.register({
        id: "x:bad-callback",
        stage: "pre-execute",
        // @ts-expect-error 故意传非函数回调触发校验
        callback: "nope",
      }),
    TypeError,
  );
  assert.equal(registry.size, 0);
});

test("clear 清空全部注册（ctx 释放）", () => {
  const registry = new BoundaryRegistry();
  registry.register({ id: "x:one", stage: "approval", callback: () => {} });
  registry.register({
    id: "x:two",
    use: "observe",
    stage: "approval",
    callback: () => {},
  });
  assert.equal(registry.size, 2);
  registry.clear();
  assert.equal(registry.size, 0);
  assert.deepEqual(registry.listEntries(), []);
});
