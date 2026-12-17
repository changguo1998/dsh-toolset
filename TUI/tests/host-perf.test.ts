// TUI/tests/host-perf.test.ts — 状态行性能读数（TTFB / 解码速率）采集与接线
//
// 覆盖：旧代 B1（首块即投、1s 节流、工具内容计入窗口速率、收尾归零）与 B2（1s 窗口采样，
// 非累计平均）；非流式收尾归零；工具调用先于流帧；block-start / tool-call-delta / tool/result
// 计数；裸流帧与晚到 step/start；会话切换清空；`perfReadingOf` 纯函数边界；App 接线到状态行。

import { test } from "node:test";
import assert from "node:assert/strict";
import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";
import { LIVE_PERF_MIN_MS, perfReadingOf } from "../src/app/adapter/perf.ts";
import type { DshEvent } from "../src/app/adapter/types/events.ts";
import { renderStatusLine } from "../src/app/layout.ts";
import { createTestApp } from "./helpers/appHarness.ts";

const SESSION = { id: "s1" };

type PerfEvent = Extract<DshEvent, { type: "performance" }>;

function make(active: string | null = "s1"): HostEventNormalizer {
  return new HostEventNormalizer({ activeSessionId: () => active });
}

function send(
  normalizer: HostEventNormalizer,
  type: string,
  data: unknown,
  seq: number,
  time: number,
): readonly DshEvent[] {
  // 本文件只关注性能读数；事件号由 host-events.test.ts 覆盖，这里剥离以免逐条断言重复
  return normalizer
    .onSessionEvent(SESSION, { type, seq, time, data })
    .map((event) => {
      const { seq: _seq, ...rest } = event;
      return rest as DshEvent;
    });
}

function frame(
  normalizer: HostEventNormalizer,
  frameData: Record<string, unknown>,
  time?: number,
): readonly DshEvent[] {
  return normalizer.onAssistantFrame({
    agent: { session: SESSION },
    frame: { ...frameData, ...(time === undefined ? {} : { time }) },
  });
}

/** 从事件数组提取 performance 事件。 */
function perfOf(events: readonly DshEvent[]): PerfEvent[] {
  return events.filter((e): e is PerfEvent => e.type === "performance");
}

/** 收集事件里的 performance 事件（多步断言用）。 */
function collector(): {
  add: (events: readonly DshEvent[]) => readonly DshEvent[];
  list: PerfEvent[];
} {
  const list: PerfEvent[] = [];
  return {
    add(events) {
      list.push(...perfOf(events));
      return events;
    },
    list,
  };
}

test("B1: 首块到达即投 TTFB，1s 节流，思考与工具内容计入窗口速率，收尾归零", () => {
  const n = make();
  const start = 1_000_000;
  const perfs = collector();
  perfs.add(send(n, "step/start", { turn: 1, step: 1 }, 1, start));
  frame(n, { type: "start", attemptId: "a1", turn: 1, step: 1 });
  // 思考块 40 宽字符 ≈ 40 token；首块 = start+100 → TTFB 100ms；首投无上一采样 → 速率 0
  const first = perfs.add(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a1",
        chunk: { type: "reasoning-delta", index: 0, text: "思".repeat(40) },
      },
      start + 100,
    ),
  );
  assert.deepEqual(first, [
    {
      type: "performance",
      sessionId: "s1",
      turn: 1,
      step: 1,
      ttfbMs: 100,
      avgTokensPerSec: 0,
      streamed: true,
    },
    { type: "thinking", sessionId: "s1", text: "思".repeat(40) },
  ]);
  // 工具调用参数（start+400）：计入估算 token，但仍在 1s 节流窗口内 → 不新投
  const toolCall = perfs.add(
    send(
      n,
      "tool/call",
      {
        callId: "c1",
        name: "bash",
        arguments: JSON.stringify({ command: "x".repeat(100) }),
      },
      2,
      start + 400,
    ),
  );
  assert.equal(toolCall.length, 1, "窗口内只出 tool-call，不额外投性能");
  assert.equal(toolCall[0]?.type, "tool-call");
  // 距上一投 ≥1s（start+1200，追加 20 宽字符）：投第二次，速率为 Δtoken/Δt
  const secondEvents = perfs.add(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a1",
        chunk: { type: "text-delta", index: 0, text: "答".repeat(20) },
      },
      start + 1200,
    ),
  );
  assert.equal(secondEvents[0]?.type, "performance", "性能事件先于正文增量");
  assert.equal(secondEvents[1]?.type, "stream");
  const second = perfs.list.at(-1);
  assert.equal(second?.ttfbMs, 100, "TTFB 固定为首块 − step 起点");
  assert.ok(
    (second?.avgTokensPerSec ?? 0) > 40,
    `工具参数应计入窗口速率（实际: ${second?.avgTokensPerSec}）`,
  );
  // 该步收尾 → 两个数字归零
  const settled = perfs.add(
    send(
      n,
      "assistant/message",
      {
        turn: 1,
        step: 1,
        message: { content: [{ type: "text", text: "答".repeat(20) }] },
      },
      3,
      start + 1500,
    ),
  );
  assert.deepEqual(settled, [
    {
      type: "performance",
      sessionId: "s1",
      turn: 1,
      step: 1,
      ttfbMs: 0,
      avgTokensPerSec: 0,
      streamed: true,
    },
    { type: "finalize", sessionId: "s1", turn: 1, step: 1 },
  ]);
  assert.equal(perfs.list.length, 3, "首投 + 跨秒第二投 + 收尾归零");
});

