// TUI/src/app/runtime/list-panels.ts — 共享列表面板族（/task /guard /agents /memory /files）
//
// 渲染与状态都在既有层：`components/CommandListPanel.ts` 画盒、`state.commandPanel` 存行、
// `layout/hints.ts` 出提示行。本文件只做三件事：
//   1. 命令 → 面板 kind 的映射与「数据源是否挂载」的同步前置判断（缺面 warn，不开空面板）；
//   2. 打开面板后异步拉数据（失败先关面板再提示：面板占满回合区会遮住提示）；
//   3. 面板键位：`↑/↓` 移行、`PgUp/PgDn` 整页、`Enter` 主操作（详情）、`Esc` 关闭；
//      其余键吞掉（面板态按键不落输入区，由 `runtime/keys.ts` 保证整键分派）。
//
// kind 只有 8 个固定值（`adapter/types/agent.ts` 的 `CommandPanelKind`，渲染层按它取标题与
// 空态文案，属组件层不可改）：任务树 → task、守卫 → guard、编组 → agents、
// 记忆与文件查询 → search（两者都是「查询结果」形态）。

import type { KeyEvent } from "../../renderer/index.ts";
import type { CommandPanelKind, CommandPanelRow } from "../adapter/types.ts";
import type { NoticeTone } from "../adapter/types.ts";
import type { AppState } from "../state.ts";
import type { StateAction } from "../state.ts";

/** 本族接的列表命令。 */
export type ListPanelCommand =
  | "task"
  | "guard"
  | "agents"
  | "memory"
  | "files"
  | "jobs"
  | "skills"
  | "tools"
  | "search";

/** 命令 → 面板 kind（kind 的标题/空态文案由组件层固定）。 */
export const LIST_PANEL_KIND: Record<ListPanelCommand, CommandPanelKind> = {
  task: "task",
  guard: "guard",
  agents: "agents",
  memory: "search",
  files: "search",
  jobs: "jobs",
  skills: "skills",
  tools: "tools",
  search: "search",
};

/** 命令 → 提示文案里的服务名。 */
const SERVICE_LABEL: Record<ListPanelCommand, string> = {
  task: "cFlow",
  guard: "cBoundary / cConstrain / cGuide",
  agents: "宿主 sessions / cSync",
  memory: "cMemory",
  files: "宿主 fileReferences",
  jobs: "宿主 jobs",
  skills: "宿主技能服务",
  tools: "宿主工具服务",
  search: "宿主搜索服务",
};

/** 面板宿主出口（App 注入；数据面读取全在 App 侧，本模块不摸服务）。 */
export interface ListPanelHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 一条提示：状态层 + 会话区 notice 双写 */
  notice(text: string, tone?: NoticeTone): void;
  /** 回合区可视行数（PgUp/PgDn 页高） */
  pageRows(): number;
  /** 数据源是否已挂载（同步判断：缺面直接 warn，不打开空面板） */
  available(command: ListPanelCommand): boolean;
  /** 拉数据；服务缺失 / 回执不成形抛错（调用方关面板并提示） */
  load(command: ListPanelCommand, query: string): Promise<CommandPanelRow[]>;
  /** 面板内 `r` 手动重拉（旧代 `/agents` 口径；缺省 = 该键吞掉不动作） */
  refresh?: (() => void) | undefined;
  /** Enter 的主操作（/jobs 取消任务、/skills /tools 取详情；缺省 = 展示 payload 文本） */
  enter?:
    ((command: ListPanelCommand, row: CommandPanelRow) => void) | undefined;
  /** 当前面板对应的命令（Enter 需要知道是哪个命令；缺省 = 走「展示 payload」分支） */
  currentCommand?: (() => ListPanelCommand | undefined) | undefined;
}

/** 关闭其它互斥面板的 action 序列（历史 / 模型选择 / 状态选项 / 任务）。 */
function closeOtherPanels(host: ListPanelHost): void {
  const state = host.getState();
  if (state.history !== null) host.dispatch({ type: "history-close" });
  if (state.picker !== null) host.dispatch({ type: "picker-close" });
  if (state.statusPanel !== null) host.dispatch({ type: "status-panel-close" });
}

/** 面板内容保鲜间隔（ms；旧代 `/agents` 2 秒重拉同口径）。 */
export const LIST_PANEL_REFRESH_MS = 2000;

/** 保鲜定时依赖（测试注入替身与更短间隔）。 */
export interface PanelKeepaliveOptions {
  intervalMs?: number | undefined;
  schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  cancelSchedule?: ((handle: unknown) => void) | undefined;
}

/**
 * 面板打开期间定时重拉数据（旧代 `/agents` 2 秒保鲜）。
 *
 * 只刷新**仍是同一个 kind** 的面板：面板已关闭 / 已换 kind 时定时器自行退场并停止；
 * 上一次重拉未回时不叠发（面板数据是快照，晚到的旧数据覆盖新数据反而退化）。
 * 重拉失败保持旧行、不提示（面板内容只是陈旧，不是错误）。返回停止函数（幂等）。
 */
