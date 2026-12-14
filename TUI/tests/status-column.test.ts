// TUI/tests/status-column.test.ts — 顶部状态列渲染单测（renderStatusColumn）
//
// P7 起状态列不再有 Mode 块（改由标题栏状态符号承载）；2026-12-13 起 Todo 块改吃 c-flow 的
// 「当前节点 + 同父兄弟」、Flow 块删除，宿主 `todo` 不再进状态列。
//
// 覆盖：goal 列表（index 0 = 当前，其后为历史旧 goal；当前行 `Goal <相位符号>`（2026-10-05 起
// 不出相位词）、历史行 `Goal <phase>` 蓝标题+phase 状态色 +
// objective + blocked 黄 tone；已完成 objective 灰+删除线）、
// todo/jobs 列表（无强制行数上限）、无 goal/todo 占位、总高超窗口时「折叠等级从低到高
// 依次尝试（L0 全显 / L1 隐藏已完成、goal 保留最近 1 条历史 / L2 仅进行中、goal 压标题行 /
// L3 进行中压 1 行）」、每行定宽含右缘竖线、status-column-scroll
// reducer（PgUp/PgDn 经 index 转发）。
// Mode 块：会话运行模式/权限/策略（列出全部
// 可选项、生效项着色、其余灰）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderStatusColumn, displayWidth } from "../src/app/layout.ts";
import { statusFrameRows } from "./helpers/statusFrame.ts";
import { THEMES, ansiNameToHex, hexSgr } from "../src/renderer/theme.ts";
import { rowAnsi, rowText } from "./helpers/rowText.ts";
import type { GoalHistory } from "../src/app/state.ts";
import { initialState, reduceState } from "../src/app/state.ts";
import type { GoalActivation, JobInfo } from "../src/app/adapter/types.ts";
import type { StatusExtras } from "../src/app/state.ts";

/** Todo 块快照（当前节点 + 同父兄弟）；`done` 按条目状态算, 当前节点标 `current`。 */
const todoExtras = (
  items: ReadonlyArray<{ title: string; status: string; current?: boolean }>,
): StatusExtras => ({
  todo: {
    done: items.filter((item) => item.status === "done").length,
    total: items.length,
    items: items.map((item) => ({
      title: item.title,
      status: item.status,
      current: item.current === true,
    })),
  },
});

type GoalPhase = "active" | "paused" | "blocked" | "complete";

/** 单条 goal 的列表形式（index 0 = 当前）；历史项由 goalList 拼装 */
const setGoal = (
  phase: GoalPhase,
  objective: string,
  blockedReason?: { code: string; message: string },
): GoalHistory => [
  {
    operation: phase === "blocked" ? "block" : "create",
    goal: { id: "g1", revision: 1, objective, phase, blockedReason },
  },
];

/** 当前 goal + 历史（旧）goal 列表：第 2 项起为历史条目 */
const goalList = (
  current: { phase: GoalPhase; objective: string },
  ...history: { phase: GoalPhase; objective: string }[]
): GoalHistory => [
  {
    operation: "create",
    goal: {
      id: "g0",
      revision: 1,
      objective: current.objective,
      phase: current.phase,
    },
  },
  ...history.map((h, i) => ({
    operation: "create" as const,
    goal: {
      id: `h${i + 1}`,
      revision: 1,
      objective: h.objective,
      phase: h.phase,
    },
  })),
];

/** 状态列**帧内可见行**：内容层只产正文行，截断 / 补白 / 分隔竖线由拼帧层构图
 *  ——此处按同一口径还原成屏幕所见行（`width` 沿用改造前的「正文 + 分隔竖线」宽）。 */
function col(
  goals: GoalHistory | undefined,
  extras: StatusExtras | undefined,
  opts: {
    height?: number;
    width?: number;
    scroll?: number;
    /** goal 自动续轮开关展示值（`goalActivationDisplay` 的产物；缺省 = 不显示 ⟳） */
    activation?: GoalActivation;
  } = {},
  jobs?: JobInfo[],
): string[] {
  const h = opts.height ?? 8;
  const bodyW = Math.max(1, (opts.width ?? 20) - 1);
  const rows = renderStatusColumn(
    goals,
    jobs,
    opts.scroll ?? 0,
    h,
    bodyW,
    undefined,
    opts.activation,
    0,
    undefined,
    extras,
  );
  return statusFrameRows(rows, bodyW, h).map((l) => rowText(l));
}

