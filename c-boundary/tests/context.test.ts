import assert from "node:assert/strict";
import test from "node:test";

import {
  agentKeyOf,
  CallStore,
  contextOf,
  sessionKeyOf,
  SUMMARY_MAX_CHARS,
  summarizeCall,
} from "../src/context.ts";

/** 假时钟: 手动推进。 */
function clock(start = 1_000): {
  now: () => number;
  tick: (ms: number) => void;
} {
  let current = start;
  return {
    now: () => current,
    tick: (ms: number) => {
      current += ms;
    },
  };
}

/** 假会话（只有 id, 够建表键）。 */
function session(id: string): { id: string } {
  return { id };
}

/** 假 agent（宿主 `agent.session.id` 结构面）。 */
function agent(sessionId: string): { session: { id: string } } {
  return { session: { id: sessionId } };
}

test("摘要: 工具名加原始参数首行, 最多 120 字符", () => {
  assert.equal(summarizeCall("bash", "ls -la\nrm -rf /"), "bash ls -la");
  assert.equal(summarizeCall("read", { path: "a.md" }), 'read {"path":"a.md"}');
  assert.equal(summarizeCall("bash", undefined), "bash");
  const long = summarizeCall("write", { path: "x".repeat(400) });
  assert.equal(long.length, SUMMARY_MAX_CHARS);
  assert.ok(long.endsWith("…"));
  assert.ok(long.startsWith("write "));
});

test("时间为收到 tool/call 的时刻, 摘要与参数按事件收敛", () => {
  const time = clock();
  const store = new CallStore({ now: time.now });
  const record = store.absorbToolCall(session("s1"), {
    callId: "c1",
    name: "bash",
    arguments: "echo hi\nsecond line",
  });
  assert.ok(record);
  assert.equal(record.time, 1_000);
  assert.equal(record.summary, "bash echo hi");
  assert.equal(record.state, "pending");
  // 时间推进后的同 callId 重复观测不刷新 time（仍以首次 tool/call 为准）
  time.tick(500);
  const again = store.absorbToolCall(session("s1"), {
    callId: "c1",
    name: "bash",
    arguments: "echo hi",
  });
  assert.equal(again?.time, 1_000);
  assert.equal(store.allRecords().length, 1);
});

test("回合 / step 从步事件跟踪, 计入 tool/call 记录", () => {
  const store = new CallStore();
  const s1 = session("s1");
  store.noteStep(s1, { turn: 3, step: 2 });
  const record = store.absorbToolCall(s1, {
    callId: "c1",
    name: "read",
    arguments: { path: "a.md" },
  });
  assert.ok(record);
  assert.equal(record.turn, 3);
  assert.equal(record.step, 2);
  // turn/start 把 step 清空, 只留回合
  store.noteTurn(s1, { turn: 4 });
  const next = store.absorbToolCall(s1, { callId: "c2", name: "grep" });
  assert.ok(next);
  assert.equal(next.turn, 4);
  assert.equal(next.step, undefined);
});

test("上下文投影: 字段齐全且带会话句柄引用, 不复制历史", () => {
  const store = new CallStore();
  const s1 = { id: "s1", deriveMessages: () => [] };
  store.noteStep(s1, { turn: 1, step: 1 });
  const record = store.recordFor({
    callId: "c1",
    toolName: "bash",
    arguments: "ls",
    agent: { session: s1 },
  });
  store.markAwaiting(record, { id: "ap1", reason: "写操作" });
  const context = contextOf(record, "approval");
  assert.equal(context.stage, "approval");
  assert.equal(context.callId, "c1");
  assert.equal(context.toolName, "bash");
  assert.equal(context.arguments, "ls");
  assert.equal(context.turn, 1);
  assert.equal(context.step, 1);
  assert.equal(context.sessionId, "s1");
  assert.equal(context.session, s1);
  assert.equal(context.agent, "s:s1");
  assert.deepEqual(context.approval, { id: "ap1", reason: "写操作" });
  // 执行后附加执行结果
  store.attachResult(record, { value: { exitCode: 0 }, error: undefined });
  const after = contextOf(record, "post-execute");
  assert.deepEqual(after.result, { value: { exitCode: 0 }, error: undefined });
});

test("TTL 自最后访问起算, 访问即续期", () => {
  const time = clock();
  const store = new CallStore({ now: time.now, idleTtlMs: 1_000 });
  const s1 = session("s1");
  store.absorbToolCall(s1, { callId: "old", name: "bash" });
  time.tick(900);
  // 访问一次续期
  const refreshed = store.absorbToolCall(s1, { callId: "old", name: "bash" });
  assert.ok(refreshed);
  time.tick(900);
  store.absorbToolCall(s1, { callId: "fresh", name: "read" });
  assert.deepEqual(
    store.allRecords().map((record) => record.callId),
    ["old", "fresh"],
  );
  // 再闲置超过 TTL: old 应被淘汰
  time.tick(1_100);
  store.absorbToolCall(s1, { callId: "newer", name: "grep" });
  assert.deepEqual(
    store.allRecords().map((record) => record.callId),
    ["newer"],
  );
});

