// TUI/src/app/runtime/keys.ts — 按键分派（7a 最小键位集 + 7b-2 补全键位 + 7b-3 面板键位）
//
// 键位：可打印字符 / Backspace / Delete / ←→ / Home / End / Enter 提交 /
// ↑↓ / PgUp / PgDn 滚动 / Ctrl+L 全帧重绘 / Ctrl+S 状态列两态（聚焦 / 收起）/
// Esc 关审批或收起补全或清空输入 / Ctrl+C 连按两次退出（本段不弹确认面板）/ Tab 接受补全候选。
//
// 状态列聚焦时 ↑↓ / PgUp / PgDn 改滚状态列（偏移语义 = 距顶，与回合区/会话区的距底相反），
// 收起后由 reducer 把焦点带回会话区（`null`），按键自动回到原路由。
//
// 面板优先：审批在本文件内处理；问答 / 模型选择 / 状态选项 / 共享列表 / 历史会话面板打开时
// 整键分派给对应 runtime 模块（`question-panel.ts` / `model-panel.ts` / `status-panel.ts` /
// `list-panels.ts` / `history-panel.ts`），其余分支不参与——面板态按键绝不落入输入区。
//
// 补全候选打开时 ↑↓ 与 Tab、Esc **只作用于候选**（不滚动、不提交、不清空输入）；
// 候选的接受与移动语义在 `runtime/completion.ts`（本文件只按状态选分支）。
//
// 编辑只算「新文本 + 新光标」，状态写入统一走 `{type:"input"}`（编辑逻辑纯函数，可单测）。

import type { KeyEvent } from "../../renderer/index.ts";
import { inputLineBounds } from "../state.ts";
import type { AppState, PanelId, StateAction } from "../state.ts";
import type { InputMode } from "../state.ts";

/** 输入编辑结果；`undefined` = 该键不参与文本编辑。 */
export interface InputEdit {
  text: string;
  cursor: number;
}

/**
 * 模式键（旧代口径）：光标在**整个输入的开头**时按 `/` / `<` / `!` / `$` 切模式并吞键——
 * `/` = slash（提交时补前导 `/`，输入区不带）、`<` = followup（排队等下一回合）、
 * `!` = interrupt（打断并发送）、`$` = shell（本地执行）；同符号幂等。
 *
 * 判据是「光标在开头」而非「输入为空」：已有内容时把光标移到最前也能切模式。
 */
export function modeKeyOf(
  cursor: number,
  key: KeyEvent,
): InputMode | undefined {
  if (key.ctrl || key.meta || cursor !== 0) return undefined;
  if (key.name === "/") return "slash";
  if (key.name === "<") return "followup";
  if (key.name === "!") return "interrupt";
  if (key.name === "$") return "shell";
  return undefined;
}

/** 补全候选是否打开（命令或文件提及两类共用一套键位）。 */
function completionOpen(state: AppState): boolean {
  return state.completion !== null;
}

/** 审批面板内滚动上界（渲染层自行 clamp，这里只给一个宽松上限）。 */
const APPROVAL_SCROLL_MAX = 10_000;

/** 光标处插入文本。 */
function insertAt(text: string, cursor: number, insert: string): InputEdit {
  const at = Math.max(0, Math.min(cursor, text.length));
  return {
    text: text.slice(0, at) + insert + text.slice(at),
    cursor: at + insert.length,
  };
}

/**
 * 单键的文本编辑（纯函数）：可打印字符 / 粘贴 / Backspace / Delete / ←→ / Home / End。
 * 非编辑键返回 `undefined`。
 */
export function editInput(
  text: string,
  cursor: number,
  key: KeyEvent,
): InputEdit | undefined {
  const at = Math.max(0, Math.min(cursor, text.length));
  if (key.name === "paste" && typeof key.text === "string") {
    return insertAt(text, at, key.text);
  }
  if (key.ctrl || key.meta) return undefined;
  if (Array.from(key.name).length === 1) return insertAt(text, at, key.name);
  switch (key.name) {
    case "backspace": {
      if (at === 0) return { text, cursor: 0 };
      return { text: text.slice(0, at - 1) + text.slice(at), cursor: at - 1 };
    }
    case "delete": {
      if (at >= text.length) return { text, cursor: at };
      return { text: text.slice(0, at) + text.slice(at + 1), cursor: at };
    }
    case "left":
      return { text, cursor: Math.max(0, at - 1) };
    case "right":
      return { text, cursor: Math.min(text.length, at + 1) };
    case "home":
      return { text, cursor: inputLineBounds(text, at).start };
    case "end":
      return { text, cursor: inputLineBounds(text, at).end };
    default:
      return undefined;
  }
}

