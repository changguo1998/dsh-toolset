// TUI/src/app/runtime/keys.ts — 按键分派（7a 最小键位集）
//
// 键位：可打印字符 / Backspace / Delete / ←→ / Home / End / Enter 提交 /
// ↑↓ / PgUp / PgDn 滚动 / Ctrl+L 全帧重绘 / Esc 关审批或清空输入 /
// Ctrl+C 连按两次退出（本段不弹确认面板）。
//
// 编辑只算「新文本 + 新光标」，状态写入统一走 `{type:"input"}`（编辑逻辑纯函数，可单测）。

import type { KeyEvent } from "../../renderer/index.ts";
import { inputLineBounds } from "../state.ts";
import type { AppState, StateAction } from "../state.ts";

/** 输入编辑结果；`undefined` = 该键不参与文本编辑。 */
export interface InputEdit {
  text: string;
  cursor: number;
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
  /** 退出请求（Ctrl+C 连按两次由调用方判定） */
  requestExit: () => void;
}

/** 处理一个按键（审批面板优先，其后主输入区）。 */
export function handleKey(key: KeyEvent, options: KeyOptions): void {
  const state = options.getState();
  if (state.approval !== null) {
    handleApprovalKey(key, state, options);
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
  if (key.name === "enter") {
    options.submit();
    return;
  }
  if (key.name === "escape") {
    // 取消当前输入（审批面板已在上面分支处理）
    if (state.inputText !== "") {
      options.dispatch({ type: "input", text: "", cursor: 0 });
    }
    return;
  }
  if (key.name === "up") {
    options.scrollActivity(1);
    return;
  }
  if (key.name === "down") {
    options.scrollActivity(-1);
    return;
  }
  if (key.name === "pageup") {
    options.pageDialogue(1);
    return;
  }
  if (key.name === "pagedown") {
    options.pageDialogue(-1);
    return;
  }
  const edit = editInput(state.inputText, state.inputCursor, key);
  if (edit !== undefined) {
    options.dispatch({ type: "input", text: edit.text, cursor: edit.cursor });
  }
}

/** 审批面板键位：1/y 允许、2/n 拒绝、←→ 切焦点、↑↓ 滚描述窗、Tab 切窗、Esc 取消。 */
function handleApprovalKey(
  key: KeyEvent,
  state: AppState,
  options: KeyOptions,
): void {
  const id = state.approval?.id;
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
        max: APPROVAL_SCROLL_MAX,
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