test("renderStatusColumn: 无 goal/todo 直接留空，每行定宽且右缘竖线", () => {
  const rows = col(undefined, undefined, { height: 3, width: 20 });
  assert.equal(rows.length, 3, "恰 height 行");
  assert.ok(
    rows.every((r) => r.replace(/[│|]$/, "").trim() === ""),
    "无目标/待办直接留空，不显示占位文字",
  );
  for (const r of rows) {
    assert.equal(displayWidth(r), 20, "每行定宽 statusColWidth");
    assert.ok(r.endsWith("│"), "右缘竖线分隔（制表符竖线）");
  }
});

test("renderStatusColumn: goal 目标 + phase + Todo 兄弟条目渲染", () => {
  const rows = col(
    setGoal("active", "实现状态列"),
    todoExtras([
      { title: "渲染目标", status: "pending", current: true },
      { title: "同父兄弟", status: "pending" },
    ]),
    { width: 24 },
  );
  const t = rows.join("\n");
  assert.ok(
    t.includes("Goal ▷"),
    "goal 标题=Goal+phase 符号（2026-10-05 起不再出相位词）",
  );
  assert.ok(
    !t.includes("Goal ▷ active"),
    "相位词已去掉（窄列截断问题一并消失）",
  );
  assert.ok(t.includes("实现状态列"), "objective 无「目标:」前缀");
  assert.ok(t.includes("Todo"), "Todo 标题不带计数");
  assert.ok(t.includes("● 渲染目标"), "当前节点未完成时闪烁（tick 0 = ●）");
  assert.ok(t.includes("• 同父兄弟"), "还没轮到的兄弟用实心圆点 •");
});

test("renderStatusColumn: 已完成兄弟灰显，jobs 块展示", () => {
  const rows = col(
    setGoal("active", "目标"),
    todoExtras([
      { title: "已完成项", status: "done" },
      { title: "排队项", status: "pending", current: true },
    ]),
    { width: 24, height: 14 },
    [
      { id: "j1", kind: "bash", label: "跑测试", status: "running" },
      { id: "j2", kind: "bash", label: "构建", status: "failed" },
      { id: "j3", kind: "bash", label: "发布", status: "done" },
    ],
  );
  const t = rows.join("\n");
  assert.ok(t.includes("Todo"), "Todo 标题不带计数");
  assert.ok(t.includes("✓ 已完成项"), "已完成兄弟 ✓ 标记");
  assert.ok(t.includes("● 排队项"), "当前节点未完成时闪烁（tick 0 = ●）");
  assert.ok(t.includes("Jobs"), "jobs 标题不带计数");
  assert.ok(t.includes("● 跑测试"), "运行中 ● 行");
  assert.ok(t.includes("✗ 构建"), "失败 ✗ 行");
  assert.ok(t.includes("✓ 发布"), "完成 ✓ 行");
  // done 任务正文灰+删除线（与 todo completed 一致）：在未 strip 的原始行上断言
  // strike(9m) 出现在对号之后（删除线不覆盖对号）
  const rawDone = renderStatusColumn(
    setGoal("active", "目标"),
    [
      { id: "j1", kind: "bash", label: "跑测试", status: "running" },
      { id: "j3", kind: "bash", label: "发布", status: "done" },
    ],
    0,
    14,
    24,
  ).find((r) => rowText(r).includes("发布"))!;
  assert.ok(
    rowAnsi(rawDone).includes("9m") &&
      rowAnsi(rawDone).indexOf("9m") > rowAnsi(rawDone).indexOf("✓"),
    "done 正文灰+删除线且不覆盖对号: " + rawDone,
  );
});

test("renderStatusColumn: Todo 兄弟按节点状态取符号（失败 ✗ / 阻塞 □）", () => {
  const rows = col(
    setGoal("active", "目标"),
    todoExtras([
      { title: "会失败的", status: "failed" },
      { title: "卡住的", status: "blocked" },
      { title: "当前节点", status: "pending", current: true },
    ]),
    { width: 24, height: 12 },
  );
  const t = rows.join("\n");
  assert.ok(t.includes("Todo"), "Todo 标题不带计数");
  assert.ok(t.includes("✗ 会失败的"), "failed 兄弟 ✗ 标记");
  assert.ok(t.includes("□ 卡住的"), "blocked 兄弟 □ 标记");
  assert.ok(t.includes("● 当前节点"), "当前节点未完成时闪烁（tick 0 = ●）");
});

