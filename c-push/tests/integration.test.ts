/**
 * 联调用例（TASKS 任务 10）：装配成一层后串起开启 → 回合末注入 → 拨钟注入 → 活跃跳过 → pause → 子代理不推进，
 * 并单独验证「同一会话正在判定时后到的触发直接跳过」。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { HEARTBEAT_TEXT } from "../src/cycle.ts";
import { makeApp, settle, subagentSession } from "./fake-host.ts";

test("联调主链路：开 → 回合末 → 定时 → 活跃挡住定时 → pause → 子代理不推进", async () => {
  const app = makeApp({ config: { judgeTimeoutMs: 200 } });
  let round = 0;
  app.service.register((trigger) => {
    round += 1;
    return { inject: true, text: `第 ${round} 次推进（${trigger}）` };
  });
  app.service.advance();
  app.service.schedule({ intervalMs: 1000 });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  assert.equal(clock.pending, 1);

  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["第 1 次推进（turn-end）"]);

  clock.advance(1000);
  await settle();
  assert.deepEqual(app.agent.texts, [
    "第 1 次推进（turn-end）",
    "第 2 次推进（timer）",
  ]);

  app.turnStart();
  clock.advance(1000);
  await settle();
  assert.equal(app.agent.texts.length, 2);

  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts.at(-1), "第 3 次推进（turn-end）");

  app.service.pause();
  assert.equal(clock.pending, 0);
  app.turnEnd();
  clock.advance(5000);
  await settle();
  assert.equal(app.agent.texts.length, 3);

  app.turnEnd(subagentSession());
  await settle();
  assert.equal(app.agent.texts.length, 3);
});

test("重入：同一会话正在判定时，后到的回合末与定时触发都直接跳过", async () => {
  const app = makeApp();
  let release: (value: { inject: boolean; text?: string }) => void = () => {};
  const gate = new Promise<{ inject: boolean; text?: string }>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return gate;
  });
  app.service.advance();
  app.service.schedule({ intervalMs: 1000 });
  const clock = app.clock;
  assert.ok(clock !== undefined);

  app.turnEnd();
  await settle();
  app.turnEnd();
  clock.advance(1000);
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, []);

  release({ inject: true, text: "放行后注入一次" });
  await settle();
  assert.deepEqual(app.agent.texts, ["放行后注入一次"]);

  clock.advance(1000);
  await settle();
  assert.equal(calls, 2);
  assert.equal(app.agent.texts.length, 2);
});

test("联调：判定回调抛错按心跳注入，空正文跳过，恢复正常后按登记方正文注入", async () => {
  const app = makeApp();
  let mode: "throw" | "empty" | "ok" = "throw";
  app.service.register(() => {
    if (mode === "throw") throw new Error("上层判定炸了");
    if (mode === "empty") return { inject: true, text: "" };
    return { inject: true, text: "恢复正常" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  // 抛错后无人给出正文：按心跳语义注入固定推进消息（2026-12-06 口径）
  assert.deepEqual(app.agent.texts, [HEARTBEAT_TEXT]);
  mode = "empty";
  app.turnEnd();
  await settle();
  // 登记者给出空正文：跳过本轮, 不混用心跳消息
  assert.deepEqual(app.agent.texts, [HEARTBEAT_TEXT]);
  mode = "ok";
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, [HEARTBEAT_TEXT, "恢复正常"]);
});