test("B2: 速率按 1s 窗口采样，而非首块以来累计平均", () => {
  const n = make();
  const start = 2_000_000;
  const perfs = collector();
  const chunkAt = (text: string, time: number): readonly DshEvent[] =>
    perfs.add(
      frame(
        n,
        {
          type: "chunk",
          attemptId: "a2",
          chunk: { type: "text-delta", index: 0, text },
        },
        time,
      ),
    );
  send(n, "step/start", { turn: 1, step: 1 }, 1, start);
  frame(n, { type: "start", attemptId: "a2", turn: 1, step: 1 });
  // t0+100：10 token → 首投（速率 0）；t0+1300：再 10 token → 第二投 rate≈8.3
  chunkAt("思".repeat(10), start + 100);
  chunkAt("思".repeat(10), start + 1300);
  assert.equal(perfs.list.length, 2, "跨秒投递");
  assert.ok(
    Math.abs((perfs.list.at(-1)?.avgTokensPerSec ?? 0) - 1000 / 120) < 1,
    `第二投窗口速率应约 8.3（实际: ${perfs.list.at(-1)?.avgTokensPerSec}）`,
  );
  // t0+1500：仍处窗口内 → 不再投
  const inWindow = chunkAt("思".repeat(10), start + 1500);
  assert.deepEqual(perfOf(inWindow), [], "1s 窗口内不新投性能读数");
  assert.equal(perfs.list.length, 2, "窗口内不新投");
  // t0+2400：再 50 token → 第三投；窗口速率 = (80−20)/1.1 ≈ 54.5，累计平均 ≈ 34.8
  chunkAt("思".repeat(50), start + 2400);
  assert.equal(perfs.list.length, 3, "窗口末再投");
  const rate = perfs.list.at(-1)?.avgTokensPerSec ?? 0;
  assert.ok(
    rate > 45 && rate < 65,
    `速率应为 1s 窗口值（实际: ${rate}, 累计平均约 35）`,
  );
  // 收尾归零
  const settled = perfs.add(
    send(
      n,
      "assistant/message",
      {
        turn: 1,
        step: 1,
        message: { content: [{ type: "text", text: "思".repeat(80) }] },
      },
      2,
      start + 2600,
    ),
  );
  assert.deepEqual(
    [perfOf(settled)[0]?.ttfbMs, perfOf(settled)[0]?.avgTokensPerSec],
    [0, 0],
    "收尾应归零",
  );
});

test("非流式步骤：step/start 后无流帧，assistant/message 收尾仍投零值", () => {
  const n = make();
  send(n, "step/start", { turn: 2, step: 1 }, 1, 5_000_000);
  const settled = send(
    n,
    "assistant/message",
    {
      turn: 2,
      step: 1,
      message: { content: [{ type: "text", text: "非流式" }] },
    },
    2,
    5_000_900,
  );
  assert.deepEqual(perfOf(settled), [
    {
      type: "performance",
      sessionId: "s1",
      turn: 2,
      step: 1,
      ttfbMs: 0,
      avgTokensPerSec: 0,
      streamed: true,
    },
  ]);
  assert.equal(settled[0]?.type, "performance", "归零读数先于正文补发");
  assert.deepEqual(settled[1], {
    type: "stream",
    sessionId: "s1",
    text: "非流式",
  });
});

