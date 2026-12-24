// TUI/tests/title-bar-status.test.ts — 标题栏状态符号组的取值来源
//
// 覆盖：
//  - sandbox：`sandbox/mode` 事件（7a 已接）→ 沙箱符号字形与颜色（ro 绿 / wr 黄）；
//  - 审批策略：`approval/policy` 事件 → ask 黄 / never 绿；
//  - preset 段名：`agent-preset/selected` 事件 → 拼图符号 + 预设名；
//  - 开关态：symbol-unify / bell 取本包状态与配置（配置关 → 灰）；
//  - plan 段位：`ctx.get("cFlow").status({sessionId})` 惰读（服务未挂载 → 灰；有树 → 按阶段着色）；
//  - 任务目标靶子：「目标+心跳」口径（有树 + automatic 心跳开 → 绿 / paused 心跳停 → 黄 / 无树或读不到推进状态 → 灰）；
//  - 事件归一化器对新增两类事件的窄化（非法值丢弃）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { TITLE_ICON } from "../src/app/layout/title-bar.ts";
import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";
import { planStageOf } from "../src/app/runtime/probes.ts";
import type { FrameRow } from "../src/renderer/index.ts";
import { createTestApp } from "./helpers/appHarness.ts";

/** 标题栏首行（首帧第 0 行）某段的前景色；段不存在返回 `null`。 */
function fgOf(rows: FrameRow[], text: string): string | null {
  const segments = rows[0]?.segments ?? [];
  const found = segments.find((segment) => segment.text === text);
  if (found === undefined) return null;
  return found.style?.fg ?? null;
}

/** 标题栏首行纯文本。 */
function titleText(rows: FrameRow[]): string {
  return (rows[0]?.segments ?? []).map((segment) => segment.text).join("");
}

test("任务目标符号：靶心 + 箭（md-bullseye_arrow U+F08C9）", () => {
  assert.equal(TITLE_ICON.target, "\u{F08C9}");
});

test("sandbox/mode 事件 → 沙箱符号按等级着色（read-only 绿 / workspace-write 黄）", async () => {
  const { app, renderer, flush } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    { type: "sandbox/mode", seq: 1, time: 1, data: { mode: "read-only" } },
  );
  await flush();
  assert.equal(app.state.modeBySession["session-1"]?.sandbox, "read-only");
  const readOnly = renderer.frames.at(-1)?.rows ?? [];
  assert.equal(fgOf(readOnly, TITLE_ICON.boxClosed), "green");

  app.onSessionEvent(
    { id: "session-1" },
    {
      type: "sandbox/mode",
      seq: 2,
      time: 2,
      data: { mode: "workspace-write" },
    },
  );
  await flush();
  const writable = renderer.frames.at(-1)?.rows ?? [];
  assert.equal(fgOf(writable, TITLE_ICON.boxOpen), "yellow");
  app.dispose({ exit: false });
});

test("approval/policy 事件 → 审批策略符号（ask 黄 / never 绿）", async () => {
  const { app, renderer, flush } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    { type: "approval/policy", seq: 1, time: 1, data: { policy: "ask" } },
  );
  await flush();
  assert.equal(app.state.policyBySession["session-1"], "ask");
  assert.equal(
    fgOf(renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.policyAsk),
    "yellow",
  );

  app.onSessionEvent(
    { id: "session-1" },
    { type: "approval/policy", seq: 2, time: 2, data: { policy: "never" } },
  );
  await flush();
  assert.equal(
    fgOf(renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.policyNever),
    "green",
  );
  app.dispose({ exit: false });
});

test("agent-preset/selected 事件 → preset 段（符号 + 预设名）；空值省略该段", async () => {
  const { app, renderer, flush } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    {
      type: "agent-preset/selected",
      seq: 1,
      time: 1,
      data: { agentPreset: "fff" },
    },
  );
  await flush();
  assert.equal(app.state.presetBySession["session-1"], "fff");
  const withPreset = renderer.frames.at(-1)?.rows ?? [];
  assert.ok(titleText(withPreset).includes(TITLE_ICON.preset + " fff"));
  app.dispose({ exit: false });

  // 未选中（空值事件被归一化丢弃）→ 没有 preset 段
  const empty = createTestApp();
  empty.app.onSessionEvent(
    { id: "session-1" },
    {
      type: "agent-preset/selected",
      seq: 1,
      time: 1,
      data: { agentPreset: "" },
    },
  );
  await empty.flush();
  assert.equal(empty.app.state.presetBySession["session-1"], undefined);
  assert.ok(
    !titleText(empty.renderer.frames.at(-1)?.rows ?? []).includes(
      TITLE_ICON.preset,
    ),
  );
  empty.app.dispose({ exit: false });
});

test("开关态：symbol-unify / bell 取状态与配置（配置关 bell → 灰）", () => {
  const off = createTestApp({
    notifyEnabled: false,
    size: { cols: 120, rows: 24 },
  });
  off.app.paintNow();
  const rows = off.renderer.frames.at(-1)?.rows ?? [];
  assert.equal(fgOf(rows, TITLE_ICON.bell), "gray", "配置关 → bell 灰");
  assert.equal(
    fgOf(rows, TITLE_ICON.symbolUnify),
    "green",
    "缺省符号统一开 → 绿",
  );
  off.app.dispose({ exit: false });

  const on = createTestApp({
    notifyEnabled: true,
    size: { cols: 120, rows: 24 },
  });
  on.app.paintNow();
  assert.equal(
    fgOf(on.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.bell),
    "green",
  );
  on.app.dispose({ exit: false });
});

