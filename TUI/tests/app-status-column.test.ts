// TUI/tests/app-status-column.test.ts — 状态列九块的数据接线与折叠 / 键位
//
// 覆盖：
//  - 能接数据的块（Goal / Todo / Jobs / Agents / Task）按数据面上屏，缺面的块
//    （Pin / Daemon / Group）整块省略（不出现空占位）；Todo 与 Task 两块都吃 c-flow 快照；
//  - 四级折叠取值：L0 全出 / L1 隐藏已完成 / L2 仅进行中 / L3 每条压 1 行；
//  - `Ctrl+S` 两态：未聚焦 → 聚焦；已聚焦 → 收起且状态列宽归 0、焦点回会话区；
//  - 刷新节拍：单飞（上一次未回不叠加）、值变化才落状态。

import { test } from "node:test";
import assert from "node:assert/strict";

import { goalActivationEvent } from "../src/app/adapter/host-events.ts";
import { agentRowsOf, aliasMapOf } from "../src/app/adapter/host-subagents.ts";
import { readJobs } from "../src/app/adapter/host-jobs.ts";
import { frameGeometry } from "../src/app/layout/geometry.ts";
import { handleKey } from "../src/app/runtime/keys.ts";
import {
  createStatusColumnProbe,
  siblingsExtrasOf,
  taskExtrasOf,
} from "../src/app/runtime/status-column.ts";
import { renderStatusColumn } from "../src/app/layout/title-bar.ts";
import { initialState, reduceState } from "../src/app/state.ts";
import type { StateAction } from "../src/app/state.ts";
import type { KeyEvent } from "../src/renderer/index.ts";
import { createTestApp } from "./helpers/appHarness.ts";

const SIZE = { cols: 120, rows: 24 };

/** 帧文本（逐行拼接段文本）。 */
function frameTexts(app: ReturnType<typeof createTestApp>): string[] {
  return app.renderer.frameTexts();
}

/** 测试用任务树快照（c-flow 的 `status()` 形状子集）。 */
const FLOW = {
  rootId: "root",
  currentNodeId: "root/a1",
  loop: { state: "running" },
  tree: [
    { id: "root", parentId: null, goal: "做状态列", status: "done" },
    {
      id: "root/a1",
      parentId: "root",
      goal: "接数据面",
      status: "pending",
      stage: { name: "implement" },
    },
    {
      id: "root/a2",
      parentId: "root",
      order: 2,
      goal: "写用例",
      status: "done",
    },
  ],
};

/** 等状态行节拍跑几轮（异步回执落状态后再出帧）。 */
async function settle(ms = 40): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

test("状态列（事件面）：Goal 块上屏，宿主 todo 退出状态列，缺面三块整块省略", async () => {
  const t = createTestApp({ size: SIZE, tickerIntervalMs: 5 });
  t.app.onSessionEvent(
    { id: "session-1" },
    {
      type: "goal/change",
      seq: 1,
      time: 1,
      data: {
        operation: "create",
        goal: {
          id: "g1",
          objective: "把状态列接上数据",
          phase: "active",
          activation: "armed",
        },
      },
    },
  );
  t.app.onGoalActivation({
    sessionId: "session-1",
    goal: { id: "g1", activation: "armed" },
  });
  t.app.onSessionEvent(
    { id: "session-1" },
    {
      type: "todo/write",
      seq: 2,
      time: 2,
      data: { todos: [{ content: "接数据面", status: "in_progress" }] },
    },
  );
  await settle();
  await t.flush();

  const text = frameTexts(t).join("\n");
  assert.ok(text.includes("Goal"), "Goal 块在");
  assert.ok(text.includes("把状态列接上数据"), "Goal 显示目标首行");
  assert.ok(text.includes("⟳"), "Goal 标题带自动续轮开关（activation armed）");
  assert.ok(!text.includes("Todo"), "宿主 todo 不再进状态列（裁定第 17 条）");
  assert.ok(!text.includes("接数据面"), "宿主 todo 条目不渲染");
  for (const head of ["Pin", "Daemon", "Group"]) {
    assert.ok(!text.includes(head), `${head} 缺面 → 不渲染`);
  }
  t.app.dispose({ exit: false });
});

