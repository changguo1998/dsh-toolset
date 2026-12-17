// TUI/tests/config.test.ts — tui.config.json 布局配置：归一化、载入与渲染层生效
//
// 覆盖：normalizeConfig 合法/非法/缺省回落；loadTuiConfig 读取缺省文件与缺失路径；
// metricsFor 的 footerHeight/statusDivisor、activityHeight 的 divisor 生效（默认 2≈1/2）。
// 语义「总：目标」：状态列宽 = cols/statusColumnDivisor（1/3 → 3）、回合区 = contentTopH/divisor。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeConfig,
  loadTuiConfig,
  mergeTuiConfig,
} from "../src/app/config.ts";
import {
  metricsFor,
  activityHeight,
  activityTopRowToLine,
  topPaneHeights,
  topPaneSplit,
  GOLDEN_RATIO,
  CELL_ASPECT,
} from "../src/app/layout.ts";

test("normalizeConfig：合法整数保留，非法/越界回落缺省（undefined）", () => {
  const c = normalizeConfig({
    layout: {
      footerHeight: 6,
      activityHeightDivisor: 4,
      statusColumnDivisor: -1,
      bogus: true,
    },
  })!;
  assert.equal(c.layout?.footerHeight, 6);
  assert.equal(c.layout?.activityHeightDivisor, 4);
  assert.equal(c.layout?.statusColumnDivisor, 1, "负数 clamp 到 1");
  assert.equal(
    (c.layout as Record<string, unknown>).bogus,
    undefined,
    "未知字段忽略",
  );
  // 非法类型（字符串/NaN）回落 undefined → 渲染用默认
  const bad = normalizeConfig({
    layout: { activityHeightDivisor: "x", statusColumnDivisor: NaN },
  })!;
  assert.equal(bad.layout?.activityHeightDivisor, undefined);
  assert.equal(bad.layout?.statusColumnDivisor, undefined);
});

test("normalizeConfig：notify 声音提醒——enabled 布尔、idleThresholdMs 合法保留/非法回落", () => {
  const c = normalizeConfig({
    notify: {
      enabled: false,
      idleThresholdMs: 3000,
    },
  })!;
  assert.equal(c.notify?.enabled, false);
  assert.equal(c.notify?.idleThresholdMs, 3000);
  // 缺省：不配置 notify → 字段 undefined（App 层默认开启 + 8s）
  const def = normalizeConfig({})!;
  assert.deepEqual(def.notify, {});
  // 非法：字符串/NaN/过小 → 回落 undefined（App 用默认）
  const bad = normalizeConfig({
    notify: { enabled: "yes", idleThresholdMs: NaN },
  })!;
  assert.equal(bad.notify?.enabled, undefined);
  assert.equal(bad.notify?.idleThresholdMs, undefined);
});

test("normalizeConfig：session 会话维护——autoCleanEmpty 布尔合法保留/非法回落", () => {
  const c = normalizeConfig({
    session: { autoCleanEmpty: true },
  })!;
  assert.equal(c.session?.autoCleanEmpty, true);
  // 缺省：不配置 session → 字段 undefined（App 层默认关闭自动清理）
  const def = normalizeConfig({})!;
  assert.deepEqual(def.session, {});
  // 非法：字符串 → 回落 undefined（关闭）
  const bad = normalizeConfig({
    session: { autoCleanEmpty: "yes" },
  })!;
  assert.equal(bad.session?.autoCleanEmpty, undefined);
});

test("loadTuiConfig：缺省路径读取真实文件；缺失路径回落默认不崩溃", () => {
  const c = loadTuiConfig();
  // 夹具不再覆盖 layout 段：与旧代默认一致（回合区 1/2、状态列 1/3、上下排列）
  assert.equal(c.layout?.activityHeightDivisor, undefined);
  assert.equal(c.layout?.statusColumnDivisor, undefined);
  assert.equal(c.layout?.activityPlacement, undefined);
  const missing = loadTuiConfig("/nonexistent/tui.config.json");
  assert.deepEqual(missing, { layout: {} }, "缺失文件回落默认");
});

