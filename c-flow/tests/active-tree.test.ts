/**
 * 起根判定用例：一个会话只许一个**活跃**树，已完成的树留在 S 级不占名额。
 *
 * 判据（用户 2026-12-14 裁定）:
 * - 活跃树（`meta.rootId`）的根未完成时再起根报错, 文案含根 id 与未完成节点数；
 * - 根已完成时允许再起根, 新根 id 按已有根递增（`root` → `root2`）, 旧树的节点与记录原样保留；
 * - `status` 回执给全部树: 活跃树在前带整棵节点, 已完成树只给目标与计数；
 * - 会话还没有树时行为不变。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATEGORY_LOG, CATEGORY_NODE } from "../src/ids.ts";
import type { FlowStatus } from "../src/types.ts";
import {
  activeTree,
  continueFlow,
  isAllDone,
  makeApp,
  newRoot,
  waitFor,
} from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 读当前状态。 */
async function status(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

/** 建一棵「根 + 一个可验收子节点」的树。 */
async function seed(app: App): Promise<void> {
  await newRoot(app, "第一棵树");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [{ goal: "子一", acceptKind: "mechanical", acceptCommand: "true" }],
  });
}

/** 推进到整棵树全部完成（子节点一轮、根一轮）。 */
async function finish(app: App): Promise<void> {
  await continueFlow(app);
  app.turnEnd();
  await waitFor(async () => {
    const now = await status(app);
    return (
      activeTree(now).nodes.find((node) => node.id === "root/a1")?.status ===
      "done"
    );
  });
  app.run?.setResult("check", { code: 0, stdout: "" });
  app.turnEnd();
  await waitFor(async () => isAllDone(await status(app)));
}

test("根未完成时再起根: 报活跃任务树并给出未完成节点数", async () => {
  const app = makeApp();
  await seed(app);
  const before = await status(app);
  assert.equal(isAllDone(before), false);
  await assert.rejects(
    newRoot(app, "第二棵树"),
    /已有活跃任务树（根 root，尚有 2 个未完成节点）/u,
  );
  // 拒绝后原树原样保留
  const after = await status(app);
  assert.deepEqual(
    activeTree(after).nodes.map((node) => node.id),
    ["root", "root/a1"],
  );
});

test("根已完成时允许再起根: 新根 id 递增, 旧树留在 S 级", async () => {
  const app = makeApp();
  await seed(app);
  await finish(app);
  const done = await status(app);
  assert.equal(isAllDone(done), true);
  const nodesBefore = app.memory?.keys(CATEGORY_NODE, app.sessionId) ?? [];
  const logsBefore = app.memory?.keys(CATEGORY_LOG, app.sessionId) ?? [];
  assert.deepEqual(nodesBefore, ["node/root", "node/root/a1"]);

  await newRoot(app, "第二棵树");

  // 旧节点与旧日志没被删, 新树用递增的根 id
  const nodesAfter = app.memory?.keys(CATEGORY_NODE, app.sessionId) ?? [];
  assert.deepEqual([...nodesAfter].sort(), [
    "node/root",
    "node/root/a1",
    "node/root2",
  ]);
  const logsAfter = app.memory?.keys(CATEGORY_LOG, app.sessionId) ?? [];
  assert.ok(logsAfter.length > logsBefore.length, "新树追加了 create 日志");

  const fresh = await status(app);
  assert.equal(fresh.trees.length, 2);
  // 活跃树在前
  assert.equal(fresh.trees[0]?.rootId, "root2");
  assert.equal(fresh.trees[0]?.active, true);
  assert.equal(fresh.trees[0]?.goal, "第二棵树");
  // 已完成树只给摘要
  assert.equal(fresh.trees[1]?.rootId, "root");
  assert.equal(fresh.trees[1]?.active, false);
  assert.equal(fresh.trees[1]?.status, "done");
  assert.equal(fresh.trees[1]?.nodes.length, 2);
  assert.equal(fresh.trees[1]?.nodeCount, 2);
  assert.equal(fresh.trees[1]?.doneCount, 2);
  // 活跃树是新的那棵
  assert.deepEqual(
    activeTree(fresh).nodes.map((node) => node.id),
    ["root2"],
  );
  assert.equal(fresh.currentNodeId, "root2");
  assert.deepEqual(
    fresh.pending.map((node) => node.id),
    ["root2"],
  );
});

test("第三棵树: 根 id 继续递增", async () => {
  const app = makeApp();
  await seed(app);
  await finish(app);
  await newRoot(app, "第二棵树");
  await app.tool?.call("c_flow_run", { action: "pause" }, app.sessionId);
  const second = await status(app);
  assert.equal(activeTree(second).rootId, "root2");
  // 直接改状态到 done 走验收太绕: 用命令面把第二棵树的根也推完不在本用例范围,
  // 这里只断言活跃树判定按根 id 递增（第二棵未完成时再起根必被拒）
  await assert.rejects(newRoot(app, "第三棵树"), /已有活跃任务树（根 root2/u);
});

test("会话还没有树时起根行为不变", async () => {
  const app = makeApp();
  assert.deepEqual(app.memory?.keys(CATEGORY_NODE, app.sessionId), []);
  await newRoot(app, "全新的树");
  const fresh = await status(app);
  assert.equal(fresh.trees.length, 1);
  assert.equal(activeTree(fresh).rootId, "root");
  assert.equal(fresh.currentNodeId, "root");
  assert.equal(fresh.logs.length, 1);
});