test("状态列（数据面）：Jobs / Agents / Task / Todo 四块上屏", async () => {
  const t = createTestApp({
    size: SIZE,
    tickerIntervalMs: 5,
    cFlow: () => ({ status: () => Promise.resolve(FLOW) }),
    jobs: () => ({
      list: () => [
        { id: "j1", kind: "bash", label: "pnpm test", status: "running" },
        { id: "j2", kind: "bash", label: "pnpm build", status: "completed" },
      ],
    }),
    subagents: () => ({
      listDescendants: () =>
        Promise.resolve([
          {
            kind: "child",
            id: "s-2",
            label: "helper",
            activity: "running",
            depth: 1,
          },
          {
            kind: "child",
            id: "s-3",
            label: "gone",
            activity: "inactive",
            depth: 1,
          },
        ]),
    }),
    cSync: () => ({
      aliasList: () =>
        Promise.resolve([{ sessionId: "s-2", alias: "小助手", online: true }]),
    }),
  });
  await settle();
  await t.flush();

  // 状态层：三处快照按会话落好（值变化才落，故只该有一份）
  assert.deepEqual(
    t.app.state.jobs.map((job) => job.id),
    ["j1", "j2"],
  );
  assert.deepEqual(
    t.app.state.agentsBySession["session-1"]?.map((row) => row.alias),
    ["小助手"],
  );
  assert.equal(t.app.state.statusExtras?.task?.total, 3);
  assert.equal(t.app.state.statusExtras?.todo?.total, 2);

  const text = frameTexts(t).join("\n");
  assert.ok(text.includes("Jobs"), "Jobs 块在（标题不带计数）");
  assert.ok(text.includes("Agents 1/1"), "Agents 块在");
  assert.ok(text.includes("小助手"), "Agents 显示名取 cSync 别名");
  assert.ok(text.includes("Task"), "Task 块在（标题不带计数）");
  assert.ok(text.includes("接数据面"), "Task 栈含当前节点目标");
  assert.ok(text.includes("Todo"), "Todo 块在（标题不带计数）");
  assert.ok(!text.includes("Flow"), "Flow 块已删除");
  for (const head of ["Pin", "Daemon", "Group"]) {
    assert.ok(!text.includes(head), `${head} 缺面 → 不渲染`);
  }
  t.app.dispose({ exit: false });
});

test("状态列：服务全缺 → 只有 Goal 这类事件面块，Jobs/Agents/Task/Todo 不出现", async () => {
  const t = createTestApp({ size: SIZE, tickerIntervalMs: 5 });
  await settle();
  await t.flush();
  const text = frameTexts(t).join("\n");
  for (const head of [
    "Jobs",
    "Agents",
    "Task",
    "Todo",
    "Pin",
    "Daemon",
    "Group",
  ]) {
    assert.ok(!text.includes(head), `${head} 块缺面 → 不渲染`);
  }
  t.app.dispose({ exit: false });
});

test("Task / Todo 快照：栈沿父子链上溯，Todo 取同父兄弟", () => {
  assert.deepEqual(taskExtrasOf(FLOW), {
    active: 1,
    total: 3,
    stack: [
      { title: "做状态列", status: "done" },
      { title: "接数据面", status: "pending" },
    ],
  });
  // 当前节点 root/a1 的同父兄弟 = root/a1、root/a2（root 是父节点, 不在兄弟里）
  assert.deepEqual(siblingsExtrasOf(FLOW), {
    done: 1,
    total: 2,
    items: [
      { title: "接数据面", status: "pending", current: true },
      { title: "写用例", status: "done", current: false },
    ],
  });
  // 没有树 / 当前节点指不出 → 两块都不建
  assert.equal(taskExtrasOf(null), undefined);
  assert.equal(siblingsExtrasOf({ tree: [] }), undefined);
  assert.equal(
    taskExtrasOf({ tree: [{ id: "root", status: "pending" }] }),
    undefined,
    "currentNodeId 缺失 → 指不出当前帧 → 不建块",
  );
  assert.equal(
    siblingsExtrasOf({ tree: [{ id: "root", status: "pending" }] }),
    undefined,
  );
  // 分组标题只取目标首行
  const multiline = {
    currentNodeId: "root",
    tree: [
      { id: "root", parentId: null, goal: "第一行\n第二行", status: "pending" },
    ],
  };
  assert.deepEqual(siblingsExtrasOf(multiline)?.items, [
    { title: "第一行", status: "pending", current: true },
  ]);
});

