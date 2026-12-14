// TUI/tests/layout4.test.ts — 四区域布局回归单测
//
// 覆盖：buildFrame 输出四区顺序与尺寸（顶部插件+历史 / 状态区 / 输入区）；
// 顶部高度 = rows - 状态(1) - 输入(1)；turn-begin 分隔线；历史按 top 宽换行。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFrame as buildFrameRaw,
  focusFrameColor,
  metricsFor,
  renderStatusLine,
  truncateToWidth,
  displayWidth,
  userMaxBodyWidth,
  TITLE_BAR_ROWS,
  dialogueHalfPage,
  frameGeometry,
  userRowJump,
  WINDOW_GROW_STEP,
  regionColumnWidth,
  emptyRunVirt,
  nextRunVirt,
  TOKEN_CALIB_MAX,
  virtTick,
  VIRT_RATE_TAU,
  VIRT_SLEW_RATE,
  VIRT_SPEED_MAX,
  VIRT_SPEED_MIN,
  type FrameScrollReport,
  type FrameBuildOutput,
} from "../src/app/layout.ts";
import {
  DEFAULT_MESSAGE_GUTTER,
  initialState,
  reduceState,
  TURN_SEPARATOR,
  type AppState,
} from "../src/app/state.ts";
import {
  withDelivery,
  withStep,
  withText,
  withToolCall,
  withToolResult,
  withTurnEnd,
  withTurnStart,
  withUser,
} from "./helpers/pipelineContent.ts";
import {
  createLineTable,
  indexOfTop,
  positionAt,
  MARKER_KEY,
} from "../src/app/layout/pipeline/rows.ts";
import {
  sectionGroupCount,
  sectionsOf,
} from "../src/app/layout/pipeline/frame.ts";
import { sectionsFromLocal } from "../src/app/layout/pipeline/replay.ts";

/**
 * 条目 16 段 C1：本文件大量用例用 `reduceState` 造缓冲行再直接出帧。生产侧的「无 sink 回退」
 * 已按计划剥离（`sectionsOf` 只认 `pipeline`），故在这里**显式**补一节缓存——助手带单槽 memo，
 * 行为与剥离前逐字等价。段 C2 删内容类 `BufferKind` 时本包装自然失效，那些用例按批次改成交付流。
 */
const buildFrame = (...args: Parameters<typeof buildFrameRaw>) => {
  const state = args[0];
  if (state.pipeline !== undefined) return buildFrameRaw(...args);
  return buildFrameRaw(
    { ...state, pipeline: sectionsFromLocal(state.local) },
    ...(args.slice(1) as [Parameters<typeof buildFrameRaw>[1]]),
  );
};

/** P6：step 分组头的固定时间戳（本地时间 03:04:05），使分组头文本可精确断言 */
const STEP_TIME = new Date(2026, 0, 2, 3, 4, 5).getTime();
/** 期望的 step 分组头前缀（`╌╌ hh:mm:ss ⇆N #M `；回合号缺省 1——本文件的场景都在回合 1） */
const stepHead = (n: number, turn = 1): string => `╌╌ 03:04:05 ⇆${turn} #${n} `;
import type {
  InputMode,
  InputStatus,
  TurnEndReason,
} from "../src/app/state.ts";
import type { FrameRow } from "../src/renderer/screen.ts";
import { rowAnsi, rowText } from "./helpers/rowText.ts";
import { sectionsFromBuffer } from "../src/app/layout/pipeline/replay.ts";

/** 去 ANSI 取行文本 */
const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "");

/** 顶部行区域正文：取正文段（跳过状态列与分隔竖线；2026-11-05 起
 *  FRAME_RIGHT_COLS=0，区域正文宽 = historyWidth，无右缘框列；
 *  按显示宽度定位，兼容 CJK） */
function histBody(line: string, cols: number): string {
  const m = metricsFor({ rows: 24, cols });
  const start = m.statusColWidth; // 区域正文起始列（状态列与分隔竖线之后）
  const contentW = m.historyWidth; // 区域正文宽（无右缘框列扣除）
  const s = stripAnsi(line);
  let out = "";
  let w = 0; // 累计显示列（含状态列）
  for (const ch of s) {
    const cw = displayWidth(ch);
    if (w >= start + contentW) break; // 已到正文段末尾
    if (w >= start) out += ch;
    w += cw;
  }
  return out;
}

/** 区域正文内容：区域正文段（不含状态列、分隔竖线与外缘框列） */
function histContent(line: string, cols: number): string {
  return histBody(line, cols).trimEnd();
}

/** 回合区分隔行索引——对话历史 ↔ 流输出边界：左半（会话区正文）全实线 ─；
 *  turn 分隔为虚线 ╌ 不冲突；状态区上方/下方分隔是全宽 ─（更靠后，findIndex
 *  取首个即回合区分隔，故跳过 row0 顶部边框行与标题栏分隔行（history 焦点时
 *  顶部边框行也是 ─ 全；标题栏下划线在 index TITLE_BAR_ROWS=2，24/30 行终端
 *  标题栏恒为 2 行，下划线行亦为全 ─） */
function activitySepIdx(lines: string[], cols: number): number {
  return lines.findIndex((l, i) => i > TITLE_BAR_ROWS && isSepRow(l, cols));
}

/** 回合区分隔行判定：区域正文段为整行横线——焦点回合区/会话区时两端被焦点框
 *  角字覆写（┌/└/┐/┘），故允许边框类字形收尾，只要足够长的横线主体仍在 */
function isSepRow(line: string, cols: number): boolean {
  const c = histContent(line, cols)
    .replace(/── (Session|Turn|Tool) ──/, "") // #5 起分隔行左端带窗口标题
    .trim();
  return /^[─┬┴┌┐└┘├┤]+$/.test(c) && (c.match(/─/g)?.length ?? 0) >= 10;
}

/** 思考行判定：会话区正文以 2 空格缩进开头（回合区瞬态，无 [思考] 前缀）。
 *  内容行补齐到整屏宽后，空白对话行 = 空格 + 右缘框线 │，须排除（trim 后剩 │）。 */
const isThinkingRow = (l: FrameRow, cols: number): boolean => {
  const b = histBody(rowText(l), cols);
  const t = b.trim();
  return t !== "" && b.startsWith("  ") && !t.endsWith("│");
};

/** 条目 16 段 C2：节缓存里的全部节（含当前节）——内容类断言改读这里，不再读 `state.local` */
const allSectionsOf = (state: AppState) => {
  const p = sectionsOf(state);
  return [...p.sections, ...(p.current === undefined ? [] : [p.current])];
};

/** 节缓存里的全部条目（含当前节） */
const sectionItems = (state: AppState) =>
  allSectionsOf(state).flatMap((sec) => sec.items);

/** 某来源的条目文本（按节序；`state.local` 只留 UI 本地行的对照口径） */
const itemTexts = (state: AppState, source: string): string[] =>
  sectionItems(state)
    .filter((i) => i.source === source)
    .map((i) => i.text ?? "");

/** 回合分隔线行数：会话区正文段含 ≥10 个 ╌ 的行（分隔线现在是交付驱动的 pane 项，不再是缓冲行） */
const turnSepRows = (frame: FrameRow[], cols: number): number =>
  frame.filter(
    (l) => (histContent(rowText(l), cols).match(/╌/g)?.length ?? 0) >= 10,
  ).length;

/**
 * 条目 16 段 C2：生产口径的「用户输入开启回合」= 状态 action `turn-begin`（分隔线记账 /
 * 回合区滚动偏移归零 / run 边界清零）+ 节缓存交付 `turn-start`（分隔线随交付画在会话区）。
 * helper 的 `withTurnStart` 只做后者；断言状态层副作用的用例补上前者。
 */
const userTurnBegin = (state: AppState, turn?: number): AppState =>
  withTurnStart(reduceState(state, { type: "turn-begin" }), turn);

/**
 * 条目 16 段 C2：生产口径的回合结束 = `turn-end` 交付（封闭节 + 末段正文打 final + 用户块终态）
 * + 状态 action `turn-end`（虚拟速度落下限等 UI 状态；旧路径还写缓冲，内容已不承载）。
 */
const turnEnd = (state: AppState, reason?: TurnEndReason): AppState =>
  withTurnEnd(reduceState(state, { type: "turn-end", reason }), reason);

/** 帧尺寸（本条会话区断言的统一口径） */
const SIZE = { rows: 24, cols: 60 } as const;

function frameWith(rows: number, cols: number) {
  let s = initialState();
  s = reduceState(s, {
    type: "status",
    status: { time: "12:00:00", cwd: "/home/u", git: "main" },
  });
  s = withText(s, "第一行\n第二行内容");
  // 回合结束标记最终总结 → 会话区展示（流式中 assistant 在回合区）
  s = withTurnEnd(s);
  const frame = buildFrame(s, { rows, cols });
  return { s, frame };
}

test("metricsFor: 输入区 + 提示行占 1/5 且至少 2 行；会话区 = cols - 状态列", () => {
  // rows=24 → 输入区 + 提示行 = floor(24/5) = 4：输入区 3 + 提示行 1
  const m = metricsFor({ rows: 24, cols: 60 });
  assert.equal(m.footerHeight, 3, "输入区 = 4 - 提示行 1");
  assert.equal(m.topHeight, 24 - 1 - 3 - 1 - 2);
  // 按键提示行独立计入（不进 footerHeight）：输入态 hintRows=1
  const withHint = metricsFor({ rows: 24, cols: 60 }, 1, 1);
  assert.equal(withHint.footerHeight, 3);
  assert.equal(withHint.hintHeight, 1);
  // 不足时每区至少 1 行：rows=10 → 输入区 + 提示行 max(2, floor(10/5)) = 2
  const small = metricsFor({ rows: 10, cols: 60 }, 1, 1);
  assert.equal(small.footerHeight, 1, "输入区最小 1 行");
  assert.equal(small.hintHeight, 1, "提示行最小 1 行");
  assert.equal(m.historyWidth, 60 - m.statusColWidth);
  assert.equal(
    m.statusColWidth,
    Math.min(Math.max(20, Math.floor(60 / 3)), Math.max(1, 60 - 10)),
    "状态列窄列约 1/3 且最低 20 列、会话区保底 10 列",
  );
});

test("buildFrame: 四区顺序与高度正确（顶部 / 分隔线 / 状态 / 分隔线 / 输入区 3 行 + 按键提示行 1 行）", () => {
  const { s, frame } = frameWith(24, 60);
  assert.equal(frame.length, 24, "帧恰好铺满 24 行");
  // 主题给边框/分隔线上色后带 ANSI 前缀，先剥离再断言
  const plain = (l: FrameRow) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "");
  // 顶部区域：前 topHeight=17 行（24 - 状态1 - 输入3 - 提示1 - 分隔2）。
  // 对调后：历史/回合区在左（左缘框格 │）、详细状态列在右（分隔竖线在 D 列）
  const top = frame.slice(0, 17);
  assert.ok(
    top.every((l) => !plain(l).startsWith("│")),
    "默认无焦点：历史/回合区左缘框格空白占位（Tab 后 history 焦点才画 │）",
  );
  assert.ok(
    top.slice(1).every((l) => /[│─╌]/.test(plain(l))),
    "分隔竖线保留（会话区右缘/状态列左缘，内容行均有；回合区分隔行两端的角为 ┘/┐）",
  );
  // 标题栏即顶部（无独立顶部边框行）：title 占位 + 实线下划线，会话区内容在其后
  assert.ok(
    rowAnsi(top[0]!).includes("<title>"),
    "顶部首行为标题栏（会话标题占位）",
  );
  assert.ok(
    /^(── Session ──)?─+$/.test(histContent(rowAnsi(top[1]!), 60)),
    "标题栏下为实线下划线（#5 起左端为窗口标题）",
  );
  // 会话 pane 行范围（标题栏之后起、高度 = dialogueH）：内容不足一屏时自 pane 底部起排，
  // 补白在上方（条目「会话区内容不足时贴顶」）——断言收窄到该 pane，避免「错位到别处也通过」
  const paneRows = top.slice(
    2,
    2 + frameGeometry(s, { rows: 24, cols: 60 }).dialogueH,
  );
  const firstText = paneRows.findIndex((l) => rowAnsi(l).includes("第一行"));
  assert.ok(firstText >= 0, "会话区内容在会话 pane 内（标题栏之后）");
  assert.ok(
    paneRows
      .slice(0, firstText)
      .every((l) => histContent(rowAnsi(l), 60) === ""),
    "内容上方为补白（内容自 pane 底部起排）",
  );
  // 横线分隔：17 行后是分隔行，再之后状态区（短 cwd 下动态单行：env|LLM 全在一行）
  const separator1 = frame[17]!;
  assert.ok(plain(separator1).startsWith("─"), "状态区上方用 ─ 分隔");
  const status = frame[18]!;
  assert.ok(rowAnsi(status).includes("12:00:00"), "状态含时间");
  assert.ok(rowAnsi(status).includes("/home/u"), "状态含当前目录");
  assert.ok(rowAnsi(status).includes("main"), "状态含 git(branch)");
  // 标题已移入纵向状态列顶部（水平栏不再承载；此处验证水平栏不含标签行）
  assert.ok(!rowAnsi(status).includes("标题"), "水平状态行不含标题段");
  assert.ok(
    rowAnsi(status).includes("•"),
    "组内段与组间分隔统一为圆点 •（P2）",
  );
  assert.ok(!rowAnsi(status).includes("│"), "状态行内不再有竖线（P2）");
  assert.ok(rowAnsi(status).includes("none"), "LLM 组含模型思考后缀");
  // 第二个横线分隔行，然后输入区（3 行，多行框顶部对齐：首行占位提示）
  const separator2 = frame[19]!;
  assert.ok(plain(separator2).startsWith("─"), "状态区与输入区之间横线分隔");
  assert.ok(
    plain(frame[20]!).includes("Type a message..."),
    "idle 显示输入占位提示（输入区首行）",
  );
  assert.ok(plain(frame[22]!).trim() === "", "输入区第 3 行留空");
  // 按键提示行（独立区域，与输入区之间不画横线；提示行 1 至 2 行，末行起为提示）
  const hintRows = frameGeometry(initialState(), {
    rows: 24,
    cols: 60,
  }).hintHeight;
  const hintText = frame
    .slice(24 - hintRows)
    .map((l) => plain(l))
    .join("\n");
  assert.ok(
    plain(frame[24 - hintRows]!).startsWith("[> / ! $ <]") &&
      hintText.includes("[C-d]退出"),
    "提示行首行为按键提示行（模式图例前缀 + 默认提示）",
  );
});

