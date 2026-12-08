// TUI/src/app/runtime/question-panel.ts — 问答面板按键路由与整批答案聚合
//
// 两窗模型（BACKLOG 3.2.1）：`Tab` 在描述窗与选项窗之间切焦点，`↑/↓` 随焦点窗分派
// （描述窗滚行 / 选项窗移项），`PgUp/PgDn` 按焦点窗整页。其余约定：
//   - 数字键 1-9 直接标记第 n 项（只标记不提交）；
//   - 高亮在「自定义回答」兜底项时，可打印字符/退格就地编辑文本并产出 caret（`customCaret`）；
//   - `Enter`：还有下一题就切题，最后一题提交整批答案；`Esc` 只取消问答（reject ask，不打断回合）。
// 按键决策是纯函数（`questionKeyDecision`），副作用（宿主应答、状态写入）全在 `handleQuestionKey`。

import type { KeyEvent } from "../../renderer/index.ts";
import type {
  AppState,
  QuestionPanelItem,
  QuestionPanelState,
} from "../state.ts";
import type { StateAction } from "../state.ts";
import type { QuestionAnswer } from "../adapter/types/session-events.ts";

/** 问答按键决策（纯数据；由 `handleQuestionKey` 执行副作用）。 */
export type QuestionKeyDecision =
  | { kind: "cancel" } // Esc：拒绝请求 + 关面板
  | { kind: "submit" } // 最后一题 + Enter：提交整批答案 + 关面板
  | { kind: "nav"; delta: 1 | -1 } // ←/→（未编辑态）与 Enter（还有下一题）：切题
  | { kind: "move"; delta: number } // ↑/↓ 与 PgUp/PgDn（焦点在选项窗）：移项
  | { kind: "focus" } // Tab：切焦点窗
  | { kind: "desc-scroll"; delta: 1 | -1; pages: number } // ↑/↓ 与 PgUp/PgDn（焦点在描述窗）
  /** 自定义项文本编辑（携光标；null = 未编辑态） */
  | { kind: "custom-edit"; text: string; caret: number | null }
  /** 自定义项光标左右移动（编辑态） */
  | { kind: "custom-caret"; delta: 1 | -1 }
  | { kind: "select" } // 空格：标记/取消标记
  | { kind: "digit"; n: number } // 数字键 1-9：直接标记第 n 项
  | { kind: "none" }; // 吞掉（无状态变化）

/** 高亮是否在「自定义回答」兜底项（列表末位，optionIndex = options.length）。 */
function isOnCustom(panel: QuestionPanelState): boolean {
  const item = panel.items[panel.itemIndex];
  return item !== undefined && item.optionIndex >= item.options.length;
}

/** 自定义答案按 code point 拆分（光标偏移与之一致，CJK 算 1 个字符）。 */
function customChars(item: QuestionPanelItem | undefined): string[] {
  return Array.from(item?.custom ?? "");
}

/** 编辑态光标：null ⟺ 未编辑；越界夹到串长。 */
function customCaretOf(item: QuestionPanelItem | undefined): number | null {
  const caret = item?.customCaret;
  if (caret === undefined || caret === null) return null;
  return Math.max(0, Math.min(caret, customChars(item).length));
}

/** 在光标处插入字符（空串插入 = 进入编辑态）。 */
function customInsert(
  item: QuestionPanelItem | undefined,
  ch: string,
): Extract<QuestionKeyDecision, { kind: "custom-edit" }> {
  const chars = customChars(item);
  const at = customCaretOf(item) ?? chars.length;
  const text = [...chars.slice(0, at), ch, ...chars.slice(at)].join("");
  return { kind: "custom-edit", text, caret: at + Array.from(ch).length };
}

/**
 * 纯按键路由：按键 + 当前面板状态 → 决策。
 *
 * @param pageRows 焦点窗一页的行数（PgUp/PgDn 用；`handleQuestionKey` 按当前几何给）
 */
