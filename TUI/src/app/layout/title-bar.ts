// TUI/src/app/layout/title-bar.ts — 标题栏与状态列渲染（纯函数）

import type { FrameSegment } from "../../renderer/index.ts";
import { RUN_TOGGLE_TOKENS } from "./run-virt.ts";
import { capRows } from "./geometry.ts";
import type {
  AppState,
  GoalHistory,
  ModeState,
  StatusExtras,
} from "../state.ts";
import type {
  JobInfo,
  GoalActivation,
  AgentRowInfo,
} from "../adapter/types.ts";
import {
  buildStatusColumnBox,
  type StatusColumnData,
} from "../components/StatusColumn.ts";
import type { ColorName } from "../../renderer/theme.ts";
import { layout } from "./measure.ts";
import { fillToList } from "./fill.ts";
import type { Box } from "./box.ts";
import type { ContentRow } from "./fill.ts";
import { displayWidth } from "./markdown.ts";
import { seg, truncateToWidth } from "./primitives.ts";

// TUI/src/app/layout/title-bar.ts — 标题栏与状态列渲染（纯函数）

/** 权限/沙箱等级缩写（标题栏沙箱状态符号的等级缩写来源） */
const MODE_SHORT: Record<string, string> = {
  "read-only": "ro",
  "workspace-write": "wr",
  "danger-full-access": "full",
};
/** P7 起：会话开关态（symbol-unify / 声音提醒）不再由状态列 Mode 块展示，
 *  而是作为**标题栏状态符号**的取值来源（on = 默认前景，off = 灰）。
 *  2026-12-12：回合区详略（`/collapse`）符号已去掉，该项不再进 `StatusSwitches`。 */
export interface StatusSwitches {
  /** 输出符号统一（`/symbol-unify on|off`） */
  symbolUnify: boolean;
  /** 声音提醒总开关（`notify.enabled`，配置项：只读显示当前值） */
  notifyEnabled: boolean;
  /** flow-track 注入开关（服务面 `flowTrack.enabled(activeSessionId)` 懒读）；undefined = 未读到 → 不渲染 */
  flowTrack?: boolean | undefined;
  /** 任务目标态（靶子符号，目标+心跳口径）：`none` 灰（没有任务树或读不到推进状态）/
   *  `automatic` 绿（有目标且心跳开）/ `paused` 黄（有目标但心跳停）；
   *  undefined = 还没读到 → 按灰。**始终渲染**。 */
  taskTarget?: "none" | "automatic" | "paused" | undefined;
  /** 时钟符号态（标题栏 `daemon` 符号）：本任务与 c-push 解绑，不再读取
   *  `cPush.status().scheduled` 或任何 c-push 状态，符号始终按关（灰）显示；
   *  字段保留，待定时能力条目接入。2026-11-08 裁定「该符号始终显示」。 */
  daemon?: boolean | undefined;
}

/** 顶部状态列窗口起点：偏移恒在 [0, max(0, len-rows)] 内 */
function statusStartFor(len: number, offset: number, rows: number): number {
  if (len <= rows || rows <= 0) return 0;
  return Math.min(Math.max(0, offset), len - rows);
}

/** P7：标题栏状态符号（Nerd Font 私有区字形，宽度实测各 1 列；写成转义便于核对码位）。
 *  - 沙箱：`md-package_variant_closed` U+F03D7（只读）/ `md-package_variant` U+F03D6（可写、全权、其它）
 *  - 审批策略：`md-chat_question_outline` U+F1739（ask）/ `md-chat_remove_outline` U+F1414（never）
 *  - 开关：`fa-route` U+EDA6（plan 段位）/
 *    `md-spellcheck` U+F04C6（符号统一）/ `md-bell_ring_outline` U+F009F（声音提醒）/
 *    `fa-tasks` U+F0AE（flow-track 注入开关）/ `fa-clock_o` U+F017（时钟；与 c-push 解绑恒灰，
 *    待定时条目接入）/
 *    `md-bullseye_arrow` U+F08C9（目标+心跳；2026-12-12 用户裁定换成「靶心 + 箭」）/
 *    `fa-users` U+F0C0（Agent Teams 生效开关）
 *  - 预设：`md-puzzle_outline` U+F0A66（后接预设名） */