test("mergeTuiConfig：profile patch 段优先于包内文件段（逐键覆盖）", () => {
  const merged = mergeTuiConfig(
    { layout: { statusColumnDivisor: 3, footerHeight: 4 } },
    {
      layout: { statusColumnDivisor: 5 },
      colorschema: { active: "light" },
    },
  );
  assert.equal(merged.layout?.statusColumnDivisor, 5, "patch 覆盖同名键");
  assert.equal(merged.layout?.footerHeight, 4, "文件段其余键保留");
  assert.equal(merged.theme?.active, "light", "colorschema 段并入主题");

  // 真机口径：statusColumnDivisor=5 时 120 列下状态列 24 列（旧代 1/5）
  // 配置键名是 statusColumnDivisor，状态字段名是 statusDivisor（App 在装配时映射）
  const metrics = metricsFor({ rows: 40, cols: 120 }, 1, 1, {
    statusDivisor: merged.layout?.statusColumnDivisor,
  });
  assert.equal(metrics.statusColWidth, 24);
});

test("metricsFor：footerHeight 绝对行数生效；statusDivisor 控制状态列宽（最低 20 列、会话区保底 10）", () => {
  const def = metricsFor({ rows: 24, cols: 60 }, 1, 1);
  const cfg = metricsFor({ rows: 24, cols: 60 }, 1, 1, {
    footerHeight: 6,
    statusDivisor: 2,
  });
  assert.equal(def.footerHeight, 3, "默认输入态 输入区 + 提示行 4 − 1");
  assert.equal(cfg.footerHeight, 5, "配置 footerHeight=6 → 输入态 6-1");
  assert.equal(
    def.statusColWidth,
    Math.min(Math.max(20, 20), 50),
    "默认 cols/3=20",
  );
  assert.equal(
    cfg.statusColWidth,
    Math.min(Math.max(20, 30), 50),
    "statusDivisor=2 → cols/2=30",
  );
  // 最低 20 列：cols=40 时 1/3=13 仍被提到 20（会话区保底 10 → 会话区 20）
  const narrow = metricsFor({ rows: 24, cols: 40 }, 1, 1);
  assert.equal(narrow.statusColWidth, 20, "状态列最低 20 列");
  assert.equal(narrow.historyWidth, 20, "会话区 = 40 - 20");
});

test("activityHeight：divisor 控制回合区高（contentTopH / divisor）", () => {
  assert.equal(activityHeight(20), 10, "默认 divisor=2（1/2 比例）");
  assert.equal(activityHeight(20, 4), 5, "divisor=4 → 1/4");
  assert.equal(activityHeight(0, 2), 0, "无顶部空间时 0");
});

test("normalizeConfig：activityTopRow——half 字面量/非负整数保留，非法回落缺省", () => {
  const c = normalizeConfig({
    layout: { activityTopRow: "half" as unknown },
  })!;
  assert.equal(c.layout?.activityTopRow, "half");
  const n = normalizeConfig({ layout: { activityTopRow: 9 } })!;
  assert.equal(n.layout?.activityTopRow, 9);
  const zero = normalizeConfig({ layout: { activityTopRow: 0 } })!;
  assert.equal(zero.layout?.activityTopRow, 0, "0 行合法");
  // 非法/负数/字符串回落 undefined（走 divisor 比例）
  const bad = normalizeConfig({
    layout: { activityTopRow: -1 as unknown },
  })!;
  assert.equal(bad.layout?.activityTopRow, undefined);
  const def = normalizeConfig({})!;
  assert.equal(
    def.layout?.activityTopRow,
    undefined,
    "缺省 undefined=走 divisor",
  );
});

test("activityTopRowToLine：half → floor(rows/2)；数字按行号；未配置/非法 → undefined", () => {
  assert.equal(activityTopRowToLine(undefined, 24), undefined);
  assert.equal(activityTopRowToLine("half", 24), 12, "24 行 → 中线 12");
  assert.equal(activityTopRowToLine("half", 25), 12, "25 行 → floor(12.5)=12");
  assert.equal(activityTopRowToLine(11, 24), 11, "绝对行号直通");
  assert.equal(activityTopRowToLine(11.9, 24), 11, "小数向下取整");
  assert.equal(activityTopRowToLine(-1, 24), undefined, "负数非法 → undefined");
});