test("renderStatusColumn: blocked 黄 tone 显示阻塞原因", () => {
  const rows = col(
    setGoal("blocked", "目标", { code: "x", message: "用户拒绝" }),
    undefined,
    { width: 24 },
  );
  assert.ok(rows.join("\n").includes("阻塞: 用户拒绝"), "阻塞原因");
});

test("renderStatusColumn: goal 块超窗口高时按等级折叠（L2 压成标题行）", () => {
  // 当前行固定 1-2 行（首行截断）→ 撑高改由**历史旧 goal** 承担（历史行仍全文折行）
  const history = Array.from({ length: 6 }, (_, i) => ({
    phase: "complete" as const,
    objective: `旧目标${i} 很长的历史目标描述文本`.repeat(3),
  }));
  const goals = goalList(
    { phase: "active", objective: "当前概括" },
    ...history,
  );
  // 高 8 且仅 goal 一块：L0/L1 放不下，goal 无条目级折叠 → L2 起压成标题行
  const rows = col(goals, undefined, { width: 10, height: 8 });
  const t = rows.join("\n");
  assert.ok(t.includes("Goal ▷"), "标题保留（仅符号，10 格列内不再被截断）");
  assert.ok(!t.includes("当前概括"), "objective 在 L2 压标题行时隐藏");
  assert.ok(!t.includes("旧目标"), "L2 同时隐藏历史旧 goal");
  // 高度充足时历史旧 goal 完整显示（条目级无固定上限截断）
  const full = col(goals, undefined, { width: 120, height: 60 });
  assert.ok(full.join("|").includes("旧目标5"), "高度充足时历史目标完整显示");
});

test("renderStatusColumn: 当前 goal 只显示首个逻辑行（完整折行、不截断）", () => {
  const first = "一句话概括" + "很长的补充描述".repeat(6) + "（首行结尾）";
  const rows = col(setGoal("active", `${first}\n第二段细节`), undefined, {
    width: 40,
    height: 12,
  });
  const t = rows.join("\n");
  assert.ok(!t.includes("…"), "不截断：不出现省略号");
  assert.ok(t.includes("（首行结尾）"), "首逻辑行完整显示到末字: " + t);
  assert.ok(!t.includes("第二段细节"), "第二个逻辑行不展示");
  const body = rows.filter(
    (r) => r.replace(/[│|]\s*$/, "").trim() !== "" && !r.includes("Goal"),
  );
  assert.ok(body.length >= 2, "首个逻辑行按列宽折行（≥2 行）: " + t);
});

test("renderStatusColumn: 多行 objective 只取首个非空行", () => {
  const rows = col(
    setGoal("active", "\n  第一句概括  \n第二段细节\n第三段细节"),
    undefined,
    { width: 40, height: 10 },
  );
  const t = rows.join("\n");
  assert.ok(t.includes("第一句概括"), "首个非空行展示");
  assert.ok(
    !t.includes("第二段细节") && !t.includes("第三段细节"),
    "后续行不展示: " + t,
  );
  assert.ok(!t.includes("…"), "未超宽不加省略号");
});

test("renderStatusColumn: 首个逻辑行的行数由列宽决定（窄列折更多行、不截断）", () => {
  const first = "一二三四五六七八九十".repeat(3) + "末标记"; // 33 个汉字 = 66 列
  const bodyRows = (width: number): string[] =>
    col(setGoal("active", first), undefined, { width, height: 12 }).filter(
      (r) => r.replace(/[│|]\s*$/, "").trim() !== "" && !r.includes("Goal"),
    );
  assert.equal(bodyRows(20).length, 4, "正文 19 列 → 4 行（ceil(66/19)）");
  assert.equal(bodyRows(40).length, 2, "正文 39 列 → 2 行（ceil(66/39)）");
  const t = col(setGoal("active", first), undefined, {
    width: 20,
    height: 12,
  }).join("\n");
  assert.ok(t.includes("末标记"), "末字可见（不截断）: " + t);
  assert.ok(!t.includes("…"), "不出现省略号");
});

test("renderStatusColumn: 首个逻辑行未超宽时只占 1 行", () => {
  const rows = col(setGoal("active", "短概括"), undefined, {
    width: 40,
    height: 10,
  });
  const body = rows.filter(
    (r) => r.replace(/[│|]\s*$/, "").trim() !== "" && !r.includes("Goal"),
  );
  assert.equal(body.length, 1, "恰 1 行: " + rows.join(" | "));
  assert.ok(!rows.join("\n").includes("…"), "无省略号");
});