test("工具调用参数可作首块：tool/call 先于流帧到达时以它起算 TTFB", () => {
  const n = make();
  const start = 8_000_000;
  send(n, "step/start", { turn: 1, step: 1 }, 1, start);
  const events = send(
    n,
    "tool/call",
    { callId: "c1", name: "read", arguments: '{"path":"/tmp/a.ts"}' },
    2,
    start + 300,
  );
  assert.deepEqual(events[0], {
    type: "performance",
    sessionId: "s1",
    turn: 1,
    step: 1,
    ttfbMs: 300,
    avgTokensPerSec: 0,
    streamed: true,
  });
  assert.equal(events[1]?.type, "tool-call");
});

test("block-start 算首块；tool-call-delta 与 tool/result 详情计入窗口速率", () => {
  const n = make();
  const start = 7_000_000;
  const perfs = collector();
  send(n, "step/start", { turn: 4, step: 1 }, 1, start);
  frame(n, { type: "start", attemptId: "a4", turn: 4, step: 1 });
  // block-start（start+200）：无文本但属输出首块，TTFB = 200、速率 0
  const blockStart = perfs.add(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a4",
        chunk: { type: "block-start", index: 0, blockType: "text" },
      },
      start + 200,
    ),
  );
  assert.deepEqual(blockStart, [
    {
      type: "performance",
      sessionId: "s1",
      turn: 4,
      step: 1,
      ttfbMs: 200,
      avgTokensPerSec: 0,
      streamed: true,
    },
  ]);
  // tool-call-delta（start+300，窗口内）：只在后台累计估算 token，不投递事件
  assert.deepEqual(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a4",
        chunk: {
          type: "tool-call-delta",
          index: 1,
          argumentsDelta: '{"path":"/a"}',
        },
      },
      start + 300,
    ),
    [],
    "窗口内参数增量只累计不投",
  );
  // tool/result（start+1300）：详情补计估算 token 并跨过 1s 窗口 → 投第二次
  const resultEvents = perfs.add(
    send(
      n,
      "tool/result",
      {
        message: {
          content: [{ type: "text", text: "结果文本\n第二行" }],
        },
      },
      2,
      start + 1300,
    ),
  );
  const second = perfOf(resultEvents)[0];
  assert.equal(second?.ttfbMs, 200, "TTFB 不被后续内容改写");
  assert.ok(
    (second?.avgTokensPerSec ?? 0) > 6 && (second?.avgTokensPerSec ?? 0) < 7.5,
    `窗口速率应约 6.6（实际: ${second?.avgTokensPerSec}）`,
  );
  assert.equal(
    resultEvents.at(-1)?.type,
    "tool-result",
    "性能事件先于工具结果",
  );
  // 收尾归零
  const settled = perfs.add(
    send(n, "assistant/message", { turn: 4, step: 1 }, 3, start + 1500),
  );
  assert.deepEqual(
    [perfOf(settled)[0]?.ttfbMs, perfOf(settled)[0]?.avgTokensPerSec],
    [0, 0],
  );
});

test("无 step/start 的裸流帧投 ttfb 0；晚到 step/start 后沿用已记首块时刻", () => {
  const n = make();
  frame(n, { type: "start", attemptId: "a3", turn: 3, step: 2 });
  const first = frame(
    n,
    {
      type: "chunk",
      attemptId: "a3",
      chunk: { type: "text-delta", index: 0, text: "裸" },
    },
    6_000_100,
  );
  assert.equal(perfOf(first)[0]?.ttfbMs, 0, "起点未知时 TTFB 记 0");
  assert.equal(first[0]?.type, "performance");
  assert.equal(first[1]?.type, "stream");
  // 晚到 step/start（信封时间更早）：起点补齐，首块时刻仍取先前记录的 6_000_100
  send(n, "step/start", { turn: 3, step: 2 }, 1, 6_000_000);
  const second = frame(
    n,
    {
      type: "chunk",
      attemptId: "a3",
      chunk: { type: "text-delta", index: 0, text: "后" },
    },
    6_001_200,
  );
  const perf = perfOf(second)[0];
  assert.equal(perf?.ttfbMs, 100, "TTFB = 首块 − 晚到起点");
  assert.ok(
    (perf?.avgTokensPerSec ?? 0) > 0,
    `1s 窗口内新增 1 token 应有速率（实际: ${perf?.avgTokensPerSec}）`,
  );
  const settled = send(
    n,
    "assistant/message",
    {
      turn: 3,
      step: 2,
      message: { content: [{ type: "text", text: "裸后" }] },
    },
    2,
    6_001_500,
  );
  assert.deepEqual(
    [perfOf(settled)[0]?.ttfbMs, perfOf(settled)[0]?.avgTokensPerSec],
    [0, 0],
  );
});