test("planStageOf：无树 → null（灰）；形状不符 → undefined（不改状态）；阶段名直取", () => {
  assert.equal(planStageOf(null), null);
  assert.equal(planStageOf("nope"), undefined);
  assert.equal(planStageOf({}), null, "缺 rootId 视为无树");
  assert.equal(planStageOf({ rootId: "root", tree: [] }), null);
  assert.deepEqual(
    planStageOf({
      rootId: "root",
      tree: [{ id: "root" }],
      currentNode: { stage: { name: "plan", order: 1, readonly: true } },
    }),
    { stage: "plan", readonly: true },
  );
  // 自由分解的树没有阶段名 → 按循环状态近似（running 实施 / paused 计划 / idle 待推进）
  assert.deepEqual(
    planStageOf({
      rootId: "root",
      tree: [{ id: "root" }],
      loop: { state: "running" },
    }),
    { stage: "implement", readonly: false },
  );
  assert.deepEqual(
    planStageOf({
      rootId: "root",
      tree: [{ id: "root" }],
      loop: { state: "paused" },
    }),
    { stage: "plan", readonly: false },
  );
});

test("plan 段位：服务未挂载 → plan 符号灰；cFlow 有树 → 按阶段着色", async () => {
  const bare = createTestApp({ size: { cols: 120, rows: 24 } });
  bare.app.paintNow();
  assert.equal(
    fgOf(bare.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.plan),
    "gray",
    "未挂载 cFlow → 灰",
  );
  bare.app.dispose({ exit: false });

  const withFlow = createTestApp({
    size: { cols: 120, rows: 24 },
    tickerIntervalMs: 5,
    cFlow: () => ({
      status: () =>
        Promise.resolve({
          rootId: "root",
          tree: [{ id: "root" }],
          loop: { state: "running" },
        }),
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  await withFlow.flush();
  assert.equal(withFlow.app.state.planStage?.stage, "implement");
  assert.equal(
    fgOf(withFlow.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.plan),
    "yellow",
    "实施段位 → 黄",
  );
  withFlow.app.dispose({ exit: false });
});

test("任务目标靶子符号（目标+心跳）：无树灰 / automatic（心跳开）绿 / paused（心跳停）黄", async () => {
  const mk = (
    status: (() => Promise<unknown>) | undefined,
    mode: "automatic" | "paused",
  ) =>
    createTestApp({
      size: { cols: 120, rows: 24 },
      tickerIntervalMs: 5,
      cFlow: () => (status === undefined ? {} : { status }),
      cPush: () => ({ status: () => ({ mode, heartbeatIntervalMs: 10000 }) }),
    });

  // 没有任务树（服务面抛错）→ 灰
  const none = mk(() => Promise.reject(new Error("还没有任务树")), "automatic");
  await new Promise((resolve) => setTimeout(resolve, 40));
  await none.flush();
  assert.equal(none.app.state.taskTarget, "none");
  assert.equal(
    fgOf(none.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.target),
    "gray",
    "无任务树 → 靶子灰",
  );
  none.app.dispose({ exit: false });

  // 有树 + cPush automatic（心跳开）→ 绿
  const auto = mk(
    () => Promise.resolve({ rootId: "root", currentNodeId: "root", tree: [] }),
    "automatic",
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  await auto.flush();
  assert.equal(auto.app.state.taskTarget, "automatic");
  assert.equal(
    fgOf(auto.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.target),
    "green",
    "automatic（心跳开）→ 靶子绿",
  );
  auto.app.dispose({ exit: false });

  // 有树 + cPush paused（心跳停）→ 黄
  const paused = mk(
    () => Promise.resolve({ rootId: "root", currentNodeId: "root", tree: [] }),
    "paused",
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  await paused.flush();
  assert.equal(paused.app.state.taskTarget, "paused");
  assert.equal(
    fgOf(paused.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.target),
    "yellow",
    "paused（心跳停）→ 靶子黄",
  );
  paused.app.dispose({ exit: false });

  // 有树但读不到推进状态（cPush 未挂载）→ 灰
  const noPush = createTestApp({
    size: { cols: 120, rows: 24 },
    tickerIntervalMs: 5,
    cFlow: () => ({
      status: () =>
        Promise.resolve({ rootId: "root", currentNodeId: "root", tree: [] }),
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  await noPush.flush();
  assert.equal(noPush.app.state.taskTarget, "none");
  assert.equal(
    fgOf(noPush.renderer.frames.at(-1)?.rows ?? [], TITLE_ICON.target),
    "gray",
    "读不到推进状态 → 靶子灰",
  );
  noPush.app.dispose({ exit: false });
});

test("归一化器：approval/policy 与 agent-preset/selected 的窄化（非法值丢弃）", () => {
  const normalizer = new HostEventNormalizer({
    activeSessionId: () => "session-1",
  });
  let seq = 0;
  const events = (type: string, data: Record<string, unknown>) =>
    normalizer.onSessionEvent(
      { id: "session-1" },
      { type, seq: ++seq, time: seq, data },
    );
  assert.deepEqual(events("approval/policy", { policy: "never" }), [
    {
      type: "approval-policy",
      sessionId: "session-1",
      policy: "never",
      seq: 1,
    },
  ]);
  assert.deepEqual(events("approval/policy", { policy: "sometimes" }), []);
  assert.deepEqual(events("agent-preset/selected", { agentPreset: "fff" }), [
    { type: "agent-preset", sessionId: "session-1", preset: "fff", seq: 3 },
  ]);
  assert.deepEqual(events("agent-preset/selected", { agentPreset: 42 }), []);
});