test("renderStatusColumn: 历史旧 goal 仍全文折行（口径不变）", () => {
  const goals = goalList(
    { phase: "active", objective: "当前概括" },
    { phase: "complete", objective: "旧目标全文".repeat(8) },
  );
  const rows = col(goals, undefined, { width: 30, height: 20 });
  const t = rows.join("\n");
  const historyRows = rows.filter((r) => r.includes("旧目标全文"));
  assert.ok(historyRows.length >= 2, "历史条目仍折行多行: " + t);
  assert.ok(!t.includes("旧目标全文…"), "历史条目不做首行截断");
});

test("renderStatusColumn: 空 / 全空白 objective 回落占位不炸", () => {
  for (const objective of ["", "   ", "\n\n"]) {
    const rows = col(setGoal("active", objective), undefined, {
      width: 20,
      height: 6,
    });
    assert.ok(
      rows.join("\n").includes("（空目标）"),
      `占位展示: ${JSON.stringify(objective)}`,
    );
  }
});

test("renderStatusColumn: 当前 goal + 历史旧 goal 同块展示（旧条目灰+删除线）", () => {
  const goals = goalList(
    { phase: "active", objective: "当前目标" },
    { phase: "complete", objective: "旧目标" },
  );
  const rows = col(goals, undefined, { width: 30, height: 12 });
  const t = rows.join("\n");
  assert.ok(t.includes("Goal ▷"), "标题=当前 goal 的相位符号");
  assert.ok(t.includes("当前目标"), "当前 objective 展示");
  assert.ok(t.includes("Goal complete"), "历史条目标题行保留 phase");
  assert.ok(t.includes("旧目标"), "历史 objective 展示");
  // 历史 objective 灰 + 删除线（同 todo 完成态口径）：在未 strip 的原始行上断言
  const rawRows = renderStatusColumn(goals, undefined, 0, 12, 30);
  const rawHistory = rawRows.find((r) => rowText(r).includes("旧目标"))!;
  assert.ok(
    rowAnsi(rawHistory).includes("9m"),
    "历史 objective 带删除线: " + rowAnsi(rawHistory),
  );
  const rawCurrent = rawRows.find((r) => rowText(r).includes("当前目标"))!;
  assert.ok(
    !rowAnsi(rawCurrent).includes("9m"),
    "进行中（active）当前 goal 不带删除线: " + rowAnsi(rawCurrent),
  );
  // 当前 goal 自身已 complete → 与历史条目同口径（灰 + 删除线）
  const done = renderStatusColumn(
    setGoal("complete", "已完成目标"),
    undefined,
    0,
    8,
    30,
  ).find((r) => rowText(r).includes("已完成目标"))!;
  assert.ok(
    rowAnsi(done).includes("9m"),
    "complete 的当前 goal objective 带删除线: " + rowAnsi(done),
  );
});

test("renderStatusColumn: 历史 goal 按折叠等级收敛（L1 留最近 1 条、L2 全隐藏）", () => {
  const goals = goalList(
    { phase: "active", objective: "当前" },
    { phase: "complete", objective: "历史一" },
    { phase: "complete", objective: "历史二" },
  );
  // 高度充足：L0 展示全部历史
  const full = col(goals, undefined, { width: 30, height: 20 }).join("\n");
  assert.ok(
    full.includes("历史一") && full.includes("历史二"),
    "L0 展示全部历史 goal",
  );
  // 高度 5（L0=6 行放不下）→ L1：当前 goal + 最近 1 条历史 + 隐藏计数提示
  const mid = col(goals, undefined, { width: 30, height: 5 }).join("\n");
  assert.ok(mid.includes("当前"), "L1 保留当前 goal 的 objective");
  assert.ok(mid.includes("历史一"), "L1 保留最近 1 条历史 goal");
  assert.ok(!mid.includes("历史二"), "L1 隐藏更早的历史 goal");
  assert.ok(mid.includes("历史 goal 已隐藏"), "L1 出现隐藏计数提示");
  // 高度 3：L1(5 行) 放不下 → L2 压成标题行（objective 与历史全隐藏）
  const tight = col(goals, undefined, { width: 30, height: 3 }).join("\n");
  assert.ok(tight.includes("Goal ▷"), "L2 保留标题行");
  assert.ok(
    !tight.includes("当前") && !tight.includes("历史一"),
    "L2 隐藏 objective 与全部历史 goal",
  );
});