test("输入区单字符提示符：当前模式符号（默认前景色）；状态符号渲染在用户块首行左侧", () => {
  const strip = (l: FrameRow): string =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "");
  const sgr = (l: FrameRow): string =>
    /\x1b\[38;2;\d+;\d+;\d+m/.exec(rowAnsi(l))?.[0] ?? ""; // 行内首个 SGR（行首为前导空格）
  const inputRow = (s: ReturnType<typeof initialState>): FrameRow => {
    // 输入区行号按几何反推（提示行 1 至 2 行，不能按「倒数第二行」取）
    const g = frameGeometry(s, { rows: 10, cols: 40 });
    const top = g.rows - g.statusHeight - 2 - g.footerHeight - g.hintHeight;
    return buildFrame(s, { rows: 10, cols: 40 })[top + 1 + g.statusHeight + 1]!;
  };
  /** 探针用户块文本：符号挂在用户块首行，读数前把它补到 buffer 末尾（恒在视口内） */
  const LIVE = "活跃用户块";
  /** 用户块首行所在帧行：会话区 正文段含该块文本的首行 */
  const userRow = (
    s: ReturnType<typeof initialState>,
    text: string,
  ): FrameRow => {
    const frame = buildFrame(s, { rows: 24, cols: 60 });
    const at = frame.findIndex((l) =>
      histContent(rowAnsi(l), 60).includes(text),
    );
    assert.ok(at >= 0, "用户块首行在帧内可见");
    return frame[at]!;
  };
  /** 用户块首行状态符号 + 符号的生效前景色 SGR（P1：符号 + 1 空格 = 块内 2 列前缀）。
   *  符号是块内独立染色段，其色 = 紧邻符号（中间只隔空白填充）的最近一个 SGR；
   *  回退 `?` 无色段，取到的是块默认前景色（非任何状态色）。整行最左的状态列里也有
   *  ✓/✗，故先把范围收到「本块文本之前」，只从会话区 正文段取。 */
  const mark = (
    s: ReturnType<typeof initialState>,
    text: string = "用户输入文本",
  ): { sym: string; sgr: string } => {
    const row = rowAnsi(userRow(s, text));
    const sym = histContent(row, 60).trimStart()[0] ?? "";
    const before = row.slice(0, row.indexOf(text));
    const at = before.lastIndexOf(sym);
    return {
      sym,
      sgr:
        at >= 0
          ? (/\x1b\[[0-9;]*m(?=\s*$)/.exec(before.slice(0, at))?.[0] ?? "")
          : "",
    };
  };
  /** 读数前追加一条探针用户行：流式输出会把早先的用户块推出视口；user 行不参与
   *  虚拟 token 积分（appendStream 只对 assistant/thinking 更新 runVirt），不扰相位 */
  const liveSym = (s: ReturnType<typeof initialState>): string =>
    mark(withUser(s, LIVE), LIVE).sym;
  const mk = (curMode: InputMode, status: InputStatus) =>
    reduceState(
      reduceState(withUser(initialState(), "用户输入文本"), {
        type: "input-mode",
        mode: curMode,
      }),
      { type: "input-status", status },
    );
  /** 终态用例：turn-end 的 reason 给最新未终态用户块打终态（条目 16 段 C2：终态由 `turn-end`
   *  **交付**落在节条目上，旧路径的 `{type:"turn-end"}` action 只写缓冲、已不承载内容） */
  const ended = (reason?: TurnEndReason): { sym: string; sgr: string } =>
    mark(withTurnEnd(mk("steer", "idle"), reason));
  // 单字符提示符 = 当前输入模式符号；提示符不着色（默认前景色，状态符号在用户块首行）
  assert.ok(
    strip(inputRow(mk("steer", "success"))).startsWith("> "),
    "normal 模式提示符 > ",
  );
  assert.ok(
    strip(inputRow(mk("shell", "success"))).startsWith("$ "),
    "shell 模式提示符 $ ",
  );
  assert.ok(
    strip(inputRow(mk("slash", "success"))).startsWith("/ "),
    "slash 模式提示符 / ",
  );
  assert.equal(
    sgr(inputRow(mk("shell", "success"))),
    "",
    "提示符不着色（默认前景色，状态色在用户块符号）",
  );
  // 占位提示固定
  assert.ok(
    strip(inputRow(mk("steer", "success"))).includes("Type a message..."),
    "占位提示固定",
  );

  // 状态符号在用户块首行左侧（P1，不再在状态行）：终态按 turn-end reason 打标
  assert.equal(ended("completed").sym, "✓", "成功 = 勾");
  assert.equal(ended("error").sym, "✗", "失败 = 叉");
  assert.equal(ended("aborted").sym, "■", "中止 = 实心方块");
  assert.equal(ended("blocked").sym, "?", "未映射收尾原因(blocked) = 回退问号");
  assert.equal(
    mark(mk("steer", "idle")).sym,
    "?",
    "未收到 turn/end = 回退问号",
  );
  // 运行中分两段（BACKLOG「运行状态符号分阶段」）：发送中（首字节未到）=
  // 两态等待符号（虚线圆 / 实线圆）；接收中（首字节已到）= ●/○（沿用虚拟 token 相位）
  const withBytes = (s: ReturnType<typeof initialState>) => ({
    ...s,
    runVirt: { ...s.runVirt, lastTime: 1000 },
  });
  assert.equal(
    mark(mk("steer", "running")).sym,
    "◌",
    "发送中（首字节未到）= 虚线圆（相位 0）",
  );
  assert.equal(
    mark(withBytes(mk("steer", "running"))).sym,
    "●",
    "接收中（首字节已到）= 实心圆（相位 0）",
  );
  assert.equal(mark(mk("steer", "waiting")).sym, "△", "等待交互 = 空心三角");
  // 着色：成功绿 / 失败红 / 中止灰 / 发送中黄 / 等待交互黄 / 回退占位默认前景
  const green = ended("completed").sgr;
  const red = ended("error").sgr;
  const gray = ended("aborted").sgr;
  const yellow = mark(mk("steer", "running")).sgr;
  assert.ok(green, "成功符号为绿");
  assert.ok(red, "失败符号为红");
  assert.ok(gray, "中止符号为灰");
  assert.ok(yellow, "发送中符号为黄");
  assert.notEqual(green, red, "绿红互异");
  assert.notEqual(red, yellow, "红黄互异");
  assert.notEqual(gray, green, "中止灰与成功绿互异");
  assert.equal(
    yellow,
    mark(mk("steer", "waiting")).sgr,
    "等待交互与发送中同为黄",
  );
  // 接收中按当前流类型着色：思考紫 / 正文蓝 / 工具黄 / notice 灰 / shell 青（互异）
  const kindColor = (kind: string): string =>
    mark(withBytes({ ...mk("steer", "running"), streamKind: kind } as AppState))
      .sgr;
  const kindColors = ["thinking", "assistant", "tool", "notice", "shell"].map(
    kindColor,
  );
  for (let i = 0; i < kindColors.length; i++) {
    for (let j = i + 1; j < kindColors.length; j++) {
      assert.notEqual(
        kindColors[i],
        kindColors[j],
        `接收中类型色互异 (${i}/${j})`,
      );
    }
  }
  assert.notEqual(kindColors[0], yellow, "思考紫 ≠ 发送中黄");
  assert.equal(kindColors[2], yellow, "工具黄与发送中/回退黄一致");
  // 回退占位 ? 不着色：符号沿用块默认前景色，紧随用户文本（2 列前缀结构）
  const idle = mark(mk("steer", "idle"));
  assert.ok(
    histContent(
      rowAnsi(userRow(mk("steer", "idle"), "用户输入文本")),
      60,
    ).includes("? 用户输入文本"),
    "回退占位 = 符号 + 空格 + 文本",
  );
  assert.notEqual(idle.sgr, green, "回退占位无绿");
  assert.notEqual(idle.sgr, red, "回退占位无红");
  assert.notEqual(idle.sgr, yellow, "回退占位无黄");
  assert.notEqual(idle.sgr, gray, "回退占位无灰");
  // 外部活动（thinking/tool 等 agent 活跃但尚无流式文本）→ 发送中黄两态等待符号（相位 0）
  const busy = mark(
    reduceState(mk("steer", "idle"), {
      type: "agent-status",
      status: "thinking",
    }),
  );
  assert.equal(busy.sgr, yellow, "thinking 视为运行中（发送中黄）");
  assert.equal(busy.sym, "◌", "thinking 无流式文本 = 发送中虚线圆（相位 0）");
  // 运行中符号按虚拟总 token 交替（与真实 tps 解耦）：
  // 虚拟速度 = 窗口速率估计 → 速率化 slew → clamp [MIN,MAX]；虚拟总 token = ∫虚拟速度 dt；
  // 首帧无时间基准不积分（相位 0）；速度为界内起点 MIN。
  const ascii = (chars: number): string => "x".repeat(chars);
  const busyAt = (evs: { t: number; text: string }[]): string => {
    let s = reduceState(mk("steer", "idle"), {
      type: "agent-status",
      status: "thinking",
    });
    for (const ev of evs)
      s = reduceState(s, { type: "append", text: ev.text, time: ev.t });
    return liveSym(s);
  };
  assert.equal(
    busyAt([{ t: 1000, text: ascii(64) }]),
    "●",
    "首帧无时间基准不积分 = 实心圆",
  );
  // 高速率/低速率/思考流：循环推进直到相位翻转（帧数不写死，随频率参数自适应）
  const runUntilFlip = (
    kind: "append" | "thinking",
    stepMs: number,
    text: string,
  ): { sym: string; frames: number } => {
    let s = reduceState(mk("steer", "idle"), {
      type: "agent-status",
      status: "thinking",
    });
    for (let i = 1; i <= 80; i++) {
      s = reduceState(s, { type: kind, text, time: 1000 + i * stepMs });
      const sym = liveSym(s);
      if (sym === "○") return { sym, frames: i };
    }
    return { sym: liveSym(s), frames: 80 };
  };
  // 高速率（每 0.05s 64 字符 ≈ 320 token/s）：速度爬到上限，虚拟 token 跨阈值
  const fastFlip = runUntilFlip("append", 50, ascii(64));
  assert.equal(
    fastFlip.sym,
    "○",
    `高速率最终切换空心圆（${fastFlip.frames} 帧）`,
  );
  // 低速率（每 0.5s 16 汉字 ≈ 32 token/s）：下限速度兜底仍能切换
  const slowFlip = runUntilFlip("append", 500, "中".repeat(16));
  assert.equal(
    slowFlip.sym,
    "○",
    `低速率仍切换（下限速度驱动，${slowFlip.frames} 帧）`,
  );
  // 思考流同样驱动交替
  const thinkFlip = runUntilFlip("thinking", 50, ascii(64));
  assert.equal(
    thinkFlip.sym,
    "○",
    `思考流同样驱动交替（${thinkFlip.frames} 帧）`,
  );
  // run 边界 = 两次用户输入之间：turn-end（回合结束）**不清零**（同一 run 内），
  // 下次用户输入（turn-begin clearActivity=true）才清零回到相位 0
  let tb = reduceState(mk("steer", "idle"), {
    type: "agent-status",
    status: "thinking",
  });
  tb = reduceState(tb, { type: "append", text: ascii(64), time: 1000 });
  tb = reduceState(tb, { type: "append", text: ascii(64), time: 1050 });
  const beforeTurnEnd = tb.runVirt.tokens;
  assert.ok(beforeTurnEnd > 0, "流式输出已累计虚拟 token");
  tb = turnEnd(tb);
  assert.equal(
    tb.runVirt.tokens,
    beforeTurnEnd,
    "turn-end 保留虚拟总 token（run 未结束）",
  );
  assert.equal(
    tb.runVirt.speed,
    VIRT_SPEED_MIN,
    "turn-end 仅把虚拟速度更新为下限（输出停止）",
  );
  // 用户输入开启的回合（clearActivity=true）：清零
  tb = userTurnBegin(tb);
  assert.equal(tb.runVirt.tokens, 0, "用户输入（turn-begin）清零虚拟总 token");
  assert.equal(tb.runVirt.speed, VIRT_SPEED_MIN, "用户输入重置虚拟速度为下限");
  // 核心自发回合（clearActivity=false）：属同一 run，保留
  tb = reduceState(tb, { type: "agent-status", status: "thinking" });
  tb = reduceState(tb, { type: "append", text: ascii(64), time: 2000 });
  tb = reduceState(tb, { type: "append", text: ascii(64), time: 2050 });
  const midRun = tb.runVirt.tokens;
  assert.ok(midRun > 0, "核心回合流式输出累计虚拟 token");
  tb = withTurnStart(
    reduceState(tb, { type: "turn-begin", clearActivity: false }),
  );
  assert.equal(
    tb.runVirt.tokens,
    midRun,
    "核心自发回合（clearActivity=false）不清零",
  );
  // 用户输入提交后（turn-begin 清零虚拟 token, 尚无流式文本）= 发送中两态等待符号
  tb = userTurnBegin(tb);
  tb = reduceState(tb, { type: "agent-status", status: "thinking" });
  assert.equal(liveSym(tb), "◌", "用户输入清零后回到发送中虚线圆（相位 0）");
});

test("nextRunVirt: 窗口速率估计 + 速率化 slew + 上下限 clamp（P1 时间一致 / P2 抗噪）", () => {
  // 首帧无时间基准：仅登记基准，不更新速度、不积分、窗口不累计
  const first = nextRunVirt(emptyRunVirt(), 1000, 16);
  assert.equal(first.speed, VIRT_SPEED_MIN, "首帧速度保持下限（界内起点）");
  assert.equal(first.tokens, 0, "首帧不积分");
  assert.equal(first.lastTime, 1000, "登记时间基准");
  assert.equal(first.winTokens, 0, "首帧窗口未累计（无时长基准）");
  // 持续高速（每 50ms 16 token ≈ 320 token/s）→ 爬到上限
  let v = first;
  for (let i = 0; i < 40; i++) v = nextRunVirt(v, 1000 + (i + 1) * 50, 16);
  assert.equal(v.speed, VIRT_SPEED_MAX, "高速率爬到上限");
  assert.ok(v.tokens > 0, "虚拟总 token 随积分增长");
  // 极低真实速率（1s 1 token）→ clamp 到下限
  const slow = nextRunVirt({ ...emptyRunVirt(), lastTime: 2000 }, 3000, 1);
  assert.equal(slow.speed, VIRT_SPEED_MIN, "低速率 clamp 到下限");
  assert.ok(slow.tokens > 0, "下限速度仍积分出虚拟 token");
  // 时间未推进：不更新不积分
  const same = nextRunVirt(slow, 3000, 16);
  assert.equal(same.speed, slow.speed, "时间未推进速度不变");
  assert.equal(same.tokens, slow.tokens, "时间未推进不积分");
  // 无时间（undefined）：保持现有值
  const noTime = nextRunVirt(slow, undefined, 16);
  assert.equal(noTime.speed, slow.speed, "无时间速度不变");
  // P1 速率化 slew：单帧最大移动 = VIRT_SLEW_RATE × Δt（与帧间隔成正比）
  const boom = nextRunVirt(
    { ...emptyRunVirt(), speed: VIRT_SPEED_MIN, lastTime: 4000 },
    4100,
    1000, // 巨量数据：目标必到上限，但 slew 只允许 rate×0.1
  );
  assert.equal(
    boom.speed,
    VIRT_SPEED_MIN + VIRT_SLEW_RATE * 0.1,
    "爆发帧只移动 VIRT_SLEW_RATE×Δt",
  );
  const halt = nextRunVirt(
    { ...emptyRunVirt(), speed: VIRT_SPEED_MAX, lastTime: 5000 },
    5100,
    0, // 零数据：目标下限，slew 只允许 -rate×0.1
  );
  assert.equal(
    halt.speed,
    VIRT_SPEED_MAX - VIRT_SLEW_RATE * 0.1,
    "停顿帧只移动 -VIRT_SLEW_RATE×Δt",
  );
  // P1 时间一致：同样真实速率（80 token/s）、不同 chunk 频率 → 同一时刻速度相同
  const runFixedRate = (stepMs: number, totalMs: number): number => {
    let s = nextRunVirt(emptyRunVirt(), 1000, 0); // 登记基准
    for (let ms = stepMs; ms <= totalMs; ms += stepMs) {
      s = nextRunVirt(s, 1000 + ms, (80 * stepMs) / 1000);
    }
    return s.speed;
  };
  const fastFrames = runFixedRate(10, 400);
  const slowFrames = runFixedRate(200, 400);
  assert.ok(
    Math.abs(fastFrames - slowFrames) < 0.01,
    `时间一致：10ms 帧 ${fastFrames} vs 200ms 帧 ${slowFrames}`,
  );
  // P2 抗噪：单帧异常大 chunk 不使速度越过 slew 上限（窗口稀释）
  const noisy = nextRunVirt(
    {
      ...emptyRunVirt(),
      speed: 20,
      lastTime: 7000,
      winTokens: 20 * 0.5,
      winSecs: 0.5,
    },
    7100,
    500, // 单帧 500 token（异常）：旧窗口按 exp(−Δt/τ) 稀释后并入 → 目标速率被 clamp
  );
  assert.ok(
    noisy.speed <= 20 + VIRT_SLEW_RATE * 0.1,
    "异常大 chunk 受 slew 限制",
  );
});

test("virtTick: 无数据时虚拟速度指数衰减回落到下限、虚拟总 token 持续积分（闪烁不停）", () => {
  // 无时间基准：原样返回
  const noBase = virtTick({ ...emptyRunVirt(), speed: VIRT_SPEED_MAX }, 1000);
  assert.equal(noBase.speed, VIRT_SPEED_MAX, "无时间基准速度不变");
  assert.equal(noBase.tokens, 0, "无时间基准不积分");
  // 时间未推进：原样返回
  const v0 = virtTick(
    { ...emptyRunVirt(), speed: VIRT_SPEED_MAX, lastTime: 1000 },
    2000,
  );
  const same = virtTick(v0, 2000);
  assert.equal(same.speed, v0.speed, "时间未推进速度不变");
  assert.equal(same.tokens, v0.tokens, "时间未推进不积分");
  // 6s（=τ）衰减：速度按 16 + (MAX−16)·e^(−1) 回落，token 按衰减速度积分增长
  const v1 = virtTick(
    { ...emptyRunVirt(), speed: VIRT_SPEED_MAX, lastTime: 0 },
    6000,
  );
  const expect6s =
    VIRT_SPEED_MIN + (VIRT_SPEED_MAX - VIRT_SPEED_MIN) * Math.exp(-1);
  assert.ok(
    Math.abs(v1.speed - expect6s) < 1e-6,
    `6s 后速度 ${expect6s}（实际 ${v1.speed}）`,
  );
  assert.ok(v1.speed < VIRT_SPEED_MAX, "6s 后速度已下降");
  // token 积分 = MIN·Δt + (v₀−MIN)·τ·(1−e^(−Δt/τ))
  const expectTokens =
    VIRT_SPEED_MIN * 6 +
    (VIRT_SPEED_MAX - VIRT_SPEED_MIN) * 6 * (1 - Math.exp(-1));
  assert.ok(
    Math.abs(v1.tokens - expectTokens) < 1e-6,
    `6s 积分 ${expectTokens}（实际 ${v1.tokens}）`,
  );
  // 长时间无数据：速度回落到下限附近，token 仍按下限速度持续增长
  const v2 = virtTick(v1, 6000 + 54000);
  assert.ok(
    v2.speed < VIRT_SPEED_MIN + 0.5,
    `60s 后速度接近下限（实际 ${v2.speed}）`,
  );
  assert.ok(v2.tokens > v1.tokens, "token 持续积分不停止");
  // 下限保持：速度永不低于 MIN
  const v3 = virtTick(v2, 6000 + 54000 + 60000);
  assert.ok(v3.speed >= VIRT_SPEED_MIN, "速度不低于下限");
  // 速率窗口同步衰减（忘记旧数据）
  const v4 = virtTick(
    {
      ...emptyRunVirt(),
      speed: VIRT_SPEED_MAX,
      lastTime: 0,
      winTokens: 100,
      winSecs: 1,
    },
    6000,
  );
  assert.ok(v4.winTokens < 100 && v4.winSecs < 1, "窗口随时长衰减");
});

test("运行中无数据：virt-tick 持续积分跨过阈值切换 ●/○，速度渐降但 token 不停", () => {
  const ascii = (chars: number): string => "x".repeat(chars);
  /** 状态符号在用户块首行（P1）：读数前追加探针用户行（活跃块 = buffer 末尾，恒在
   *  视口内；user 行不参与虚拟 token 积分，不扰相位），符号取该块首行首个非空格字符 */
  const LIVE = "活跃用户块";
  const sym = (s: ReturnType<typeof initialState>): string => {
    const st = withUser(s, LIVE);
    const frame = buildFrame(st, { rows: 24, cols: 60 });
    const at = frame.findIndex((l) =>
      histContent(rowAnsi(l), 60).includes(LIVE),
    );
    assert.ok(at >= 0, "活跃用户块在帧内可见");
    return histContent(rowAnsi(frame[at]!), 60).trimStart()[0] ?? "";
  };
  // 高速流式若干帧（每 50ms 16 token）：速度按 slew 速率爬升，虚拟总 token 积分
  let s = withUser(initialState(), "用户问题");
  s = reduceState(s, {
    type: "agent-status",
    status: "thinking",
  });
  s = reduceState(s, { type: "append", text: ascii(64), time: 1000 });
  for (let i = 0; i < 8; i++)
    s = reduceState(s, {
      type: "append",
      text: ascii(64),
      time: 1050 + i * 50,
    });
  // 停止时的相位取决于累计虚拟 token（参数一调就变）→ 只记基准相位，
  // 断言「无数据 tick 仍会跨过阈值翻转」
  const phaseAtStop = sym(s);
  assert.ok(
    phaseAtStop === "●" || phaseAtStop === "○",
    `停止时符号为两态之一（实际 ${phaseAtStop}）`,
  );
  const tokensAtStop = s.runVirt.tokens;
  assert.ok(tokensAtStop > 0, "已累计虚拟 token");
  // 无数据：250ms tick 持续推进（token 单调增长），若干次后跨过阈值 → 翻转
  let flipped = -1;
  for (let i = 1; i <= 20; i++) {
    s = reduceState(s, { type: "virt-tick", time: 1400 + i * 250 });
    if (sym(s) !== phaseAtStop) {
      flipped = i;
      break;
    }
  }
  assert.ok(
    flipped > 0,
    `无数据 tick 最终跨阈值翻转（第 ${flipped} 次，基准相位 ${phaseAtStop}）`,
  );
  assert.ok(s.runVirt.tokens > tokensAtStop, "虚拟总 token 持续积分不停止");
  // 长时间无数据：速度回落到下限附近，token 仍持续增长
  const tokensMid = s.runVirt.tokens;
  s = reduceState(s, { type: "virt-tick", time: 1400 + 20 * 250 + 30000 });
  assert.ok(
    s.runVirt.speed < VIRT_SPEED_MIN + 0.5,
    "长时间无数据速度回落到下限附近",
  );
  assert.ok(s.runVirt.tokens > tokensMid, "长时间无数据 token 仍增长");
});

test("usage 校准（P5）：真值/估算比例 EMA 更新 tokenCalib；无真值不校准", () => {
  let s = reduceState(initialState(), {
    type: "agent-status",
    status: "thinking",
  });
  // 估算 16 token（64 ASCII × 0.25）；真值 32 → ratio 2 → calib = 0.3×2 + 0.7×1
  s = reduceState(s, { type: "append", text: "x".repeat(64), time: 1000 });
  assert.equal(s.stepEstTokens, 16, "本 step 估算累计");
  s = reduceState(s, {
    type: "usage",
    sessionId: "s1",
    input: 100,
    output: 32,
    cacheRead: 0,
  });
  assert.ok(
    Math.abs(s.tokenCalib - 1.3) < 1e-9,
    `真值是估算 2 倍 → calib 1.3（实际 ${s.tokenCalib}）`,
  );
  assert.equal(s.stepEstTokens, 0, "校准后本 step 累计清零");
  // 估算与真值一致 → 向 1 收敛
  s = reduceState(s, { type: "append", text: "x".repeat(64), time: 1100 });
  s = reduceState(s, {
    type: "usage",
    sessionId: "s1",
    input: 100,
    output: 16,
    cacheRead: 0,
  });
  assert.ok(
    Math.abs(s.tokenCalib - 1.21) < 1e-9,
    `ratio=1 → calib 1.21（实际 ${s.tokenCalib}）`,
  );
  // 校准系数参与后续估算（P5 生效于 nextRunVirt 输入）
  const calibBefore = s.tokenCalib;
  const before = s.runVirt.winTokens;
  s = reduceState(s, { type: "append", text: "x".repeat(64), time: 1200 });
  const delta = s.runVirt.winTokens - before * Math.exp(-0.1 / VIRT_RATE_TAU);
  assert.ok(
    Math.abs(delta - 16 * calibBefore) < 1e-6,
    `窗口按校正后估算累计（实际 ${delta}）`,
  );
  // provider 未报 usage（output<=0）→ 不校准
  s = reduceState(s, { type: "append", text: "x".repeat(64), time: 1300 });
  const keep = s.tokenCalib;
  s = reduceState(s, {
    type: "usage",
    sessionId: "s1",
    input: 0,
    output: 0,
    cacheRead: 0,
  });
  assert.equal(s.tokenCalib, keep, "无真值不校准");
  assert.equal(s.stepEstTokens, 0, "step 累计仍清零");
  // 极端真值 → 校准系数 clamp 到上限
  s = reduceState(s, { type: "append", text: "x".repeat(4), time: 1400 });
  s = reduceState(s, {
    type: "usage",
    sessionId: "s1",
    input: 0,
    output: 10000,
    cacheRead: 0,
  });
  assert.equal(s.tokenCalib, TOKEN_CALIB_MAX, "校准系数 clamp 到上限");
});

test("buildFrame: 审批弹窗时输入区 + 提示行高度与输入态一致（不上下调整）", () => {
  let s = initialState();
  s = reduceState(s, {
    type: "approval",
    approval: { id: "a1", prompt: "允许?" },
  });
  // 提示行恒 1 行，面板态 footer=输入区 + 提示行高度−1，与输入态同高
  const m = metricsFor({ rows: 24, cols: 60 });
  assert.equal(m.footerHeight, 3);
  assert.equal(m.topHeight, metricsFor({ rows: 24, cols: 60 }, 1, 1).topHeight);
  const frame = buildFrame(s, { rows: 24, cols: 60 });
  assert.equal(frame.length, 24);
});

test("turn-begin: 回合开始时在会话区画分隔线；流式续写合入同一条节条目", () => {
  // 条目 16 段 C2：内容不落 `state.local`——分隔线现在是交付驱动的 pane 项（`turn-start`），
  // 非 final 的中间输出也不再被 turn-begin 从缓冲里清掉，而是留在回合区。
  let s = initialState();
  // 历史内容（用户行保留）；过程 assistant（非 final）在回合区
  s = withUser(s, "q");
  s = withText(s, "中间输出");
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    0,
    "turn-begin 前无回合分隔线",
  );
  s = withTurnStart(s);
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    1,
    "turn-begin 在会话区画出该回合的分隔线",
  );
  // 流式仍实时合入：同一块的后到片段并进同一条节条目（不新起一条 / 一行）
  s = withText(s, " more", "assistant", 0);
  assert.deepEqual(
    itemTexts(s, "assistant"),
    ["中间输出 more"],
    "流式内容仍实时合入同一条节条目",
  );
  // 中间输出所属节未打 final → 不归会话区（会话区），仍在回合区
  assert.equal(
    allSectionsOf(s).some((sec) => sec.final === true),
    false,
    "非 final 中间输出不进会话区",
  );
});

