// TUI/src/app/components/StatusColumn.ts — 状态列（顶部最左列）内容层：条目模型 + Box 生成器
//
// 状态列四个**子面板**（Goal / Todo / 后台任务 / 子代理）的内容在此构建成一棵 Box 树，
// 出行交排版库（`measure` → `allocate` → `fillToList`，见 layout.ts 的 renderStatusColumn）：
// 条目持有**未折行**内容，折行 / 缩进 / 物理行（`\n`）切分由库负责，状态列不再自建行段。
//
// 树形：`v([goal, todo, jobs, agents], { separator: ╌ })`（Box 的 `separator` 语义即
// 「兄弟之间画、首尾不画」）；每块 = `v([标题行, ...条目, 隐藏计数提示?])`。
// 折叠只决定「出哪些条目」（foldBlock），不改条目内容；L3「每条压一行」在叶子侧用
// `wrap: { mode: "none", hint: "none" }` 表达。
//
// 口径：块顺序、块间虚线、条目顺序、状态符号与配色、灰色删除线、符号后的悬挂缩进、
// 折叠分级语义全部与改造前逐字对齐（行为等价改造，视觉零回归）。
//
// 实现偏差（相对追踪文档 D2.3「标记用 prefix」）：`prefix` 在 fill 阶段**逐行重绘**
// （fill.ts decorateRows），折行后每行都会再出一次标记，与「续行停在首行文字起点」的既有
// 表现冲突；故标记内联进条目首段、续行缩进用 `hanging`（与旧 wrapWithHanging 同语义）。

import type { FrameSegment } from "../../renderer/screen.ts";
import type { GoalEntry, GoalHistory, StatusExtras } from "../state.ts";
import type {
  AgentRowInfo,
  GoalActivation,
  GoalSnapshotLike,
  JobInfo,
} from "../adapter/types.ts";
import type { Box, Node, StyledText } from "../layout/box.ts";
import { h, styled, v } from "../layout/box.ts";
import { NOTICE_TONE_COLOR } from "../layout/content-rules.ts";
import { displayWidth } from "../layout/markdown.ts";
import type { WrapSpec } from "../layout/wrap-core.ts";
import { seg } from "../layout/primitives.ts";
import { statusMark } from "./JobsPanel.ts";

/** 状态列块间分隔：点更少的虚线（窗口内部板块分隔保留虚线） */
export const STATUS_BLOCK_SEPARATOR = "╌";

/** goal 相位符号（2026-10-05 起**单独承担语义**：当前行不再出 `active` 等词——10 格窄列
 *  会把词截成 `Goal ▷ ac`；相位色与符号一起表意，历史行仍以 `Goal <phase>` 区分） */
const GOAL_PHASE_SYMBOL: Record<string, string> = {
  active: "▷", // 空心右三角（绿）
  paused: "∥", // U+2225 PARALLEL TO（黄）——字面度量与 ▷ ✓ ⟳ 一致，无 emoji 属性
  blocked: "△", // U+25B3 空心上三角（黄；无 emoji 属性、单列可着色）
  complete: "✓",
};

/** goal 相位 → 标题 phase 状态色：active/complete 绿、paused/blocked 黄
 *  （blocked 2026-10-02 由红改黄——与 `turn/end blocked` 及阻塞原因行同口径） */
const GOAL_PHASE_COLOR: Record<string, "green" | "yellow" | "red"> = {
  active: "green",
  paused: "yellow",
  blocked: "yellow",
  complete: "green",
};

/** goal 自动续轮开关符号（同一符号仅颜色区分：armed 绿 / disarmed 灰） */
const GOAL_ACTIVATION_SYMBOL = "⟳";

/** goal 自动续轮开关色：armed（宿主会自动续轮）绿 / disarmed（需用户驱动）灰 */
const GOAL_ACTIVATION_COLOR: Record<GoalActivation, "green" | "gray"> = {
  armed: "green",
  disarmed: "gray",
};

/** todo 状态标记（占 2 列：符号 + 1 空格；续行缩进与之等宽） */
/** 状态列折叠等级（全局统一递增尝试）：
 *  L0 不折叠；L1 隐藏已完成条目（goal 保留最近 1 条历史）；L2 仅保留进行中条目
 *  （goal 压成标题行）；L3 进行中条目也压为 1 行。 */
export type FoldLevel = 0 | 1 | 2 | 3;