test("renderStatusColumn: Todo 兄弟条目无固定行数上限（高度充足完整显示）", () => {
  const long = Array.from({ length: 20 }, (_, i) => `待办${i}`).join(" ");
  const full = col(
    setGoal("active", "x"),
    todoExtras([{ title: long, status: "pending", current: true }]),
    { width: 12, height: 20 },
  );
  // 按词断行后断点可能落在中文词中间（CJK 任意可断），故比对「去掉换行后的全文」：
  // 要守的是「不截断」，不是具体断点位置
  assert.ok(
    full
      .join("")
      .replace(/[│\s]+/gu, "")
      .includes("待办19"),
    "高度充足时单条长条目完整显示（无固定 3 行截断）",
  );
  assert.ok(!full.join("\n").includes("(+"), "高度充足时无折叠提示");
  assert.ok(full.join("\n").includes("Todo"), "标题不带计数");
});

test("renderStatusColumn: 整体高度未溢出时内容完整显示（不折叠、不隐藏完成）", () => {
  const rows = col(
    setGoal("active", "目标一、目标二、目标三"),
    todoExtras([
      { title: "完成的任务 A", status: "done" },
      {
        title: "待办较长内容（演示未溢出时不截断且续行缩进）",
        status: "pending",
        current: true,
      },
    ]),
    { width: 16, height: 20 },
  );
  const t = rows.join("\n");
  assert.ok(t.includes("目标三"), "目标完整显示不折叠");
  assert.ok(t.includes("完成的任务 A"), "高度充足时已完成条目不隐藏");
  assert.ok(t.includes("行缩进"), "长内容续行完整（不截断，文本跨行也保留）");
  assert.ok(!t.includes("(+"), "未溢出时不出现折叠提示");
});

test("renderStatusColumn: 溢出时按折叠等级递减内容（L1 隐藏完成 → L2 仅留当前节点）", () => {
  const rows = col(
    setGoal("active", "目标"),
    todoExtras([
      { title: "完成的任务 A", status: "done" },
      { title: "完成的任务 B", status: "done" },
      { title: "待办任务 C", status: "pending", current: true },
      { title: "待办任务 D", status: "pending" },
    ]),
    { width: 16, height: 7 },
    [{ id: "j1", kind: "bash", label: "跑测试", status: "running" }],
  );
  const t = rows.join("\n");
  assert.ok(t.includes("Todo"), "标题不带计数（隐藏的是条目）");
  assert.ok(!t.includes("完成的任务"), "L1 已隐藏已完成条目");
  assert.ok(!t.includes("待办任务 D"), "L2 仅留当前节点：其他兄弟被折叠");
  assert.ok(t.includes("待办任务 C"), "L2 保留当前节点");
  assert.ok(t.includes("项已隐藏"), "隐藏条目有提示");
  assert.ok(t.includes("跑测试"), "jobs 块保留（无折叠语义）");
  assert.ok(t.includes("Goal ▷"), "goal 压成标题行");
  assert.ok(!t.includes("目标"), "goal objective 随 L2 标题行折叠");
});

test("renderStatusColumn: 默认折叠、滚动可找回被折叠条目（PgUp 回 0 恢复折叠视图）", () => {
  const siblings = Array.from({ length: 10 }, (_, i) => ({
    title: `任务${i}`,
    status: i === 0 ? "pending" : "pending",
    current: i === 0,
  }));
  // 高度充足（goal 2 + todo 11 = 13）：L0 直接放得下 → 全部显示
  const full = col(setGoal("active", "目标"), todoExtras(siblings), {
    height: 14,
    width: 20,
    scroll: 0,
  });
  const f = full.join("|");
  assert.ok(f.includes("任务0") && f.includes("任务9"), "高度充足全部显示");
  // 高度不足（6）+ 未滚动：默认视图 = 折叠视图（L2 仅留当前节点 + 计数提示）
  const folded = col(setGoal("active", "目标"), todoExtras(siblings), {
    height: 6,
    width: 20,
    scroll: 0,
  });
  const c = folded.join("\n");
  assert.ok(c.includes("项已隐藏"), "默认视图有折叠提示");
  assert.ok(!c.includes("任务9"), "默认视图看不到被折叠的兄弟");
  assert.ok(c.includes("任务0"), "默认视图保留当前节点");
  assert.ok(c.includes("Todo"), "标题不带计数");
  // 高度不足（6）+ 滚到底：在 L0 完整行集上开窗 → 被折叠条目可滚到（用户 2026-10-12 裁定）
  const scrolled = col(setGoal("active", "目标"), todoExtras(siblings), {
    height: 6,
    width: 20,
    scroll: 99,
  });
  const sc = scrolled.join("\n");
  assert.ok(!sc.includes("项已隐藏"), "滚动视图不折叠（无隐藏计数）: " + sc);
  assert.ok(sc.includes("任务9"), "滚到底可见末条（折叠视图里被隐藏）: " + sc);
  // PgUp 回 0 = 折叠视图（默认视图可复现）
  const back = col(setGoal("active", "目标"), todoExtras(siblings), {
    height: 6,
    width: 20,
    scroll: 0,
  });
  assert.deepEqual(back, folded, "回 0 恢复折叠视图");
});