export const TITLE_ICON = {
  boxClosed: "\u{F03D7}",
  boxOpen: "\u{F03D6}",
  policyAsk: "\u{F1739}",
  policyNever: "\u{F1414}",
  plan: "\u{EDA6}",
  symbolUnify: "\u{F04C6}",
  bell: "\u{F009F}",
  target: "\u{F08C9}",
  flowTrack: "\u{F0AE}",
  daemon: "\u{F017}",
  team: "\u{F0C0}",
  preset: "\u{F0A66}",
} as const;

/** P7：标题栏首行段数组 = [preset 符号 + 名字] 1 空格 [状态符号: 环境/行为组（含 team，
 *  空格分隔）`•` 工作流组（plan / flow-track）] 2 空格 [标题]。
 *  颜色即语义值：沙箱 ro 绿 / wr 黄 / full 红 / 其它灰；policy ask 黄 / never 绿；
 *  开关 on 绿 / off 灰；靶子按目标+心跳着色（automatic 绿 / paused 黄 / 无目标或读不到灰）；
 *  时钟恒灰；preset 统一默认前景。`permission` 不再显示。
 *  窄宽让位顺序：① 去掉 preset → ② 截断标题 → ③ 去掉整组符号 → ④ 既有标题栏降级。 */
export function titleBarSegments(
  state: AppState,
  fields: {
    mode?: ModeState | undefined;
    policy?: "ask" | "never" | undefined;
    preset?: string | undefined;
  },
  switches: StatusSwitches,
  width: number,
): FrameSegment[] {
  // preset 段：拼图符号 + 1 空格 + 预设名（统一默认前景）
  const presetSegs: FrameSegment[] =
    fields.preset && fields.preset !== ""
      ? [seg(TITLE_ICON.preset), seg(" "), seg(fields.preset)]
      : [];
  // 状态符号分两组（2026-11-15 用户裁定：工作流符号放最右, 与其余用 `•` 隔开）：
  //   环境/行为组: sandbox / policy / 符号统一 / 声音 / 时钟 / team（顺序固定;
  //     team 2026-11-16 用户裁定居 `•` 左侧最末）
  //   工作流组: plan / flow-track
  const mainSegs: FrameSegment[] = [];
  const flowSegs: FrameSegment[] = [];
  const pushTo = (into: FrameSegment[], text: string, fg?: ColorName): void => {
    if (into.length > 0) into.push(seg(" "));
    into.push(fg === undefined ? seg(text) : seg(text, { fg }));
  };
  const sandbox = fields.mode?.sandbox;
  if (sandbox) {
    const code = MODE_SHORT[sandbox] ?? sandbox;
    const fg: ColorName =
      code === "ro"
        ? "green"
        : code === "wr"
          ? "yellow"
          : code === "full"
            ? "red"
            : "gray";
    pushTo(
      mainSegs,
      code === "ro" ? TITLE_ICON.boxClosed : TITLE_ICON.boxOpen,
      fg,
    );
  }
  if (fields.policy) {
    const never = fields.policy === "never";
    pushTo(
      mainSegs,
      never ? TITLE_ICON.policyNever : TITLE_ICON.policyAsk,
      never ? "green" : "yellow",
    );
  }
  // 开关（符号统一 / 声音提醒 / 团队）与恒灰时钟在环境组；plan 属工作流组（段位四态:
  // 未进模式灰 / 选中未建树绿 / 探索与计划青 / 实施黄），flow-track 也属工作流组——
  // 颜色即取值, on 绿 / off 灰
  const on: ColorName = "green";
  const off: ColorName = "gray";
  pushTo(mainSegs, TITLE_ICON.symbolUnify, switches.symbolUnify ? on : off);
  pushTo(mainSegs, TITLE_ICON.bell, switches.notifyEnabled ? on : off);
  // plan 段位（取自状态层 planStage，数据源是本仓 cFlow 服务面的阶段）：未进模式 / 未读到
  // 服务 → 灰；已选中未建树 → 绿；探索 / 计划 → 青（两段合并同一色，2026-11-16 用户裁定）；
  // 实施 → 黄（2026-11-16 用户裁定）。
  const planStage = state.planStage;
  const planFg: ColorName =
    planStage == null
      ? "gray"
      : planStage.stage === "idle"
        ? "green"
        : planStage.stage === "explore" || planStage.stage === "plan"
          ? "cyan"
          : planStage.stage === "implement"
            ? "yellow"
            : "gray";
  pushTo(flowSegs, TITLE_ICON.plan, planFg);
  // flow-track 注入开关：未读到服务（undefined）时整项省略，避免在没装插件的 profile 里常灰
  if (switches.flowTrack !== undefined)
    pushTo(flowSegs, TITLE_ICON.flowTrack, switches.flowTrack ? on : off);
  // 任务目标（靶子，**始终显示**，目标+心跳口径）：绿 = 有目标且 automatic（心跳开）/
  // 黄 = 有目标但 paused（心跳停）/ 灰 = 没设目标或读不到推进状态
  const targetFg: ColorName =
    switches.taskTarget === "automatic"
      ? "green"
      : switches.taskTarget === "paused"
        ? "yellow"
        : "gray";
  pushTo(mainSegs, TITLE_ICON.target, targetFg);
  // 时钟：**始终显示**；本任务与 c-push 解绑后状态恒为 undefined → 恒灰（定时能力后续另接）
  pushTo(mainSegs, TITLE_ICON.daemon, switches.daemon === true ? on : off);
  // Agent Teams 生效开关：**始终显示**（未读到服务 undefined 时按关灰），只读不切换
  // （2026-11-16 裁定: 默认开、不提供关闭、无 TUI 切换命令；同日裁定符号居 `•` 左侧最末）
  pushTo(mainSegs, TITLE_ICON.team, state.teamEnabled === true ? on : off);
  // 组间以 `•` 圆点分隔（工作流组恒在右端; 任一组为空则不加点）; 点两侧各 1 空格
  const symSegs: FrameSegment[] = [...mainSegs];
  if (mainSegs.length > 0 && flowSegs.length > 0) symSegs.push(seg(" • "));
  symSegs.push(...flowSegs);

  // 会话别名（2026-12-12 用户裁定：显示在标题与状态符号之间）：`@<别名>`，青色；
  // 数据源 `cSync.aliasList()`（App 每拍刷新写 `status.alias`），缺省不占位。
  const alias = state.systemStatus.alias;
  const aliasSeg: FrameSegment[] =
    alias === undefined || alias === ""
      ? []
      : [seg(`@${alias}`, { fg: "cyan" })];
  const rawTitle = (state.sessionTitle ?? "").trim();
  const title = rawTitle === "" ? "<title>" : rawTitle;
  const MIN_TITLE = 8; // 标题至少保留 8 列，不足则按让位顺序收缩符号区
  const GAP = 2; // 符号区与标题之间 2 空格
  const widthOf = (segs: readonly FrameSegment[]): number =>
    segs.reduce((a, x) => a + displayWidth(x.text), 0);
  const compose = (withPreset: boolean, withAlias = true): FrameSegment[] => {
    const out: FrameSegment[] = [];
    if (withPreset && presetSegs.length > 0) out.push(...presetSegs);
    if (symSegs.length > 0) {
      if (out.length > 0) out.push(seg(" "));
      out.push(...symSegs);
    }
    // 别名段紧跟状态符号组之后、标题之前（让位顺序：preset → 别名 → 符号组）
    if (withAlias && aliasSeg.length > 0) {
      if (out.length > 0) out.push(seg(" "));
      out.push(...aliasSeg);
    }
    return out;
  };
  const used = (head: readonly FrameSegment[]): number =>
    head.length > 0 ? widthOf(head) + GAP : 0;
  let head = compose(true);
  if (head.length > 0 && width - used(head) < MIN_TITLE) head = compose(false); // ① preset 让位
  if (head.length > 0 && width - used(head) < MIN_TITLE) {
    head = compose(false, false); // ② 别名段让位
  }
  if (head.length > 0 && width - used(head) < MIN_TITLE) head = []; // ③ 符号组让位
  // ② 标题按剩余宽截断（空标题 `<title>` 占位保持边框色）
  const titleText = truncateToWidth(title, Math.max(1, width - used(head)));
  const out: FrameSegment[] = [...head];
  if (out.length > 0) out.push(seg(" ".repeat(GAP)));
  out.push(rawTitle === "" ? seg(titleText, { fg: "border" }) : seg(titleText));
  return out;
}

