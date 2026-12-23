/**
 * c-flow 保持位初始化用例: 装配期种子、session/created 按会话刷新、暂停态回合末兜底与卸载清理。
 *
 * 覆盖: 装配后保持位写常驻提示、cMemory 缺面时 ready 后补写; session/created 对新会话写常驻提示、
 *   对恢复会话写当前清单、跳过子代理与 side、无会话 id 跳过; push 暂停 / 缺面 / status 抛错时
 *   回合末按当前会话树刷新且不推进; 卸载后订阅注销且不再写保持位。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { apply } from "../src/index.ts";
import { NO_TREE_CHECKLIST } from "../src/checklist.ts";
import {
  FakeCascade,
  FakeHost,
  FakeMemory,
  activeTree,
  makeApp,
  newRoot,
  rewindSession,
  settle,
  sideSession,
  subagentSession,
  waitFor,
} from "./fake-host.ts";

test("装配期种子: c-flow 挂载后保持位即写常驻提示", async () => {
  const app = makeApp();
  await settle();
  assert.deepEqual(app.memory?.memorizeCalls[0], {
    owner: "c-flow",
    text: NO_TREE_CHECKLIST,
  });
  assert.equal(app.memory?.lastChecklist(), NO_TREE_CHECKLIST);
  app.dispose();
});

test("装配期 cMemory 缺面只告警, ready 后补写常驻提示", async () => {
  const host = new FakeHost();
  host.install("cCascade", new FakeCascade());
  const dispose = apply(host);
  assert.ok(
    host.warnings.some((line) => line.includes("cMemory")),
    "装配期 cMemory 缺面应告警",
  );
  const memory = new FakeMemory();
  host.install("cMemory", memory);
  host.ready();
  await waitFor(() => memory.lastChecklist() === NO_TREE_CHECKLIST);
  dispose();
});

test("session/created: 新会话无树写常驻提示, 覆盖上一会话清单", async () => {
  const app = makeApp();
  await newRoot(app, "上一会话目标", "s-root");
  assert.match(app.memory?.lastChecklist() ?? "", /上一会话目标/u);
  const before = app.memory?.memorizeCalls.length ?? 0;
  app.cascade?.emit("session/created", { id: "s-new" });
  await waitFor(() => app.memory?.lastChecklist() === NO_TREE_CHECKLIST);
  assert.ok((app.memory?.memorizeCalls.length ?? 0) > before);
  app.dispose();
});

test("session/created: 恢复有树会话写该会话当前清单", async () => {
  const app = makeApp();
  await newRoot(app, "别的会话目标", "s-other");
  await newRoot(app, "恢复会话目标", "s-resume");
  // 切到另一会话的清单后再恢复, 确认按会话读树
  app.cascade?.emit("session/created", { id: "s-other" });
  await waitFor(() =>
    (app.memory?.lastChecklist() ?? "").includes("别的会话目标"),
  );
  app.cascade?.emit("session/created", { id: "s-resume" });
  await waitFor(() =>
    (app.memory?.lastChecklist() ?? "").includes("恢复会话目标"),
  );
  assert.match(app.memory?.lastChecklist() ?? "", /当前节点 root/u);
  app.dispose();
});

test("session/created: 跳过子代理、side 与无会话 id; rewind 仍刷新", async () => {
  const app = makeApp();
  await settle();
  const before = app.memory?.memorizeCalls.length ?? 0;
  app.cascade?.emit("session/created", subagentSession("s-sub"));
  app.cascade?.emit("session/created", sideSession("s-side"));
  app.cascade?.emit("session/created", {});
  await settle();
  assert.equal(app.memory?.memorizeCalls.length, before);

  await newRoot(app, "回退会话目标", "s-rewind");
  app.memory?.memorizeCalls.splice(0);
  app.cascade?.emit("session/created", rewindSession("s-rewind"));
  await waitFor(() =>
    (app.memory?.lastChecklist() ?? "").includes("回退会话目标"),
  );
  app.dispose();
});

test("暂停态回合末: 按当前会话树刷新保持位且不推进节点", async () => {
  const app = makeApp();
  await newRoot(app, "暂停兜底目标");
  assert.equal(app.push?.mode, "paused");
  await app.memory?.memorize("c-flow", "旧内容");
  assert.equal(app.memory?.lastChecklist(), "旧内容");

  app.turnEnd();
  await waitFor(() =>
    (app.memory?.lastChecklist() ?? "").includes("暂停兜底目标"),
  );
  assert.match(app.memory?.lastChecklist() ?? "", /当前节点 root/u);
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(activeTree(status).nodes[0]?.status, "pending");
  app.dispose();
});

test("暂停态回合末: 无树时兜底写常驻提示", async () => {
  const app = makeApp();
  await app.memory?.memorize("c-flow", "旧内容");
  app.push!.mode = "paused";
  app.turnEnd();
  await waitFor(() => app.memory?.lastChecklist() === NO_TREE_CHECKLIST);
  app.dispose();
});

test("cPush 缺面时, 回合末按暂停处理并兜底写常驻提示", async () => {
  const noPush = makeApp({ push: false });
  await settle();
  await noPush.memory?.memorize("c-flow", "旧内容");
  noPush.turnEnd();
  await waitFor(() => noPush.memory?.lastChecklist() === NO_TREE_CHECKLIST);
  noPush.dispose();
});

test("cPush.status 抛错时, 回合末按暂停处理并按树刷新且不推进", async () => {
  const badStatus = makeApp();
  await newRoot(badStatus, "抛错兜底目标");
  badStatus.push!.throwOnStatus = new Error("status 不可用");
  await badStatus.memory?.memorize("c-flow", "旧内容");
  badStatus.turnEnd();
  await waitFor(() =>
    (badStatus.memory?.lastChecklist() ?? "").includes("抛错兜底目标"),
  );
  const status = await badStatus.service.status({
    sessionId: badStatus.sessionId,
  });
  assert.equal(activeTree(status).nodes[0]?.status, "pending");
  badStatus.dispose();
});

test("卸载后注销 session/created 订阅且不再写保持位", async () => {
  const app = makeApp();
  await settle();
  assert.equal(app.cascade?.count("session/created"), 1);
  const before = app.memory?.memorizeCalls.length ?? 0;
  app.dispose();
  assert.equal(app.cascade?.count("session/created"), 0);
  app.cascade?.emit("session/created", { id: "s-after" });
  await settle();
  assert.equal(app.memory?.memorizeCalls.length, before);
});