test("会话切换清空采集状态；非活跃会话流帧不采集", () => {
  const n = make("s1");
  send(n, "step/start", { turn: 1, step: 1 }, 1, 1000);
  frame(n, { type: "start", attemptId: "a1", turn: 1, step: 1 });
  const live = frame(
    n,
    {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: "在" },
    },
    1100,
  );
  assert.equal(perfOf(live).length, 1);
  // 非活跃会话（s2）的帧被丢弃
  assert.deepEqual(
    n.onAssistantFrame({
      agent: { session: { id: "s2" } },
      frame: { type: "start", attemptId: "b1", turn: 1, step: 1 },
    }),
    [],
  );
  assert.deepEqual(
    n.onAssistantFrame({
      agent: { session: { id: "s2" } },
      frame: {
        type: "chunk",
        attemptId: "b1",
        time: 1200,
        chunk: { type: "text-delta", index: 0, text: "别" },
      },
    }),
    [],
  );
  // 切会话：旧会话的采集条目清空，收尾不再投零值（settle 仍定型该 step）
  n.setActiveSession();
  assert.deepEqual(
    send(n, "assistant/message", { turn: 1, step: 1 }, 2, 1300),
    [{ type: "finalize", sessionId: "s1", turn: 1, step: 1 }],
  );
  // 新会话重新开始采集，互不串读数
  send(n, "step/start", { turn: 1, step: 1 }, 3, 2000);
  frame(n, { type: "start", attemptId: "a2", turn: 1, step: 1 });
  const next = frame(
    n,
    {
      type: "chunk",
      attemptId: "a2",
      chunk: { type: "text-delta", index: 0, text: "新" },
    },
    2300,
  );
  assert.equal(perfOf(next)[0]?.ttfbMs, 300, "新步从新起点重新计 TTFB");
});

test("perfReadingOf：无首块不读数；TTFB 钳 0；零/负时间间隔速率记 0", () => {
  assert.equal(perfReadingOf({}, 100), undefined);
  assert.equal(perfReadingOf({ start: 100 }, 200), undefined);
  assert.deepEqual(perfReadingOf({ start: 100, firstChunkTime: 200 }, 500), {
    ttfbMs: 100,
    avgTokensPerSec: 0,
  });
  // 首块早于起点（时钟异常）→ 钳 0；起点缺失 → 0
  assert.equal(
    perfReadingOf({ start: 300, firstChunkTime: 100 }, 500)?.ttfbMs,
    0,
  );
  assert.equal(perfReadingOf({ firstChunkTime: 100 }, 500)?.ttfbMs, 0);
  // 正常 1s 窗口：Δtoken ÷ Δ时间 × 1000
  assert.equal(
    perfReadingOf(
      {
        firstChunkTime: 100,
        estTokens: 80,
        lastSampleAt: 1300,
        lastSampleTokens: 20,
      },
      2400,
    )?.avgTokensPerSec,
    (60 / 1100) * 1000,
  );
  // 同一时刻重复采样（dt=0）不产生 Infinity；时间倒退钳 0；est=0 速率 0
  assert.equal(
    perfReadingOf(
      {
        firstChunkTime: 100,
        estTokens: 10,
        lastSampleAt: 1300,
        lastSampleTokens: 0,
      },
      1300,
    )?.avgTokensPerSec,
    0,
  );
  assert.equal(
    perfReadingOf(
      {
        firstChunkTime: 100,
        estTokens: 10,
        lastSampleAt: 1500,
        lastSampleTokens: 0,
      },
      1400,
    )?.avgTokensPerSec,
    0,
  );
  assert.equal(
    perfReadingOf(
      {
        firstChunkTime: 100,
        estTokens: 0,
        lastSampleAt: 1300,
        lastSampleTokens: 0,
      },
      2400,
    )?.avgTokensPerSec,
    0,
  );
  assert.equal(LIVE_PERF_MIN_MS, 1000);
});