test("topPaneHeights：topRow 锚定——回合区分隔行落在指定行（优先于 divisor）", () => {
  // rows=24 → topRow=12：titleRows=2，dialogueH=12-2=10，activityH=20-12-1=7
  // diaEnd（分隔行）= titleRows+dialogueH = 12 = topRow
  const anchored = topPaneHeights(20, undefined, 12);
  assert.equal(anchored.titleRows, 2);
  assert.equal(anchored.dialogueH, 10);
  assert.equal(anchored.activityH, 7);
  assert.equal(
    anchored.titleRows + anchored.dialogueH,
    12,
    "回合区分隔行恰在 topRow",
  );
  // divisor 被忽略：同样 contentTopH=20、topRow=12，不因 divisor=4 改变
  const withDiv = topPaneHeights(20, 4, 12);
  assert.equal(withDiv.activityH, 7, "锚定优先于 divisor");
  // 小 topRow（3）：会话区 1 行、回合区 = contentTopH-3-1
  const small = topPaneHeights(20, undefined, 3);
  assert.equal(small.dialogueH, 1);
  assert.equal(small.activityH, 16);
  // 剩余不足（topRow 太靠底 / contentTopH 太小）：回合区 0 行、会话区吃满，无分隔行
  const noActivity = topPaneHeights(10, undefined, 9);
  assert.equal(noActivity.activityH, 0);
  assert.equal(noActivity.dialogueH, 8, "回退：会话区吃满剩余（10-2）");
  // 未锚定：维持 divisor 比例行为（回归）
  const legacy = topPaneHeights(20, undefined);
  assert.equal(legacy.activityH, 10, "未锚定默认 divisor=2");
  assert.equal(legacy.dialogueH, 7, "20-2-10-1");
});

test("topPaneSplit：缺省 vertical = 原 topPaneHeights 口径；两 pane 同宽", () => {
  const def = topPaneSplit(20, 60, undefined, undefined, undefined);
  const legacy = topPaneHeights(20, undefined);
  assert.equal(def.mode, "vertical");
  assert.equal(def.dialogueH, legacy.dialogueH);
  assert.equal(def.activityH, legacy.activityH);
  assert.equal(def.dialogueW, 60, "纵向：两 pane 共用左列正文宽");
  assert.equal(def.activityW, 60);
});

test("topPaneSplit：auto 以 2φ 为界（含字符格高宽比校正）——区域比 2φ 扁 → 左右；否则上下", () => {
  // 可用行数 = contentTopH - 2（标题栏）；判定用**视觉**宽高比 = 宽 / 行 / 2（字符格高宽比）
  // 48 / 10 / 2 = 2.4 < 2φ → 左右（等分后 pane 视觉宽高比 1.15 / 1.2，比纵向的 8 / 4 更贴近 φ）
  const wide = topPaneSplit(12, 48, 2, undefined, "auto");
  assert.equal(wide.mode, "horizontal");
  assert.equal(wide.dialogueH, 10, "横向两 pane 等高 = 可用行数");
  assert.equal(wide.activityH, 10);
  assert.equal(wide.activityW, 24, "回合区宽 = floor(48/2)");
  assert.equal(wide.dialogueW, 23, "48 - 回合区 24 - 1 列内部分隔");
  // 中间带（φ < 值 < 2φ）：60 / 28 / 2 ≈ 1.07 → 左右的 pane 视觉宽高比掉到 ≈ 0.52，
  // 纵向（60 / 12 / 2 = 2.5、60 / 15 / 2 = 2.0）更贴近 φ → 校正后判上下（校正前判左右）
  const mid = topPaneSplit(30, 60, 2, undefined, "auto");
  assert.equal(mid.mode, "vertical");
  assert.equal(mid.dialogueH, 12, "纵向：30 - 标题栏 2 - 回合区 15 - 分隔行 1");
  assert.equal(mid.activityH, 15, "回合区高 = floor(30/2)");
  assert.equal(mid.dialogueW, 60, "纵向两 pane 共用左列正文宽");
  // 60 / 58 / 2 ≈ 0.52 ≪ 2φ → 上下（纵向 pane 视觉宽高比 1.11 / 1.0，比横向的 0.25 更贴近 φ）
  const tall = topPaneSplit(60, 60, 2, undefined, "auto");
  assert.equal(tall.mode, "vertical");
  // 黄金分割比与字符格高宽比常量自身检查
  assert.ok(Math.abs(GOLDEN_RATIO - 1.618) < 0.001);
  assert.equal(CELL_ASPECT, 2);
});