export function questionKeyDecision(
  panel: QuestionPanelState,
  name: string,
  ctrl: boolean,
  pageRows = 1,
): QuestionKeyDecision {
  const item = panel.items[panel.itemIndex];
  const onCustom = isOnCustom(panel);
  const page = Math.max(1, pageRows);

  if (name === "escape") return { kind: "cancel" };
  if (name === "enter") {
    if (panel.itemIndex < panel.items.length - 1) {
      return { kind: "nav", delta: 1 };
    }
    return { kind: "submit" };
  }
  if (name === "backspace") {
    if (!onCustom) return { kind: "none" };
    const chars = customChars(item);
    const caret = customCaretOf(item);
    if (chars.length === 0) return { kind: "none" };
    if (caret === null) {
      const text = chars.slice(0, -1).join("");
      return {
        kind: "custom-edit",
        text,
        caret: text === "" ? null : chars.length - 1,
      };
    }
    if (caret === 0) return { kind: "none" };
    const text = [...chars.slice(0, caret - 1), ...chars.slice(caret)].join("");
    return {
      kind: "custom-edit",
      text,
      caret: text === "" ? null : caret - 1,
    };
  }
  if (name === " " || name === "space") {
    if (onCustom) return customInsert(item, " ");
    return { kind: "select" };
  }
  if (name.length === 1 && name >= "1" && name <= "9" && !ctrl) {
    // 数字键 = 直接标记第 n 项；自定义项编辑态仍按文本输入处理
    if (onCustom) return customInsert(item, name);
    return { kind: "digit", n: Number(name) };
  }
  if (name.length === 1 && !ctrl) {
    if (onCustom) return customInsert(item, name);
    return { kind: "none" };
  }
  if (name === "tab") return { kind: "focus" };
  if (name === "up" || name === "down") {
    const delta: 1 | -1 = name === "down" ? 1 : -1;
    // 焦点窗决定 ↑/↓ 语义：描述窗滚行、选项窗移项
    if (item?.focus === "desc") return { kind: "desc-scroll", delta, pages: 1 };
    return { kind: "move", delta };
  }
  if (name === "pageup" || name === "pagedown") {
    const delta: 1 | -1 = name === "pagedown" ? 1 : -1;
    if (item?.focus === "desc")
      return { kind: "desc-scroll", delta, pages: page };
    return { kind: "move", delta: delta * page };
  }
  if (name === "left" || name === "right") {
    const delta: 1 | -1 = name === "right" ? 1 : -1;
    // 编辑态 ←/→ 在串内移光标；未编辑态仍是切题导航
    if (onCustom && customCaretOf(item) !== null) {
      return { kind: "custom-caret", delta };
    }
    return { kind: "nav", delta };
  }
  return { kind: "none" };
}

/**
 * 聚合整批答案（提交前计算，纯函数）：未标记任何选项且无自定义输入时，默认提交当前高亮的
 * 选项（与状态面板「无预选回退焦点行」同口径）；高亮在自定义兜底项时无选项可回退。
 */
export function buildQuestionAnswers(
  panel: QuestionPanelState,
): QuestionAnswer {
  const answers = panel.items.map((item) => {
    let selected = item.selected;
    if (selected.length === 0 && item.custom === "") {
      const label = item.options[item.optionIndex]?.label;
      if (label !== undefined) selected = [label];
    }
    return {
      id: item.id,
      selected,
      ...(item.custom === "" ? {} : { custom: item.custom }),
    };
  });
  return { answers };
}

/** 问答面板的副作用出口（App 注入；本模块不直接摸宿主与渲染）。 */
export interface QuestionPanelHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 整批答案交回宿主应答链（resolve） */
  answer(id: string, answer: QuestionAnswer): void;
  /** 拒绝该请求（宿主侧拿到失败结果） */
  cancel(id: string): void;
  /** 描述窗滚动上界（按当前几何算折行行数） */
  descScrollMax(): number;
  /** 焦点窗一页的行数（PgUp/PgDn 用；按当前几何算） */
  pageRows(focus: "desc" | "options"): number;
}

/** 提交整批答案（关面板 → 应答链 resolve）。 */
function submitQuestion(host: QuestionPanelHost): void {
  const panel = host.getState().question;
  if (panel === null) return;
  host.dispatch({ type: "question-close" });
  host.answer(panel.id, buildQuestionAnswers(panel));
}

/** 取消问答（关面板 → 应答链 reject）。 */
function cancelQuestion(host: QuestionPanelHost): void {
  const panel = host.getState().question;
  if (panel === null) return;
  host.dispatch({ type: "question-close" });
  host.cancel(panel.id);
}

/** 问答面板按键入口（面板打开时由 `runtime/keys.ts` 分派进来）。 */
export function handleQuestionKey(
  key: KeyEvent,
  host: QuestionPanelHost,
): void {
  const panel = host.getState().question;
  if (panel === null) return;
  const item = panel.items[panel.itemIndex];
  const pageRows = host.pageRows(item?.focus === "desc" ? "desc" : "options");
  const decision = questionKeyDecision(panel, key.name, key.ctrl, pageRows);
  switch (decision.kind) {
    case "cancel":
      cancelQuestion(host);
      return;
    case "submit":
      submitQuestion(host);
      return;
    case "nav":
      host.dispatch({ type: "question-nav", delta: decision.delta });
      return;
    case "move":
      host.dispatch({ type: "question-move", delta: decision.delta });
      return;
    case "custom-edit":
      host.dispatch({
        type: "question-custom",
        text: decision.text,
        caret: decision.caret,
      });
      return;
    case "custom-caret":
      host.dispatch({ type: "custom-caret", delta: decision.delta });
      return;
    case "select":
      host.dispatch({ type: "question-select" });
      return;
    case "digit": {
      const total = item?.options.length ?? 0;
      if (decision.n < 1 || decision.n > total) return;
      const current = item?.optionIndex ?? 0;
      if (current !== decision.n - 1) {
        host.dispatch({
          type: "question-move",
          delta: decision.n - 1 - current,
        });
      }
      host.dispatch({ type: "question-select" });
      return;
    }
    case "focus":
      host.dispatch({ type: "question-focus" });
      return;
    case "desc-scroll": {
      // 逐行下发（state 层 action 只收 1 行；到底由 reducer clamp），整页即重复一页行数
      const max = host.descScrollMax();
      for (let i = 0; i < decision.pages; i++) {
        host.dispatch({
          type: "question-desc-scroll",
          delta: decision.delta,
          max,
        });
      }
      return;
    }
    case "none":
      return;
  }
}
