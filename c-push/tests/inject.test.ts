/**
 * 注入通道用例（TASKS 任务 7）：正文逐字透传、三级 agent 解析、无 agent 与 followup 失败的告警。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { FakeAgent, FakeAgents, makeApp, settle } from "./fake-host.ts";

test("注入正文与回调返回值逐字相同，不加工标点与空白", async () => {
  const app = makeApp();
  const text = "继续：完成 阶段 2；随后跑 check 。";
  app.service.register(() => ({ inject: true, text }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(app.agent.texts.length, 1);
  assert.equal(app.agent.texts[0], text);
});

test("agent 解析：会话对象上的 agent 优先", async () => {
  const app = makeApp();
  const fromList = new FakeAgent("s-root");
  app.host.install("agents", new FakeAgents([fromList]));
  app.service.register(() => ({ inject: true, text: "用会话上的 agent" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["用会话上的 agent"]);
  assert.deepEqual(fromList.texts, []);
});

test("agent 解析：会话上没有 agent 时经 agents.get 按 id 反查", async () => {
  const app = makeApp({ agentOnSession: false });
  app.service.register(() => ({ inject: true, text: "经 get 反查" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["经 get 反查"]);
});

test("agent 解析：只有 agents.list 时按会话 id 匹配", async () => {
  const agent = new FakeAgent("s-root");
  const listOnly = {
    list: (): readonly FakeAgent[] => [new FakeAgent("s-other"), agent],
  };
  const app = makeApp({ agents: false, agentOnSession: false });
  app.host.install("agents", listOnly);
  app.service.register(() => ({ inject: true, text: "经 list 匹配" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(agent.texts, ["经 list 匹配"]);
});

test("无可用 agent：告警一次并跳过注入，不重试也不改推进状态", async () => {
  const app = makeApp({ agents: false, agentOnSession: false });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "无处可投" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  app.turnEnd();
  await settle();
  assert.equal(calls, 2);
  const lines = app.host.warnings.filter((line) =>
    line.includes("没有可用的宿主 agent"),
  );
  assert.equal(lines.length, 1);
});

test("followup 抛错：告警一次，不冒泡到事件派发路径", async () => {
  const app = makeApp();
  app.agent.throwOnFollowup = new Error("agent 已销毁");
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "投不出去" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  app.turnEnd();
  await settle();
  assert.equal(calls, 2);
  assert.deepEqual(app.agent.texts, []);
  const lines = app.host.warnings.filter((line) =>
    line.includes("调 followup 抛错"),
  );
  assert.equal(lines.length, 1);
});

test("followup 返回被拒绝的 Promise：告警一次", async () => {
  const app = makeApp();
  app.agent.rejectOnFollowup = true;
  app.service.register(() => ({ inject: true, text: "投递后被拒" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  await settle();
  const lines = app.host.warnings.filter((line) =>
    line.includes("Promise 被拒绝"),
  );
  assert.equal(lines.length, 1);
});