test("topPaneSplit：固定 placement 直通；横向不可行（太窄/无行）回落上下", () => {
  assert.equal(topPaneSplit(12, 48, 2, undefined, "vertical").mode, "vertical");
  assert.equal(
    topPaneSplit(12, 48, 2, undefined, "horizontal").mode,
    "horizontal",
  );
  // 左列正文宽 < 2*20+1：横向两侧都放不下 → 回落上下
  assert.equal(
    topPaneSplit(12, 40, 2, undefined, "horizontal").mode,
    "vertical",
    "正文宽不足两个 pane",
  );
  // 正文宽 41 = 恰好放下两个 20 列 pane（divisor=2 时回合区被抬到保底宽）
  const tight = topPaneSplit(12, 41, 2, undefined, "horizontal");
  assert.equal(tight.mode, "horizontal");
  assert.equal(tight.activityW, 20, "回合区保底 20 列");
  assert.equal(tight.dialogueW, 20);
  // 无可用行（contentTopH <= 标题栏）
  assert.equal(
    topPaneSplit(2, 100, 2, undefined, "horizontal").mode,
    "vertical",
  );
});

test("topPaneSplit：divisor 同时决定纵向高与横向宽（语义一致）", () => {
  const h = topPaneSplit(20, 80, 4, undefined, "horizontal");
  assert.equal(h.activityW, 20, "回合区 宽 = floor(80/4)");
  assert.equal(h.dialogueW, 59, "80 - 20 - 1");
  const v = topPaneSplit(20, 60, 4, undefined, "vertical");
  assert.equal(v.activityH, 5, "回合区 高 = floor(20/4)");
});

test("审批段：approval.timeoutMs 解析与回落（BACKLOG 3.3.7）", () => {
  assert.equal(
    normalizeConfig({ approval: { timeoutMs: 30_000 } }).approval?.timeoutMs,
    30_000,
    "正常值解析",
  );
  assert.equal(
    normalizeConfig({ approval: { timeoutMs: 12_345.9 } }).approval?.timeoutMs,
    12_345,
    "取整",
  );
  assert.equal(
    normalizeConfig({ approval: { timeoutMs: 999 } }).approval,
    undefined,
    "低于 1s 视为非法（回落缺省）",
  );
  assert.equal(
    normalizeConfig({ approval: { timeoutMs: "30s" } }).approval,
    undefined,
    "非数字忽略",
  );
  assert.equal(
    normalizeConfig({ approval: {} }).approval,
    undefined,
    "空段 → undefined（由 main 回落缺省 1 min）",
  );
  assert.equal(normalizeConfig({}).approval, undefined, "未配置 → undefined");
});

test("normalizeTuiDisplayConfig：messageGutter 0..20 合法保留；非法回落 4 并告警", async () => {
  const { normalizeTuiDisplayConfig } = await import("../src/app/config.ts");
  const warnings: string[] = [];
  const warn = (m: string): void => {
    warnings.push(m);
  };
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: 6 }, warn).messageGutter,
    6,
  );
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: 0 }, warn).messageGutter,
    0,
  );
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: 20 }, warn).messageGutter,
    20,
  );
  assert.equal(warnings.length, 0);
  assert.equal(normalizeTuiDisplayConfig({}, warn).messageGutter, 4);
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: 21 }, warn).messageGutter,
    4,
  );
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: -1 }, warn).messageGutter,
    4,
  );
  assert.equal(
    normalizeTuiDisplayConfig({ messageGutter: "6" }, warn).messageGutter,
    4,
  );
  assert.equal(warnings.length, 3, "每个非法值告警一次");
  assert.match(warnings[0]!, /messageGutter/);
});

test("localLog 段已移除：normalizeConfig 不再产出 localLog（旧配置静默忽略）", () => {
  const c = normalizeConfig({
    localLog: { enabled: true, maxBytes: 999999, maxTextChars: 500 },
  }) as Record<string, unknown>;
  assert.equal(c["localLog"], undefined);
  assert.equal(
    (normalizeConfig({}) as Record<string, unknown>)["localLog"],
    undefined,
  );
});

test("main 默认值：approvalTimeoutMs 60s 兜底；frameIntervalMs 真机缺省 100", async () => {
  const main = await import("../src/main.ts");
  assert.equal(main.APPROVAL_TIMEOUT_DEFAULT_MS, 60_000);
  assert.equal(main.resolveApprovalTimeoutMs(undefined, undefined), 60_000);
  assert.equal(main.resolveApprovalTimeoutMs(30_000, undefined), 30_000);
  assert.equal(main.resolveApprovalTimeoutMs(undefined, 45_000), 45_000);
  assert.equal(main.DEFAULT_FRAME_INTERVAL_MS, 100);
});