/** 状态列条目（概念名 StatusItem）：持有**未折行**内容，折行归 measure / fill。
 *  `segments` 首段为条目标记（如 `○ `、`● `），续行按 `hanging` 缩进到首行文字起点。 */
interface StatusItem {
  /** 首行标题段（**单行不折行**，超宽交拼帧层截断；仅历史 goal 的 `Goal <phase>` 用）。
   *  与 `segments` 分属两个叶子：标题恒一行，正文按列宽折行——与改造前「标题独立成行
   *  （超宽截断）+ objective 整段折行」同口径。 */
  title?: FrameSegment[];
  /** 未折行样式段（样式已内联到各段） */
  segments: FrameSegment[];
  /** 续行缩进列数（= 首行标记宽；0 = 无标记，续行与首行同列） */
  hanging: number;
  /** 折行属性（缺省取核内缺省 char + 0 + tail）。改造前「一行一条」的条目
   *  （jobs / 阻塞原因）写 `{ mode: "none", hint: "none" }`，截断交拼帧层。 */
  wrap?: WrapSpec;
  /** 自定义行（横向 box；给出时忽略 segments 的出行, 用于需要独立分配宽度的条目）。 */
  row?: Node;
  /** 自定义行的 L3 单行变体（名称不折行；缺省 = row）。 */
  rowSingle?: Node;
  /** 已完成（L1 先隐藏） */
  done: boolean;
  /** 进行中（L2 只留这些；L3 压 1 行） */
  active: boolean;
}

/** 状态列块：head = 标题行（恒保留，单行）；items = 可按优先级折叠的条目 */
interface StatusBlock {
  id:
    | "goal"
    | "todo"
    | "jobs"
    | "agents"
    | "task"
    | "flow"
    | "pin"
    | "daemon"
    | "group"
    | "memory";
  head: FrameSegment[];
  items: StatusItem[];
  /** goal 块专用：items[≥ historyFrom] 为历史（旧）goal 条目——L1 只保留首条，L2 起全隐藏 */
  historyFrom?: number;
}

/** 折叠结果：`titleOnly` = 只出标题行（goal L2：objective 与历史全隐藏） */
interface FoldedBlock {
  titleOnly: boolean;
  items: StatusItem[];
  /** 隐藏计数提示文本（单行、不折行；undefined = 不显示） */
  hiddenNote?: string;
}

/** 状态列数据（内容层入参；宽度不进内容层——折行归排版库） */
export interface StatusColumnData {
  goals?: GoalHistory | undefined;
  jobs?: JobInfo[] | undefined;
  /** 子代理目录快照（Agents 块；缺省 / 空数组 = 整块省略） */
  agents?: AgentRowInfo[] | undefined;
  /** 当前 goal 的自动续轮开关展示值（undefined = 不显示 ⟳） */
  activation?: GoalActivation | undefined;
  /** 条目行符号的闪烁节拍（整数；Agents 条目按各自 tps 分档取相位） */
  tick?: number | undefined;
  /** goal 自动续轮进度（当前轮 / 上限；两者皆缺 → 整段不显） */
  goalRounds?:
    { started?: number | undefined; max?: number | undefined } | undefined;
  /** 新增五块的快照（task / flow / pin / daemon / group；字段缺省 = 该块无内容）。 */
  extras?: StatusExtras | undefined;
  /** 列宽（标题行规则线按它精确补齐；缺省 = 固定填充长度，超出由拼帧层截断） */
  width?: number | undefined;
}

/**
 * 状态列 Box 生成器（与 8 个工具区的生成器同构）：按折叠等级产出整列 Box 树。
 * 内容层不含宽度——`measure` / `allocate` 由组装层（layout.ts）负责。
 */
export function buildStatusColumnBox(
  data: StatusColumnData,
  level: FoldLevel,
): Box {
  const children: Node[] = [];
  for (const block of statusColumnBlocks(data)) {
    const folded = foldBlock(block, level);
    const leaves: Node[] = [headLeaf(block.head, data.width)];
    if (!folded.titleOnly) {
      for (const item of folded.items) leaves.push(...itemLeaves(item, level));
      // 隐藏计数提示：合成单行（截断交拼帧层，与旧 StatusRow 同口径）
      if (folded.hiddenNote !== undefined) {
        leaves.push(
          styled([seg(folded.hiddenNote, { fg: NOTICE_TONE_COLOR.log })], {
            wrap: { mode: "none", hint: "none" },
          }),
        );
      }
    }
    children.push(v(leaves));
  }
  // 块间不再单独画分隔行：每块标题行自带规则线，下一块首行即边界
  return v(children);
}