export function startPanelKeepalive(
  command: ListPanelCommand,
  query: string,
  host: ListPanelHost,
  options: PanelKeepaliveOptions = {},
): () => void {
  const kind = LIST_PANEL_KIND[command];
  const intervalMs = options.intervalMs ?? LIST_PANEL_REFRESH_MS;
  const schedule =
    options.schedule ??
    ((fn: () => void, ms: number): unknown => {
      const handle = setInterval(fn, ms);
      handle.unref?.();
      return handle;
    });
  const cancelSchedule =
    options.cancelSchedule ??
    ((handle: unknown): void => clearInterval(handle as NodeJS.Timeout));
  let busy = false;
  let handle: unknown;
  const stop = (): void => {
    if (handle === undefined) return;
    cancelSchedule(handle);
    handle = undefined;
  };
  handle = schedule(() => {
    if (host.getState().commandPanel?.kind !== kind) {
      stop();
      return;
    }
    if (busy) return;
    busy = true;
    void host.load(command, query).then(
      (rows) => {
        busy = false;
        if (host.getState().commandPanel?.kind !== kind) return;
        host.dispatch({ type: "command-panel-data", kind, rows });
      },
      () => {
        busy = false;
      },
    );
  }, intervalMs);
  return stop;
}

/**
 * 打开列表命令对应的共享面板。
 *
 * - 数据源未挂载 → 一条 warn 提示，面板不开（空面板会盖住回合区瞬态输出）；
 * - 同 kind 且无过滤词时再调一次 = 关闭（面板内无法输入命令，交互路径仍是 Esc）；
 * - 打开后异步拉数据：成功填行、失败关面板并提示。
 */
export function openListPanel(
  command: ListPanelCommand,
  query: string,
  host: ListPanelHost,
): void {
  const label = SERVICE_LABEL[command];
  if (!host.available(command)) {
    host.notice(`${label} 服务不可用`, "warn");
    return;
  }
  const kind = LIST_PANEL_KIND[command];
  if (host.getState().commandPanel?.kind === kind && query === "") {
    host.dispatch({ type: "command-panel-close" });
    return;
  }
  closeOtherPanels(host);
  host.dispatch({ type: "command-panel-open", kind });
  void host.load(command, query).then(
    (rows) => {
      // 面板已关闭 / 已切到别的 kind → 丢弃迟到数据（与 reducer 的 kind 守卫双保险）
      if (host.getState().commandPanel?.kind !== kind) return;
      host.dispatch({ type: "command-panel-data", kind, rows });
    },
    (error: unknown) => {
      if (host.getState().commandPanel?.kind !== kind) return;
      host.dispatch({ type: "command-panel-close" });
      host.notice(
        `${label} 服务不可用：${error instanceof Error ? error.message : String(error)}`,
        "warn",
      );
    },
  );
}

/** 面板 Enter：主操作 = 展示该行详情（先关面板再提示，否则提示被面板遮住）。 */
export function enterListPanel(host: ListPanelHost): void {
  const panel = host.getState().commandPanel;
  if (panel === null) return;
  const row = panel.rows[panel.index];
  if (row === undefined) return;
  if (row.blockedReason !== undefined) {
    // 先关面板再提示，否则提示被面板遮住（旧代同口径）
    host.dispatch({ type: "command-panel-close" });
    host.notice(row.blockedReason, "warn");
    return;
  }
  const command = host.currentCommand?.();
  if (command !== undefined && host.enter !== undefined) {
    host.enter(command, row);
    return;
  }
  host.dispatch({ type: "command-panel-close" });
  host.notice(row.payload ?? row.title, "info");
}

/** 共享列表面板键位（面板打开时整键分派进来）。 */
export function handleListPanelKey(key: KeyEvent, host: ListPanelHost): void {
  const panel = host.getState().commandPanel;
  if (panel === null) return;
  switch (key.name) {
    case "up":
      host.dispatch({ type: "command-panel-move", delta: -1 });
      return;
    case "down":
      host.dispatch({ type: "command-panel-move", delta: 1 });
      return;
    case "pageup":
      host.dispatch({
        type: "command-panel-page",
        delta: -1,
        page: host.pageRows(),
      });
      return;
    case "pagedown":
      host.dispatch({
        type: "command-panel-page",
        delta: 1,
        page: host.pageRows(),
      });
      return;
    case "enter":
      enterListPanel(host);
      return;
    case " ":
    case "space":
      // 空格切换折叠（多树面板；可打印字符的 key.name 是字符本身，`space` 只出现在 Ctrl+Space）
      host.dispatch({ type: "command-panel-fold" });
      return;
    case "r":
      // `r` 手动重拉（旧代 `/agents` 口径）；宿主未接该键则吞掉
      host.refresh?.();
      return;
    case "escape":
      host.dispatch({ type: "command-panel-close" });
      return;
    default:
      // 其余键吞掉（不落入输入区、不触发全局键）
      return;
  }
}