test("App 接线：宿主 step/start 与流帧使状态行显示 TTFB 与速率，收尾归零", () => {
  const { app } = createTestApp();
  const session = { id: "session-1" };
  app.onSessionEvent(session, {
    type: "step/start",
    seq: 1,
    time: 1000,
    data: { turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session },
    frame: {
      type: "chunk",
      attemptId: "a1",
      time: 1250,
      chunk: { type: "text-delta", index: 0, text: "你好" },
    },
  });
  assert.deepEqual(app.state.performance, {
    ttfbMs: 250,
    avgTokensPerSec: 0,
    streamed: true,
  });
  const statusLine = (): string =>
    renderStatusLine(
      app.state.systemStatus,
      120,
      app.state.usage,
      undefined,
      undefined,
      app.state.performance,
    )
      .map((row) => row.segments.map((segment) => segment.text).join(""))
      .join("\n");
  assert.ok(
    statusLine().includes(" 250 ms 0 t/s"),
    `状态行应显示实时读数（实际: ${statusLine()}）`,
  );
  app.onSessionEvent(session, {
    type: "assistant/message",
    seq: 2,
    time: 1500,
    data: {
      turn: 1,
      step: 1,
      message: { content: [{ type: "text", text: "你好" }] },
    },
  });
  assert.deepEqual(app.state.performance, {
    ttfbMs: 0,
    avgTokensPerSec: 0,
    streamed: true,
  });
  assert.ok(
    statusLine().includes("   0 ms 0 t/s"),
    `该步收尾应归零（实际: ${statusLine()}）`,
  );
  app.dispose({ exit: false });
});

test("usage / finish 控制块不算首块，不投递性能读数", () => {
  const n = make();
  send(n, "step/start", { turn: 5, step: 1 }, 1, 1000);
  frame(n, { type: "start", attemptId: "a5", turn: 5, step: 1 });
  assert.deepEqual(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a5",
        chunk: { type: "usage", usage: {} },
      },
      1100,
    ),
    [],
  );
  assert.deepEqual(
    frame(
      n,
      {
        type: "chunk",
        attemptId: "a5",
        chunk: { type: "finish", reason: "stop" },
      },
      1150,
    ),
    [],
  );
  const events = frame(
    n,
    {
      type: "chunk",
      attemptId: "a5",
      chunk: { type: "text-delta", index: 0, text: "正" },
    },
    1200,
  );
  assert.deepEqual(perfOf(events)[0], {
    type: "performance",
    sessionId: "s1",
    turn: 5,
    step: 1,
    ttfbMs: 200,
    avgTokensPerSec: 0,
    streamed: true,
  });
});

test("多步独立起算：上一步归零不污染下一步的 TTFB 与采样", () => {
  const n = make();
  send(n, "step/start", { turn: 1, step: 1 }, 1, 1000);
  frame(n, { type: "start", attemptId: "a1", turn: 1, step: 1 });
  const first = frame(
    n,
    {
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", index: 0, text: "一" },
    },
    1100,
  );
  assert.equal(perfOf(first)[0]?.ttfbMs, 100);
  const zeroed = send(
    n,
    "assistant/message",
    {
      turn: 1,
      step: 1,
      message: { content: [{ type: "text", text: "一" }] },
    },
    2,
    1200,
  );
  assert.deepEqual(
    [perfOf(zeroed)[0]?.ttfbMs, perfOf(zeroed)[0]?.avgTokensPerSec],
    [0, 0],
  );
  // 第二步：新起点 5000、首块 5400 → TTFB 400；首投无上一步采样 → 速率 0
  send(n, "step/start", { turn: 1, step: 2 }, 3, 5000);
  frame(n, { type: "start", attemptId: "a2", turn: 1, step: 2 });
  const second = frame(
    n,
    {
      type: "chunk",
      attemptId: "a2",
      chunk: { type: "text-delta", index: 0, text: "二" },
    },
    5400,
  );
  assert.equal(perfOf(second)[0]?.ttfbMs, 400, "第二步从新起点计 TTFB");
  assert.equal(perfOf(second)[0]?.avgTokensPerSec, 0, "第二步首投无上一步采样");
});

test("无 step/start 时 tool/call 与 assistant/message 不凭空建采集条目", () => {
  const n = make();
  const call = send(
    n,
    "tool/call",
    { name: "bash", arguments: '{"command":"ls"}' },
    1,
    100,
  );
  assert.deepEqual(
    call.map((e) => e.type),
    ["tool-call"],
  );
  const settled = send(
    n,
    "assistant/message",
    {
      turn: 1,
      step: 1,
      message: { content: [{ type: "text", text: "完" }] },
    },
    2,
    200,
  );
  assert.deepEqual(
    settled.map((e) => e.type),
    ["stream", "finalize"],
  );
});