/** 规则线固定填充长度（列宽未知时的兜底，超出由拼帧层截断） */
const RULE_FILL = 200;

/**
 * 标题行叶子：`╌╌ 标题 ╌╌╌…`（标题与分隔线合并成一行，用户 2026-12-13 裁定）。
 * 单行不折行（超出宽度由拼帧层截断，与旧 StatusRow 同口径）。
 */
function headLeaf(head: FrameSegment[], width?: number): StyledText {
  const prefix = `${STATUS_BLOCK_SEPARATOR}${STATUS_BLOCK_SEPARATOR} `;
  const titleWidth = head.reduce(
    (sum, part) => sum + displayWidth(part.text),
    0,
  );
  // 有列宽时精确补齐，避免尾部被拼帧层截成 `…`
  const fill =
    width === undefined
      ? RULE_FILL
      : Math.max(0, width - displayWidth(prefix) - titleWidth - 1);
  // 规则线与标题同色（蓝，用户 2026-12-13 裁定）
  return styled(
    [
      seg(prefix, { fg: "blue" }),
      ...head,
      seg(` ${STATUS_BLOCK_SEPARATOR.repeat(fill)}`, { fg: "blue" }),
    ],
    { wrap: { mode: "none", hint: "none" } },
  );
}

/** 条目叶子（1 或 2 个）：标题（若有）恒单行；正文悬挂缩进交 `hanging`，
 *  `wrap: { mode: "none", hint: "none" }` 的条目（jobs / 阻塞原因）与 L3「每条压一行」同样单行截断不换行
 *  ——截断交拼帧层，与旧 StatusRow 同口径。
 *  （历史 goal 条目在 L3 本会是「标题 + 正文」两行，旧实现取 `rows[0]` 只留标题；
 *   但 goal 块 L2 起即 titleOnly，该分支不可达。） */
function itemLeaves(item: StatusItem, level: FoldLevel): Node[] {
  if (item.row !== undefined) {
    return [
      level >= 3 && item.rowSingle !== undefined ? item.rowSingle : item.row,
    ];
  }
  const wrap: WrapSpec = level >= 3 ? { mode: "none" } : (item.wrap ?? {});
  const body = styled(item.segments, {
    hanging: item.hanging,
    wrap,
  });
  return item.title === undefined
    ? [body]
    : [styled(item.title, { wrap: { mode: "none" } }), body];
}

/** 按折叠等级折叠块：goal 的 items 分「当前 goal 行 + 历史条目」（L1 保留最近 1 条历史、
 *  L2 起压成标题行「Goal <phase>」）；todo/jobs/agents 按 done/active 过滤并带隐藏计数提示。 */
function foldBlock(block: StatusBlock, level: FoldLevel): FoldedBlock {
  if (block.id === "goal") {
    // 标题行恒在；L2 起只留标题：objective 与历史全部隐藏
    if (level >= 2) return { titleOnly: true, items: [] };
    let kept = block.items;
    let hidden = 0;
    const from = block.historyFrom ?? kept.length;
    // L1：历史只留最近 1 条（当前 goal 行不受折叠影响）
    if (level >= 1 && kept.length > from + 1) {
      hidden = kept.length - (from + 1);
      kept = kept.slice(0, from + 1);
    }
    return {
      titleOnly: false,
      items: kept,
      ...(hidden > 0 ? { hiddenNote: `…(+${hidden}个历史 goal 已隐藏)` } : {}),
    };
  }
  let kept = block.items;
  let hidden = 0;
  if (level >= 1) {
    const rest = kept.filter((it) => !it.done);
    hidden += kept.length - rest.length;
    kept = rest;
  }
  if (level >= 2) {
    const rest = kept.filter((it) => it.active);
    hidden += kept.length - rest.length;
    kept = rest;
  }
  return {
    titleOnly: false,
    items: kept,
    ...(hidden > 0 ? { hiddenNote: `…(+${hidden}项已隐藏)` } : {}),
  };
}