test("会话内上限按 LRU 淘汰, 待审批条目固定不清理", () => {
  const time = clock();
  const store = new CallStore({ now: time.now, maxCallsPerSession: 3 });
  const s1 = session("s1");
  const pending = store.absorbToolCall(s1, { callId: "keep", name: "bash" });
  assert.ok(pending);
  store.markAwaiting(pending, { callId: "keep", reason: "待审批" });
  for (const callId of ["c1", "c2", "c3"]) {
    time.tick(10);
    store.absorbToolCall(s1, { callId, name: "read" });
  }
  const ids = store.allRecords().map((record) => record.callId);
  // 待审批的 keep 留下, 最旧的一条普通记录让位
  assert.equal(ids.length, 3);
  assert.ok(ids.includes("keep"));
  assert.ok(ids.includes("c3"));
  // TTL 同样跳过待审批条目
  time.tick(10 * 60 * 1000 + 1);
  store.absorbToolCall(s1, { callId: "c4", name: "grep" });
  assert.ok(store.allRecords().some((record) => record.callId === "keep"));
});

test("审批裁定: 一次性放行回到未完成, 拒绝即丢弃", () => {
  const store = new CallStore();
  const allowed = store.recordFor({
    callId: "c1",
    toolName: "bash",
    agent: agent("s1"),
  });
  store.markAwaiting(allowed, { callId: "c1" });
  store.settleApproval(allowed, "allowed-once");
  assert.equal(allowed.state, "pending");
  assert.equal(store.allRecords().length, 1);
  const rejected = store.recordFor({
    callId: "c2",
    toolName: "bash",
    agent: agent("s1"),
  });
  store.markAwaiting(rejected, { callId: "c2" });
  store.settleApproval(rejected, "rejected");
  assert.deepEqual(
    store.allRecords().map((record) => record.callId),
    ["c1"],
  );
});

test("callId 缺失时按 agent 与工具名唯一匹配回退", () => {
  const store = new CallStore();
  const s1 = session("s1");
  store.absorbToolCall(s1, { callId: "c1", name: "bash", arguments: "ls" });
  store.absorbToolCall(s1, {
    callId: "c2",
    name: "read",
    arguments: { path: "a.md" },
  });
  const record = store.recordFor({
    toolName: "bash",
    agent: agent("s1"),
    fallbackByAgent: true,
  });
  assert.equal(record.callId, "c1");
  assert.equal(record.arguments, "ls");
});

test("callId 缺失且多候选: 不猜, 只带审批请求字段并告警一次", () => {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const store = new CallStore({
    warnOnce: (key, message) => {
      if (seen.has(key)) return;
      seen.add(key);
      warnings.push(message);
    },
  });
  const s1 = session("s1");
  store.absorbToolCall(s1, { callId: "c1", name: "bash", arguments: "ls" });
  store.absorbToolCall(s1, {
    callId: "c2",
    name: "bash",
    arguments: "rm -rf /",
  });
  const first = store.recordFor({
    toolName: "bash",
    agent: agent("s1"),
    fallbackByAgent: true,
  });
  assert.equal(first.callId, undefined);
  assert.equal(first.arguments, undefined);
  assert.equal(warnings.length, 1);
  // 第二条候选不再告警（只报一次由 warnOnce 保证）
  store.recordFor({
    toolName: "bash",
    agent: agent("s1"),
    fallbackByAgent: true,
  });
  assert.equal(warnings.length, 1);
});

test("callId 缺失且零候选: 不告警, 按描述新建记录", () => {
  const warnings: string[] = [];
  const store = new CallStore({
    warnOnce: (_key, message) => warnings.push(message),
  });
  const record = store.recordFor({
    toolName: "bash",
    agent: agent("s1"),
    fallbackByAgent: true,
  });
  assert.equal(record.callId, undefined);
  assert.equal(warnings.length, 0);
});

test("会话键与 agent 键口径一致（同 id 归一到同一键）", () => {
  const s1 = session("s1");
  assert.equal(sessionKeyOf(s1), "s:s1");
  assert.equal(agentKeyOf(agent("s1")), "s:s1");
  // 没有 id 的会话用对象身份, 同一对象稳定
  const anonymous = {};
  assert.equal(sessionKeyOf(anonymous), sessionKeyOf(anonymous));
  assert.equal(agentKeyOf({ session: anonymous }), sessionKeyOf(anonymous));
  assert.equal(agentKeyOf(undefined), undefined);
});

test("clear 清空会话表与 callId 索引", () => {
  const store = new CallStore();
  store.absorbToolCall(session("s1"), { callId: "c1", name: "bash" });
  assert.equal(store.allRecords().length, 1);
  store.clear();
  assert.equal(store.allRecords().length, 0);
  const record = store.recordFor({ callId: "c1", toolName: "bash" });
  assert.equal(record.state, "pending");
});
