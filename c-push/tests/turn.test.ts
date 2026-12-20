/**
 * 回合末触发与活跃标志用例（TASKS 任务 5）：根会话才推进、错误回合计不推进、子代理会话忽略、
 * 暂停态不推进、缺 id 与别的根会话告警。
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  makeApp,
  settle,
  sleep,
  sideSession,
  subagentSession,
} from "./fake-host.ts";
import { isTransientErrorCode } from "../src/turn.ts";
import type { PushTrigger } from "../src/types.ts";

test("回合以错误结束时不推进：告警一次、不调判定回调、下次正常回合照常推进", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "正常回合的推进" };
  });
  app.service.advance();
  app.turnEnd(app.session, {
    turn: 1,
    reason: { kind: "error", error: { message: "boom", code: "UNKNOWN" } },
  });
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
  const lines = app.host.warnings.filter((line) =>
    line.includes("回合以错误结束"),
  );
  assert.equal(lines.length, 1);
  app.turnEnd(app.session, { turn: 2, reason: { kind: "completed" } });
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, ["正常回合的推进"]);
});

test("开启后回合结束即触发：判定回调收到 turn-end 与根会话 id，注入正文原样", async () => {
  const app = makeApp();
  const calls: Array<[PushTrigger, string]> = [];
  app.service.register((trigger, sessionId) => {
    calls.push([trigger, sessionId]);
    return { inject: true, text: "继续做当前阶段" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, [["turn-end", "s-root"]]);
  assert.deepEqual(app.agent.texts, ["继续做当前阶段"]);
});

test("暂停态不触发：未 advance 时回合结束不调判定回调", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.turnEnd();
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
});

test("pause 之后回合结束不再触发", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进中" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  app.service.pause();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, ["推进中"]);
});

test("子代理会话的回合结束不推进", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.service.advance();
  app.turnStart(subagentSession());
  app.turnEnd(subagentSession());
  await settle();
  assert.equal(calls, 0);
  assert.deepEqual(app.agent.texts, []);
});

test("side 会话不触发推进、不锁定根会话，也不置活跃标志", async () => {
  const app = makeApp();
  const calls: Array<[PushTrigger, string]> = [];
  app.service.register((trigger, sessionId) => {
    calls.push([trigger, sessionId]);
    return { inject: false };
  });
  app.service.advance();
  app.turnStart(sideSession());
  app.turnEnd(sideSession());
  await settle();
  assert.deepEqual(calls, [], "side 会话回合事件不触发判定");
  // side 的 turn/start 没置活跃：定时触发仍照常执行
  app.service.schedule({ intervalMs: 1000 });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(1000);
  await settle();
  assert.deepEqual(calls, [["timer", "s-root"]]);
  // side 没锁根会话：根会话回合末照常触发，不报 other-root
  app.turnEnd();
  await settle();
  assert.deepEqual(calls, [
    ["timer", "s-root"],
    ["turn-end", "s-root"],
  ]);
  assert.equal(
    app.host.warnings.filter((line) =>
      line.includes("推进状态只服务一个根会话"),
    ).length,
    0,
  );
});

test("origin: rewind 仍按普通根会话推进", async () => {
  const app = makeApp();
  const seen: string[] = [];
  app.service.register((_trigger, sessionId) => {
    seen.push(sessionId);
    return { inject: true, text: "rewind 推进" };
  });
  app.service.advance();
  const rewind = {
    id: "s-rewind",
    header: { id: "s-rewind", origin: "rewind" },
    agent: app.agent,
  };
  app.turnEnd(rewind);
  await settle();
  assert.deepEqual(seen, ["s-rewind"]);
  assert.deepEqual(app.agent.texts, ["rewind 推进"]);
});

test("活跃标志：回合开始时置位，回合结束时清位", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: false }));
  app.service.advance();
  app.turnStart();
  await settle();
  // 活跃期间定时触发被跳过（详见 timer 用例），回合结束仍照常判定
  app.turnEnd();
  await settle();
  const calls: string[] = [];
  app.service.register((trigger) => {
    calls.push(trigger);
    return { inject: false };
  });
  // 清位后定时可以再次触发
  const clock = app.clock;
  assert.ok(clock !== undefined);
  app.service.schedule({ intervalMs: 1000 });
  clock.advance(1000);
  await settle();
  assert.deepEqual(calls, ["timer"]);
});

test("取不到会话 id 时告警一次并跳过", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "不该注入" };
  });
  app.service.advance();
  app.cascade?.emit("turn/end", {}, { type: "turn/end", data: {} });
  app.cascade?.emit("turn/end", {}, { type: "turn/end", data: {} });
  await settle();
  assert.equal(calls, 0);
  const lines = app.host.warnings.filter((line) =>
    line.includes("取不到会话 id"),
  );
  assert.equal(lines.length, 1);
});

test("锁定根会话后，别的根会话事件跳过并告警一次", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进中" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  app.turnEnd({ id: "s-second-root" });
  app.turnEnd({ id: "s-second-root" });
  await settle();
  assert.equal(calls, 1);
  const lines = app.host.warnings.filter((line) =>
    line.includes("推进状态只服务一个根会话"),
  );
  assert.equal(lines.length, 1);
});

test("会话 id 也可经事件载荷带到：session.id 缺失时退回 event.sessionId", async () => {
  const app = makeApp();
  const seen: string[] = [];
  app.service.register((_trigger, sessionId) => {
    seen.push(sessionId);
    return { inject: false };
  });
  app.service.advance();
  app.cascade?.emit(
    "turn/end",
    { header: {} },
    { type: "turn/end", sessionId: "s-from-event", data: {} },
  );
  await settle();
  assert.deepEqual(seen, ["s-from-event"]);
});

test("回合末等宿主 agent 空闲后再注入：whenIdle 未完成前不 followup", async () => {
  const app = makeApp();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.agent.whenIdleGate = gate;
  app.service.register(() => ({ inject: true, text: "空闲后的推进" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(app.agent.whenIdleCalls, 1);
  assert.deepEqual(app.agent.texts, []);
  release();
  await settle();
  assert.deepEqual(app.agent.texts, ["空闲后的推进"]);
});

test("等待空闲期间暂停：本次注入跳过，后续回合末也不再注入", async () => {
  const app = makeApp();
  let release!: () => void;
  app.agent.whenIdleGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.service.register(() => ({ inject: true, text: "停住提示" }));
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(app.agent.whenIdleCalls, 1);
  app.service.pause();
  release();
  await settle();
  assert.deepEqual(app.agent.texts, []);
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, []);
});

test("定时触发不等待 whenIdle：到点即注入", async () => {
  const app = makeApp();
  let release!: () => void;
  app.agent.whenIdleGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.service.register(() => ({ inject: true, text: "定时推进" }));
  app.service.advance();
  app.service.schedule({ intervalMs: 1000 });
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(1000);
  await settle();
  assert.equal(app.agent.whenIdleCalls, 0);
  assert.deepEqual(app.agent.texts, ["定时推进"]);
  release();
});

test("whenIdle 抛错：告警一次并退回一拍宏任务仍注入", async () => {
  const app = makeApp();
  app.agent.whenIdle = (): Promise<void> =>
    Promise.reject(new Error("idle 不可用"));
  app.service.register(() => ({ inject: true, text: "回退后注入" }));
  app.service.advance();
  app.turnEnd();
  // 并行负载下回退宏任务可能晚于固定等待，轮询到注入或上限
  for (let i = 0; i < 200 && app.agent.texts.length === 0; i += 1) {
    await sleep(5);
  }
  assert.deepEqual(app.agent.texts, ["回退后注入"]);
  const lines = app.host.warnings.filter((line) =>
    line.includes("等待宿主 agent 空闲失败"),
  );
  assert.equal(lines.length, 1);
});

test("瞬时错误码分类：网络/连接类为真，配额/鉴权/未知/HTTP 4xx 为假", () => {
  for (const code of [
    "TRANSPORT",
    "TIMEOUT",
    "STREAM_CLOSED",
    "SERVER",
    "RATE_LIMIT",
    "EMPTY_RESPONSE",
    "MALFORMED_RESPONSE",
    "HTTP_408",
    "HTTP_429",
    "HTTP_500",
    "HTTP_503",
  ]) {
    assert.equal(isTransientErrorCode(code), true, code);
  }
  for (const code of [
    "AUTH",
    "QUOTA",
    "ACCOUNT_QUOTA",
    "CONTEXT_WINDOW_EXCEEDED",
    "UNKNOWN",
    "ABORTED",
    "HTTP_400",
    "HTTP_401",
    "HTTP_404",
    "TOOL_ACTIVATION_FAILED",
    "",
    undefined,
    123,
  ]) {
    assert.equal(isTransientErrorCode(code), false, String(code));
  }
});

test("网络/连接类错误仍续推：告警一次并注入推进消息", async () => {
  for (const code of [
    "TRANSPORT",
    "TIMEOUT",
    "STREAM_CLOSED",
    "SERVER",
    "RATE_LIMIT",
    "EMPTY_RESPONSE",
    "MALFORMED_RESPONSE",
    "HTTP_408",
    "HTTP_429",
    "HTTP_503",
  ]) {
    const app = makeApp();
    app.service.register(() => ({ inject: true, text: `续推:${code}` }));
    app.service.advance();
    app.turnEnd(app.session, {
      turn: 1,
      reason: { kind: "error", error: { message: "网络波动", code } },
    });
    await settle();
    assert.deepEqual(app.agent.texts, [`续推:${code}`], code);
    const lines = app.host.warnings.filter((line) =>
      line.includes("网络/连接类错误"),
    );
    assert.equal(lines.length, 1, code);
  }
});

test("max-tokens 回合续推：注入推进消息", async () => {
  const app = makeApp();
  app.service.register(() => ({ inject: true, text: "截断后继续" }));
  app.service.advance();
  app.turnEnd(app.session, { turn: 1, reason: { kind: "max-tokens" } });
  await settle();
  assert.deepEqual(app.agent.texts, ["截断后继续"]);
});

test("不续推的结束原因：aborted / blocked / 非网络 error / interrupted / forked", async () => {
  const cases: readonly { reason: unknown; warning: string }[] = [
    {
      reason: { kind: "aborted", reason: { kind: "user" } },
      warning: "回合被中断",
    },
    { reason: { kind: "blocked" }, warning: "回合以 blocked 结束" },
    {
      reason: { kind: "error", error: { message: "余额不足", code: "QUOTA" } },
      warning: "回合以错误结束",
    },
    { reason: { kind: "interrupted" }, warning: "回合结束原因为 interrupted" },
    { reason: { kind: "forked" }, warning: "回合结束原因为 forked" },
  ];
  for (const item of cases) {
    const app = makeApp();
    let calls = 0;
    app.service.register(() => {
      calls += 1;
      return { inject: true, text: "不应注入" };
    });
    app.service.advance();
    app.turnEnd(app.session, { turn: 1, reason: item.reason });
    await settle();
    const label = JSON.stringify(item.reason);
    assert.equal(calls, 0, label);
    assert.deepEqual(app.agent.texts, [], label);
    const lines = app.host.warnings.filter((line) =>
      line.includes(item.warning),
    );
    assert.equal(lines.length, 1, label);
  }
});