/** 单行明细（不折行；超宽由拼帧层截断）。 */
function extrasItem(
  text: string,
  options: {
    fg?: "yellow" | "gray" | "red" | undefined;
    done?: boolean;
    active?: boolean;
    strike?: boolean;
  } = {},
): StatusItem {
  const style = {
    ...(options.fg === undefined ? {} : { fg: options.fg }),
    ...(options.strike === true ? { strike: true } : {}),
  };
  return {
    segments: [
      Object.keys(style).length === 0 ? seg(text) : seg(text, style as never),
    ],
    hanging: 0,
    wrap: { mode: "word" },
    done: options.done ?? false,
    active: options.active ?? false,
  };
}

/** 弹性条目：符号与尾部（fixed/auto，先锁定自然宽）固定，名称 fill 吃剩余宽度，尾部因此右对齐。 */
function flexItem(
  symbol: string,
  name: string,
  tail: string,
  options: {
    fg?: "yellow" | "gray" | "red" | undefined;
    done?: boolean;
    active?: boolean;
  } = {},
): StatusItem {
  // `singleLine`：L3「每条压一行」时名称也不折行（截断交拼帧层）；L0-L2 名称按词折行。
  const build = (singleLine: boolean): Node => {
    const leaves: Node[] = [
      styled(
        [seg(`${symbol} `, options.fg === undefined ? {} : { fg: options.fg })],
        { wrap: { mode: "none", hint: "none" } },
      ),
      styled([seg(name, options.done === true ? { fg: "gray" } : {})], {
        wrap: singleLine ? { mode: "none", hint: "none" } : { mode: "word" },
        widthStyle: "fill",
        widthMin: 1,
      }),
    ];
    if (tail !== "")
      leaves.push(
        styled([seg(tail)], { wrap: { mode: "none", hint: "none" } }),
      );
    return h(leaves);
  };
  return {
    segments: [],
    row: build(false),
    rowSingle: build(true),
    hanging: 0,
    done: options.done ?? false,
    active: options.active ?? false,
  };
}

/** c-flow 节点状态的符号与颜色（pending ○ / done ✓ / failed ✗ / blocked □）。 */
/**
 * 节点状态符号（用户 2026-12-13 口径）：
 * - `done` → `✓` 灰；`failed` → `✗` 红；`blocked` → `□` 红；
 * - 当前节点状态优先，未完成时闪烁：按 `tick` 交替 `●` / `○`，正常前景色；
 * - 还没轮到的节点（非当前、pending）→ 实心圆点 `•`，正常前景色（只有完成的才灰）。
 */
function nodeMark(
  status: string,
  options: { readonly current?: boolean; readonly tick?: number } = {},
): {
  symbol: string;
  color: "yellow" | "red" | "gray" | undefined;
} {
  switch (status) {
    case "done":
      return { symbol: "✓", color: "gray" };
    case "failed":
      return { symbol: "✗", color: "red" };
    case "blocked":
      return { symbol: "□", color: "red" };
    default: {
      if (options.current !== true) return { symbol: "•", color: undefined };
      const blink = Math.floor(options.tick ?? 0) % 2 === 1;
      return { symbol: blink ? "○" : "●", color: undefined };
    }
  }
}