test("Jobs / Agents 归一：非数组 / 抛错回 undefined，只留运行中且无诊断的直接子代", () => {
  assert.deepEqual(
    readJobs(
      {
        list: () => [
          { id: "j1", kind: "bash", label: "跑测试", status: "running" },
        ],
      },
      "s1",
    ),
    [{ id: "j1", kind: "bash", label: "跑测试", status: "running" }],
  );
  assert.equal(readJobs({ list: (): unknown => null }, "s1"), undefined);
  assert.equal(readJobs(undefined, "s1"), undefined);
  assert.equal(readJobs({ list: () => [] }, ""), undefined, "无会话不读");

  const aliases = aliasMapOf([{ sessionId: "s-2", alias: "小助手" }]);
  assert.equal(aliases.get("s-2"), "小助手");
  assert.deepEqual(
    agentRowsOf(
      [
        {
          kind: "child",
          id: "s-2",
          label: "helper",
          activity: "running",
          depth: 1,
        },
        {
          kind: "child",
          id: "s-3",
          label: "gone",
          activity: "inactive",
          depth: 1,
        },
        { kind: "diagnostic", id: "s-4", activity: "running", depth: 1 },
        {
          kind: "child",
          id: "s-5",
          label: "深层",
          activity: "running",
          depth: 2,
        },
      ],
      aliases,
    ),
    [{ id: "s-2", label: "helper", status: "running", alias: "小助手" }],
  );
});

test("折叠四级：L0 全出 / L1 隐藏已完成 / L2 仅进行中 / L3 每条压 1 行", () => {
  // Todo 块条目 = 当前节点 + 同父兄弟（c-flow 快照）；`current` 即折叠语义里的「进行中」
  const extras = (titles: readonly string[], current: string) => ({
    todo: {
      done: titles.filter((t) => t.startsWith("已完成")).length,
      total: titles.length,
      items: titles.map((title) => ({
        title,
        status: title.startsWith("已完成") ? "done" : "pending",
        current: title === current,
      })),
    },
  });
  const rows = (height: number, titles: readonly string[], current: string) =>
    renderStatusColumn(
      undefined,
      undefined,
      0,
      height,
      30,
      undefined,
      undefined,
      0,
      undefined,
      extras(titles, current),
    ).map((row) => row.segments.map((seg) => seg.text).join(""));
  const titles = ["待办项", "进行中项", "已完成项甲", "已完成项乙"];
  // L0：全部条目
  const l0 = rows(30, titles, "进行中项").join("\n");
  assert.ok(
    l0.includes("待办项") &&
      l0.includes("进行中项") &&
      l0.includes("已完成项甲") &&
      l0.includes("已完成项乙"),
  );
  // L1：隐藏已完成 + 隐藏计数提示
  const l1 = rows(4, titles, "进行中项").join("\n");
  assert.ok(!l1.includes("已完成项"), "L1 隐藏已完成");
  assert.ok(l1.includes("…(+2项已隐藏)"), "L1 出隐藏计数提示");
  // L2：只有进行中（当前节点）与隐藏提示
  const l2 = rows(3, titles, "进行中项").join("\n");
  assert.ok(l2.includes("进行中项"), "L2 留进行中");
  assert.ok(!l2.includes("待办项"), "L2 隐藏未进行");
  // L3：内容层压 1 行（长文本不折行，行数不变）
  const l3 = renderStatusColumn(
    undefined,
    undefined,
    0,
    1,
    12,
    undefined,
    undefined,
    0,
    undefined,
    extras(["很长".repeat(24)], "很长".repeat(24)),
  );
  assert.equal(l3.length, 1, "L3 每条压 1 行");
});

function key(name: string, mods: Partial<KeyEvent> = {}): KeyEvent {
  return {
    name,
    ctrl: mods.ctrl ?? false,
    meta: mods.meta ?? false,
    shift: mods.shift ?? false,
  };
}