/** 按键分派依赖（App 与测试注入）。 */
export interface KeyOptions {
  getState: () => AppState;
  dispatch: (action: StateAction) => void;
  /** 提交输入（Enter） */
  submit: () => void;
  /** 全帧重绘（Ctrl+L） */
  refresh: () => void;
  scrollDialogue: (delta: number) => void;
  scrollActivity: (delta: number) => void;
  pageDialogue: (dir: 1 | -1) => void;
  pageActivity: (dir: 1 | -1) => void;
  /** 审批应答：true = 允许一次，false = 拒绝 */
  answerApproval: (allow: boolean) => void;
  /** 关闭审批面板（按取消裁定） */
  closeApproval: () => void;
  /** 审批面板内已有任何操作 → 停止自动裁定定时器（旧代 BACKLOG 3.3.5） */
  stopApprovalTimeout?: ((id: string) => void) | undefined;
  /** 审批描述窗滚动上界（按当前几何算；缺省宽松上限） */
  approvalScrollMax?: (() => number) | undefined;
  /** 退出请求（Ctrl+C 连按两次由调用方判定） */
  requestExit: () => void;
  /** Ctrl+D：空闲且输入区为空时的退出请求（其余情况不应调用） */
  exitOnCtrlD?: (() => void) | undefined;
  /** Ctrl+J：输入区插入换行符（Enter 仍为发送） */
  insertNewline?: (() => void) | undefined;
  /** Ctrl+P / Ctrl+N：输入历史回溯（readline 惯例） */
  inputHistory?: ((dir: "prev" | "next") => void) | undefined;
  /** Home / End：面板有焦点时翻到最旧 / 最新（无焦点时归编辑键，走光标） */
  scrollToOldest?: (() => void) | undefined;
  scrollToBottom?: (() => void) | undefined;
  /** 回合区 Home：一次到顶 */
  scrollActivityHome?: (() => void) | undefined;
  /** 无面板焦点时 ↑/↓：输入区按行上下移光标（-1 = 上一行） */
  moveInputLine?: ((dir: 1 | -1) => void) | undefined;
  /** Ctrl+↑/↓ 在有会话区焦点（或无焦点）时按半屏滚动会话区 */
  halfPageDialogue?: ((dir: 1 | -1) => void) | undefined;
  /** 无面板焦点时 PgUp/PgDn：光标跳到本行行首 / 行尾 */
  inputLineEdge?: ((edge: "start" | "end") => void) | undefined;
  /** Tab：接受补全候选（候选未打开时不动作；缺省 = 不接补全） */
  acceptCompletion?: (() => void) | undefined;
  /** ↑/↓：候选间移动（正 = 上移） */
  moveCompletion?: ((delta: number) => void) | undefined;
  /** Esc：收起补全候选 */
  closeCompletion?: (() => void) | undefined;
  /** 问答面板按键（面板打开时整键分派给它；缺失 = 吞键） */
  handleQuestionKey?: ((key: KeyEvent) => void) | undefined;
  /** 模型选择面板按键（面板打开时整键分派给它；缺失 = 吞键） */
  handlePickerKey?: ((key: KeyEvent) => void) | undefined;
  /** 状态选项面板按键（面板打开时整键分派给它；缺失 = 吞键） */
  handleStatusPanelKey?: ((key: KeyEvent) => void) | undefined;
  /** 共享列表面板按键（/task /guard /agents /memory /files；缺失 = 吞键） */
  handleListPanelKey?: ((key: KeyEvent) => void) | undefined;
  /** 历史会话面板按键（/session；缺失 = 吞键） */
  handleHistoryPanelKey?: ((key: KeyEvent) => void) | undefined;
  /** 聚焦某区域（Ctrl+S 状态列两态；缺失 = 该键不接管） */
  focusPanel?: ((panel: PanelId) => void) | undefined;
  /** 状态列聚焦时 ↑/↓ 的行滚动（`delta` 已按状态列「距顶」语义换算；缺失 = 落到回合区） */
  scrollStatus?: ((delta: number) => void) | undefined;
  /** 状态列聚焦时 PgUp / PgDn 的整页滚动（1 = 上一页；缺失 = 落到会话区翻页） */
  pageStatus?: ((dir: 1 | -1) => void) | undefined;
}