/** 扩展块（Task / Todo / Pin / Daemon / Group）；无内容不建块（与 Jobs / Agents 同口径） */
function extrasBlocks(
  extras: StatusExtras | undefined,
  tick: number,
): StatusBlock[] {
  const out: StatusBlock[] = [];
  if (extras === undefined) return out;
  const head = (text: string): FrameSegment[] => [seg(text, { fg: "blue" })];
  // Task：当前任务路径（根 → 当前节点；末位 = 当前帧）
  if (extras.task !== undefined && extras.task.stack.length > 0) {
    const stack = extras.task.stack;
    out.push({
      id: "task",
      // 标题不带计数（用户 2026-12-13 裁定：数字口径易混，一律不显示）
      head: head("Task"),
      // 各条目按自身状态取符号（用户 2026-12-13 裁定：当前节点不再特殊化）
      items: stack.map((item, index) => {
        const current = index === stack.length - 1;
        const mark = nodeMark(item.status, { current, tick });
        // 与 Todo / Daemon / Jobs 同口径（用户 2026-12-14 裁定）：只有符号上色，
        // 文字用前景色、完成态转灰
        return flexItem(mark.symbol, item.title, "", {
          ...(mark.color === undefined ? {} : { fg: mark.color }),
          done: item.status === "done",
          // `active` 只用于折叠分级（L2 仅留当前帧），不影响符号
          ...(current ? { active: true } : {}),
        });
      }),
    });
  }
  // Todo：当前节点 + 同父兄弟（同一层并列；当前节点标 ● 且 active）
  const siblings = extras.todo;
  if (siblings !== undefined && siblings.items.length > 0) {
    out.push({
      id: "todo",
      head: head("Todo"),
      items: siblings.items.map((item) => {
        const body = item.title === "" ? "（空目标）" : item.title;
        // 当前节点状态优先（未完成则闪烁），其余按状态取符号
        const mark = nodeMark(item.status, { current: item.current, tick });
        return flexItem(mark.symbol, body, "", {
          ...(mark.color === undefined ? {} : { fg: mark.color }),
          done: item.status === "done",
          // `active` 只用于折叠分级（L2 仅留当前节点），不影响符号
          ...(item.current ? { active: true } : {}),
        });
      }),
    });
  }
  // Pin：条数 / 合计字数 + 每条标题
  if (extras.pin !== undefined && extras.pin.count > 0) {
    out.push({
      id: "pin",
      head: head(`Pin ${extras.pin.count} 条 · ${extras.pin.chars} 字`),
      items: extras.pin.titles.map((title) =>
        extrasItem(`○ ${title}`, { fg: "gray" }),
      ),
    });
  }
  // Daemon：只在打开时显示（关闭态由标题栏符号表达, 不占状态列版面）
  if (
    extras.daemon !== undefined &&
    extras.daemon.enabled &&
    extras.daemon.items.length > 0
  ) {
    out.push({
      id: "daemon",
      head: head(`Daemon · ${extras.daemon.running}/${extras.daemon.total}`),
      items: extras.daemon.items.map((task) => {
        const mark = statusMark(task.status);
        const active = task.status === "running" || task.status === "stopping";
        return flexItem(mark.symbol, task.name, ` ${task.status}`, {
          ...(mark.color === undefined ? {} : { fg: mark.color }),
          done: !active,
          active,
        });
      }),
    });
  }
  // Memory：c-memory 的 C 级保持项（每 owner 一条；无条目整块不显示）
  if (extras.memory !== undefined && extras.memory.count > 0) {
    out.push({
      id: "memory",
      head: head("Memory"),
      items: extras.memory.items.map((item) =>
        extrasItem(
          `• ${item.owner}${item.text === "" ? "" : ` · ${item.text}`}`,
          {},
        ),
      ),
    });
  }
  // Group：我创建的组（直接子） + 我加入的组（直接上级）
  if (extras.group !== undefined) {
    const { created, joined } = extras.group;
    if (created.length + joined.length > 0) {
      out.push({
        id: "group",
        head: head(`Group ${created.length + joined.length} 组`),
        items: [
          ...created.map((group) =>
            flexItem(
              "○",
              group.name,
              ` · 子 ${group.children.join(", ") || "（无）"}`,
              { fg: "gray" },
            ),
          ),
          ...joined.map((group) =>
            flexItem("○", group.name, ` · 上级 ${group.parent}`, {
              fg: "gray",
            }),
          ),
        ],
      });
    }
  }
  return out;
}

/** 状态列各块（Goal / Todo / Jobs / Agents；条目为**未折行**内容，完整自然高度、
 *  无强制行数上限——是否折叠由组装层按窗口总高决定） */