test("turn-begin: 同一回合重复交付只画一条分隔线；turn-end 不画线、末段正文打 final", () => {
  // 条目 16 段 C2：分隔线 / final 都不再有缓冲行形态，旧的 `state.local` 断言改为
  // 帧级（分隔线行数）+ 节级（final 标记）断言。原用例里「首回合空历史不画孤立分隔线」
  // 一条属 App 层判据（TUI/src/app/index.ts 的 drawsSeparator），已由 App 层用例
  // 「首回合空历史不画孤立线」覆盖，此处不再重复。
  let s = initialState();
  s = withTurnStart(s, 1);
  s = withUser(s, "q", 1);
  s = withText(s, "a");
  s = withTurnEnd(s);
  assert.ok(
    allSectionsOf(s).some(
      (sec) =>
        sec.final === true &&
        sec.items.some((item) => item.source === "assistant"),
    ),
    "turn-end 把最后一段 assistant 标为 final 总结",
  );
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    1,
    "turn-end 不画线，仅 turn-begin 画一条",
  );
  s = withTurnStart(s, 1); // 同号重复交付
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    1,
    "重复 begin 只保留一条分隔线",
  );
  s = withTurnStart(s, 2); // 对照：新回合（新号）
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    2,
    "新回合追加一条分隔线",
  );
});

test("turn-begin: 新回合不再清空回合区（内容持续可见），仅画分隔线并归零滚动", () => {
  // 条目 16 段 C2：内容都在节缓存里、`state.local` 只剩 UI 本地行，旧断言数的是缓冲行；
  // 且「新回合清空回合区瞬态」语义已由用户 2026-10-11 裁定**取消**（内容持续可见）。
  // 端到端口径见 App 层用例「回合区生命周期：新回合不再清空上一回合内容」，
  // UI 本地行的清理见 TUI/tests/buffer-retire.test.ts「用户输入开启的回合：清掉回合区提示行」。
  let s = initialState();
  s = reduceState(s, { type: "activity-scroll", delta: 5 }); // 先上滚回合区
  assert.equal(s.activityScroll, 5, "前置：回合区已上滚 5 行");
  s = withUser(s, "问题 1");
  s = withText(s, "思考 1", "reasoning");
  s = withToolCall(s, "bash", "cmd 1");
  s = withToolResult(s, true, "ok 1");
  s = reduceState(s, { type: "notice", text: "theme: dark" });
  s = withTurnEnd(s); // 回合结束：思考保留(下回合 begin 才清)，工具/notice 保留
  const textOf = (st: AppState): string =>
    buildFrame(st, SIZE)
      .map((l) => rowText(l))
      .join("\n");
  const before = textOf(s);
  assert.ok(
    before.includes("bash") &&
      before.includes("cmd 1") &&
      before.includes("ok 1"),
    "turn-end 后工具（名字 / 参数 / 结果三层行）与 notice 仍可见",
  );
  assert.ok(before.includes("思考 1"), "turn-end 后思考仍可见");
  assert.ok(
    s.local.some((l) => l.kind === "notice"),
    "notice 是 UI 本地行（不进节缓存），turn-end 后仍在 state.local",
  );
  s = userTurnBegin(s); // 新回合
  const after = textOf(s);
  assert.ok(
    after.includes("bash") && after.includes("cmd 1") && after.includes("ok 1"),
    "新回合不再清空旧工具行（内容持续可见）",
  );
  assert.ok(after.includes("思考 1"), "新回合不再清空思考（内容持续可见）");
  assert.ok(after.includes("问题 1"), "对话保留");
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    1,
    "新回合带一条分隔线",
  );
  assert.ok(
    !s.local.some((l) => l.kind === "notice"),
    "新回合清掉上一回合的 UI 本地提示行（toast 不挂上一回合的提示）",
  );
  // 滚动偏移仍归零：新回合回到跟随最新——不归零则旧偏移超出可视上限，
  // ↓ 需连续按到偏移耗尽才恢复（“向下没反应”死区）
  assert.equal(s.activityScroll, 0, "turn-begin 后 activityScroll 归零");
});

test("activityScroll 归零：turn-begin 空 buffer/已有分隔线路径 + clear-buffer", () => {
  // 空 buffer 路径：仍应归零（万一旧 state 残留偏移）
  let s = reduceState(initialState(), { type: "activity-scroll", delta: 3 });
  s = reduceState(s, { type: "turn-begin" });
  assert.equal(s.activityScroll, 0, "空 buffer turn-begin 也归零");
  // 首回合转场已画过线（turn-start 交付过）：重复 begin 不重复画线但仍归零
  // （条目 16 段 C2：分隔线不再落缓冲，「缓冲末行已是分隔线」的旧判据已不存在，
  //  等价场景改为「同一回合重复交付只画一条线 + 仍归零」）
  s = reduceState(initialState(), { type: "activity-scroll", delta: 4 });
  s = withUser(s, "q");
  s = userTurnBegin(s, 1); // 首回合转场画分隔线（生产口径：action 归零 + 交付画线）
  assert.equal(
    turnSepRows(buildFrame(s, SIZE), SIZE.cols),
    1,
    "前置：首回合转场画出一条分隔线",
  );
  s = reduceState(s, { type: "activity-scroll", delta: 2 });
  assert.equal(s.activityScroll, 2, "前置：再次上滚 2 行");
  s = reduceState(s, { type: "turn-begin" }); // 已画过线的回合再 begin
  assert.equal(s.activityScroll, 0, "已有分隔线路径同样归零");
  // /cls 清屏：回合区随之清空，偏移归零
  s = reduceState(s, { type: "activity-scroll", delta: 9 });
  s = reduceState(s, { type: "clear-buffer" });
  assert.equal(s.local.length, 0, "清屏后 buffer 空");
  assert.equal(
    buildFrame(s, SIZE)
      .map((l) => rowText(l))
      .join("\n")
      .includes("q"),
    false,
    "清屏后节缓存同源清空（旧内容不再复现）",
  );
  assert.equal(s.activityScroll, 0, "clear-buffer 后 activityScroll 归零");
});

test("turn-end 标 final：中间输出留回合区、总结进会话区；幂等与跨回合", () => {
  // 条目 16 段 C2：final 是**节**标记（旧路径是缓冲行的 `final` 字段），旧断言读 `state.local`。
  // 归属口径（panes 层）：final 节的 assistant 正文进会话区，非 final 节（思考 / 工具 / 中间
  // 输出）留回合区——故中间输出与总结用 step 边界分开（同节内则整节一起进会话区）。
  let s = initialState();
  s = withUser(s, "q");
  s = withText(s, "思考", "reasoning");
  s = withText(s, "中间回复 1");
  s = withText(s, "中间回复 2");
  s = withToolCall(s, "bash", "ls");
  s = withStep(s, 2);
  s = withText(s, "最终总结");
  // turn-end 前：无 final 节（中间输出在回合区）
  assert.equal(
    allSectionsOf(s).filter((sec) => sec.final === true).length,
    0,
    "回合进行中无 final 节（中间输出在回合区）",
  );
  s = withTurnEnd(s);
  const finals = allSectionsOf(s).filter((sec) => sec.final === true);
  assert.equal(finals.length, 1, "仅最后一段 assistant 所在节标 final");
  assert.equal(
    finals[0]!.items.filter((item) => item.source === "assistant").at(-1)?.text,
    "最终总结",
    "final 节里最后一段正文是总结",
  );
  // 幂等：再次 turn-end 不新增 final 节
  s = withTurnEnd(s);
  assert.equal(
    allSectionsOf(s).filter((sec) => sec.final === true).length,
    1,
    "重复 turn-end 幂等",
  );
  // 帧级：总结进会话区（会话区），中间输出与思考留回合区
  const rows = buildFrame(s, SIZE).map((l) =>
    histContent(rowText(l), SIZE.cols),
  );
  assert.ok(
    rows.some((r) => r.includes("最终总结")),
    "final 总结在帧内可见",
  );
  assert.ok(
    rows.some((r) => r.includes("中间回复 1")),
    "非 final 中间输出留在回合区",
  );
  assert.ok(
    rows.some((r) => r.includes("思考")),
    "思考留在回合区",
  );
  // 新回合 turn-begin：final 节保留（会话区），非 final 中间输出也不清（内容持续可见）
  s = withTurnStart(s);
  assert.equal(
    allSectionsOf(s).filter((sec) => sec.final === true).length,
    1,
    "final 总结保留（会话区）",
  );
  assert.ok(
    itemTexts(s, "assistant").includes("中间回复 1"),
    "非 final 中间输出不被清（2026-10-11 裁定：取消新回合清空语义）",
  );
});

test("turn-end 无模型正文：不标 final（纯工具/思考回合）", () => {
  let s = initialState();
  s = withUser(s, "q");
  s = withToolCall(s, "bash", "ls");
  s = withTurnEnd(s);
  assert.equal(
    s.local.filter((l) => l.final).length,
    0,
    "无 assistant 输出时不产生 final 行",
  );
});

test("appendStream 不修改旧 state 的行对象（节条目同样不可变）", () => {
  // 条目 16 段 C2：内容不再有缓冲行形态，旧断言读 `state.local` 的行对象；
  // 等价不变量搬到节条目上：续写交付不改旧 state 的条目，且新条目是新对象。
  let s = initialState();
  s = withText(s, "原文");
  const beforeItem = sectionItems(s)[0]!;
  assert.equal(beforeItem.text, "原文");
  // 同块续写（index 不变）= 旧 `appendStream` 的合入路径
  const next = withText(s, "续写", "assistant", 0);
  assert.equal(beforeItem.text, "原文", "旧条目对象未被就地修改");
  assert.equal(sectionItems(s)[0]!.text, "原文", "旧 state 的节缓存保持不变");
  assert.equal(sectionItems(next)[0]!.text, "原文续写", "续写合入同一条目");
  assert.notEqual(sectionItems(next)[0], beforeItem, "新条目是新对象");
});

test("truncateToWidth: 按显示宽度截断，不切半个 CJK", () => {
  assert.equal(truncateToWidth("中文abc", 4), "中文");
  assert.equal(truncateToWidth("abcdef", 3), "abc");
  assert.equal(truncateToWidth("abc", 0), "");
});

test("renderStatusLine: model 段 provider 紫、模型名青，路径段染蓝（无亮色系）", () => {
  const lines = renderStatusLine(
    {
      time: "10:00",
      cwd: "~/proj",
      git: "main",
      model: "ustc/deepseek-v4-flash:max",
      contextLen: "123",
      cacheHit: "87%",
    },
    80,
  );
  const text = lines.map((l) => rowAnsi(l)).join("\n");
  assert.ok(
    text.includes("\x1b[38;2;197;130;237m"),
    "应有紫色(magenta #C582ED)",
  );
  assert.ok(text.includes("\x1b[38;2;100;214;230m"), "应有青色(cyan #64D6E6)");
  assert.ok(
    text.includes("\x1b[38;2;90;152;243m"),
    "路径段应染蓝(blue #5A98F3)",
  );
  const visible = text.replace(/\x1b\[[0-9;]*m/g, "");
  assert.ok(visible.includes(":on"), "开启思考并入 model 段（:on 后缀保尾）");
  assert.ok(!visible.includes(":max"), "思考状态以 on/off/none 取代实际等级名");
});

test("renderStatusLine: 相邻段颜色不同且不含红/黄/绿状态色", () => {
  const lines = renderStatusLine(
    {
      time: "10:00",
      cwd: "~/proj",
      git: "feature/x",
      model: "deepseek/deepseek-v4-pro:max",
      modelThinking: "max",
      contextLen: "123",
      cacheHit: "87%",
    },
    160,
  );
  assert.equal(lines.length, 1, "宽屏应单行");
  const sgrs = [
    ...rowAnsi(lines[0]!).matchAll(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g),
  ].map((m) => {
    const h = (n: string): string => Number(n).toString(16).padStart(2, "0");
    return `#${h(m[1]!)}${h(m[2]!)}${h(m[3]!)}`.toUpperCase();
  });
  assert.ok(sgrs.length >= 4, `应有多个着色段: ${sgrs.join(",")}`);
  for (let i = 0; i < sgrs.length - 1; i++) {
    if (sgrs[i] === sgrs[i + 1]) {
      // dark 基底 foreground=#C9DCDE=ansi[7]，边框 border 同取 ansi[7]
      // （用户指定正文/边框同色），仅允许该对相邻同色；其余相邻段必须可区分
      assert.equal(sgrs[i], "#C9DCDE", `仅允许基底/边框同色对`);
    }
  }
  for (const c of sgrs) {
    // dark 主题红/黄/绿：#FD0013 / #E9C944 / #61D383——状态行段不使用状态色
    assert.ok(
      !/#FD0013|#E9C944|#61D383/.test(c),
      `不应使用状态色(红/黄/绿): ${c}`,
    );
  }
});

test("renderStatusLine: 超宽溢出到多行，不丢段且每行不超宽", () => {
  const lines = renderStatusLine(
    {
      time: "12:00:00",
      cwd: "/very/long/path/that/exceeds/width",
      git: "main *",
      model: "deepseek",
      contextLen: "12345",
      cacheHit: "87%",
    },
    20,
  );
  // 极端窄屏：分组折行 + 单组超宽组内压缩（cwd 保尾 / model 保后缀），行不超宽
  assert.ok(lines.length >= 2, "窄屏应折行为多行");
  const joined = lines.map((l) => rowAnsi(l)).join("\n");
  assert.ok(joined.includes("12:00:00"), "时间保留");
  assert.ok(joined.includes("87%"), "缓存命中保留");
  assert.ok(joined.includes(":none"), "model 段思考后缀保尾保留");
  for (const l of lines) {
    const visible = rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "");
    assert.ok(visible.length <= 20, `行超宽: ${visible}`);
  }
});

test("会话流：用户靠右、模型靠左，用户续行保持右侧缩进(块右对齐、内部左对齐)", () => {
  let s = initialState();
  s = withUser(
    s,
    "用户消息很长用于验证会话区的右侧缩进和续行换行行为这是一段更长的内容",
  );
  s = withText(s, "模型回答");
  // 回合结束：最后一段 assistant 标为 final 总结 → 会话区展示
  s = withTurnEnd(s);
  // 标题栏占左列顶部 2 行：加高终端（rows=24 → dialogueH=5）保证用户块全部可见
  const top = buildFrame(s, { rows: 24, cols: 40 }).slice(0, 10);
  const plain = (line: FrameRow): string =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, "");
  const visible = top.map(plain);
  // 长消息占满最大正文宽 ⟹ 左边界 = 历史宽 - userMaxBodyWidth
  const m = metricsFor({ rows: 24, cols: 40 });
  const hist = m.historyWidth;
  const pad = hist - userMaxBodyWidth(hist, DEFAULT_MESSAGE_GUTTER);
  assert.equal(pad, DEFAULT_MESSAGE_GUTTER, "长消息左边界应为 gutter");
  // 右侧竖线占 2 列、块整体右对齐 → 左侧可见空位 = gutter - 2
  const userPrefix = " ".repeat(DEFAULT_MESSAGE_GUTTER - 1);
  const userRows = visible.filter((line) => {
    const body = histBody(line, 40);
    return body.startsWith(userPrefix) && body.slice(userPrefix.length).trim();
  });
  assert.ok(userRows.length >= 2, "用户长消息应至少产生两行");
  assert.ok(
    userRows.every((line) => histBody(line, 40).startsWith(userPrefix)),
  );
  assert.ok(
    visible.some(
      (line) =>
        // 会话区外壳 prefix = `┃`（竖线后直接接正文，不带空格）
        line.includes("模型回答") && histBody(line, 40).startsWith("┃模型"),
    ),
  );
});

test("renderStatusLine: 长 cwd 按余宽保尾截断，行1 预算内单行容纳", () => {
  const lines = renderStatusLine(
    {
      time: "10:00",
      cwd: "0123456789ABCDEF", // 16 字符，超出窄宽行1 余宽
      git: "main",
      model: "deepseek",
      modelThinking: "off", // 支持思考模型但当前未开启
      contextLen: "123",
      cacheHit: "87%",
    },
    24,
  );
  // 窄屏单组(环境)超行宽 → 组内压缩，cwd 保尾截断；LLM 组折行
  assert.ok(lines.length >= 2, `窄屏应折为多行 (got ${lines.length} lines)`);
  const joined = lines.map((l) => rowAnsi(l)).join("\n");
  const visible = joined.replace(/\x1b\[[0-9;]*m/g, "");
  assert.ok(
    visible.includes("deepseek:off"),
    "支持但未开启并入 model 段显示 off",
  );
  assert.ok(visible.includes("…"), "cwd 过长应出现省略号");
  assert.ok(!visible.includes("0123456789ABCDEF"), "cwd 不应原样整段保留");
  assert.ok(visible.includes("9ABCDEF"), "cwd 截断应保留路径尾部");
  for (const l of lines) {
    assert.ok(
      rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "").length <= 24,
      `行不应超宽: ${rowAnsi(l)}`,
    );
  }
});