/** 处理一个按键（审批面板优先，其后主输入区）。 */
export function handleKey(key: KeyEvent, options: KeyOptions): void {
  const state = options.getState();
  if (state.approval !== null) {
    handleApprovalKey(key, state, options);
    return;
  }
  // 面板态按键被面板整键吞掉（不落入输入区）：问答 → 模型选择 → 状态选项，顺序与旧代一致
  if (state.question !== null) {
    options.handleQuestionKey?.(key);
    return;
  }
  if (state.picker !== null) {
    options.handlePickerKey?.(key);
    return;
  }
  if (state.statusPanel !== null) {
    options.handleStatusPanelKey?.(key);
    return;
  }
  if (state.commandPanel !== null) {
    options.handleListPanelKey?.(key);
    return;
  }
  if (state.history !== null) {
    options.handleHistoryPanelKey?.(key);
    return;
  }
  if (key.ctrl && key.name === "l") {
    options.refresh();
    return;
  }
  if (key.ctrl && key.name === "c") {
    options.requestExit();
    return;
  }
  // Ctrl+D：空闲且输入区为空才请求退出（判据在 App 侧，避免误触丢会话）
  if (key.ctrl && key.name === "d") {
    options.exitOnCtrlD?.();
    return;
  }
  // Ctrl+J：输入区插入换行（Enter 仍是发送）
  if (key.ctrl && key.name === "j") {
    options.insertNewline?.();
    return;
  }
  // Ctrl+P / Ctrl+N：输入历史回溯（↑/↓ 专用于会话区与回合区滚动）
  if (key.ctrl && (key.name === "p" || key.name === "n")) {
    // 面板焦点下不接管（面板自有键位；旧代 2026-10-10 口径）
    if (state.focusedPanel !== null) return;
    options.inputHistory?.(key.name === "p" ? "prev" : "next");
    return;
  }
  // Ctrl+T：聚焦回合区（再次按由 App 侧收起）；Ctrl+E：聚焦会话区
  if (key.ctrl && key.name === "t") {
    options.focusPanel?.("activity");
    return;
  }
  if (key.ctrl && key.name === "e") {
    options.focusPanel?.("history");
    return;
  }
  // Ctrl+↑ / Ctrl+↓：半屏滚动（裸 ↑/↓ 是一行）；按焦点面板分派
  if (key.ctrl && (key.name === "up" || key.name === "down")) {
    const dir = key.name === "up" ? 1 : -1;
    if (state.focusedPanel === "activity") options.pageActivity(dir);
    else options.halfPageDialogue?.(dir);
    return;
  }
  // Ctrl+S：状态列「一键一区域」两态——未聚焦则聚焦；已聚焦则收起（列宽归 0）+ 焦点回会话区。
  // 收起后的几何（状态列宽 0、右缘竖线不画、会话区吃满）由渲染层按 `statusColumnVisible` 负责。
  if (key.ctrl && key.name === "s") {
    options.focusPanel?.("status");
    return;
  }
  if (key.name === "enter") {
    options.submit();
    return;
  }
  if (key.name === "escape") {
    // 补全候选打开时 Esc 只收起候选（不动输入、不打断运行）
    if (completionOpen(state) && options.closeCompletion !== undefined) {
      options.closeCompletion();
      return;
    }
    // 旧代口径：Esc 不丢已输入正文；空输入时退出区域焦点（回到跟随最新）
    if (state.inputText === "" && state.focusedPanel !== null) {
      options.dispatch({ type: "focus-panel", panel: null });
    }
    return;
  }
  if (key.name === "tab") {
    // Tab 只有「接受补全候选」一个语义（旧代 2026-10-14 裁定取消焦点循环）
    if (completionOpen(state) && options.acceptCompletion !== undefined) {
      options.acceptCompletion();
    }
    return;
  }
  // 面板有焦点时 Home / End：回合区 Home 到顶，其余翻到最旧 / 最新
  if (
    state.focusedPanel !== null &&
    (key.name === "home" || key.name === "end")
  ) {
    if (key.name === "home") {
      if (state.focusedPanel === "activity") options.scrollActivityHome?.();
      else options.scrollToOldest?.();
    } else {
      options.scrollToBottom?.();
    }
    return;
  }
  if (key.name === "up") {
    // 补全候选打开时 ↑/↓ 只在候选间移动（不滚动面板）
    if (completionOpen(state) && options.moveCompletion !== undefined) {
      options.moveCompletion(-1);
      return;
    }
    // 无面板焦点 = 正在编辑输入：↑/↓ 在输入区上下移一行（不翻页）
    if (state.focusedPanel === null) {
      options.moveInputLine?.(-1);
      return;
    }
    // 状态列聚焦时 ↑/↓ 滚状态列（偏移语义 = 距顶：上滚为负，与回合区的距底语义相反）
    if (state.focusedPanel === "status" && options.scrollStatus !== undefined) {
      options.scrollStatus(-1);
      return;
    }
    if (state.focusedPanel === "activity") options.scrollActivity(1);
    else options.scrollDialogue(1);
    return;
  }
  if (key.name === "down") {
    if (completionOpen(state) && options.moveCompletion !== undefined) {
      options.moveCompletion(1);
      return;
    }
    if (state.focusedPanel === null) {
      options.moveInputLine?.(1);
      return;
    }
    if (state.focusedPanel === "status" && options.scrollStatus !== undefined) {
      options.scrollStatus(1);
      return;
    }
    if (state.focusedPanel === "activity") options.scrollActivity(-1);
    else options.scrollDialogue(-1);
    return;
  }
  if (key.name === "pageup") {
    // 无面板焦点 = 编辑输入：PgUp 跳到本行行首
    if (state.focusedPanel === null) {
      options.inputLineEdge?.("start");
      return;
    }
    if (state.focusedPanel === "status" && options.pageStatus !== undefined) {
      options.pageStatus(1);
      return;
    }
    if (state.focusedPanel === "activity") options.pageActivity(1);
    else options.pageDialogue(1);
    return;
  }
  if (key.name === "pagedown") {
    if (state.focusedPanel === null) {
      options.inputLineEdge?.("end");
      return;
    }
    if (state.focusedPanel === "status" && options.pageStatus !== undefined) {
      options.pageStatus(-1);
      return;
    }
    if (state.focusedPanel === "activity") options.pageActivity(-1);
    else options.pageDialogue(-1);
    return;
  }
  // Backspace 在光标位于开头且模式非默认 = 回退输入模式到 steer（旧代 2026-10-27 口径：
  // 切了模式还没输入、或有内容时把光标移到最前，都能用 Backspace 回 >）。
  if (
    key.name === "backspace" &&
    !key.ctrl &&
    !key.meta &&
    state.inputCursor === 0 &&
    state.inputMode !== "steer"
  ) {
    options.dispatch({ type: "input-mode", mode: "steer" });
    return;
  }
  const edit = editInput(state.inputText, state.inputCursor, key);
  if (edit !== undefined) {
    // 模式键优先于文本插入：光标在开头时 `<` / `!` / `$` / `/` 只切模式，不落入输入区
    const mode = modeKeyOf(state.inputCursor, key);
    if (mode !== undefined) {
      if (state.inputMode !== mode) {
        options.dispatch({ type: "input-mode", mode });
      }
      return;
    }
    options.dispatch({ type: "input", text: edit.text, cursor: edit.cursor });
    return;
  }
}