function statusColumnBlocks(data: StatusColumnData): StatusBlock[] {
  const blocks: StatusBlock[] = [];
  // P7：Mode 块已移除（会话运行模式/权限/策略/预设/开关改由标题栏状态符号承载）
  // 条目布局：[当前 goal（objective，+blocked 原因）] + [历史（旧）goal 至少一条]
  const goalList = data.goals ?? [];
  if (goalList.length > 0) {
    const current = goalList[0]!;
    const items: StatusItem[] = [goalObjectiveItem(current.goal)];
    // blocked → blockedReason.message 黄 tone
    if (
      current.goal.phase === "blocked" &&
      current.goal.blockedReason?.message
    ) {
      items.push(blockedItem(current.goal.blockedReason.message));
    }
    const historyFrom = items.length;
    for (const e of goalList.slice(1)) items.push(goalHistoryItem(e));
    blocks.push({
      id: "goal",
      head: goalHead(current, data.activation, data.goalRounds),
      items,
      historyFrom,
    });
  }
  // jobs 块：只在有任务时显示；标题只写块名（不带计数，用户 2026-12-13 裁定）
  const jobs = data.jobs ?? [];
  if (jobs.length > 0) {
    blocks.push({
      id: "jobs",
      head: [seg("Jobs", { fg: "blue" })],
      items: jobs.map(jobItem),
    });
  }
  // Agents 块（BACKLOG TUI#39）：只在有子代理数据时显示；标题 `Agents 运行中/总数`（蓝）。
  // 折叠语义：运行中 = active，其余（空闲 / 异常态）= done（L1 先隐藏、L2 只留运行中）。
  const agents = data.agents ?? [];
  if (agents.length > 0) {
    const running = agents.filter((a) => a.status === "running").length;
    // 标题不加任何状态符号（闪烁在条目行自身的符号上）
    blocks.push({
      id: "agents",
      head: [seg(`Agents ${running}/${agents.length}`, { fg: "blue" })],
      items: agents.map((a) => agentItem(a, data.tick ?? 0)),
    });
  }
  // 新增五块：追加在宿主四块之后（无内容时 extrasBlocks 不建块）
  blocks.push(...extrasBlocks(data.extras, data.tick ?? 0));
  return blocks;
}

/** goal 块标题行：`Goal`（蓝）+ 相位符号（相位色）+ 续轮开关 ⟳（armed 绿 / disarmed 灰）
 *  + 自动续轮进度（中性灰，不复用相位/开关配色——避免把「进度」误读成状态） */
function goalHead(
  current: GoalEntry,
  activation: GoalActivation | undefined,
  goalRounds:
    { started?: number | undefined; max?: number | undefined } | undefined,
): FrameSegment[] {
  // 进度文本（` 53/999`；缺上限只显轮数；轮次缺失 → 整段不显）
  const roundsText =
    goalRounds?.started === undefined
      ? undefined
      : goalRounds.max === undefined
        ? ` ${goalRounds.started}`
        : ` ${goalRounds.started}/${goalRounds.max}`;
  const phase = current.goal.phase;
  const phaseColor = GOAL_PHASE_COLOR[phase] ?? "green";
  const phaseSymbol = GOAL_PHASE_SYMBOL[phase];
  return [
    seg("Goal ", { fg: "blue" }),
    // 未知 phase：不出符号（避免多出空格），也不出相位词 → 整行只剩 `Goal`
    // 只出符号（2026-10-05：相位词在 10 格窄列会被截断成 `Goal ▷ ac`，信息量低于噪声；
    // 语义由符号 + 颜色承担。历史旧 goal 行仍带相位词——它们按约定不出符号）
    ...(phaseSymbol === undefined
      ? []
      : [seg(`${phaseSymbol}`, { fg: phaseColor })]),
    // 自动续轮开关（⟳）无数据（含回放/重启后未收到 activation 边）由 selector 推导
    ...(activation === undefined
      ? []
      : [
          seg(` ${GOAL_ACTIVATION_SYMBOL}`, {
            fg: GOAL_ACTIVATION_COLOR[activation],
          }),
        ]),
    ...(roundsText === undefined ? [] : [seg(roundsText, { fg: "gray" })]),
  ];
}

/** 当前 goal 的 objective 条目：**只展示首个逻辑行**（概括位；全文入口 = 宿主 `/goal` 输出）。
 *  首个逻辑行按列宽**完整折行**——行数由宽度与内容共同决定，**不截断**；
 *  「一句概括」的字数限制在**起草侧**把关（goal-contract 要求首句 ≤ 40 显示列，见其 README）。
 *  phase=complete 已完成 → 灰 + 删除线，与 todo 完成态同口径 */
function goalObjectiveItem(g: GoalSnapshotLike): StatusItem {
  const first = (g.objective || "（空目标）")
    .split("\n")
    .find((line) => line.trim() !== "");
  const body = first?.trim() || "（空目标）";
  return {
    segments: [
      g.phase === "complete"
        ? seg(body, { fg: "gray", strike: true })
        : seg(body),
    ],
    hanging: 0,
    // 长目标描述按词断行（不在词中间切开）
    wrap: { mode: "word" },
    done: g.phase === "complete",
    active: g.phase === "active",
  };
}