test("缺省 turn/step 的收尾按当前作用域归零", () => {
  const n = make();
  send(n, "step/start", { turn: 2, step: 3 }, 1, 9000);
  frame(n, { type: "start", attemptId: "a6", turn: 2, step: 3 });
  frame(
    n,
    {
      type: "chunk",
      attemptId: "a6",
      chunk: { type: "text-delta", index: 0, text: "归" },
    },
    9100,
  );
  // assistant/message 缺 turn/step：回落当前作用域（#scope 由 step/start 与 attempt start 推进）
  const settled = send(
    n,
    "assistant/message",
    { message: { content: [{ type: "text", text: "归" }] } },
    2,
    9200,
  );
  assert.deepEqual(perfOf(settled), [
    {
      type: "performance",
      sessionId: "s1",
      turn: 2,
      step: 3,
      ttfbMs: 0,
      avgTokensPerSec: 0,
      streamed: true,
    },
  ]);
});

test("事件/帧时间非法（0 / NaN / Infinity）时回落当前时刻，读数不含 NaN", () => {
  const n = make();
  // step/start time=0、流帧 time=NaN → 起点与首块都回落当前时刻
  send(n, "step/start", { turn: 7, step: 1 }, 1, 0);
  frame(n, { type: "start", attemptId: "a7", turn: 7, step: 1 });
  const events = frame(
    n,
    {
      type: "chunk",
      attemptId: "a7",
      chunk: { type: "text-delta", index: 0, text: "险" },
    },
    Number.NaN,
  );
  const perf = perfOf(events)[0];
  assert.ok(perf !== undefined);
  const ttfb = perf.ttfbMs ?? Number.NaN;
  assert.ok(
    Number.isFinite(ttfb) && ttfb >= 0,
    `ttfbMs 应为有限非负数（实际: ${ttfb}）`,
  );
  assert.ok(
    Number.isFinite(perf.avgTokensPerSec),
    `速率应为有限数（实际: ${perf.avgTokensPerSec}）`,
  );
  // 起点 time=NaN 回落当前时刻（晚于流帧的 1000）→ TTFB 钳 0
  send(n, "step/start", { turn: 7, step: 2 }, 2, Number.NaN);
  frame(n, { type: "start", attemptId: "a8", turn: 7, step: 2 });
  const later = frame(
    n,
    {
      type: "chunk",
      attemptId: "a8",
      chunk: { type: "text-delta", index: 0, text: "险" },
    },
    1000,
  );
  assert.equal(perfOf(later)[0]?.ttfbMs, 0);
  // tool/call 的非法信封时间也不产生 NaN
  const tool = send(
    n,
    "tool/call",
    { name: "bash", arguments: '{"command":"x"}' },
    3,
    Infinity,
  );
  const toolPerf = perfOf(tool)[0];
  assert.ok(
    toolPerf === undefined ||
      (Number.isFinite(toolPerf.ttfbMs) &&
        Number.isFinite(toolPerf.avgTokensPerSec)),
    "工具内容读数不得出现 NaN / Infinity",
  );
});

test("App：会话切换清空最近读数，状态行回落到零值占位", async () => {
  const { app, flush } = createTestApp();
  const session = { id: "session-1" };
  app.onSessionEvent(session, {
    type: "step/start",
    seq: 1,
    time: 1000,
    data: { turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session },
    frame: { type: "start", attemptId: "a1", turn: 1, step: 1 },
  });
  app.onAssistantFrame({
    agent: { session },
    frame: {
      type: "chunk",
      attemptId: "a1",
      time: 1250,
      chunk: { type: "text-delta", index: 0, text: "你" },
    },
  });
  assert.equal(app.state.performance?.ttfbMs, 250);
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await flush();
  assert.equal(app.state.performance, undefined);
  const text = renderStatusLine(
    app.state.systemStatus,
    120,
    app.state.usage,
    undefined,
    undefined,
    app.state.performance,
  )
    .map((row) => row.segments.map((segment) => segment.text).join(""))
    .join("\n");
  assert.ok(
    text.includes("   0 ms 0 t/s"),
    `切会话后应回落零值占位（实际: ${text}）`,
  );
  app.dispose({ exit: false });
});