test("Ctrl+S 两态：先聚焦，再按收起且状态列宽归 0、焦点回会话区", async () => {
  const t = createTestApp({ size: SIZE });
  t.app.paintNow();
  assert.ok(
    frameGeometry(t.app.state, SIZE).statusColWidth > 0,
    "缺省状态列可见（宽 > 0）",
  );

  t.press("s", { ctrl: true });
  await t.flush();
  assert.equal(t.app.state.focusedPanel, "status", "首次 Ctrl+S 只聚焦");
  assert.equal(t.app.state.statusColumnVisible, true, "聚焦不收起");
  assert.equal(t.app.state.inputText, "", "Ctrl+S 不写入输入区");

  t.press("s", { ctrl: true });
  await t.flush();
  assert.equal(t.app.state.focusedPanel, null, "已聚焦再按 → 焦点回会话区");
  assert.equal(t.app.state.statusColumnVisible, false, "并收起状态列");
  assert.equal(
    frameGeometry(t.app.state, SIZE).statusColWidth,
    0,
    "收起后状态列宽归 0（几何由渲染层按状态字段算）",
  );
  const lastRow = frameTexts(t)[1] ?? "";
  assert.equal(lastRow.length, SIZE.cols, "收起后会话区吃满整行");
  t.app.dispose({ exit: false });
});

test("状态列聚焦时 ↑↓ / PgUp / PgDn 改滚状态列（偏移语义 = 距顶）", () => {
  const actions: StateAction[] = [];
  const calls: string[] = [];
  let state = reduceState(initialState(), {
    type: "focus-panel",
    panel: "status",
  });
  const options = {
    getState: () => state,
    dispatch: (action: StateAction) => {
      actions.push(action);
      state = reduceState(state, action);
    },
    submit: () => calls.push("submit"),
    refresh: () => calls.push("refresh"),
    scrollDialogue: (delta: number) => calls.push(`dialogue:${delta}`),
    scrollActivity: (delta: number) => calls.push(`activity:${delta}`),
    pageDialogue: (dir: 1 | -1) => calls.push(`page-dialogue:${dir}`),
    pageActivity: (dir: 1 | -1) => calls.push(`page-activity:${dir}`),
    answerApproval: () => undefined,
    closeApproval: () => undefined,
    requestExit: () => undefined,
    focusPanel: (panel: "history" | "activity" | "status") =>
      actions.push({ type: "focus-panel", panel }),
    scrollStatus: (delta: number) =>
      actions.push({ type: "status-column-scroll", delta }),
    pageStatus: (dir: 1 | -1) => calls.push(`page-status:${dir}`),
  };
  handleKey(key("up"), options);
  handleKey(key("down"), options);
  handleKey(key("pageup"), options);
  handleKey(key("pagedown"), options);
  assert.deepEqual(actions, [
    { type: "status-column-scroll", delta: -1 },
    { type: "status-column-scroll", delta: 1 },
  ]);
  assert.deepEqual(calls, ["page-status:1", "page-status:-1"]);
  assert.deepEqual(
    actions.map((a) => a.type),
    ["status-column-scroll", "status-column-scroll"],
  );

  // 未聚焦 → ↑/↓ 落输入区按行移光标（无回调即无副作用），PgDn 同落输入区行尾
  state = initialState();
  actions.length = 0;
  calls.length = 0;
  handleKey(key("up"), options);
  handleKey(key("pagedown"), options);
  assert.deepEqual(calls, []);

  // 会话区聚焦 → ↑/↓ 滚会话区、PgDn 会话区翻页
  state = reduceState(initialState(), {
    type: "focus-panel",
    panel: "history",
  });
  actions.length = 0;
  calls.length = 0;
  handleKey(key("up"), options);
  handleKey(key("pagedown"), options);
  assert.deepEqual(calls, ["dialogue:1", "page-dialogue:-1"]);
});