/** 状态列 Box 树 → 内容行（排版库唯一出行路径：layout → fillToList）。
 *  分配高取**自然高**：不让布局按帧高压缩子项——帧高只用于折叠等级与兜底截断。 */
function fillStatusColumnBox(box: Box, width: number): ContentRow[] {
  const w = Math.max(1, width);
  const rects = layout(box, w);
  const rect = rects.get(box) ?? { x: 0, y: 0, w, h: 1 };
  return fillToList({ viewportWidth: w }, box, rect, rects);
}

/** 顶部状态列（最左侧列）内容行：`width` = 状态列**正文宽**（`statusBodyW`，调用点传入）。
 *  产出 `ContentRow[]`——**不再**自建右缘竖线、不补白：截断 / 补白 / 分隔竖线由
 *  buildTopRegion 统一构图（与其它区域同口径）。
 *  折叠策略：无强制行数上限——从 L0 到 L3 依次尝试折叠等级，首次放下即采用；全部等级
 *  用尽仍放不下（goal 大头）→ 整列行级截断兜底（capRows）。
 *  滚动独立于会话区（statusColumnScroll，↑/↓ 仍滚历史，PgUp/PgDn 滚状态列）：
 *  `scroll == 0` = 折叠视图（默认视图）；`scroll > 0` = 在 L0 完整行集上开窗（见函数内注释）。 */