test("status-column-scroll reducer: delta 累加且 clamp 非负", () => {
  let s = initialState();
  s = reduceState(s, { type: "status-column-scroll", delta: 10 });
  assert.equal(s.statusColumnScroll, 10);
  s = reduceState(s, { type: "status-column-scroll", delta: -3 });
  assert.equal(s.statusColumnScroll, 7);
  s = reduceState(s, { type: "status-column-scroll", delta: -99 });
  assert.equal(s.statusColumnScroll, 0, "clamp 到 0");
});

// ===== Mode 块：会话运行模式/权限/策略 =====

test("renderStatusColumn（P7）：不再有 Mode 块——无 goal/todo/jobs 时整列留空", () => {
  const rows = renderStatusColumn(undefined, undefined, 0, 5, 20).map((l) =>
    rowText(l),
  );
  const body = rows
    .map((r) => r.replace(/│$/, "").trimEnd())
    .filter((r) => r !== "");
  assert.deepEqual(body, [], "无内容块时不显示任何行: " + JSON.stringify(body));
});

test("catalog reducer: 目录写入全局 state，更新后焦点保持（2026-10-15 起 catalog 不再清焦点）", () => {
  let s = initialState();
  s = reduceState(s, { type: "permission-catalog", names: ["a", "b"] });
  assert.deepEqual(s.permissionOptions, ["a", "b"]);
  s = reduceState(s, { type: "agent-preset-catalog", ids: ["x", "y"] });
  assert.deepEqual(s.presetOptions, ["x", "y"]);
  // 2026-10-15 裁定：catalog 属「无内容载荷的状态刷新」，不再复位焦点
  // （BACKLOG「模型回复期间区域焦点被内容推进清空」；复位只剩回合边界与用户提交输入）
  let f = initialState();
  f = reduceState(f, { type: "focus-panel", panel: "history" });
  assert.ok(f.focusedPanel !== null, "前提：焦点已落在面板上");
  f = reduceState(f, { type: "permission-catalog", names: ["a"] });
  assert.equal(f.focusedPanel, "history", "权限目录更新后焦点保持");
});

test("renderStatusColumn（P7）：permission 不再出现在状态列（已从展示中移除）", () => {
  let st = initialState();
  st = reduceState(st, {
    type: "mode",
    sessionId: "s1",
    kind: "permission",
    value: "danger-full-access",
  });
  st.activeSessionId = "s1";
  const rows = renderStatusColumn(undefined, undefined, 0, 8, 30).map((l) =>
    rowText(l),
  );
  const t = rows.join("\n");
  assert.ok(!t.includes("permission"), `状态列不含 permission: ${t}`);
  assert.ok(!t.includes("Mode"), `状态列不含 Mode 块: ${t}`);
});

// ===== goal 标题行：phase 符号 + 自动续轮开关（⟳） =====

/** 名 → truecolor 前景 SGR（dark 主题） */
const sgrOf = (name: "green" | "yellow" | "gray" | "red"): string =>
  hexSgr(ansiNameToHex(THEMES.dark, name) ?? "", true);

/** 当前 goal 的标题行（首行含 Goal） */
const goalHead = (
  goals: GoalHistory,
  activation?: GoalActivation,
): { text: string; ansi: string } => {
  const rows = renderStatusColumn(
    goals,
    undefined,
    0,
    8,
    30,
    undefined,
    activation,
  );
  const head = rows.find((r) => rowText(r).includes("Goal"))!;
  return { text: rowText(head), ansi: rowAnsi(head, "dark") };
};

