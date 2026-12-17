// c-flow/tests/coordination.test.ts — 回合末门闸与终态零收尾回合（c-push 协调面）
//
// 覆盖：装配时向 cPush 登记回合末门闸且门闸等本轮推进结算；非终态先登记一次性提示再结算；
// 整树完成 / 执行后端 failed / 执行后端 blocked 时先 pause 并结算，停住/完成提示写保持位、
// 不登记一次性提示（c-push 复查模式后不再推收尾回合）。

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FakePush,
  activeTree,
  continueFlow,
  makeApp,
  newRoot,
  waitFor,
} from "./fake-host.ts";

test("装配后登记回合末门闸；慢后端推进未结算前门闸不 resolve，结算后放行", async () => {
  const app = makeApp();
  assert.equal(
    app.push?.turnEndGates.length,
    1,
    "c-flow 向 cPush 登记一个回合末门闸",
  );
  await app.push?.waitTurnEndGates(); // 空闲时立即结算
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "子一",
        acceptKind: "mechanical",
        acceptCommand: "check",
        backend: { kind: "command", script: "work" },
      },
    ],
  });
  await continueFlow(app);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const originalExec = app.run!.exec.bind(app.run);
  app.run!.exec = async (input) => {
    if (input.script === "work") await gate;
    return { stdout: "", stderr: "", code: 0 };
  };
  app.turnEnd();
  await new Promise((resolve) => setImmediate(resolve));
  let gateDone = false;
  const waitingGate = app.push!.waitTurnEndGates().then(() => {
    gateDone = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gateDone, false, "推进未结算时门闸不放行");
  release();
  await waitingGate;
  assert.equal(gateDone, true);
  app.run!.exec = originalExec;
  await waitFor(async () => {
    const status = await app.service.status({ sessionId: app.sessionId });
    return (
      activeTree(status).nodes.find((node) => node.id === "root/a1")?.status ===
      "done"
    );
  });
  app.dispose();
  assert.equal(app.push?.turnEndGates.length, 0, "卸载时注销回合末门闸");
});

test("非终态先登记下一步提示再结算；整树完成时零一次性提示、paused 与完成提示写保持位", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "子一",
        acceptKind: "mechanical",
        acceptCommand: "check",
        backend: { kind: "command", script: "work" },
      },
    ],
  });
  await continueFlow(app);

  // 第一次回合末：root/a1 通过，当前任务前移到父节点 root → 非终态
  app.turnEnd();
  await app.push!.waitTurnEndGates();
  assert.equal(app.push!.mode, "automatic");
  assert.match(
    app.guide?.active()[0]?.text ?? "",
    /进入节点 root/u,
    "门闸结算前已登记下一步的一次性提示",
  );

  // 第二次回合末：父节点 root 验收通过 → 整树完成终态
  app.turnEnd();
  await app.push!.waitTurnEndGates();
  assert.equal(app.push!.mode, "paused", "终态先 pause，c-push 复查后不再注入");
  assert.equal(app.guide?.active().length, 0, "终态不登记一次性提示");
  const checklist = app.memory?.lastChecklist() ?? "";
  assert.match(checklist, /整树推进完成/u);
  assert.match(checklist, /开始任务时优先建任务树/u);
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(status.loop.paused, true);
  assert.equal(
    activeTree(status).nodes.every((node) => node.status === "done"),
    true,
  );
  app.dispose();
});

test("停住（执行后端 failed）: 门闸结算后已 paused，停住提示写保持位、不登记一次性提示", async () => {
  const app = makeApp();
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "子一",
        acceptKind: "mechanical",
        acceptCommand: "check",
        backend: { kind: "command", script: "work" },
      },
    ],
  });
  await continueFlow(app);
  app.run?.setResult("work", { code: 3, stderr: "后端挂了" });
  app.turnEnd();
  await app.push!.waitTurnEndGates();
  assert.equal(app.push!.mode, "paused");
  assert.equal(app.guide?.active().length, 0, "终态停住不登记一次性提示");
  assert.match(app.memory?.lastChecklist() ?? "", /执行失败，推进已暂停/u);
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(status.loop.paused, true);
  app.dispose();
});

test("cPush 晚于 c-flow 就绪：首次回合末补登记门闸（装配顺序无关）", async () => {
  const push = new FakePush();
  (push as unknown as Record<string, unknown>)["registerTurnEndGate"] =
    undefined;
  const app = makeApp({ push });
  assert.equal(push.turnEndGates.length, 0, "装配时 cPush 缺门闸面则跳过");
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "子一",
        acceptKind: "mechanical",
        acceptCommand: "check",
        backend: { kind: "command", script: "work" },
      },
    ],
  });
  await continueFlow(app);
  delete (push as unknown as Record<string, unknown>)["registerTurnEndGate"];
  app.turnEnd();
  assert.equal(push.turnEndGates.length, 1, "首次回合末补登记门闸");
  await push.waitTurnEndGates();
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(
    activeTree(status).nodes.find((node) => node.id === "root/a1")?.status,
    "done",
  );
  app.dispose();
  assert.equal(push.turnEndGates.length, 0, "卸载时注销补登记的门闸");
});

test("停住（执行后端 blocked）: 同样 pause，停住提示写保持位", async () => {
  const app = makeApp({ run: false });
  await newRoot(app, "总目标");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "子一",
        acceptKind: "mechanical",
        acceptCommand: "check",
        backend: { kind: "command", script: "work" },
      },
    ],
  });
  await continueFlow(app);
  app.turnEnd();
  await app.push!.waitTurnEndGates();
  assert.equal(app.push!.mode, "paused", "执行后端 blocked 也停住推进");
  assert.equal(app.guide?.active().length, 0);
  assert.match(app.memory?.lastChecklist() ?? "", /阻塞，推进已停住/u);
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(status.loop.paused, true);
  app.dispose();
});