test("renderStatusLine: 超长 git 折行完整保留（不截断）", () => {
  const lines = renderStatusLine(
    {
      time: "10:00",
      cwd: "~/p",
      git: "feature/very-long-branch-name",
      model: "deepseek",
      contextLen: "123",
      cacheHit: "87%",
    },
    44,
  );
  // 完整优先：单组放得下就完整显示并折行，不截断内容（标题已移入状态列，不再占水平栏宽度）
  assert.ok(lines.length >= 2, `应折行为多行 (got ${lines.length} lines)`);
  const visible = lines
    .map((l) => rowAnsi(l))
    .join("\n")
    .replace(/\x1b\[[0-9;]*m/g, "");
  assert.ok(
    visible.includes("feature/very-long-branch-name"),
    "超长分支名完整保留",
  );
  for (const l of lines) {
    assert.ok(
      rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "").length <= 44,
      `行不应超宽: ${rowAnsi(l)}`,
    );
  }
});

test("renderStatusLine: 宽度足够时各段完整显示不省略号", () => {
  // 回归：宽屏不应因固定预算把 model/git/cwd 截断隐藏
  const cwd = "/home/user/projects/very/long/path/component";
  const lines = renderStatusLine(
    {
      time: "10:00",
      cwd,
      git: "feature/very-long-branch",
      model: "ustc/deepseek-v4-pro:high",
      modelThinking: "high",
      contextLen: "123",
      cacheHit: "87%",
    },
    160,
  );
  assert.equal(lines.length, 1, "宽屏完整单行(env|LLM 分组)");
  const visible = lines
    .map((l) => rowAnsi(l))
    .join("\n")
    .replace(/\x1b\[[0-9;]*m/g, "");
  assert.ok(visible.includes("ustc/deepseek-v4-pro:high"), "model 全名完整");
  assert.ok(visible.includes(cwd), "cwd 完整");
  assert.ok(visible.includes("feature/very-long-branch"), "git 完整");
  assert.ok(!visible.includes("…"), "宽度足够时不应出现省略号");
});

test("renderStatusLine: 思考后缀 none/off/on/实际等级名", () => {
  // none=不支持；off=支持未开；on=单等级开启；等级名=多等级开启（modelThinking 显式驱动）
  const cases: Array<[string, string]> = [
    ["none", "deepseek:none"],
    ["off", "deepseek:off"],
    ["on", "deepseek:on"],
    ["high", "deepseek:high"],
  ];
  for (const [mt, expect] of cases) {
    const lines = renderStatusLine(
      {
        time: "10:00",
        cwd: "~/p",
        git: "main",
        model: "deepseek",
        modelThinking: mt,
        contextLen: "123",
        cacheHit: "87%",
      },
      80,
    );
    const visible = lines
      .map((l) => rowAnsi(l))
      .join("")
      .replace(/\x1b\[[0-9;]*m/g, "");
    assert.ok(
      visible.includes(expect),
      `modelThinking=${mt} 应显示 ${expect} (got ${visible})`,
    );
  }
});

test("会话流：短用户消息为右对齐收缩块，右缘竖线贴会话区右缘", () => {
  let s = initialState();
  s = withUser(s, "你好");
  const plain = buildFrame(s, { rows: 10, cols: 40 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const row = plain.find((l) => l.includes("你好"))!;
  assert.ok(!row.startsWith("|"), "最左侧无插件竖线");
  // 2026-11-05 起 FRAME_RIGHT_COLS=0：用户块右缘竖线贴屏幕最右列，整行铺满 40 列
  assert.equal(displayWidth(row), 40, "短消息整行铺到屏幕最右列");
  const hc = histContent(row, 40);
  assert.ok(hc.trimEnd().endsWith("┃"), "右缘为青色竖线");
  // 收缩块：块宽 = 符号 2 + 正文 4 + 竖线 1，整块靠右 → 正文左侧留白由面板宽决定
  assert.ok(
    hc.indexOf("你好") > DEFAULT_MESSAGE_GUTTER,
    "收缩块整体靠右（正文左缘远离 gutter）",
  );
  assert.equal(
    hc.trimEnd().indexOf("┃"),
    hc.trimEnd().length - 1,
    "竖线贴块右缘（即贴面板右缘）",
  );
});

test("会话流：用户消息软换行续行共享同一左边界；显式换行另起一个右对齐收缩块", () => {
  let s = initialState();
  s = withUser(
    s,
    "第一行内容\n第二行更长的内容会触发软换行继续向下一行展示直到超出三十六列宽度限制为止",
  );
  // 标题栏占左列顶部 2 行：加高终端（rows=24 → dialogueH=5）保证首行块可见；
  // cols=50（状态列最低 20 → 会话区 30）确保两个用户块都在可视窗口内
  const plain = buildFrame(s, { rows: 24, cols: 50 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const rows = plain.filter(
    (l) => l.includes("第一行") || l.includes("第二行") || l.includes("展示"),
  );
  assert.ok(rows.length >= 3, "应至少三行(显式换行 1 + 软换行 2)");
  // 左边界按会话区正文量测（跳过状态列）：appendStream 按 \n 拆出独立块，
  // 每个块各自右对齐（左缘随块宽不同），块内软换行续行共享同一左边界
  const indents = rows.map((l) => {
    const b = histBody(l, 50);
    return b.length - b.trimStart().length;
  });
  assert.equal(
    new Set(indents.slice(1)).size,
    1,
    `软换行续行共享同一左边界: ${indents}`,
  );
});
test("会话流：用户消息软换行竖线固定在块右缘（不随行尾）", () => {
  let s = initialState();
  // 单条消息软换行成不等宽两行：续行内容短，竖线应补空格对齐到块右缘
  s = withUser(s, "a".repeat(40));
  const plain = buildFrame(s, { rows: 24, cols: 40 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const rows = plain.filter((l) => l.includes("aaaa"));
  assert.ok(rows.length >= 2, "应软换行成至少两行");
  const cols = rows.map((l) => histBody(l, 40).lastIndexOf("┃"));
  assert.equal(
    new Set(cols).size,
    1,
    `换行后竖线应在同一列(块右缘)而非跟随行尾: ${cols}`,
  );
});
test("会话流：用户块与回答/思考之间恰有一行空行；无回复或紧跟分隔线时不加空行", () => {
  // user → assistant：恰有一行空白
  let s = initialState();
  s = withUser(s, "问题");
  s = withText(s, "答案");
  // 回合结束：答案标 final → 会话区展示
  s = withTurnEnd(s);
  // 标题栏占左列顶部 2 行：加高终端（rows=19 → dialogueH=3）保证问题+空行+答案可见
  let plain = buildFrame(s, { rows: 19, cols: 40 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const ui = plain.findIndex((l) => l.includes("问题"));
  const ai = plain.findIndex((l) => l.includes("答案"));
  assert.ok(ui >= 0 && ai > ui);
  const between = plain.slice(ui + 1, ai);
  assert.equal(between.length, 1, "用户与答案之间应恰有一行");
  assert.equal(
    histContent(between[0]!, 40),
    "",
    "该行为裸空行（留白行不挂正文块竖线，状态列外无其它内容）",
  );
  assert.ok(!between[0]!.startsWith("|"), "空行最左侧无插件竖线");

  // user → thinking：思考归属回合区（分隔线之下展示），不再要求与用户消息间空行
  let t = withUser(initialState(), "q");
  t = withText(t, "思考中", "reasoning");
  plain = buildFrame(t, { rows: 16, cols: 40 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const tt = plain.findIndex((l) => l.includes("思考中"));
  assert.ok(tt >= 0, "思考应在帧内可见");
  assert.ok(
    plain.slice(0, tt).some((l2) => l2.includes("─")),
    "思考应位于回合区实线分隔之下",
  );

  // 回合区分隔线：灰色实线（ANSI 直方）；turn 分隔线灰色虚线；状态行上 = 下 -
  // 标题栏下划线行也是全 ─（index 2），须跳过以定位真正的回合区分隔行
  const graySGR = "\x1b[38;2;";
  const dt = buildFrame(withText(initialState(), "x", "reasoning"), {
    rows: 16,
    cols: 40,
  });
  const dotRaw = dt.find(
    (l, i) => i > TITLE_BAR_ROWS && /^─+$/.test(histContent(rowAnsi(l), 40)),
  );
  assert.ok(dotRaw, "回合区分隔线为实线");
  assert.ok(
    rowAnsi(dotRaw!).includes(graySGR),
    "回合区分隔线为灰色（含 truecolor SGR）",
  );
  let ts = withText(initialState(), "正文");
  ts = withTurnEnd(ts); // 正文标 final 进会话区
  ts = withTurnStart(ts);
  const turnRaw = buildFrame(ts, { rows: 10, cols: 40 }).find((l) =>
    /^╌+$/.test(histContent(rowAnsi(l), 40)),
  );
  assert.ok(turnRaw, "turn 分隔线(虚线)仍在会话区");
  assert.ok(
    rowAnsi(turnRaw!).includes(graySGR),
    "turn 分隔线为灰色（含 truecolor SGR）",
  );
  const st = buildFrame(withText(initialState(), "x", "reasoning"), {
    rows: 16,
    cols: 40,
  }).map((l) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""));
  // 状态行定位（P1）：状态行不再以「符号 + 空格 + │」起头（符号已移到用户块首行、
  // 组间改 • 分隔），改按状态区三段结构定位——上分隔行 / 状态行 / 下分隔行
  const seps = st
    .map((l, i) => (i > TITLE_BAR_ROWS && isSepRow(l, 40) ? i : -1))
    .filter((i) => i >= 0);
  const pair = seps.findIndex((i, k) => seps[k + 1] === i + 2);
  assert.ok(pair >= 0, "状态区上下分隔行存在");
  const statIdx = seps[pair]! + 1;
  assert.ok(
    st[statIdx]!.includes("•"),
    "状态行在上下分隔行之间（组间 • 分隔）",
  );
  assert.ok(st[statIdx - 1]!.trimStart().startsWith("─"), "状态行上方 ─ 分隔");
  assert.ok(
    st[statIdx + 1]!.trimStart().startsWith("─"),
    "状态行下方仍 ─ 分隔",
  );

  // user → 下回合 begin 分隔线：不加空行
  let u = withUser(initialState(), "孤立");
  u = withTurnEnd(u);
  u = withTurnStart(u);
  // cols=40（历史宽 20）：该宽度下用户块「孤立」单行可见、与后续分隔线相邻
  plain = buildFrame(u, { rows: 20, cols: 40 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const uu = plain.findIndex((l) => l.includes("孤立"));
  assert.ok(uu >= 0, "user 行需可见（窗口高度合适）");
  const nextU = plain[uu + 1] ?? "";
  assert.ok(nextU.includes("╌"), "user 后紧跟 turn 分隔线(虚线)，无空行");
});

test("会话流：模型回复尾部空行不显示；正文段落间空行保留", () => {
  // 流式正文块以换行结尾 → appendStream 会留末尾空 assistant 行；
  // 下回合分隔线应紧贴正文末行，不留多余空白
  let s = initialState();
  s = withUser(s, "问题");
  s = withText(s, "第一段\n");
  s = withText(s, "第三段\n");
  s = withTurnEnd(s); // 正文标 final → 会话区
  s = withTurnStart(s);
  // 标题栏占左列顶部 2 行：回合区 1/2 后加高终端（rows=24 → dialogueH=6）保证正文尾段可见
  const plain = buildFrame(s, { rows: 24, cols: 40 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const codeIdx = plain.findIndex((l) => l.includes("第三段"));
  // 会话区内的 turn 分隔线（灰色虚线 ╌）；底部全屏横线不在此列
  // 分隔线行 = 会话区正文全为 `╌`（回合区分隔为全 ─、顶部边框行 i>0 排除，均不冲突）
  const sepIdx = plain.findIndex(
    (l, i) => i > 0 && /^╌+$/.test(histContent(l, 40)),
  );
  assert.ok(codeIdx >= 0 && sepIdx > codeIdx, "正文与分隔线都应存在且顺序正确");
  const gap = plain.slice(codeIdx + 1, sepIdx);
  assert.equal(gap.length, 0, "回复末尾不留空行：正文末行后直接分隔线");

  // 正文段落之间的空行（一段\n\n二段）必须保留
  let p = initialState();
  p = withText(p, "一段\n\n二段\n");
  p = withTurnEnd(p); // 正文标 final → 会话区
  const plainP = buildFrame(p, { rows: 24, cols: 40 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const i1 = plainP.findIndex((l) => l.includes("一段"));
  const i2 = plainP.findIndex((l) => l.includes("二段"));
  assert.ok(i1 >= 0 && i2 > i1);
  assert.equal(i2 - i1, 2, "两段正文之间的空行保留");
});

test("会话流：思考在回合区按视口截断；正文(输出)到达保留、turn-end 与下回合仍保留", () => {
  let s = initialState();
  s = withText(s, "t1\nt2\nt3\nt4\nt5\nt6", "reasoning");
  const frame = buildFrame(s, { rows: 16, cols: 60 });
  const thinkingLines = frame.filter((l) => isThinkingRow(l, 60));
  // 回合区视口 = activityH 行（rows=16 → activityH=4）：只显示最近 4 行，可滚动回看
  assert.ok(thinkingLines.length <= 4, "思考最多占满回合区视口");
  assert.ok(frame.some((line) => rowAnsi(line).includes("t6")));
  assert.ok(!frame.some((line) => rowAnsi(line).includes("t1")));

  // 条目 16 段 C2：思考不再有缓冲行形态，保留判据改读节缓存（旧的 `state.local` 的
  // `kind === "thinking"` 不再存在）
  s = withText(s, "正文");
  assert.ok(
    itemTexts(s, "reasoning").includes("t1\nt2\nt3\nt4\nt5\nt6"),
    "正文到达后思考仍保留（思考/中间输出属回合区，总结属会话区）",
  );

  s = withText(s, "残留思考", "reasoning");
  s = withTurnEnd(s); // 输出结束：不立即清空
  assert.ok(
    itemTexts(s, "reasoning").includes("残留思考"),
    "turn-end 后思考保留显示（输出结束后不立即清空）",
  );
  s = withTurnStart(s); // 下回合：2026-10-11 裁定取消「新回合清空回合区」→ 仍保留
  assert.ok(
    itemTexts(s, "reasoning").includes("残留思考"),
    "下回合后思考仍保留（内容持续可见）",
  );
});

test("会话流：思考不再单独折叠，回合区整体按视口高度截断（可滚动回看）", () => {
  // rows=24 → contentTopH=16 → activityH=8：12 行思考 → 视口显示最近 8 行，无折叠提示
  let s = initialState();
  for (let i = 1; i <= 12; i++) {
    // 两位零填充：避免 "a1" 误匹配前缀 "a12"
    s = withText(s, `a${String(i).padStart(2, "0")}\n`, "reasoning");
  }
  const frame = buildFrame(s, { rows: 24, cols: 60 });
  const thinking = frame.filter((l) => isThinkingRow(l, 60));
  assert.ok(
    thinking.length <= 8,
    "回合区视口=activityH（rows=24 → activityH=8），实际:" + thinking.length,
  );
  assert.ok(frame.some((line) => rowAnsi(line).includes("a12")));
  assert.ok(!frame.some((line) => rowAnsi(line).includes("a01")));
});
test("会话流：窄终端仍保留用户与思考文本", () => {
  let s = initialState();
  s = withUser(s, "用户");
  s = withText(s, "思考", "reasoning");
  // 标题栏占左列顶部：加高到 rows=17（cols=8 时状态行折 2 行，dialogueH=2）
  // 保证用户块两行（窄列换行）可见
  const plain = buildFrame(s, { rows: 17, cols: 8 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const narrowJoined = plain.join("");
  assert.ok(narrowJoined.includes("用") && narrowJoined.includes("户"));
  assert.ok(narrowJoined.includes("思") && narrowJoined.includes("考"));
});

test("会话流：cols=2 极限宽度不丢失宽字符", () => {
  const s = withUser(initialState(), "中");
  const plain = buildFrame(s, { rows: 20, cols: 2 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  assert.ok(plain.some((line) => line.includes("中")));
});

test("会话流：turn 分隔线在会话区铺满宽度", () => {
  let s = withUser(initialState(), "x");
  s = withTurnEnd(s);
  const plain = buildFrame(s, { rows: 10, cols: 20 }).map((line) =>
    rowAnsi(line).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  assert.ok(
    plain.some((line) => line.length === 20 && line.includes("─".repeat(18))),
  );
});

test("交错布局：模型正文右缘保留与用户块左缘对称的空位(gutter)；用户块仍贴右缘", () => {
  const strip = (l: string): string => l.replace(/\x1b\[[0-9;]*m/g, "");
  // cols=40 → historyWidth 依 metricsFor；文字排版宽 = 正文宽（无右缘留白）
  const m = metricsFor({ rows: 16, cols: 40 });
  const textW = regionColumnWidth(m.historyWidth);
  // 会话区外壳 prefix = `┃`（1 列，竖线后直接接正文）；右缘 suffix = gutter − 1 个空格
  const BODY_BAR = 1;
  const bodyW = textW - DEFAULT_MESSAGE_GUTTER;
  let s = initialState();
  s = withText(s, "0123456789012345678901234567890123456789");
  s = withTurnEnd(s); // 正文标 final → 会话区
  // 标题栏占左列顶部 2 行：加高终端（rows=16 → dialogueH=2）保证两行正文可见
  const rows = buildFrame(s, { rows: 16, cols: 40 })
    .map((l) => strip(rowAnsi(l)))
    .filter((l) => /[0-9]/.test(l));
  assert.ok(rows.length >= 2, "超 gutter 宽的正文应软换行");
  for (const l of rows) {
    const body = histContent(l, 40);
    // 助手行含左侧竖线（`┃` 1 列），正文本身仍 ≤ bodyW
    assert.ok(
      body.length <= bodyW + BODY_BAR,
      `正文行右侧保留 gutter，不顶满右缘: ${l}`,
    );
  }
  const first = histContent(rows[0]!, 40);
  assert.equal(
    first.length,
    bodyW + BODY_BAR,
    `默认 gutter=4：正文(含左侧竖线) = 排版宽 − gutter（右缘留 3 列文字留白）`,
  );
  // 用户块铺满宽度：右缘竖线贴会话区右缘（不随内容宽收缩）
  let u = initialState();
  u = withUser(u, "hi");
  const uf = buildFrame(u, { rows: 11, cols: 40 })
    .map((l) => strip(rowAnsi(l)))
    .find((l) => l.includes("hi"));
  assert.ok(
    uf !== undefined && histContent(uf, 40).trimEnd().endsWith("┃"),
    "用户块右缘为青色竖线",
  );
});

test("交错布局：messageGutter 配置生效——gutter=0 时正文顶满会话区右缘", () => {
  const strip = (l: string): string => l.replace(/\x1b\[[0-9;]*m/g, "");
  let s = initialState(undefined, { messageGutter: 0 });
  s = withText(s, "0123456789012345678901234567890123456789");
  const rows = buildFrame(s, { rows: 16, cols: 40 })
    .map((l) => strip(rowAnsi(l)))
    .filter((l) => /[0-9]/.test(l));
  const m = metricsFor({ rows: 16, cols: 40 });
  // gutter=0 → 正文顶满文字排版宽（区域正文宽，无右缘留白）
  const textW = regionColumnWidth(m.historyWidth);
  assert.ok(rows.length >= 2, "40 字符在窄历史宽下软换行");
  const body = histContent(rows[0]!, 40);
  assert.equal(
    body.length,
    textW,
    "gutter=0 时正文顶满文字排版宽（右侧仍留文字留白 + 焦点框列）",
  );
});

test("交错布局：用户块平衡折行后各行等宽且右缘对齐（gutter=4）", () => {
  const strip = (l: string): string => l.replace(/\x1b\[[0-9;]*m/g, "");
  // 静态用户行（120 个无断点字符）：窄窗下按平衡折行收窄列宽
  const rows = [{ text: "U".repeat(120), kind: "user", turn: 1 }] as never;
  const s = {
    ...initialState(),
    pipeline: sectionsFromBuffer(rows, { history: true }),
  };
  const frame = buildFrame(s, { rows: 24, cols: 60 }).map((l) =>
    strip(rowAnsi(l)),
  );
  const uRows = frame.filter((l) => l.includes("U"));
  assert.ok(uRows.length >= 2, "窄窗下用户块折成多行");
  const counts = uRows.map(
    (line) => Array.from(line).filter((c) => c === "U").length,
  );
  assert.equal(
    new Set(counts).size,
    1,
    `各行字符数一致: ${JSON.stringify(counts)}`,
  );
  // 右缘对齐：每行最后一个 U 的屏幕列相同
  const endCol = (line: string): number => {
    let col = 0;
    let last = -1;
    for (const c of [...line]) {
      if (c === "U") last = col;
      col += displayWidth(c);
    }
    return last;
  };
  const ends = uRows.map(endCol);
  assert.equal(new Set(ends).size, 1, `右缘对齐: ${JSON.stringify(ends)}`);
});

test("交错布局：多行输入为一块——块内行首左对齐、块铺满宽度、右缘竖线同列", () => {
  const strip = (l: string): string => l.replace(/\x1b\[[0-9;]*m/g, "");
  const cols = 60;
  // 三行显式换行（最长行 24 列 < 上限 33 → 块不顶左边界，左缘由块宽决定）
  let s = initialState();
  s = withUser(s, "短\n中等长度的一行\n最长的一行内容ABCDEFGHIJ");
  s = withText(s, "好");
  s = withTurnEnd(s);
  // 条目 16 段 C2：一次输入 = 一条**节条目**（显式换行保留在条目文本内，不再拆成多条 user 行；
  // 旧断言读 `state.local` 的 user 行）
  const userItems = sectionItems(s).filter((i) => i.source === "user");
  assert.equal(userItems.length, 1, "多行输入只占一条节条目");
  assert.ok((userItems[0]!.text ?? "").includes("\n"), "换行保留在条目文本内");

  const rows = buildFrame(s, { rows: 24, cols })
    .map((l) => strip(rowAnsi(l)))
    .filter((l) => /短|中等长度的一行|最长的一行内容/.test(l));
  assert.equal(rows.length, 3, "三行都在同一块内可见");
  const body = (l: string): string => histContent(l, cols);
  const lead = (l: string): number =>
    displayWidth(body(l)) - displayWidth(body(l).trimStart());
  const barCol = (l: string): number => {
    let col = 0;
    for (const c of [...body(l)]) {
      if (c === "┃") return col;
      col += displayWidth(c);
    }
    return -1;
  };
  // 块内**正文**行首左对齐（首行与续行正文同列）+ 右缘竖线同列（块宽 = 最长行 + 1 列竖线）；
  // P1/P7 起首行状态符号独立成格（2 列：符号 + 空格）占左侧留白，故首行 lead 比正文列小 2
  assert.deepEqual(
    [lead(rows[1]!), lead(rows[2]!)],
    [lead(rows[0]!) + 2, lead(rows[0]!) + 2],
    "块内正文各行行首左对齐（符号贴在首行正文左侧的留白里）",
  );
  assert.deepEqual(
    [barCol(rows[1]!), barCol(rows[2]!)],
    [barCol(rows[0]!), barCol(rows[0]!)],
    "块右缘竖线同列",
  );
  // 收缩块：块宽 = 最长行 + 符号 2 + 竖线 1，整块靠右 → 正文左缘随最长行推左，竖线贴右缘
  const textW = regionColumnWidth(metricsFor({ rows: 24, cols }).historyWidth);
  assert.ok(
    lead(rows[2]!) > DEFAULT_MESSAGE_GUTTER,
    "收缩块整体靠右（正文左缘远离 gutter）",
  );
  assert.equal(
    barCol(rows[2]!),
    textW - 1,
    "右缘竖线贴文字右缘（块宽 = 最长行 + 符号 + 竖线）",
  );
});

test("用户块：长输入折行后状态符号占左侧留白、正文各行同列（符号不参与正文换行）", () => {
  const cols = 60;
  const text =
    "这是一条很长的用户输入，用来把会话区用户块撑到可用宽度上限，" +
    "看看折行之后符号和文本各自落在哪一列上。";
  let s = initialState();
  // 条目 16 段 C2：内容走交付（用户块本体在节缓存里，缓冲不再有用户行）
  s = withTurnStart(s, 1);
  s = withUser(s, text);
  const strip = (l: FrameRow): string =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, "");
  const frameRows = buildFrame(s, { rows: 24, cols });
  const rows = frameRows.map(strip).filter((l) => l.includes("┃"));
  assert.ok(rows.length >= 3, `长输入折成多行: ${rows.length}`);
  /** 行内首个匹配字符的显示列（相对会话区 pane 起点，0 基） */
  const colOf = (line: string, re: RegExp): number => {
    const m = re.exec(line);
    if (m === null) return -1;
    const pane = displayWidth(line.slice(0, line.indexOf("│") + 1));
    return displayWidth(line.slice(0, m.index)) - pane;
  };
  const SYM_RE = /[?✓✗■●○△]/;
  const bodyCols = rows.map((l) => colOf(l, /[^\s│?✓✗■●○△┃]/));
  const barCols = rows.map((l) => colOf(l, /┃/));
  // 正文各行同列（首行不再因符号右移 2 列）——「符号占左侧留白、不动正文对齐」
  assert.equal(
    new Set(bodyCols).size,
    1,
    `正文各行同列: ${bodyCols.join(",")}`,
  );
  assert.ok(
    bodyCols[0]! > DEFAULT_MESSAGE_GUTTER,
    "收缩块整体靠右（正文左缘远离 gutter）",
  );
  // 符号落在正文左侧 2 列（左侧留白内），且只在块首行出现
  assert.equal(colOf(rows[0]!, SYM_RE), bodyCols[0]! - 2, "符号占留白 2 列");
  assert.ok(
    rows.slice(1).every((l) => !SYM_RE.test(l)),
    "符号只出现在块首行",
  );
  // 右缘竖线同列（块右缘不因符号宽度变化）
  assert.equal(new Set(barCols).size, 1, `右缘竖线同列: ${barCols.join(",")}`);
});

test("markdown 子集：标题/任务列表/引用/分隔线/链接/图片/代码块", () => {
  const lines = [
    "# 一级标题",
    "## 二级 **粗** 标题",
    "- [x] 已完成",
    "- [ ] 未完成",
    "> 引用内容 **加粗**",
    "---",
    "看 [链接文档](https://example.com/x) 和 ![图描述](https://example.com/i.png)",
    "```ts",
    "const a: number = 1; // 注释 **不加粗**",
    "```",
  ];
  // append 为流式合并语义：逐条会粘连成一行，须一次 append 整份多行文本（贴近真实回复）
  let s = initialState();
  s = withText(s, lines.join("\n") + "\n");
  const raw = buildFrame(s, { rows: 40, cols: 80 });
  const plain = raw.map((l) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""));
  const joined = plain.join("\n");
  // 标题：内容保留、# 前缀消费、行内粗体叠加且有 bold SGR
  assert.ok(joined.includes("一级标题"), "标题内容");
  assert.ok(!joined.includes("# 一级标题"), "# 前缀被消费");
  assert.ok(joined.includes("二级 粗 标题"), "标题内行内粗体");
  assert.ok(
    raw.some(
      (l) => rowAnsi(l).includes("一级标题") && rowAnsi(l).includes("\x1b[1m"),
    ),
    "标题 bold 强调",
  );
  // 任务列表：ASCII [x]/[ ]，前缀 - 被消费
  assert.ok(joined.includes("[x] 已完成"), "已完成显示 [x]");
  assert.ok(joined.includes("[ ] 未完成"), "未完成显示 [ ]");
  assert.ok(!joined.includes("- [x]"), "列表前缀被消费");
  // 引用：竖线前缀 + 行内粗体合并
  assert.ok(joined.includes("> 引用内容 加粗"), "引用带竖线前缀");
  // 分隔线：灰色横线铺满
  assert.ok(
    plain.some((l) => /^─+$/.test(histContent(l, 80))),
    "分隔线横线",
  );
  // 链接：文本可见、URL 不显示
  assert.ok(joined.includes("链接文档"), "链接文本");
  assert.ok(!joined.includes("example.com/x"), "链接 URL 不显示");
  // 图片：占位 [alt]，URL 不显示
  assert.ok(joined.includes("[图描述]"), "图片 [alt] 占位");
  assert.ok(joined.includes("i.png"), "图片占位显示 URL");
  // 代码块：fence 不显示、代码原样、语言标签、块内不解析、背景存在
  assert.ok(!joined.includes("```"), "fence 开关行不显示");
  assert.ok(joined.includes("const a: number = 1;"), "代码原样保留");
  assert.ok(joined.includes("**不加粗**"), "fence 内不解析粗体");
  assert.ok(
    plain.some((l) => histContent(l, 80).trimEnd().endsWith("ts")),
    "语言标签显示",
  );
  assert.ok(
    raw.some((l) => /\x1b\[48;2;\d+;\d+;\d+m/.test(rowAnsi(l))),
    "代码行有背景",
  );
});

test("markdown 子集扩展：• 列表/有序列表/任务完成/引用隐藏 >/thinking 同口径渲染", () => {
  const lines = [
    "- 圆点一",
    "* 圆点二",
    "1. 编号一",
    "- [x] 完成了",
    "- [ ] 未完成",
    "> > 残留引用",
    "**粗** 在 thinking",
  ];
  // append 为流式合并语义：一次 append 整份多行文本（贴近真实回复）
  let s = initialState();
  s = withText(s, lines.slice(0, 6).join("\n") + "\n");
  s = withText(s, lines[6]!, "reasoning");
  const raw = buildFrame(s, { rows: 40, cols: 80 });
  const plain = raw.map((l) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""));
  const joined = plain.join("\n");
  // 无序列表：-/*/ + 统一 •；有序列表保留数字
  assert.ok(
    joined.includes("• 圆点一") && joined.includes("• 圆点二"),
    "• 圆点",
  );
  assert.ok(!joined.includes("- 圆点一"), "前缀 - 被替换");
  assert.ok(joined.includes("1. 编号一"), "有序列表保留数字");
  // 引用：隐藏正文开头残留的 >，单层竖线渲染
  assert.ok(joined.includes("> 残留引用"), "引用隐藏残留 >");
  // 已完成任务：灰色删除线 SGR（前缀带 ANSI，先用 strip 后的 plain 定位）
  const doneIdx = plain.findIndex((l) => l.includes("[x] 完成了"));
  assert.ok(doneIdx >= 0, "已完成任务可见");
  assert.ok(rowAnsi(raw[doneIdx]!).includes("\x1b[9m"), "已完成任务删除线");
  // thinking 同口径渲染 markdown 子集（2026-10-16「思考内容也进行排版」）：行内粗体生效
  const thinkIdx = plain.findIndex((l) => l.includes("粗 在 thinking"));
  assert.ok(thinkIdx >= 0, "thinking 行内粗体渲染（** 记号被消费）");
  assert.ok(!joined.includes("**粗** 在 thinking"), "thinking 不再原样保留 **");
  assert.ok(rowAnsi(raw[thinkIdx]!).includes("\x1b[1m"), "thinking 粗体 SGR");
});

test("markdown 列表长项折行：续行悬挂对齐到条目正文列", () => {
  // 集成：会话区真实渲染——续行在 assistant 左竖线壳（`┃ `）之后按**标记宽度悬挂**
  // 对齐到条目正文列（2026-10-26 口径：悬挂不再靠文本前导空格，而由标记盒定宽产生）
  let s = initialState();
  s = withText(s, "- ".concat("ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(3)) + "\n");
  const raw = buildFrame(s, { rows: 24, cols: 80 });
  const lines = raw
    .map((l) => stripAnsi(rowText(l)))
    .filter((l) => l.includes("ABCDEFG"));
  assert.ok(lines.length >= 2, "列表项在会话区折出多行");
  // 取会话区正文段：最后一个框线竖线 `│` 之后；首行正文段再越过左缘 `┃`
  const body = (t: string): string => t.slice(t.lastIndexOf("\u2502") + 1);
  const cont0 = body(lines[0]!).replace(/^\u2503/, "");
  // 续行：`┃` 之后是标记宽度的空白（悬挂缩进 2 列），正文因此与条目首行同列
  const cont1 = body(lines[1]!).slice(1);
  assert.ok(cont0.startsWith("• "), "首行子弹前缀: " + JSON.stringify(cont0));
  const indent = (cont1.match(/^ */) ?? [""])[0].length;
  assert.equal(
    indent,
    2,
    "续行悬挂 = 标记宽（2 列）: " + JSON.stringify(cont1),
  );
});

// ===== 阶段 2：usage 状态行槽位 + 工具行/notice tone 着色 =====

const baseStatus = {
  time: "10:00",
  cwd: "~/p",
  git: "main",
  model: "deepseek",
  contextLen: "—",
  cacheHit: "—",
};

test("renderStatusLine: 有 usage 显示 ctx/cache，无 usage 保留占位 —", () => {
  const noUsage = renderStatusLine(baseStatus, 80);
  assert.ok(
    noUsage
      .map((l) => rowAnsi(l))
      .join("\n")
      .includes("—"),
    "无 usage 保留占位 —",
  );
  const withUsage = renderStatusLine(baseStatus, 80, {
    input: 12000,
    output: 900,
    cacheRead: 24000,
  });
  const t = withUsage.map((l) => rowAnsi(l)).join("\n");
  assert.ok(t.includes("ctx 36k"), `contextLen 段应显示 ctx 36k (got ${t})`);
  assert.ok(t.includes("cache 67%"), "cacheHit 段应显示 cache 67%");
});

test("renderStatusLine: token 缩写 k/M（12.4k / 1.5M），零总量回占位", () => {
  const mid = renderStatusLine(baseStatus, 120, {
    input: 12400,
    output: 0,
    cacheRead: 0,
  });
  assert.ok(
    mid
      .map((l) => rowAnsi(l))
      .join("\n")
      .includes("ctx 12.4k"),
  );
  const big = renderStatusLine(baseStatus, 120, {
    input: 1500000,
    output: 0,
    cacheRead: 0,
  });
  assert.ok(
    big
      .map((l) => rowAnsi(l))
      .join("\n")
      .includes("ctx 1.5M"),
  );
  const zero = renderStatusLine(baseStatus, 120, {
    input: 0,
    output: 0,
    cacheRead: 0,
  });
  const zeroText = zero.map((l) => rowAnsi(l)).join("\n");
  // 分母为 0 时命中率给 `n/a`（规划口径），不再回占位
  assert.ok(zeroText.includes("cache n/a"), "总量为 0 命中率给 n/a");
  assert.ok(zeroText.includes("ctx 0"), "总量为 0 上下文为 0");
});

test("buildFrame: 工具调用/结果行（*/+/x，失败着红）", () => {
  let s = initialState();
  s = withToolCall(s, "bash", "ls");
  s = withToolResult(s, true, "总用量 0");
  s = withToolResult(s, false, "EACCES: 13");
  const joined = buildFrame(s, { rows: 16, cols: 40 })
    .map((l) => rowAnsi(l))
    .join("\n");
  const plain = joined.replace(/\x1b\[[0-9;]*m/g, "");
  assert.ok(
    plain.includes("bash") && plain.includes("ls"),
    "工具块名字行 + 参数行（新形制）",
  );
  assert.ok(plain.includes("总用量 0"), "成功结果行（标记列 2 + detail）");
  assert.ok(plain.includes("EACCES: 13"), "失败结果行（整行红）");
  // 落单结果自带 ✗，标记列落第 0 列；标记与详情各自成段，因此分开断言着色
  assert.ok(
    joined.includes("\x1b[38;2;253;0;19m✗ "),
    "落单结果标记 ✗ 着红(253;0;19)",
  );
  assert.ok(
    joined.includes("\x1b[38;2;253;0;19mEACCES: 13"),
    "失败结果详情着红(253;0;19)",
  );
});

test("buildFrame: notice tone 行在帧内灰/蓝/黄/红/绿着色", () => {
  let s = initialState();
  s = reduceState(s, { type: "notice", text: "日志", tone: "log" });
  s = reduceState(s, { type: "notice", text: "提示", tone: "info" });
  s = reduceState(s, { type: "notice", text: "黄", tone: "warn" });
  s = reduceState(s, { type: "notice", text: "红", tone: "error" });
  s = reduceState(s, { type: "notice", text: "绿", tone: "success" });
  const joined = buildFrame(s, { rows: 24, cols: 40 })
    .map((l) => rowAnsi(l))
    .join("\n");
  assert.ok(
    joined.includes("\x1b[38;2;128;135;142m日志"),
    "log → 次要灰(L2 #80878E)",
  );
  assert.ok(joined.includes("\x1b[38;2;90;152;243m提示"), "info → 蓝");
  assert.ok(joined.includes("\x1b[38;2;233;201;68m黄"), "warn → 黄");
  assert.ok(joined.includes("\x1b[38;2;253;0;19m红"), "error → 红");
  assert.ok(joined.includes("\x1b[38;2;97;211;131m绿"), "success → 绿");
});

test("buildFrame: 工具历史不按组数折叠，只受回合区 可视行数约束（超出可上滚回看）", () => {
  let s = initialState();
  // 6 次调用组（每次 * + +）：过去按固定组数上限（=4）折叠掉前两组，
  // 现在全部保留（只受 pane 高约束，pane 外的内容可上滚回看）
  for (let i = 1; i <= 6; i++) {
    // 条目 16 段 C2：调用行进节缓存，同批按 callId 配对——每次调用各自 callId（缺省同一个
    // "c1" 会把 6 次并成一条）
    s = withToolCall(s, "bash", "cmd " + i, "c" + i);
    s = withToolResult(s, true, "ok " + i, "c" + i);
  }
  const strip = (rows: ReturnType<typeof buildFrame>): string =>
    rows
      .map((l) => rowAnsi(l))
      .join("\n")
      .replace(/\x1b\[[0-9;]*m/g, "");
  const SIZE = { rows: 20, cols: 50 };
  const plain = strip(buildFrame(s, SIZE));
  assert.ok(
    !plain.includes("更早工具调用已隐藏"),
    "不再出现按组数折叠的占位行",
  );
  assert.ok(plain.includes("cmd 6"), "最新调用应保留在回合区窗口");
  assert.ok(plain.includes("ok 6"), "最新结果应保留");
  // 折叠点 = pane 高：可见行数恰为 activityH，更早内容在 pane 外（内容仍在缓冲里）
  const g = frameGeometry(s, SIZE);
  assert.equal(g.mode, "vertical");
  const scrolled = strip(
    buildFrame(reduceState(s, { type: "activity-scroll", delta: 100 }), SIZE),
  );
  assert.ok(
    scrolled.includes("cmd 1") && scrolled.includes("ok 1"),
    "上滚可回看最早调用（内容未被折叠掉）",
  );
  // 组间不再插空行：cmd5 组与 cmd6 组之间的区域不含空行（旧行为有 1 个）
  const lines = strip(buildFrame(s, SIZE)).split("\n");
  const i5 = lines.findIndex((l) => l.includes("cmd 5"));
  const i6 = lines.findIndex((l) => l.includes("cmd 6"));
  assert.ok(i5 >= 0 && i6 > i5, "cmd5/cmd6 均在帧中");
  assert.equal(
    lines.slice(i5, i6).filter((l) => l.replace(/[│|\s]/g, "") === "").length,
    0,
    "窗口内组间不再有空行（紧凑拼接）",
  );
});

test("buildFrame: step 分组头渲染为 `╌╌ hh:mm:ss ⇆N #M ╌╌╌` 历史虚线整行（与 turn 分隔一致），后无空行", () => {
  let s = initialState();
  s = withStep(s, 123, STEP_TIME);
  s = withToolCall(s, "bash", "ls");
  s = withToolResult(s, true, "ok");
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const sep = lines.findIndex((l) => l.includes(stepHead(123)));
  assert.ok(sep >= 0, "虚线 step 分隔行存在: " + lines.join("|"));
  // 回合区行带左缩进 + 右缘竖线：段头前后均为与 turn 一致的历史虚线段（╌，到竖线前）
  const head = stepHead(123);
  const after = lines[sep]!.slice(lines[sep]!.indexOf(head) + head.length);
  assert.ok(
    /^ *╌+│? *$/.test(after) && after.includes("╌"),
    "step 段头后为与 turn 分隔一致的历史虚线段（╌）直至行尾/竖线: " +
      JSON.stringify(lines[sep]),
  );
  assert.ok(
    (lines[sep + 1] ?? "").includes("✓ bash"),
    "step 虚线后紧跟工具名字行，不再插入空行: " +
      JSON.stringify(lines[sep + 1]),
  );
});

test("buildFrame: step 分割行前吸收空活动行（前文结束即接分割行）", () => {
  let s = initialState();
  s = withStep(s, 1, STEP_TIME);
  s = withToolCall(s, "bash", "ls", "c1");
  s = withToolResult(s, true, "ok 1", "c1");
  // 前文之后积一空 notice 行（空段拖尾，如多行 notice 的末尾换行）——分割行须吸收。
  // 条目 16 段 C2：notice 只写 `state.local` 的本地 action **不上屏**，进帧须按生产口径交付
  // （TUI/src/app/index.ts 的 `deliverLocal`）；两次调用也要各自 callId，否则同批被并成一行。
  s = withDelivery(s, { kind: "notice", tone: "info", text: "中间提示\n" });
  s = withStep(s, 2, STEP_TIME);
  s = withToolCall(s, "bash", "pwd", "c2");
  s = withToolResult(s, true, "ok 2", "c2");
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const blank = (l: string): boolean => l.replace(/[│|\s]/g, "") === "";
  const sep = lines.findIndex((l) => l.includes(stepHead(2)));
  assert.ok(sep >= 0, "step 2 分割行存在: " + lines.join("|"));
  assert.ok(
    !blank(lines[sep - 1]!),
    "分割行上一行非空: " + JSON.stringify(lines[sep - 1]),
  );
  assert.ok(
    (lines[sep + 1] ?? "").includes("✓ bash"),
    "分割行后紧跟工具名字行: " + JSON.stringify(lines[sep + 1]),
  );
});

test("buildFrame: 思考块与下一个 step 分割行紧排（#5 收窄后不留空行）", () => {
  let s = initialState();
  s = withStep(s, 1, STEP_TIME);
  s = withToolCall(s, "bash", "ls");
  s = withToolResult(s, true, "ok 1");
  // step 之间模型输出以 \n 结尾的思考增量（buffer 留空 thinking 锚点段）
  s = withText(s, "好的，下一步执行\n", "reasoning");
  s = withStep(s, 2, STEP_TIME);
  s = withToolCall(s, "bash", "pwd");
  s = withToolResult(s, true, "ok 2");
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const blank = (l: string): boolean => l.replace(/[│|\s]/g, "") === "";
  const sep = lines.findIndex((l) => l.includes(stepHead(2)));
  assert.ok(sep >= 0, "step 2 分割行存在: " + lines.join("|"));
  // 2026-10-02 收窄：思考（类型 1）→ 工具（step 头起）不插类型间隔空行 → 分割行紧贴思考行
  assert.ok(!blank(lines[sep - 1]!), "思考块与分割行之间不留空行");
  assert.ok(
    (lines[sep - 1] ?? "").includes("好的，下一步执行"),
    "分割行之上即思考行: " + JSON.stringify(lines[sep - 1]),
  );
});

test("buildFrame: notice 纯换行紧贴 step 头被吸收（无视觉空行）", () => {
  let s = initialState();
  s = withToolCall(s, "bash", "ls", "c1");
  s = withToolResult(s, true, "ok 1", "c1");
  // notice 文本恰为单个换行：剥离尾部换行后节点变空 → 连续吸收（不留空行）。
  // 条目 16 段 C2：notice 按生产口径交付进节缓存（只写 `state.local` 的本地 action 不上屏）
  s = withDelivery(s, { kind: "notice", tone: "warn", text: "\n" });
  s = withStep(s, 2, STEP_TIME);
  s = withToolCall(s, "bash", "pwd", "c2");
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const blank = (l: string): boolean => l.replace(/[│|\s]/g, "") === "";
  const sep = lines.findIndex((l) => l.includes(stepHead(2)));
  assert.ok(sep >= 0, "step 2 分割行存在: " + lines.join("|"));
  assert.ok(!blank(lines[sep - 1]!), "纯换行 notice 被吸收，分割行前无空行");
  assert.ok(
    (lines[sep + 1] ?? "").includes("■ bash"),
    "分割行后紧跟工具名字行",
  );
});

test("buildFrame: notice 尾换行被吸收但正文保留（中间提示场景）", () => {
  let s = initialState();
  s = withToolCall(s, "bash", "ls", "c1");
  s = withToolResult(s, true, "ok 1", "c1");
  // 条目 16 段 C2：notice 按生产口径交付进节缓存（只写 `state.local` 的本地 action 不上屏）
  s = withDelivery(s, { kind: "notice", tone: "info", text: "中间提示\n" });
  s = withStep(s, 2, STEP_TIME);
  s = withToolCall(s, "bash", "pwd", "c2");
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const blank = (l: string): boolean => l.replace(/[│|\s]/g, "") === "";
  const sep = lines.findIndex((l) => l.includes(stepHead(2)));
  assert.ok(sep >= 0, "step 2 分割行存在: " + lines.join("|"));
  assert.ok(
    (lines[sep - 1] ?? "").includes("中间提示"),
    "分割行上一行保留 notice 正文: " + JSON.stringify(lines[sep - 1]),
  );
  assert.ok(!blank(lines[sep - 1]!), "notice 正文行与分割行之间无空行");
});

test("buildFrame: 两次调用组之间不再插空行（紧凑拼接，虚线 step 才分隔）", () => {
  let s = initialState();
  for (const n of [1, 2]) {
    s = withToolCall(s, "bash", "run " + n);
    s = withToolResult(s, true, "out " + n);
  }
  const lines = buildFrame(s, { rows: 20, cols: 50 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const i1 = lines.findIndex((l) => l.includes("run 1"));
  const i2 = lines.findIndex((l) => l.includes("run 2"));
  assert.ok(i1 >= 0 && i2 >= 0, "两次调用都应出现");
  assert.equal(
    lines.slice(i1, i2).filter((l) => l.replace(/[│|\s]/g, "") === "").length,
    0,
    "两次调用之间不再有空行（紧凑拼接）",
  );
});

test("buildFrame: 工具名（黄）独立着色，结果 ✓ 绿 / ✗ 整行红", () => {
  let s = initialState();
  s = withToolCall(s, "bash", "ls");
  s = withToolResult(s, true, "ok");
  s = withToolResult(s, false, "EACCES");
  const joined = buildFrame(s, { rows: 16, cols: 40 })
    .map((l) => rowAnsi(l))
    .join("\n");
  // dark 主题 24bit 码：黄 #E9C944 / 绿 #61D383 / 红 #FD0013
  assert.ok(
    joined.includes("\x1b[38;2;233;201;68mbash"),
    "工具名着黄（无前缀图标）",
  );
  assert.ok(joined.includes("\x1b[38;2;97;211;131m✓"), "✓ 前缀着绿");
  // 落单结果标记列第 0 列；标记与详情各自成段，分开断言着色
  assert.ok(
    joined.includes("\x1b[38;2;253;0;19m✗ ") &&
      joined.includes("\x1b[38;2;253;0;19mEACCES"),
    "✗ 与失败详情均着红（落单结果自带 ✗，标记列第 0 列）",
  );
});

test("buildFrame: 工具调用长参数换行——仅首行工具名着黄，续行不再按首个空格染黄", () => {
  // 回归：回合区工具行超宽换行时，旧实现按 buffer 行号 li===0 染黄，
  // 续行（参数被截断的中段）也会把「第一个空格前的内容」染黄。
  // 修复后仅调用行的首换行行（ri===0）染工具名，续行为普通前景色。
  const LONG =
    "-c 'echo this-is-a-very-long-argument-string-that-exceeds-width'";
  let s = initialState();
  s = withToolCall(s, "bash", LONG);
  const plain = buildFrame(s, { rows: 24, cols: 60 }).map((l) =>
    rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""),
  );
  // 工具调用行按列宽换行为多行：定位首行（含 bash + 参数头），连读后续非空活动行
  const start = plain.findIndex((l) => l.includes("bash"));
  assert.ok(start >= 0 && start + 1 < plain.length, "工具调用行应存在");
  const block: string[] = [plain[start]!];
  for (let i = start + 1; i < plain.length && plain[i]!.trim() !== ""; i++)
    block.push(plain[i]!);
  // 整行宽 60、参数超宽 → 至少拆成 2 行
  assert.ok(block.length >= 2, "工具调用行应发生换行: " + block);
  const YELLOW = "\x1b[38;2;233;201;68m";
  const colored = buildFrame(s, { rows: 24, cols: 60 }).map((l) => rowAnsi(l));
  const firstRow = colored[start]!;
  const restRows = colored
    .slice(start + 1, start + block.length)
    .filter((l) => l.replace(/\x1b\[[0-9;]*m/g, "") !== "");
  assert.ok(
    histBody(firstRow, 60).trimStart().replace(/^┃/, "").startsWith("■ bash"),
    "首行为工具名字行（无结果 + 回合未活跃 → ■；会话竖线 chrome 在前）",
  );
  assert.ok(firstRow.includes(YELLOW), "首行工具名着黄");
  for (let i = 0; i < restRows.length; i++) {
    assert.ok(
      !restRows[i]!.includes(YELLOW),
      `续行 ${i + 1} 不应染黄（参数续行保持文本前景色）`,
    );
  }
});

test("buildFrame: usage 入帧 → 状态行显示 ctx/cache（取代占位 —）", () => {
  let s = initialState();
  s = reduceState(s, {
    type: "usage",
    sessionId: "s1",
    input: 8000,
    output: 200,
    cacheRead: 4000,
  });
  const plain = buildFrame(s, { rows: 6, cols: 60 })
    .map((l) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""))
    .join("\n");
  // total=12000 → ctx 12k；cache=4000/12000≈33%
  assert.ok(plain.includes("ctx 12k"), "帧内状态行应有 ctx 12k");
  assert.ok(plain.includes("cache 33%"), "帧内状态行应有 cache 33%");
  assert.ok(!plain.includes("ctx —"), "usage 后 contextLen 不再显示占位 —");
});

test("buildFrame: compaction/retry toast 文案入帧", () => {
  let s = initialState();
  s = reduceState(s, { type: "compaction", phase: "start" });
  s = reduceState(s, { type: "compaction", phase: "end" });
  s = reduceState(s, {
    type: "retry",
    attempt: 1,
    max: 2,
    delayMs: 1500,
    code: "TRANSPORT",
    message: "连接被重置",
  });
  const plain = buildFrame(s, { rows: 16, cols: 60 })
    .map((l) => rowAnsi(l).replace(/\x1b\[[0-9;]*m/g, ""))
    .join("\n");
  assert.ok(plain.includes("Compacting history..."), "start toast");
  assert.ok(plain.includes("Compacted history items."), "end toast");
  assert.ok(
    plain.includes("重试 1/2 (1.5s): TRANSPORT 连接被重置"),
    "retry toast 文案",
  );
});

test("renderStatusLine: cache 命中率取整（全命中 → cache 100%）", () => {
  const t = renderStatusLine(baseStatus, 120, {
    input: 500,
    output: 500,
    cacheRead: 9500,
  })
    .map((l) => rowAnsi(l))
    .join("\n");
  assert.ok(t.includes("ctx 10k"), "total=10000 → ctx 10k");
  assert.ok(t.includes("cache 95%"), "9500/10000 → cache 95%");
  const full = renderStatusLine(baseStatus, 120, {
    input: 0,
    output: 100,
    cacheRead: 20000,
  })
    .map((l) => rowAnsi(l))
    .join("\n");
  assert.ok(full.includes("cache 100%"), "cacheRead 全命中 → cache 100%");
});

test("renderStatusLine: 极窄列(<24 列)省略标题段时 usage ctx/cache 段仍保留", () => {
  const t = renderStatusLine(baseStatus, 20, {
    input: 12400,
    output: 0,
    cacheRead: 0,
  })
    .map((l) => rowAnsi(l))
    .join("\n");
  assert.ok(t.includes("ctx 12.4k"), "窄列下 contextLen 段保留");
  assert.ok(!t.includes("新会话"), "窄列下标题段省略");

  // --- 会话徽标位于顶部状态列 Mode 块（见 modeBlock）：plan/sandbox/permission/
  //     ask/preset/jobs；水平状态行不承载会话徽标 ---

  test("renderStatusLine: 会话徽标已全部移除（已移入顶部状态列 Mode 块；jobs 不再显示）", () => {
    const t = renderStatusLine(baseStatus, 120, undefined)
      .map((l) => rowAnsi(l))
      .join("\n");
    for (const bad of [
      "plan",
      "ro·",
      "·full",
      "ask",
      "auto",
      "preset:",
      "jobs ",
    ]) {
      assert.ok(!t.includes(bad), `水平栏不再含徽标「${bad}」(${t})`);
    }
    // 标题段已摘除（移入纵向状态列顶部），水平栏不承载会话标题
    assert.ok(!t.includes("一个非常长的会话"), "水平栏不再含标题");
  });
});

// ===== 顶部三面板焦点与回合区滚动（Ctrl+E/T/S / activityScroll）=====

test("顶部面板：hint 行为隐藏 Enter/Esc 且不带面板标签；聚焦键由 reducer 断言", () => {
  // 100 列：hint 行完整展示（无面板标签后可整体断言）
  const size = { rows: 12, cols: 100 } as const;
  const hintOf = (st: ReturnType<typeof initialState>): string => {
    const out = buildFrame(st, size).map((l) => stripAnsi(rowAnsi(l)));
    const g = frameGeometry(st, size);
    const start = size.rows - g.hintHeight;
    return out.slice(start).join(" ");
  };
  const h0 = hintOf(initialState());
  assert.ok(!h0.includes("面板"), "hint 不含面板标签");
  assert.ok(
    !h0.includes("[Enter]") && !h0.includes("[Esc]"),
    "hint 隐藏 Enter/Esc",
  );
  assert.ok(
    h0.includes("[C-l]重绘") && h0.includes("[C-n/p]历史"),
    "hint 用 C- 记号列常用键",
  );
  // 区域键（C-e / C-t / C-s）按用户裁定不在提示行露出
  assert.ok(
    !h0.includes("[C-e]") && !h0.includes("[C-t]") && !h0.includes("[C-s]"),
    "区域键不在 hint 行露出",
  );
  const hFocus = hintOf(
    reduceState(initialState(), { type: "focus-panel", panel: "activity" }),
  );
  assert.equal(h0, hFocus, "切换焦点不改变 hint 行（无标签）");
  // 有输入内容 → 换另一组键（编辑键优先）
  const typed = reduceState(initialState(), {
    type: "input",
    text: "x",
    cursor: 1,
  });
  const hTyped = hintOf(typed);
  assert.ok(
    hTyped.includes("[C-c]清空") && hTyped.includes("[C-j]换行"),
    "有输入时列编辑键",
  );
});

test("focus-panel / activity-scroll reducer：一键一区域三态与偏移非负 clamp", () => {
  let s = reduceState(initialState(), { type: "activity-scroll", delta: -5 });
  assert.equal(s.activityScroll, 0, "下滚到 0 后 clamp");
  s = reduceState(s, { type: "activity-scroll", delta: 3 });
  assert.equal(s.activityScroll, 3);
  assert.equal(s.focusedPanel, null, "默认无焦点（null）");
  // Ctrl+E：会话区（恒显示）聚焦 / 再按回无焦点
  assert.equal(
    reduceState(s, { type: "focus-panel", panel: "history" }).focusedPanel,
    "history",
    "Ctrl+E 聚焦会话区",
  );
  const back = reduceState(
    reduceState(s, { type: "focus-panel", panel: "history" }),
    { type: "focus-panel", panel: "history" },
  );
  assert.equal(
    back.focusedPanel,
    null,
    "会话区再按一次 → 回无焦点（跟随最新）",
  );
  // Ctrl+T：可见但未聚焦只聚焦；已聚焦再按 = 收起 + 回无焦点
  const act = reduceState(s, { type: "focus-panel", panel: "activity" });
  assert.equal(act.focusedPanel, "activity", "Ctrl+T 聚焦回合区");
  assert.equal(act.lowerPanesVisible, true, "首次按键不收起（可见即只聚焦）");
  const collapsed = reduceState(act, {
    type: "focus-panel",
    panel: "activity",
  });
  assert.equal(collapsed.focusedPanel, null, "已聚焦再按 → 回无焦点");
  assert.equal(collapsed.lowerPanesVisible, false, "并收起下半区");
  // Ctrl+S：同上，区域换成状态列
  const status = reduceState(s, { type: "focus-panel", panel: "status" });
  assert.equal(status.focusedPanel, "status", "Ctrl+S 聚焦状态列");
  const statusCollapsed = reduceState(status, {
    type: "focus-panel",
    panel: "status",
  });
  assert.equal(statusCollapsed.focusedPanel, null, "已聚焦再按 → 回无焦点");
  assert.equal(statusCollapsed.statusColumnVisible, false, "并收起状态列");
});

test("reduceState: 焦点只在用户提交输入时复位；流式内容 / 回合边界 / UI action 都不复位", () => {
  const s = reduceState(initialState(), {
    type: "focus-panel",
    panel: "history",
  });
  assert.equal(s.focusedPanel, "history");
  // 条目 16 段 C2：内容改由**交付**进节缓存（action 类型 `pipeline-state`），而焦点复位挂在
  // 旧内容 action 上（`FOCUS_RESET_ACTIONS`）——生产里每条内容事件仍是「旧 action + 交付」
  // 成对派发（TUI/src/app/index.ts 的 stream / thinking / notice 分支），故这里按生产口径成对调用。
  // 2026-10-15 裁定：流式内容（append / thinking / tool-* / notice…）**不再复位焦点**，
  // 否则运行中聚焦的区域键会被每个 chunk 清掉（BACKLOG「模型回复期间区域焦点被内容推进清空」）。
  const afterOut = reduceState(withText(s, "模型输出"), {
    type: "append",
    text: "模型输出",
  });
  assert.equal(afterOut.focusedPanel, "history", "流式输出后焦点保持");
  const afterNotice = reduceState(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
    { type: "notice", text: "通知" },
  );
  assert.equal(afterNotice.focusedPanel, "history", "notice 后焦点保持");
  // 回合边界（turn-begin / turn-end）：也不复位（一次回复可能跨多个回合）
  const afterTurnBegin = reduceState(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
    { type: "turn-begin", clearActivity: false },
  );
  assert.equal(afterTurnBegin.focusedPanel, "history", "回合开始后焦点保持");
  const afterTurnEnd = reduceState(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
    { type: "turn-end" },
  );
  assert.equal(afterTurnEnd.focusedPanel, "history", "回合结束后焦点保持");
  // 用户提交输入（user-line）：保留复位（条目期望②）
  const afterIn = reduceState(
    withUser(
      reduceState(initialState(), { type: "focus-panel", panel: "history" }),
      "用户输入",
    ),
    { type: "user-line", text: "用户输入" },
  );
  assert.equal(afterIn.focusedPanel, null, "用户输入后自动回无焦点");
  // UI action（状态列滚动）不重置焦点
  const ui = reduceState(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
    { type: "status-column-scroll", delta: 1 },
  );
  assert.equal(ui.focusedPanel, "history", "UI action 不重置焦点");
});

test("回合区：activityScroll 滚动窗口（默认尾部；上滚看更早；clamp 到顶部）", () => {
  // rows=30 → topHeight=23 → 回合区 11 行；notice 20 行 → maxOffset=9
  const n = 20;
  let s = initialState();
  s = reduceState(s, {
    type: "notice",
    text: Array.from({ length: n }, (_, i) => `行${i}`).join("\n"),
  });
  const body = (scrollDelta: number): string[] => {
    const st =
      scrollDelta === 0
        ? s
        : reduceState(s, { type: "activity-scroll", delta: scrollDelta });
    const plain = buildFrame(st, { rows: 30, cols: 60 }).map((l) => rowAnsi(l));
    const sep = activitySepIdx(plain, 60);
    // 状态行上方 ─ 分隔行：D 列交点恒为灰 ┴、框线竖线交点 ┬（无焦点不再延续回合区点线）
    const end = plain.findIndex(
      (l, i) => i > sep && /^[─┴┬]+$/.test(stripAnsi(l)),
    );
    assert.ok(sep >= 0 && end > sep, "回合区分隔线与状态行存在");
    return plain
      .slice(sep + 1, end)
      .map((l) => histContent(l, 60))
      .filter((l) => l.trim() !== "");
  };
  // 0（默认尾部）：行9..行19
  let v = body(0);
  assert.equal(v.length, 11);
  assert.equal(v[0], "行9");
  assert.equal(v[v.length - 1]!, "行19");
  // 上滚 5 行：行4..行14
  v = body(5);
  assert.equal(v[0], "行4");
  assert.equal(v[v.length - 1]!, "行14");
  // 上滚 99（clamp 到 maxOffset=9）：行0..行10
  v = body(99);
  assert.equal(v[0], "行0");
  assert.equal(v[v.length - 1]!, "行10");
});

test("焦点面板：只改既有框线颜色（字形与无焦点态逐行一致，不新增/不重排）", () => {
  // #4 契约：焦点 = 把该 pane 的**既有**框线（边框 + 分隔线）改为主题语义色 focus；
  // 不新增字形、不覆写内容列、不改变行宽。dark 语义色 focus = bright.6 #9FEEFA。
  const CYAN = "\x1b[38;2;159;238;250m";
  const BORDER = "\x1b[38;2;90;152;243m"; // dark semantics.border = ansi.4 #5A98F3
  const size = { rows: 24, cols: 80 } as const;
  const m = metricsFor(size);
  const D = m.statusColWidth - 1; // 分隔竖线列（状态列右缘 / 区域左缘）
  const R = size.cols - 1; // 区域外缘框列（屏幕最右）
  const rowsOf = (st: ReturnType<typeof initialState>): string[] =>
    buildFrame(st, size).map((l) => rowAnsi(l));
  const plainOf = (st: ReturnType<typeof initialState>): string[] =>
    rowsOf(st).map((l) => stripAnsi(l));

  const stNone = initialState();
  const base = plainOf(stNone);
  const rawNone = rowsOf(stNone);
  assert.ok(!rawNone.join("\n").includes(CYAN), "无焦点：不出现强调色");
  assert.ok(
    rawNone.some((l) => l.includes(BORDER)),
    "无焦点：框线为边框色",
  );

  for (const name of ["history", "activity", "status"] as const) {
    const st = reduceState(initialState(), {
      type: "focus-panel",
      panel: name,
    });
    const raw = rowsOf(st);
    const rows = plainOf(st);
    // 区域两 pane（分隔竖线右侧 ~ 屏幕最右列）字形逐行一致：焦点只改颜色、
    // 不新增/不移动框线字形（状态列自身轮廓随其聚焦态绘制，不在比对范围）
    const paneOf = (l: string): string => l.slice(D + 1, R + 1);
    assert.deepEqual(
      rows.map(paneOf),
      base.map(paneOf),
      `${name} 焦点：区域 pane 字形与无焦点态逐行一致（只改颜色、不新增边框）`,
    );
    assert.ok(raw.join("\n").includes(CYAN), `${name} 焦点：既有框线转强调色`);
    for (let i = 0; i < rows.length; i++) {
      assert.equal(
        displayWidth(rows[i]!),
        displayWidth(base[i]!),
        `${name} 焦点：第 ${i} 行显示宽度不变（不重排）`,
      );
    }
    assert.ok(
      raw.some((l) => l.includes(BORDER)),
      `${name} 焦点：非焦点 pane 的框线保持边框色`,
    );
    // 强调色只落在框线字形上：含强调色的行，去色后仍与无焦点同行一致（上面已断言），
    // 且强调色段落只含框线字形（不含正文汉字）
    for (const l of raw.filter((x) => x.includes(CYAN))) {
      const accentSegs = [
        ...l.matchAll(/\x1b\[38;2;159;238;250m([^\x1b]*)/g),
      ].map((mm) => mm[1]!);
      for (const seg of accentSegs) {
        assert.ok(
          !/[\u4e00-\u9fff]/.test(seg),
          `${name} 焦点：强调色不落到正文（${seg}）`,
        );
      }
    }
  }
  assert.equal(focusFrameColor(), "focus", "焦点色单源：语义色名");
});
test("会话区：渐进窗口（跟底只物化最近 N 组，上滚逐步扩窗露出更早回复）", () => {
  let s = initialState();
  // 8 组回复（> DIALOGUE_KEEP_REPLIES=3），每组多行 → 3 组物化即超出 24 行终端的一屏
  for (let i = 1; i <= 8; i++) {
    s = withUser(s, `Q${i}`);
    for (let k = 0; k < 4; k++) s = withText(s, `A${i} 的回复正文第 ${k} 行`);
    s = withTurnEnd(s); // 回复标 final 进会话区
  }
  const size = { rows: 24, cols: 80 };
  const reportOf = (st: AppState): FrameScrollReport => {
    const r = emptyReportForTest();
    buildFrame(st, size, r);
    return r;
  };
  const frame = (st: AppState): string =>
    buildFrame(st, size)
      .map((l) => rowAnsi(l))
      .join("\n");
  // 跟随底部：只物化最近 3 个回合组 → 首段是「更早回复已折叠」占位行
  const r0 = reportOf(s);
  assert.equal(s.windowGroups, 3, "默认窗口 = 最近 3 个回合组");
  assert.equal(
    r0.dialogueKeys[0],
    MARKER_KEY,
    "窗口未覆盖最旧内容 → 顶部占位行",
  );
  assert.ok(!frame(s).includes("A1 的回复正文"), "窗口外的更早回复未物化");
  // 上滚：接近窗口顶时增窗；**位移恒等于半屏**（增窗那一次也只多物化、不多滚）
  // 判据用「内容身份」：把上一帧的视口顶段键在新段表里定位，再要求新视口顶正好在它上方 HALF 行
  const HALF = dialogueHalfPage(r0.dialogueViewportH);
  let grew = false;
  let prev = r0;
  for (let i = 0; i < 40 && prev.dialogueTopIdx > 0; i++) {
    const groupsBefore = s.windowGroups;
    const prevTop = positionAt(
      createLineTable(prev.dialogueCounts),
      prev.dialogueKeys,
      prev.dialogueTopIdx,
    );
    s = appScrollDialogue(s, size, HALF);
    const now = reportOf(s);
    const here = indexOfTop(
      createLineTable(now.dialogueCounts),
      now.dialogueKeys,
      prevTop,
      0,
      now.dialogueMaxScroll,
    );
    assert.equal(
      now.dialogueTopIdx,
      Math.max(0, here - HALF),
      `位移恒等于半屏（本次上方多物化 ${now.dialogueTotal - prev.dialogueTotal} 行）`,
    );
    if (s.windowGroups > groupsBefore) grew = true;
    prev = now;
  }
  assert.ok(grew, "上滚接近窗口顶部时增窗");
  assert.ok(frame(s).includes("A1 的回复正文"), "扩窗后更早回复可见");
  // 回到底部：窗口复位默认组数（释放增量物化）
  s = reduceState(s, { type: "scroll-to-bottom" });
  assert.equal(s.windowGroups, 3, "回底复位窗口");
  assert.equal(s.dialogueTop, null, "回底 = 贴底（dialogueTop null）");
});

test("回合区新输出不推历史：非 final 中间输出不算窗口组，不折叠旧回复", () => {
  // 回归：turnGroupStarts 曾把回合区（思考/工具/非 final assistant）也算组起点，
  // agent 持续输出会把历史窗口向前挤、折叠旧回复——会话区被回合区“推着滚动”。
  let s = initialState();
  // 5 个真实回合（用户 + turn-begin + 回复 + turn-end）
  for (let i = 1; i <= 5; i++) {
    s = withUser(s, `Q${i}`);
    s = withTurnStart(s);
    s = withText(s, `A${i}`);
    s = withTurnEnd(s);
  }
  const size = { rows: 24, cols: 80 };
  const reportOf = (st: AppState): FrameScrollReport => {
    const r = emptyReportForTest();
    buildFrame(st, size, r);
    return r;
  };
  const g0 = reportOf(s);
  // 只来回合区内容：思考 + 工具 + 非 final 中间输出（均不进会话区）
  s = withText(s, "思考…", "reasoning");
  s = withToolCall(s, "bash", "ls");
  for (const t of ["中间输出1", "中间输出2"]) {
    s = withText(s, t);
  }
  const g1 = reportOf(s);
  // 段键含节对象编号（缓冲变化会重放 → 段对象重建），故比行数结构而不是键
  assert.deepEqual(
    g1.dialogueCounts,
    g0.dialogueCounts,
    "历史窗口各段行数不变",
  );
  assert.equal(g1.dialogueTotal, g0.dialogueTotal, "历史行数不变");
  assert.equal(s.windowGroups, 3, "窗口组数不被回合区撑大");
});

test("滚动会话区不改变回合区：两 pane 滚动独立", () => {
  // 回归：回合区内容若受渐进窗口切片影响，滚动历史会改变回合区显示。
  // 固定横向排列（会话区 在左、回合区 在右），滚动历史只许改左侧会话区。
  let s = initialState(undefined, {
    activityPlacement: "horizontal" as const,
  });
  for (let i = 1; i <= 4; i++) {
    s = withUser(s, `Q${i}`);
    s = withTurnStart(s);
    s = withText(s, `回复正文行${i}`);
    s = withTurnEnd(s);
  }
  // 当前回合：大量回合区内容（非 final 中间输出 + 工具 + step）
  s = withTurnStart(s);
  for (let n = 1; n <= 12; n++) {
    s = reduceState(s, {
      type: "step",
      phase: "start",
      sessionId: "s",
      turn: 1,
      step: n,
    });
    s = withToolCall(s, "bash", `cmd${n}`);
    s = withToolResult(s, true, `out${n}`);
    s = reduceState(s, {
      type: "step",
      phase: "end",
      sessionId: "s",
      turn: 1,
      step: n,
    });
  }
  const size = { rows: 18, cols: 100 };
  const g = frameGeometry(s, size);
  assert.equal(g.mode, "horizontal", "用例固定横向排列");
  const div = g.contentStartCol + g.dialogueW; // 内部分隔竖线列（历史右缘/活动左缘）
  const colText = (l: string, from: number, to: number): string => {
    let out = "";
    let w = 0;
    for (const ch of l) {
      const cw = displayWidth(ch);
      if (w >= to) break;
      if (w >= from && w + cw <= to) out += ch;
      w += cw;
    }
    return out.trimEnd();
  };
  const region = (from: number, to: number): string[] => {
    const rows = buildFrame(s, size).map((r) =>
      r.segments.map((x) => x.text).join(""),
    );
    const out: string[] = [];
    for (let i = g.titleRows; i < g.titleRows + g.activityH; i++)
      out.push(colText(rows[i]!, from, to));
    return out;
  };
  const act = (): string[] => region(div + 1, div + 1 + g.activityW);
  const dia = (): string[] =>
    region(g.contentStartCol, g.contentStartCol + g.dialogueW);
  const actBase = act();
  const diaBase = dia();
  // 滚动会话区（对话）：与 App 同口径（先扩窗、再按段表施加位移）
  let s2 = s;
  for (let i = 0; i < 6; i++) s2 = appScrollDialogue(s2, size, 1);
  const old = s;
  s = s2;
  const actAfter = act();
  const diaAfter = dia();
  s = old;
  assert.notDeepEqual(diaAfter, diaBase, "会话区 本身确实滚动了");
  // 锚定语义（项目裁定）：回合区内容允许随历史窗口增长（新历史节 `1:1:1:calls` 从上方
  // 长出）——**上部空白被新内容填充**是正常的; 要求的是**原有内容行不被挤到一边/位移**:
  // 即 actAfter 的底部非空行 = actBase 的底部非空行（逐字节不变），且新内容只出现在其上。
  const nonBlank = (arr: string[]): string[] => arr.filter((l) => l !== "");
  const b = nonBlank(actBase);
  const a = nonBlank(actAfter);
  assert.ok(b.length > 0, "base 回合区应有内容");
  assert.deepEqual(
    a.slice(-b.length),
    b,
    "回合区 原有内容行不位移(底部逐字节不变), 只允许上部空白被填充",
  );
});

/**
 * 会话区滚动（与 `App.scrollDialogueBy` 同口径）：**先扩窗、再按扩窗后的段表施加位移** ——
 * 撞窗口顶那一次也只多物化、不多滚（位置按「段键 + 段内行」表达，扩窗只在视口上方插段）。
 */
function appScrollDialogue(
  s: AppState,
  size: { rows: number; cols: number },
  delta: number,
): AppState {
  let r = emptyReportForTest();
  buildFrame(s, size, r);
  for (let guard = 0; delta > 0 && guard < 4; guard++) {
    // 条目 16 段 C2：组数上限改从**节缓存**数（内容不落缓冲，`sectionsFromLocal(s.local)` 恒空）
    if (s.windowGroups >= sectionGroupCount(sectionsOf(s))) break;
    const margin = Math.max(1, Math.floor(r.dialogueViewportH / 2));
    const needMore = r.dialogueTopIdx - delta < 0;
    const nearTop = r.dialogueTopIdx <= margin;
    if (!needMore && !nearTop) break;
    const before = r.dialogueTotal;
    s = reduceState(s, {
      type: "window-grow",
      groups: s.windowGroups + WINDOW_GROW_STEP,
    });
    r = emptyReportForTest();
    buildFrame(s, size, r);
    if (r.dialogueTotal <= before) break;
  }
  const target = Math.min(
    Math.max(0, r.dialogueTopIdx - delta),
    r.dialogueMaxScroll,
  );
  if (delta < 0 && target >= r.dialogueMaxScroll)
    return reduceState(s, { type: "scroll-to-bottom" });
  return reduceState(s, {
    type: "dialogue-scroll",
    top: positionAt(createLineTable(r.dialogueCounts), r.dialogueKeys, target),
    offset: Math.max(0, r.dialogueMaxScroll - target),
  });
}

/** 测试用空报告（字段与 FrameScrollReport 对齐） */
function emptyReportForTest(): FrameScrollReport {
  return {
    dialogueMaxScroll: 0,
    activityMaxScroll: 0,
    dialogueTotal: 0,
    dialogueCounts: [],
    dialogueKeys: [],
    dialogueTopIdx: 0,
    dialogueViewportH: 0,
    dialogueUserRows: [],
  };
}

// --- /session 历史面板在回合区（modalPanel）的回归：标题对齐 + 按键提示位置 ---

/** 历史面板帧：打开（all=true 切到「全部」范围）+ list/error 阶段记录（两个目录） */
function historyFrame(
  kind: "loading" | "list" | "error",
  rows = 24,
  cols = 80,
  all = false,
): string[] {
  let s = initialState();
  // 状态区 cwd 已知：默认「当前目录」范围可解析
  s = reduceState(s, { type: "status", status: { cwd: "/proj" } });
  s = reduceState(s, { type: "history-open" });
  if (kind === "list" || kind === "error") {
    s = reduceState(s, {
      type: "history-list",
      records: [
        {
          id: "s42",
          createdAt: 1,
          live: false,
          persisted: true,
          title: "历史标题",
          cwd: "/proj",
        },
        {
          id: "s43",
          createdAt: 2,
          live: false,
          persisted: true,
          title: "他目录标题",
          cwd: "/other",
        },
      ],
    });
  }
  if (kind === "error")
    s = reduceState(s, { type: "history-list-error", error: "boom" });
  if (all) s = reduceState(s, { type: "history-scope-toggle" });
  return buildFrame(s, { rows, cols }).map((l) =>
    stripAnsi(typeof l === "string" ? l : rowAnsi(l)),
  );
}

test("/session 历史面板：标题按显示宽补齐，回合区右缘框线不错位（CJK 标题顶不开）", () => {
  // 旧实现 title.padEnd(width) 按 JS 字符串长度补齐：CJK 显示宽 2 → 标题行
  // 显示宽超 contentW，右缘框线 │ 被顶开。面板上移到回合区后此问题暴露。
  // 比较须用「│ 的显示列」（lastIndexOf 是字符索引，CJK 会偏移）。
  const borderDispCol = (row: string): number => {
    const i = row.lastIndexOf("│");
    return i < 0 ? -1 : displayWidth(row.slice(0, i));
  };
  for (const kind of ["loading", "list", "error"] as const) {
    const plain = historyFrame(kind);
    // 各阶段面板标题行：loading=历史会话、list=历史会话（N）、error=加载失败
    const titleMark = kind === "error" ? "加载失败" : "历史会话";
    const titleIdx = plain.findIndex((l) => l.includes(titleMark));
    assert.ok(titleIdx >= 0, `${kind}: 面板标题行存在（${titleMark}）`);
    const expect = borderDispCol(plain[titleIdx]!);
    assert.ok(expect > 0, `${kind}: 标题行有右缘框线`);
    // 后续行（面板正文/空行）右缘框线显示列必须与标题行一致
    let checked = 0;
    for (let i = titleIdx + 1; i < plain.length && checked < 4; i++) {
      if (!plain[i]!.includes("│")) continue;
      assert.equal(
        borderDispCol(plain[i]!),
        expect,
        `${kind}: row ${i} 右缘框线对齐（标题行 ${expect}）`,
      );
      checked++;
    }
  }
});

test("/session 历史面板：按键提示在输入区下方提示行，不内嵌面板标题行", () => {
  const plain = historyFrame("list");
  const titleRow = plain.find((l) => l.includes("历史会话 ["));
  assert.ok(titleRow, "list 阶段标题行存在");
  assert.ok(
    !titleRow!.includes("[↑/↓]") && !titleRow!.includes("[Enter]"),
    "标题行不再内嵌按键提示",
  );
  // 末尾 1 至 2 行 = 输入区下方提示行（历史列表提示 86 列 → 80 列折 2 行），
  // 显示历史面板键位；提示行之上为空白占位（输入区）
  const hints = plain.slice(plain.length - 2).join(" ");
  assert.ok(
    hints.includes("[↑/↓]移动") && hints.includes("[Enter]切换"),
    "提示行显示历史面板按键提示: " + hints,
  );
  const footerRow = plain[plain.length - 3]!;
  assert.equal(footerRow.trim(), "", "输入区空白占位");
});

test("/session 历史面板 error 阶段：标题短、提示行显示 [Esc]关闭", () => {
  const plain = historyFrame("error");
  const titleRow = plain.find((l) => l.includes("加载失败"));
  assert.ok(titleRow, "error 标题行存在");
  assert.ok(!titleRow!.includes("[Esc]"), "标题行不内嵌 [Esc]关闭");
  const last = plain[plain.length - 1]!;
  assert.ok(last.includes("[Esc]关闭"), "提示行显示关闭键位: " + last);
});

// ===== 会话区翻页：↑/↓ 半屏 + PgUp/PgDn 用户输入跳转 =====

test("dialogueHalfPage：半屏取整且至少 1 行", () => {
  assert.equal(dialogueHalfPage(6), 3);
  assert.equal(dialogueHalfPage(7), 3);
  assert.equal(dialogueHalfPage(1), 1);
  assert.equal(dialogueHalfPage(0), 1);
});

test("frameGeometry：正文宽/可视高与 buildFrame 同口径（rows=24/cols=80）", () => {
  const m = frameGeometry(initialState(), { rows: 24, cols: 80 });
  assert.equal(m.dialogueH, 6, "会话区可视行（标题栏 2 行由会话区承担后）");
  assert.equal(m.viewportH, 6, "无排队块 → 历史视口 = 会话区 高");
  // historyWidth = 80 - floor(80/3) = 54；FRAME_RIGHT_COLS=0 后无右缘框列扣除，contentW=54
  assert.equal(m.dialogueW, 54, "会话区正文宽 = historyWidth（无右缘框列）");
});

test("userRowJump：PgUp/PgDn 把用户消息首行翻到顶行，后文不足一屏时收敛到底对齐", () => {
  // 渲染行（布局层插块间空行后）：0=u1 1=<空> 2=a1 3=u2 4=<空> 5=a2 6=u3 7=<空> 8=a3
  // 共 9 行，用户块首行 = [0, 3, 6]（第 4 步出行时一并给出，见 renderPane 的 userRows）
  const userRows = [0, 3, 6];
  const H = 4;
  const total = 9;
  // 跟随底部（视口顶 5）：PgUp 跳上一条用户消息 u2（行 3）顶对齐
  assert.equal(
    userRowJump(userRows, 5, H, total, 1),
    3,
    "跟随底部 PgUp：跳到上一条用户输入并顶对齐",
  );
  // 继续 PgUp：当前视口首行 = 3（u2）→ 上一条 u1（行 0）
  assert.equal(
    userRowJump(userRows, 3, H, total, 1),
    0,
    "再次 PgUp：跳到更早一条",
  );
  // 已到最早用户消息：无更早 → undefined（视口不动）
  assert.equal(userRowJump(userRows, 0, H, total, 1), undefined);
  // PgDn：从 0 跳下一条 u2 → 行 3
  assert.equal(
    userRowJump(userRows, 0, H, total, -1),
    3,
    "PgDn：跳到下一条并顶对齐",
  );
  // 下一条 u3：其后文本不足一屏（6+4 > 9）→ 收敛到底对齐（9 − 4 = 5）
  assert.equal(
    userRowJump(userRows, 3, H, total, -1),
    Math.min(6, total - H),
    "最后一条用户消息后文不足一屏：填充前面历史（底对齐）",
  );
  // 渐进窗口切片：调用方已把切片内的行号加上占位行偏移，函数按绝对行号工作
  assert.equal(
    userRowJump([0, 3], 3, H, 6, 1),
    0,
    "窗口切片下按切片内绝对行号跳转",
  );
});

test("userRowJump：PgDn 无下一条用户消息 → undefined（调用方回到底部）；边界返回 undefined", () => {
  // 视口首行已在唯一用户块之下：无下一条 → undefined（App 走 scroll-to-bottom）
  assert.equal(userRowJump([0], 2, 4, 5, -1), undefined);
  // 无任何用户块 → undefined
  assert.equal(userRowJump([], 0, 4, 5, 1), undefined);
  // 会话区不可见（viewportH <= 0）→ undefined
  assert.equal(userRowJump([0], 0, 0, 5, 1), undefined);
});

test("/session 历史面板：标题标明列表范围（当前目录 可见/全量 ⇄ 全部），提示含 [Tab]范围", () => {
  const project = historyFrame("list");
  const projectTitle = project.find((l) => l.includes("历史会话 ["));
  assert.ok(projectTitle, "标题行存在");
  assert.ok(
    projectTitle!.includes("历史会话 [当前目录]（1/2）"),
    "当前目录范围标题含可见/全量: " + projectTitle,
  );
  assert.ok(
    project.some((l) => l.includes("历史标题")),
    "当前目录会话可见",
  );
  assert.ok(
    !project.some((l) => l.includes("他目录标题")),
    "他目录会话默认隐藏",
  );
  const hint = project.slice(project.length - 2).join(" ");
  assert.ok(hint.includes("[Tab]范围"), "提示行含 [Tab]范围: " + hint);

  const all = historyFrame("list", 24, 80, true);
  const allTitle = all.find((l) => l.includes("历史会话 ["));
  assert.ok(
    allTitle!.includes("历史会话 [全部]（2）"),
    "全部范围标题: " + allTitle,
  );
  assert.ok(
    all.some((l) => l.includes("他目录标题")),
    "全部范围显示他目录会话",
  );
});

test("/session 历史面板：批量标记行标 *、标题标计数；批量删除确认列出数量", () => {
  let s = initialState();
  s = reduceState(s, { type: "status", status: { cwd: "/proj" } });
  s = reduceState(s, { type: "history-open" });
  s = reduceState(s, {
    type: "history-list",
    records: [
      {
        id: "s1",
        createdAt: 1,
        live: false,
        persisted: true,
        title: "甲",
        cwd: "/proj",
      },
      {
        id: "s2",
        createdAt: 2,
        live: false,
        persisted: true,
        title: "乙",
        cwd: "/proj",
      },
    ],
  });
  // 标记 s1（首行）→ 高亮自动下移到 s2
  s = reduceState(s, { type: "history-mark-toggle" });
  const rows = (state: Parameters<typeof buildFrame>[0]): string[] =>
    buildFrame(state, { rows: 24, cols: 80 }).map((l) =>
      stripAnsi(typeof l === "string" ? l : rowAnsi(l)),
    );
  const plain = rows(s);
  const title = plain.find((l) => l.includes("历史会话 ["));
  assert.ok(title?.includes("· 标记 1"), "标题含标记计数: " + title);
  const markedRow = plain.find((l) => l.includes("甲"));
  assert.ok(markedRow?.includes("*"), "标记行显示 * 标记: " + markedRow);

  // 未标记行无 *
  const unmarked = plain.find((l) => l.includes("乙"));
  assert.ok(unmarked && !unmarked.includes("*"), "未标记行无 *: " + unmarked);

  // 批量确认：标题 + 数量 + 预览
  s = reduceState(s, { type: "history-confirm-delete" });
  const confirm = rows(s);
  assert.ok(
    confirm.some((l) => l.includes("批量删除确认")),
    "批量确认标题",
  );
  assert.ok(
    confirm.some((l) => l.includes("删除标记的 1 个会话？")),
    "确认文案含标记数量",
  );
  assert.ok(
    confirm.some((l) => l.includes("- 甲（")),
    "确认预览列出标题",
  );
});

test("不变量：所有 FrameSegment.text 不含 ANSI 转义（C3 段级契约）", () => {
  // C3 契约不变量 #1：排版层产出段文本绝不含 ANSI（样式在 style 字段），
  // 渲染层 serial 才生成 SGR。对代表性帧（含 markdown/状态列/焦点框内容）全量断言。
  let s = initialState();
  s = withText(s, "**加粗** 与 `code` 与 [链接](http://x)");
  s = withText(s, "第二行含宽字符—测试");
  s = withTurnStart(s);
  s = withText(s, "1. 有序列表项");
  s = withText(s, "- 无序项");
  const frame = buildFrame(s, { rows: 24, cols: 80 });
  assert.ok(frame.length > 10, "代表性帧行数充足");
  for (const row of frame) {
    assert.ok(
      row.segments.every((seg) => !seg.text.includes("\x1b[")),
      `段文本不得含 ANSI: ${JSON.stringify(row.segments.map((x) => x.text))}`,
    );
  }
});

test("buildFrame 回填滚动几何：上限随物化窗口（渐进），初始窗口为默认组数", () => {
  // 契约：dialogueMaxScroll = 物化窗口行数 − 可视行数（窗口缺省只含最近 3 个回合组），
  // 并回填语义锚点几何（行分组表/视口顶行）供 App 换算行位移。
  let s = initialState();
  for (let i = 1; i <= 12; i++) {
    s = withUser(s, `问题 ${i}`); // 回合组起点
    s = withTurnStart(s); // 回合分隔线：断开流式续写合并
    s = withText(s, `回复正文行 ${i}甲\n回复正文行 ${i}乙`);
    s = withTurnEnd(s);
  }
  // 条目 16 段 C2：回合区内容是节缓存里的 notice 交付（只写 `state.local` 的本地 action 不上屏）
  for (let i = 0; i < 40; i++)
    s = withDelivery(s, { kind: "notice", text: `回合区行 ${i}` });
  const size = { rows: 24, cols: 80 };
  const report = emptyReport();
  buildFrame(s, size, report);
  assert.ok(report.dialogueMaxScroll > 0, "会话区可滚上限 > 0");
  assert.ok(report.activityMaxScroll > 0, "回合区可滚上限 > 0");
  assert.ok(report.dialogueTotal > 0, "回填物化行数");
  // 旧判据是「物化行数 < 缓冲行数」；内容不落缓冲后改为等价语义：窗口未覆盖最旧内容
  assert.equal(
    report.dialogueKeys[0],
    MARKER_KEY,
    "窗口只物化尾部（渐进定位：更早回复未入排版，顶部为折叠占位行）",
  );
  // 扩窗一批（Home 的加载步长）→ 物化行数随之增长（渐进扩窗）
  const bigger = emptyReport();
  buildFrame(
    reduceState(s, { type: "window-grow", groups: s.windowGroups + 3 }),
    size,
    bigger,
  );
  assert.ok(bigger.dialogueTotal > report.dialogueTotal, "扩窗后物化行数变多");
  assert.ok(bigger.dialogueMaxScroll > report.dialogueMaxScroll);
});

/** 空滚动报告（测试用；字段与 FrameScrollReport 对齐） */
function emptyReport(): FrameScrollReport {
  return {
    dialogueMaxScroll: 0,
    activityMaxScroll: 0,
    dialogueTotal: 0,
    dialogueCounts: [],
    dialogueKeys: [],
    dialogueTopIdx: 0,
    dialogueViewportH: 0,
    dialogueUserRows: [],
  };
}

test("frameSections：段表覆盖整帧、行带连续且与几何一致", () => {
  const size = { rows: 24, cols: 60 };
  const state = initialState();
  const out: FrameBuildOutput = {};
  const rows = buildFrame(state, size, undefined, out);
  const sections = out.sections;
  assert.ok(sections && sections.length >= 3, "至少 top/status/footer 三段");
  // 段表不带语义（决策 6：只作区间重写边界）→ 按行带顺序断言行数
  let cursor = 0;
  for (const sec of sections) {
    assert.equal(sec.startLine, cursor, "段起点应连续");
    cursor += sec.lineCount;
  }
  assert.equal(cursor, rows.length, "段表应恰好覆盖整帧行数");
  // 状态段 = 状态行占的行数 + 上下两条分隔行
  const geom = frameGeometry(state, size);
  assert.equal(
    sections[1]!.lineCount,
    geom.statusHeight + 2,
    "状态段含上下分隔行",
  );
  // top 段行数 = 顶部内容行数
  assert.equal(sections[0]!.lineCount, geom.contentTopH, "top 段即顶部内容区");
});

test("状态列：正文宽口径 = statusColWidth − 2（外缘框格 + 分隔竖线），满宽行不被截断", () => {
  // 回归：buildTopRegion 曾把 statusColWidth 满宽传给 renderStatusColumn，而实际可见
  // 正文只有 statusColWidth − 2 列（col0 状态列外缘框格、末列分隔竖线）——拼行/折行
  // 多算一列后，恰好拼满的行丢掉最后一个字符（原症状：verbose 的 on 显示成 o）。
  // P7 起 Mode 块已从状态列移除；2026-12-13 起 Todo 块改吃 c-flow 的兄弟快照，
  // 这里直接用 `statusExtras.todo` 造一条满宽条目做同口径的拼行验证。
  for (const cols of [92, 120, 126]) {
    const size = { rows: 24, cols };
    let s = initialState();
    s = reduceState(s, { type: "session-identify", id: "s1", title: "会话" });
    const bodyW = frameGeometry(s, size).statusColWidth - 2; // 可见正文宽
    // todo 首行 = 标记 2 列 + 正文（折行宽 = 状态列正文宽 − 2）→ 正文取 bodyW − 2 恰好拼满
    const content = "x".repeat(Math.max(1, bodyW - 2));
    s = {
      ...s,
      statusExtras: {
        todo: {
          done: 0,
          total: 1,
          items: [{ title: content, status: "pending", current: true }],
        },
      },
    };
    const g = frameGeometry(s, size);
    const rows = buildFrame(s, size).map((r) =>
      rowAnsi(r).replace(/\x1b\[[0-9;]*m/g, ""),
    );
    const body = (l: string): string => l.slice(1, g.statusColWidth - 1);
    const top = rows.slice(0, 6).map(body);
    const joined = top.join("\n");
    assert.ok(
      joined.includes("Todo"),
      `cols=${cols}: Todo 标题完整: ` + JSON.stringify(joined),
    );
    assert.ok(
      joined.includes(`● ${content}`),
      `cols=${cols}: 满宽 todo 行末字符不被截断: ` + JSON.stringify(joined),
    );
    for (const l of top)
      assert.ok(
        displayWidth(l) <= bodyW,
        `cols=${cols}: 正文不超可见宽（${displayWidth(l)} > ${bodyW}）`,
      );
  }
});

test("BACKLOG #1（返工中）：Agents 块标题**不带**状态符号（闪烁改在条目行符号上）", () => {
  const frameOf = (status: string): string => {
    const s = {
      ...initialState(),
      activeSessionId: "s1",
      agentsBySession: {
        s1: [{ id: "a1", label: "子代理", status }],
      } as never,
    };
    return buildFrame(s, { cols: 100, rows: 30 })
      .map((r) => r.segments.map((x) => x.text).join(""))
      .join("\n");
  };
  for (const status of ["running", "inactive", "diagnostic"]) {
    const frame = frameOf(status);
    assert.ok(
      !/● Agents|! Agents|○ Agents/.test(frame),
      `标题前不得有状态符号（status=${status}）`,
    );
    assert.ok(frame.includes("Agents "), "标题本身仍在");
  }
});

test("BACKLOG #20：恢复出的分隔线显示宿主真实 ⇆N（42/43 不被重编号成 1/2）", () => {
  // 恢复路径：宿主回合号在分隔线行上（surfaceToBuffer 的口径）
  const rows = [
    { text: "第一行", kind: "user", turn: 42 },
    { text: TURN_SEPARATOR, kind: "separator", turn: 43, time: STEP_TIME },
    { text: "第二行", kind: "user", turn: 43 },
  ] as never;
  const s = {
    ...initialState(),
    pipeline: sectionsFromBuffer(rows, { history: true }),
  };
  const frame = buildFrame(s, { cols: 100, rows: 30 })
    .map((r) => r.segments.map((x) => x.text).join(""))
    .join("\n");
  assert.ok(frame.includes("⇆43"), "分隔线应显示宿主回合号 43");
  assert.ok(!frame.includes("⇆1 "), "不应被重编号成 1（本地序数）");
});

test("BACKLOG #21：回放不留 #0 假头 / 有内容的 step 头带时间戳 / 同号不重复", () => {
  const rows = [
    { text: "第一行", kind: "user", turn: 1 },
    // 历史缓冲里的 `#0` 假头（step 0 = 未声明占位）
    { text: stepHead(0), kind: "tool", turn: 1 },
    { text: "思考中", kind: "thinking", turn: 1, step: 0 },
    // 有内容的 step 2 头（缓冲行上带时间）
    { text: stepHead(2, 1), kind: "tool", turn: 1, time: STEP_TIME },
    { text: "正文两句", kind: "assistant", turn: 1, step: 2 },
  ] as never;
  const s = {
    ...initialState(),
    pipeline: sectionsFromBuffer(rows, { history: true }),
  };
  const frame = buildFrame(s, { cols: 100, rows: 30 })
    .map((r) => r.segments.map((x) => x.text).join(""))
    .join("\n");
  assert.ok(!frame.includes("#0"), "step 0 不得出假头");
  // 节层验「回放从缓冲行取到了 time」（帧层的头文本由 `stepHeaderLine` 现画，另有用例覆盖）
  const st = sectionsFromBuffer(rows, { history: true });
  const all = [
    ...st.sections,
    ...(st.current === undefined ? [] : [st.current]),
  ];
  const step2 = all.filter((x) => x.step === 2);
  assert.equal(step2.length, 1, "同一步号只出一个节（不重复出头）");
  assert.equal(step2[0]?.time, STEP_TIME, "step 2 节带缓冲行上的时间戳");
});

test("BACKLOG 条目 1：同 tick 下高 tps 与低 tps 的条目行符号必须不同（速率分档真生效）", () => {
  // tick=4（4 × RUN_TOGGLE_TOKENS(=16)）：bucket1 → floor(4/1)%2=0（●）；bucket4 → floor(4/4)%2=1（○）
  const base = initialState();
  const state = {
    ...base,
    activeSessionId: "s1",
    runVirt: { ...base.runVirt, tokens: 4 * 16 },
    agentsBySession: {
      s1: [
        { id: "fast", label: "快的", status: "running", tps: 10 },
        { id: "slow", label: "慢的", status: "running", tps: 0.5 },
      ],
    } as never,
  };
  const frame = buildFrame(state, { cols: 100, rows: 30 })
    .map((r) => r.segments.map((x) => x.text).join(""))
    .join("\n");
  const fast = /[●○] 快的/.exec(frame)?.[0];
  const slow = /[●○] 慢的/.exec(frame)?.[0];
  assert.ok(fast !== undefined, "高 tps 条目行要上屏");
  assert.ok(slow !== undefined, "低 tps 条目行要上屏");
  assert.notEqual(
    fast?.[0],
    slow?.[0],
    `同 tick 下两行符号应不同（快=${fast} 慢=${slow}）`,
  );
});

test("BACKLOG 条目 30：Goal 块显示自动续轮进度（当前轮 / 上限）", () => {
  const base = initialState();
  const withGoal = (roundsStarted?: number, maxGoalRounds?: number): string => {
    const state = {
      ...base,
      activeSessionId: "s1",
      goalActivationBySession: { s1: "armed" },
      goalBySession: {
        s1: [
          {
            operation: "set",
            roundsStarted,
            goal: {
              id: "g1",
              revision: 1,
              objective: "示例目标",
              phase: "active",
              maxGoalRounds,
            },
          },
        ],
      },
    } as never;
    return buildFrame(state, { cols: 100, rows: 30 })
      .map((r) => r.segments.map((x) => x.text).join(""))
      .join("\n");
  };
  const both = withGoal(53, 999);
  assert.ok(both.includes("53/999"), "有轮次与上限时应显示 53/999");
  const onlyRounds = withGoal(53, undefined);
  assert.ok(
    onlyRounds.includes("53") && !onlyRounds.includes("53/"),
    "缺上限只显轮数（不带斜杠）",
  );
  const none = withGoal(undefined, undefined);
  assert.ok(!/\d+\/\d+/.test(none), "两者皆缺时整段不显");
});