test("刷新节拍：单飞（上一次未回不叠加）且值变化才落状态", async () => {
  let resolveStatus: ((value: unknown) => void) | undefined;
  let statusCalls = 0;
  const applied: unknown[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () => {
        statusCalls += 1;
        return new Promise((resolve) => {
          resolveStatus = resolve;
        });
      },
    }),
    sessionId: () => "session-1",
    currentExtras: () => applied.at(-1) as never,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: (extras) => applied.push(extras),
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  probe.tick();
  probe.tick();
  probe.tick();
  assert.equal(statusCalls, 1, "单飞：未回前重复节拍不再请求");
  resolveStatus?.(FLOW);
  await settle(5);
  assert.equal(applied.length, 1, "回执到达且值变化 → 落一次状态");
  // 同一快照再跑一拍：不再落状态
  const second = createStatusColumnProbe({
    readCFlow: () => ({ status: () => Promise.resolve(FLOW) }),
    sessionId: () => "session-1",
    currentExtras: () => applied.at(-1) as never,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: (extras) => applied.push(extras),
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  second.tick();
  await settle(5);
  assert.equal(applied.length, 1, "值未变化 → 不落状态");
  probe.dispose();
  second.dispose();
  // 无会话不读
  let calls = 0;
  const bare = createStatusColumnProbe({
    readCFlow: () => ({ status: () => (calls++, Promise.resolve(FLOW)) }),
    sessionId: () => null,
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  bare.tick();
  await settle(5);
  assert.equal(calls, 0, "没有活跃会话 → 不读服务面");
  bare.dispose();
});

test("goalActivationEvent：原始边透传，非法 activation 丢弃，缺 sessionId 用活跃会话兜底", () => {
  assert.deepEqual(
    goalActivationEvent(
      { sessionId: "s-1", goal: { id: "g1", activation: "armed" } },
      null,
    ),
    {
      type: "goal-activation",
      sessionId: "s-1",
      goalId: "g1",
      activation: "armed",
    },
  );
  assert.deepEqual(
    goalActivationEvent({ goal: { id: "g1", activation: "disarmed" } }, "s-2"),
    {
      type: "goal-activation",
      sessionId: "s-2",
      goalId: "g1",
      activation: "disarmed",
    },
  );
  assert.equal(
    goalActivationEvent({ goal: { id: "g1", activation: "?" } }, "s-2"),
    undefined,
    "带 goal 但 activation 非法 → 整条忽略（不误当无 goal）",
  );
  assert.equal(
    goalActivationEvent({ goal: {} }, null),
    undefined,
    "无会话可归属 → 忽略",
  );
});

test("标题栏 flow-track：cFlow.status().mode 为 pipeline8 时派发 flow-track=true", async () => {
  const seen: boolean[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () => Promise.resolve({ ...FLOW, mode: "pipeline8" }),
    }),
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: () => undefined,
    applyFlowTrack: (enabled) => seen.push(enabled),
  });
  probe.tick();
  await settle(5);
  assert.deepEqual(seen, [true], "八段固定模式 → 符号亮");
  probe.dispose();

  // 自由分解（无 mode）与其它模式都按关
  const other: boolean[] = [];
  const plain = createStatusColumnProbe({
    readCFlow: () => ({ status: () => Promise.resolve(FLOW) }),
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: () => undefined,
    applyFlowTrack: (enabled) => other.push(enabled),
  });
  plain.tick();
  await settle(5);
  assert.deepEqual(other, [false], "无模式名 → 符号按关");
  plain.dispose();
});

test("状态列隐藏：仍刷新标题栏靶子与 flow-track，不写状态列快照", async () => {
  const targets: string[] = [];
  const flows: boolean[] = [];
  let extrasApplied = 0;
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () => Promise.resolve({ ...FLOW, mode: "pipeline8" }),
    }),
    readPush: () => ({ status: () => ({ mode: "automatic" }) }),
    enabled: () => false,
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => {
      extrasApplied += 1;
    },
    applyJobs: () => undefined,
    applyAgents: () => undefined,
    applyTaskTarget: (state) => targets.push(state),
    applyFlowTrack: (enabled) => flows.push(enabled),
  });
  probe.tick();
  await settle(8);
  assert.deepEqual(targets, ["automatic"], "隐藏态仍按推进模式点亮靶子");
  assert.deepEqual(flows, [true], "隐藏态仍刷新 flow-track");
  assert.equal(extrasApplied, 0, "隐藏态不写 Task / Todo 快照");
  probe.dispose();
});
