/**
 * `flow set <node-id> <state>` 用例（用户 2026-12-14 裁定）。
 *
 * 判据:
 * - 登记：`/flow` 的第二个子命令是 `set`，参数 `node-id` / `state` / `json`；
 * - 四种状态都可置；允许越过自动判据（有未完成子节点也能置 `done`，回执注明未核验子节点）；
 * - 置 `pending` 清重试计数；置 `failed` / `blocked` 同时暂停推进；
 * - 追加一条 `advance` 日志且字段带 `source=manual`，不写阶段记录，刷新清单，不动 `currentNodeId`；
 * - 无树 / 节点不存在 / 状态非法都回错误回执。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FLOW_COMMAND,
  SET_PARAM_NODE,
  SET_PARAM_STATE,
} from "../src/commands.ts";
import type { FlowStatus } from "../src/types.ts";
import {
  activeTree,
  continueFlow,
  makeApp,
  newRoot,
  waitFor,
} from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 起一棵「根 + 两个机械子节点」的树。 */
async function seed(app: App): Promise<void> {
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "实现存续层", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "实现工具面", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
}

/** 调一次 `flow set`（`sessionId` 缺省交给「最近一次认到的会话」）。 */
async function setStatus(
  app: App,
  nodeId: string,
  state: string,
  sessionId?: string,
): Promise<{ kind: string; text: string }> {
  return (await app.command?.call(
    FLOW_COMMAND,
    { [SET_PARAM_NODE]: nodeId, [SET_PARAM_STATE]: state },
    ["set"],
    sessionId,
  )) as { kind: string; text: string };
}

/** 读一次 status。 */
async function statusOf(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

/** 取某节点。 */
function nodeOf(status: FlowStatus, id: string) {
  return activeTree(status).nodes.find((node) => node.id === id);
}

test("登记: /flow 的第二个子命令是 set, 参数 node-id / state / json", () => {
  const app = makeApp();
  const flow = app.command?.specs.find((spec) => spec.name === FLOW_COMMAND);
  const set = flow?.subcommands?.find((spec) => spec.name === "set");
  assert.ok(set !== undefined, "set 子命令要登记");
  assert.deepEqual(
    set?.params?.map((param) => param.name),
    [SET_PARAM_NODE, SET_PARAM_STATE, "json"],
  );
  assert.equal(
    set?.params?.find((param) => param.name === SET_PARAM_STATE)?.required,
    true,
  );
});

test("置 done 可越过未完成子节点, 回执注明未核验", async () => {
  const app = makeApp();
  await seed(app);
  const receipt = await setStatus(app, "root", "done");
  assert.equal(receipt.kind, "success");
  assert.match(receipt.text, /已把节点 root 人工置为 done/u);
  assert.match(receipt.text, /2 个未完成子节点/u);
  assert.match(receipt.text, /强制置 done（未核验子节点）/u);
  const status = await statusOf(app);
  assert.equal(nodeOf(status, "root")?.status, "done");
});

test("追加 advance 日志且带 source=manual, 不写阶段记录, 刷新清单", async () => {
  const app = makeApp();
  await seed(app);
  const before = await statusOf(app);
  await setStatus(app, "root/a1", "blocked");
  const after = await statusOf(app);
  const log = after.logs.at(-1);
  assert.equal(log?.action, "advance");
  assert.equal(log?.nodeId, "root/a1");
  assert.ok(log?.fields.includes("source"));
  assert.match(log?.after ?? "", /source=manual/u);
  assert.equal(after.stages.length, before.stages.length, "不写阶段记录");
  assert.equal(after.loop.message, "节点 root/a1 已人工置为 blocked");
  // 清单随树刷新: 当前任务仍是先序第一个未完成叶子
  assert.match(
    app.memory?.memorizeCalls.at(-1)?.text ?? "",
    /当前节点 root\/a2|当前节点 root\/a1/u,
  );
});

test("置 pending 清重试计数", async () => {
  const app = makeApp();
  await seed(app);
  // 让 a1 的验收命令失败一次 → 打回, retries=1
  app.run?.setResult("true", { code: 1, stderr: "验收失败" });
  await continueFlow(app);
  app.turnEnd();
  await waitFor(
    async () => (nodeOf(await statusOf(app), "root/a1")?.retries ?? 0) === 1,
  );
  await setStatus(app, "root/a1", "pending");
  const status = await statusOf(app);
  assert.equal(nodeOf(status, "root/a1")?.status, "pending");
  assert.equal(nodeOf(status, "root/a1")?.retries, 0, "置 pending 清重试");
});

test("置 failed / blocked 时暂停推进", async () => {
  for (const state of ["failed", "blocked"]) {
    const app = makeApp();
    await seed(app);
    await continueFlow(app);
    await setStatus(app, "root/a1", state);
    const status = await statusOf(app);
    assert.equal(nodeOf(status, "root/a1")?.status, state);
    assert.equal(status.loop.paused, true, `置 ${state} 要停推进`);
  }
});

test("错误回执: 无树 / 节点不存在 / 状态非法 / 缺参数", async () => {
  const noTree = makeApp();
  const missingTree = await setStatus(noTree, "root", "done", noTree.sessionId);
  assert.equal(missingTree.kind, "error");
  assert.match(missingTree.text, /还没有任务树/u);

  const app = makeApp();
  await seed(app);
  const missingNode = await setStatus(app, "root/nope", "done");
  assert.equal(missingNode.kind, "error");
  assert.match(missingNode.text, /不在会话/u);

  const badState = await setStatus(app, "root/a1", "finished");
  assert.equal(badState.kind, "error");
  assert.match(badState.text, /状态须是 pending \/ done \/ failed \/ blocked/u);

  const noNode = (await app.command?.call(
    FLOW_COMMAND,
    { [SET_PARAM_STATE]: "done" },
    ["set"],
  )) as { kind: string; text: string };
  assert.equal(noNode.kind, "error");
  assert.match(noNode.text, /需要节点 id/u);
});