test("renderStatusColumn: phase 符号与状态色（active ▷ 绿 / paused ∥ 黄 / blocked △ 黄 / complete ✓ 绿）", () => {
  const cases: [GoalPhase, string, "green" | "yellow"][] = [
    ["active", "▷", "green"],
    ["paused", "∥", "yellow"],
    ["blocked", "△", "yellow"],
    ["complete", "✓", "green"],
  ];
  for (const [phase, symbol, color] of cases) {
    const head = goalHead(setGoal(phase, "目标"));
    assert.ok(
      head.text.includes(`Goal ${symbol}`),
      `${phase} 标题 = Goal + 相位符号: ${head.text}`,
    );
    assert.ok(
      !head.text.includes(phase),
      `${phase} 标题不再出相位词（2026-10-05）: ${head.text}`,
    );
    // 精确到段：符号自身带 phase 色（整行 includes 会被别处同色遮住错色）
    assert.ok(
      head.ansi.includes(sgrOf(color) + symbol),
      `${phase} 符号取 ${color}: ${head.ansi}`,
    );
  }
});

test("renderStatusColumn: 未知 phase → 只出 `Goal`（无符号、无相位词、无多余空格）", () => {
  const head = goalHead(setGoal("weird" as GoalPhase, "目标"));
  assert.ok(
    head.text.startsWith("╌╌ Goal"),
    "仍以 Goal 起头（标题前有规则线）: " + head.text,
  );
  assert.equal(
    head.text
      .replace(/^╌╌ /u, "")
      .replace(/[\s│╌]+$/u, "")
      .trimEnd(),
    "Goal",
    "未知 phase 时标题行只剩 `Goal`（无符号 / 无相位词 / 无尾随空格）",
  );
  assert.ok(!head.text.includes("weird"), "未知 phase 不出词: " + head.text);
  assert.ok(!/[▷∥△✓]/.test(head.text), "未知 phase 不出符号: " + head.text);
});

test("renderStatusColumn: blocked 标题由红改黄（与阻塞原因行同口径）", () => {
  const head = goalHead(
    setGoal("blocked", "目标", { code: "x", message: "用户拒绝" }),
  );
  assert.ok(head.ansi.includes(sgrOf("yellow")), "blocked 黄: " + head.ansi);
  assert.ok(
    !head.ansi.includes(sgrOf("red")),
    "blocked 标题不再是红: " + head.ansi,
  );
});

test("renderStatusColumn: 自动续轮开关 ⟳（armed 绿 / disarmed 灰 / 缺省不显示）", () => {
  // armed：宿主会自动续轮 → 绿 ⟳
  const armed = goalHead(setGoal("active", "目标"), "armed");
  assert.ok(armed.text.includes("⟳"), "armed 显示 ⟳: " + armed.text);
  assert.ok(
    armed.ansi.includes(sgrOf("green") + " ⟳"),
    "armed 的 ⟳ 为绿: " + armed.ansi,
  );
  // disarmed：需用户驱动 → 灰 ⟳（绿只来自 phase 符号，不来自开关）
  const disarmed = goalHead(setGoal("active", "目标"), "disarmed");
  assert.ok(disarmed.text.includes("⟳"), "disarmed 显示 ⟳: " + disarmed.text);
  assert.ok(
    disarmed.ansi.includes(sgrOf("gray") + " ⟳"),
    "disarmed 的 ⟳ 为灰: " + disarmed.ansi,
  );
  // 缺省（无数据）→ 不显示 ⟳
  const none = goalHead(setGoal("active", "目标"));
  assert.ok(!none.text.includes("⟳"), "无激活值不显示 ⟳: " + none.text);
  // 取消相位门控（BACKLOG 条目）：非 active 相位 + disarmed 边 → 同样显示灰 ⟳
  for (const phase of ["paused", "blocked", "complete"] as const) {
    const row = goalHead(setGoal(phase, "目标"), "disarmed");
    assert.ok(row.text.includes("⟳"), phase + " 相位显示 ⟳: " + row.text);
    assert.ok(
      row.ansi.includes(sgrOf("gray") + " ⟳"),
      phase + " 相位的 ⟳ 为灰: " + row.ansi,
    );
  }
});