export function renderStatusColumn(
  goals: GoalHistory | undefined,
  jobs: JobInfo[] | undefined,
  scroll: number,
  height: number,
  width: number,
  /** TUI#39：子代理目录快照（Agents 块；缺省 = 不显示该块，保持既有调用口径） */
  agents?: AgentRowInfo[] | undefined,
  /** 当前 goal 的自动续轮开关展示值（`goalActivationDisplay`；缺省 = 不显示 ⟳） */
  activation?: GoalActivation | undefined,
  /** BACKLOG #1：Agents 块前导符号的闪烁相位来源（虚拟 token 累计；缺省 0 = 静态） */
  runTokens = 0,
  /** 条目 30：goal 进度（当前轮 / 上限） */
  goalRounds?:
    { started?: number | undefined; max?: number | undefined } | undefined,
  /** 扩展块的快照（task / todo / pin / daemon / group / memory）。 */
  extras?: StatusExtras | undefined,
): ContentRow[] {
  const h = Math.max(1, height);
  const w = Math.max(1, width);
  const data: StatusColumnData = {
    width: w,
    goals,
    jobs,
    agents,
    activation,
    // 条目 1：条目行符号的闪烁节拍 = 全局相位序号（虚拟 token 积分单调递增，App 的节拍门
    // 已含「有子代理在跑」）→ 各代理再按自己的 tps 分档取相位，相对快慢即不同
    tick: Math.floor(runTokens / RUN_TOGGLE_TOKENS),
    goalRounds,
    extras,
  };
  // 滚动（用户 2026-10-12 裁定「恢复真滚动」+ 口径 A「滚动即展开」）：
  //  scroll == 0 → 折叠视图（L0→L3 首次放得下即采用 + capRows 兜底）＝ 默认视图，逐字同改造前；
  //  scroll > 0  → 在 **L0（不折叠）完整行集**上开窗（不 capRows）——被 L1/L2/L3 折叠掉、或被
  //                capRows 截掉的条目由此全部可滚到；PgUp 回到 0 即恢复折叠视图。
  //  窗口起点由 statusStartFor clamp 到 [0, len − h]，故状态侧只需非负 clamp（不引入几何耦合）。
  if (scroll > 0) {
    const full = fillStatusColumnBox(buildStatusColumnBox(data, 0), w);
    const start = statusStartFor(full.length, scroll, h);
    return full.slice(start, start + h);
  }
  let body: ContentRow[] = [];
  for (const level of [0, 1, 2, 3] as const) {
    body = fillStatusColumnBox(buildStatusColumnBox(data, level), w);
    if (body.length <= h) break;
  }
  if (body.length > h) body = capRows(body, h);
  // 折叠视图长度必 ≤ h（capRows 兜底）→ 起点恒 0
  return body.slice(0, h);
}