/** blocked 原因条目（黄 tone；改造前即单行，超宽由拼帧层截断——`wrap: { mode: "none", hint: "none" }` 保持原表现） */
function blockedItem(message: string): StatusItem {
  return {
    segments: [seg("阻塞: " + message, { fg: "yellow" })],
    hanging: 0,
    wrap: { mode: "none", hint: "none" },
    done: false,
    active: false,
  };
}

/** 历史（旧）goal 条目：标题行「Goal <phase>」（灰，单行）+ objective（灰 + 删除线，折行）。
 *  标题与 objective 分属两个叶子：旧实现也是两段独立行（标题超宽由拼帧层截断）。 */
function goalHistoryItem(e: GoalEntry): StatusItem {
  return {
    title: [seg("Goal ", { fg: "gray" }), seg(e.goal.phase, { fg: "gray" })],
    segments: [
      seg(e.goal.objective || "（空目标）", { fg: "gray", strike: true }),
    ],
    hanging: 0,
    wrap: { mode: "word" },
    done: true,
    active: false,
  };
}

/** job 条目（✓ 完成灰 + 删除线，其余按状态色）。改造前口径 = **每任务一行**
 *  （长 label 由拼帧层截断，不折行）——`wrap: { mode: "none", hint: "none" }` 保持该表现，只去掉裸 `\n` 断行风险。 */
function jobItem(job: JobInfo): StatusItem {
  const mark = statusMark(job.status);
  const label = job.label || job.kind || job.id || "（未命名任务）";
  const done = mark.symbol === "✓";
  const active = job.status === "running" || job.status === "stopping";
  if (mark.symbol === "✓") {
    return {
      segments: [
        seg("✓ ", { fg: "gray" }),
        seg(label, { fg: "gray", strike: true }),
      ],
      hanging: displayWidth("✓ "),
      wrap: { mode: "none", hint: "none" },
      done,
      active,
    };
  }
  return {
    segments: [seg(mark.symbol + " " + label, { fg: mark.color })],
    hanging: displayWidth(mark.symbol + " "),
    wrap: { mode: "none", hint: "none" },
    done,
    active,
  };
}

/** 闪烁节拍分档：档 1 = 每个 tick 翻转一次（与主会话符号同频）；档越大越慢——
 *  条目 1「速度与该代理 tps 相关」 */
function agentBlinkBucket(tps: number | undefined): number {
  // 缺省 = 1：**与主会话同频**（用户口径：机制复用就该同频）；只有测到较低速率时才放慢
  if (tps === undefined) return 1;
  if (tps >= 8) return 1;
  if (tps >= 3) return 2;
  if (tps >= 1) return 3;
  return 4;
}

/** Agents 块条目：`符号 别名??label · 工作摘要`（无记录省略）。
 *  色义：**运行中黄 / 空闲灰 / 一切异常态红**（诊断条目附宿主给出的 reason 短因）。
 *  纯只读展示：不吃按键、不提供中断入口（中断仍走 `/agents` 面板）。 */
function agentItem(a: AgentRowInfo, tick: number): StatusItem {
  const diag = a.diagnostic;
  const running = a.status === "running";
  const fg: "red" | "yellow" | "gray" = diag
    ? "red"
    : running
      ? "yellow"
      : "gray";
  // 闪烁在**条目行自己的**符号上（● / ○ 切换，两态等宽，颜色保持「运行中」的黄，
  // 避免被误读成空闲）；速度按该子代理 tps 分档。空闲仍 ○、异常仍 ! 常亮。
  const blink = Math.floor(tick / agentBlinkBucket(a.tps)) % 2 === 1;
  const sym = diag ? "! " : running && blink ? "○ " : running ? "● " : "○ ";
  // 显示名 = 别名 ?? label；工作内容 = 最近一次工具调用摘要（无记录省略）；
  // 不再输出状态词与短 id（状态由符号/配色表达，详细见 /agents 面板）。
  const text = `${sym}${a.alias ?? a.label}${a.work ? ` · ${a.work}` : ""}`;
  // 续行停在首行**文字**起点（跳过符号宽度）——与回合区 Box 的 hanging 语义一致
  return {
    segments: [seg(text.trimEnd(), { fg })],
    hanging: displayWidth(sym),
    wrap: { mode: "word" },
    done: a.status !== "running",
    active: running,
  };
}