/** 审批面板键位：1/y 允许、2/n 拒绝、←→ 切焦点、↑↓ 滚描述窗、Tab 切窗、Esc 取消。 */
function handleApprovalKey(
  key: KeyEvent,
  state: AppState,
  options: KeyOptions,
): void {
  const id = state.approval?.id;
  // 人在面板内有过任何操作（含无效键）→ 停止自动超时，倒计时一并隐藏（旧代 3.3.5 口径）
  if (id !== undefined) options.stopApprovalTimeout?.(id);
  if (state.approvalDeadline !== null) {
    options.dispatch({ type: "approval-no-timeout" });
  }
  switch (key.name) {
    case "1":
    case "y":
      options.answerApproval(true);
      return;
    case "2":
    case "n":
      options.answerApproval(false);
      return;
    case "enter":
      options.answerApproval(state.approvalFocus === "approve");
      return;
    case "escape":
      options.closeApproval();
      return;
    case "left":
      options.dispatch({ type: "approval-focus", focus: "approve" });
      return;
    case "right":
      options.dispatch({ type: "approval-focus", focus: "reject" });
      return;
    case "tab":
      options.dispatch({ type: "approval-tab" });
      return;
    case "up":
    case "down":
      options.dispatch({
        type: "approval-scroll",
        delta: key.name === "up" ? 1 : -1,
        max: options.approvalScrollMax?.() ?? APPROVAL_SCROLL_MAX,
      });
      return;
    default:
      // 其余键视为无效操作：面板内给一行提示（BACKLOG 3.3.1 口径）
      if (id !== undefined) {
        options.dispatch({
          type: "approval-hint",
          text: "按 1/y 允许 · 2/n 拒绝 · Esc 取消",
        });
      }
      return;
  }
}