test("renderStatusColumn: 历史 goal 行不显示 phase 符号与 ⟳（进程本地态只对当前 goal 有意义）", () => {
  const rows = renderStatusColumn(
    goalList(
      { phase: "active", objective: "当前目标" },
      { phase: "complete", objective: "旧目标" },
    ),
    undefined,
    0,
    12,
    30,
    undefined,
    "armed",
  );
  // 去掉右缘竖线与补白后比较（行是定宽的）
  const lines = rows.map((r) => rowText(r).replace(/\s*│$/, "").trimEnd());
  const historyHead = lines.find((l) => l === "Goal complete");
  assert.ok(
    historyHead !== undefined,
    "历史行仍是 Goal + phase 词（无符号）: " + JSON.stringify(lines),
  );
  const currentHead = lines.find((l) => l.includes("Goal ▷"));
  assert.ok(
    currentHead !== undefined,
    "当前 goal 行存在: " + JSON.stringify(lines),
  );
  assert.ok(currentHead.includes("⟳"), "当前 goal 行显示 ⟳: " + currentHead);
});

test("扩展块：无 extras 不渲染；有内容时按 Task / Todo / Pin / Daemon / Group 顺序显示，空块省略", () => {
  const rows = (extras?: StatusExtras) =>
    renderStatusColumn(
      undefined,
      undefined,
      0,
      40,
      60,
      undefined,
      undefined,
      0,
      undefined,
      extras,
    )
      .map(rowText)
      .join("\n");
  const none = rows(undefined);
  assert.equal(none.includes("Task"), false);
  assert.equal(none.includes("Group"), false);
  const all = rows({
    task: {
      active: 1,
      total: 3,
      stack: [
        { title: "根任务", status: "done" },
        { title: "实现", status: "pending" },
      ],
    },
    todo: {
      done: 1,
      total: 2,
      items: [
        { title: "写实现", status: "pending", current: true },
        { title: "补用例", status: "done", current: false },
      ],
    },
    pin: { count: 1, chars: 12, titles: ["风格"] },
    daemon: {
      enabled: true,
      running: 1,
      total: 2,
      items: [
        { name: "t1", status: "running" },
        { name: "t2", status: "done" },
      ],
    },
    group: {
      created: [{ name: "team", children: ["a"] }],
      joined: [{ name: "other", parent: "manager" }],
    },
  });
  assert.match(all, /Task/);
  assert.match(all, /● 实现/);
  assert.match(all, /Todo/);
  assert.match(all, /● 写实现/);
  assert.match(all, /✓ 补用例/);
  assert.match(all, /Pin 1 条 · 12 字/);
  assert.match(all, /Daemon · 1\/2/);
  assert.match(all, /Group 2 组/);
  assert.match(all, /team\s+· 子 a/);
  assert.match(all, /other\s+· 上级 manager/);

  // daemon 关闭（enabled: false）时整块隐藏：开关语义只在标题栏符号上表达
  const closed = rows({
    daemon: {
      enabled: false,
      running: 1,
      total: 2,
      items: [{ name: "t1", status: "running" }],
    },
  });
  assert.equal(closed.includes("Daemon"), false, closed);
});

test("Task 块与 Todo 同口径: 只有符号上色, 文字用前景色", () => {
  const extras: StatusExtras = {
    task: {
      active: 1,
      total: 1,
      stack: [{ title: "任务甲", status: "failed" }],
    },
    todo: {
      done: 0,
      total: 1,
      items: [{ title: "兄弟乙", status: "failed", current: true }],
    },
  };
  const bodyW = 24;
  const rows = renderStatusColumn(
    undefined,
    undefined,
    0,
    20,
    bodyW,
    undefined,
    undefined,
    0,
    undefined,
    extras,
  );
  /** 断言该文字所在行: 文字段无前景色、同一行仍有红色符号段。 */
  const assertSymbolOnly = (needle: string): void => {
    const row = rows.find((item) => rowText(item).includes(needle));
    assert.ok(row !== undefined, `找不到含「${needle}」的行`);
    const textSeg = row.segments.find((item) => item.text.includes(needle));
    assert.equal(
      textSeg?.style?.fg,
      undefined,
      `「${needle}」的文字不上色（用户 2026-12-14 裁定）`,
    );
    assert.ok(
      row.segments.some((item) => item.style?.fg === "red"),
      "同一行的失败符号仍是红色",
    );
  };
  assertSymbolOnly("任务甲");
  assertSymbolOnly("兄弟乙");
});
