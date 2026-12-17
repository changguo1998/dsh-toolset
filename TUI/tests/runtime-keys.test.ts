// TUI/tests/runtime-keys.test.ts — 按键分派与输入编辑
//
// 覆盖：可打印字符 / 粘贴 / Backspace / Delete / ←→ / Home / End 的纯编辑；
// handleKey 的分派：Enter 提交、Ctrl+L 重绘、Esc 清空、↑↓ 与 PgUp/PgDn 滚动、
// 审批面板键位（1/y、2/n、Enter、Esc、←→、Tab）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { editInput, handleKey } from "../src/app/runtime/keys.ts";
import type { KeyEvent } from "../src/renderer/index.ts";
import { initialState, reduceState } from "../src/app/state.ts";
import type { AppState, StateAction } from "../src/app/state.ts";

function key(name: string, mods: Partial<KeyEvent> = {}): KeyEvent {
  return {
    name,
    ctrl: mods.ctrl ?? false,
    meta: mods.meta ?? false,
    shift: mods.shift ?? false,
    ...(mods.text === undefined ? {} : { text: mods.text }),
  };
}

test("editInput：可打印字符与粘贴在光标处插入", () => {
  assert.deepEqual(editInput("ab", 1, key("X")), { text: "aXb", cursor: 2 });
  assert.deepEqual(editInput("ab", 2, key("paste", { text: "CD" })), {
    text: "abCD",
    cursor: 4,
  });
});

test("editInput：Backspace / Delete 删相邻字符并夹住边界", () => {
  assert.deepEqual(editInput("abc", 2, key("backspace")), {
    text: "ac",
    cursor: 1,
  });
  assert.deepEqual(editInput("abc", 0, key("backspace")), {
    text: "abc",
    cursor: 0,
  });
  assert.deepEqual(editInput("abc", 1, key("delete")), {
    text: "ac",
    cursor: 1,
  });
  assert.deepEqual(editInput("abc", 3, key("delete")), {
    text: "abc",
    cursor: 3,
  });
});

test("editInput：←→ / Home / End 移动光标（多行按行界）", () => {
  assert.deepEqual(editInput("abc", 1, key("left")), {
    text: "abc",
    cursor: 0,
  });
  assert.deepEqual(editInput("abc", 1, key("right")), {
    text: "abc",
    cursor: 2,
  });
  const text = "第一行\n第二行";
  const second = text.indexOf("行", 4) + 1;
  assert.deepEqual(editInput(text, second, key("home")), {
    text,
    cursor: text.indexOf("第", 4),
  });
  assert.deepEqual(editInput(text, text.indexOf("第", 4), key("end")), {
    text,
    cursor: text.length,
  });
});

test("editInput：控制键与非编辑键不参与文本编辑", () => {
  assert.equal(editInput("ab", 1, key("c", { ctrl: true })), undefined);
  assert.equal(editInput("ab", 1, key("enter")), undefined);
  assert.equal(editInput("ab", 1, key("up")), undefined);
});

function harness(state: AppState = initialState()): {
  state: AppState;
  actions: StateAction[];
  calls: string[];
  options: Parameters<typeof handleKey>[1];
} {
  const actions: StateAction[] = [];
  const calls: string[] = [];
  const holder = { state };
  const options: Parameters<typeof handleKey>[1] = {
    getState: () => holder.state,
    dispatch: (action) => {
      actions.push(action);
      holder.state = reduceState(holder.state, action);
    },
    submit: () => calls.push("submit"),
    refresh: () => calls.push("refresh"),
    scrollDialogue: (delta) => calls.push(`dialogue:${delta}`),
    scrollActivity: (delta) => calls.push(`activity:${delta}`),
    pageDialogue: (dir) => calls.push(`page-dialogue:${dir}`),
    pageActivity: (dir) => calls.push(`page-activity:${dir}`),
    answerApproval: (allow) => calls.push(`approval:${allow}`),
    closeApproval: () => calls.push("approval-close"),
    requestExit: () => calls.push("exit"),
    exitOnCtrlD: () => calls.push("exit-ctrl-d"),
    insertNewline: () => calls.push("newline"),
    inputHistory: (dir) => calls.push(`history:${dir}`),
    scrollToOldest: () => calls.push("oldest"),
    scrollToBottom: () => calls.push("bottom"),
    halfPageDialogue: (dir) => calls.push(`half-dialogue:${dir}`),
    scrollActivityHome: () => calls.push("activity-home"),
    focusPanel: (panel) => calls.push(`focus:${panel}`),
  };
  return {
    get state() {
      return holder.state;
    },
    set state(next: AppState) {
      holder.state = next;
    },
    actions,
    calls,
    options,
  };
}

test("handleKey：字符写入输入区，Enter 提交，Esc 不清输入", () => {
  const h = harness();
  handleKey(key("你"), h.options);
  handleKey(key("好"), h.options);
  assert.equal(h.state.inputText, "你好");
  assert.equal(h.state.inputCursor, 2);
  handleKey(key("enter"), h.options);
  assert.deepEqual(h.calls, ["submit"]);
  // 旧代口径：Esc 只收面板 / 退焦点，不丢已输入正文
  handleKey(key("escape"), h.options);
  assert.equal(h.state.inputText, "你好");
});

test("handleKey：光标在开头时 `/` `<` `!` `$` 切模式并吞键", () => {
  for (const [symbol, mode] of [
    ["/", "slash"],
    ["<", "followup"],
    ["!", "interrupt"],
    ["$", "shell"],
  ] as const) {
    const h = harness();
    handleKey(key(symbol), h.options);
    assert.equal(h.state.inputMode, mode);
    assert.equal(h.state.inputText, "");
  }
  // 光标不在开头时同符号按普通字符插入
  const typing = harness();
  handleKey(key("a"), typing.options);
  handleKey(key("/"), typing.options);
  assert.equal(typing.state.inputText, "a/");
  assert.equal(typing.state.inputMode, "steer");
});

test("handleKey：输入为空时 Backspace 回退输入模式到 steer（旧代口径）", () => {
  for (const mode of ["slash", "followup", "interrupt", "shell"] as const) {
    const h = harness();
    h.state = reduceState(h.state, { type: "input-mode", mode });
    handleKey(key("backspace"), h.options);
    assert.equal(h.state.inputMode, "steer", `${mode} 模式应回退`);
    assert.equal(h.state.inputText, "");
  }
  // 默认模式：Backspace 不动模式（无输入可删，也不发 action）
  const steer = harness();
  handleKey(key("backspace"), steer.options);
  assert.equal(steer.state.inputMode, "steer");
  // 有正文时 Backspace 只删字符，不回退模式
  const typing = harness();
  typing.state = reduceState(typing.state, {
    type: "input-mode",
    mode: "shell",
  });
  typing.state = reduceState(typing.state, {
    type: "input",
    text: "ls",
    cursor: 2,
  });
  handleKey(key("backspace"), typing.options);
  assert.equal(typing.state.inputMode, "shell", "有正文时不回退模式");
  assert.equal(typing.state.inputText, "l");
});

test("handleKey：Ctrl 组合键按旧代口径分派", () => {
  const cases: readonly [KeyEvent, string][] = [
    [key("d", { ctrl: true }), "exit-ctrl-d"],
    [key("j", { ctrl: true }), "newline"],
    [key("p", { ctrl: true }), "history:prev"],
    [key("n", { ctrl: true }), "history:next"],
    [key("t", { ctrl: true }), "focus:activity"],
    [key("e", { ctrl: true }), "focus:history"],
    [key("s", { ctrl: true }), "focus:status"],
    [key("l", { ctrl: true }), "refresh"],
    [key("c", { ctrl: true }), "exit"],
    [key("up", { ctrl: true }), "half-dialogue:1"],
    [key("down", { ctrl: true }), "half-dialogue:-1"],
  ];
  for (const [event, expected] of cases) {
    const h = harness();
    handleKey(event, h.options);
    assert.deepEqual(
      h.calls,
      [expected],
      `${event.ctrl ? "Ctrl+" : ""}${event.name}`,
    );
  }
});

test("handleKey：Tab 只接补全，Home/End 在有焦点时翻最旧与最新（回合区 Home 到顶）", () => {
  // 旧代 2026-10-14 裁定：Tab 不再循环焦点
  const empty = harness();
  handleKey(key("tab"), empty.options);
  assert.deepEqual(empty.calls, []);

  const focused = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
  );
  handleKey(key("home"), focused.options);
  handleKey(key("end"), focused.options);
  assert.deepEqual(focused.calls, ["oldest", "bottom"]);

  const activity = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "activity" }),
  );
  handleKey(key("home"), activity.options);
  assert.deepEqual(activity.calls, ["activity-home"]);

  // 无面板焦点时 Home / End 归编辑键（光标跳首尾），不触发滚动
  const editing = harness();
  handleKey(key("a"), editing.options);
  handleKey(key("home"), editing.options);
  assert.equal(editing.state.inputCursor, 0);
  assert.deepEqual(editing.calls, []);
});

test("handleKey：Ctrl+L 重绘、Ctrl+C 退出；无焦点时 ↑↓ 与 PgUp/PgDn 归编辑键", () => {
  const h = harness();
  handleKey(key("l", { ctrl: true }), h.options);
  handleKey(key("c", { ctrl: true }), h.options);
  handleKey(key("up"), h.options);
  handleKey(key("down"), h.options);
  handleKey(key("pageup"), h.options);
  handleKey(key("pagedown"), h.options);
  // 无面板焦点时 ↑/↓ 是输入区按行移光标、PgUp/PgDn 是行首行尾，都不翻页
  assert.deepEqual(h.calls, ["refresh", "exit"]);
});

test("handleKey：区域聚焦后 ↑↓ 滚该区、PgUp/PgDn 整页", () => {
  const history = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
  );
  handleKey(key("up"), history.options);
  handleKey(key("down"), history.options);
  handleKey(key("pageup"), history.options);
  handleKey(key("pagedown"), history.options);
  assert.deepEqual(history.calls, [
    "dialogue:1",
    "dialogue:-1",
    "page-dialogue:1",
    "page-dialogue:-1",
  ]);

  const activity = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "activity" }),
  );
  handleKey(key("up"), activity.options);
  handleKey(key("pageup"), activity.options);
  assert.deepEqual(activity.calls, ["activity:1", "page-activity:1"]);
});

test("handleKey：审批面板键位（y/n、Enter 按焦点、Esc 取消、←→、Tab）", () => {
  const h = harness();
  h.state = reduceState(h.state, {
    type: "approval",
    approval: { id: "a1", prompt: "批准?" },
  });
  handleKey(key("y"), h.options);
  assert.equal(h.calls.at(-1), "approval:true");
  handleKey(key("n"), h.options);
  assert.equal(h.calls.at(-1), "approval:false");
  handleKey(key("enter"), h.options);
  assert.equal(h.calls.at(-1), "approval:true");
  handleKey(key("escape"), h.options);
  assert.equal(h.calls.at(-1), "approval-close");
  handleKey(key("right"), h.options);
  assert.equal(h.state.approvalFocus, "reject");
  handleKey(key("left"), h.options);
  assert.equal(h.state.approvalFocus, "approve");
  const before = h.state.approvalWindow;
  handleKey(key("tab"), h.options);
  assert.notEqual(h.state.approvalWindow, before);
  handleKey(key("q"), h.options);
  assert.equal(h.state.approvalHint, "按 1/y 允许 · 2/n 拒绝 · Esc 取消");
});

test("handleKey：有正文但光标在开头时 Backspace 仍回退模式到 steer", () => {
  const h = harness();
  h.state = reduceState(h.state, { type: "input-mode", mode: "slash" });
  h.state = reduceState(h.state, { type: "input", text: "abc", cursor: 0 });
  handleKey(key("backspace"), h.options);
  assert.equal(h.state.inputMode, "steer");
  assert.equal(h.state.inputText, "abc", "正文不删");
});

test("handleKey：Esc 空输入且聚焦 → 退出区域焦点（panel=null），不清输入", () => {
  const focused = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "activity" }),
  );
  handleKey(key("escape"), focused.options);
  assert.equal(focused.state.focusedPanel, null);
  assert.equal(focused.state.lowerPanesVisible, true, "只退焦点不收起面板");
  const typed = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
  );
  typed.state = reduceState(typed.state, {
    type: "input",
    text: "x",
    cursor: 1,
  });
  handleKey(key("escape"), typed.options);
  assert.equal(typed.state.focusedPanel, "history", "有输入时不退焦点");
  assert.equal(typed.state.inputText, "x");
});

test("handleKey：面板焦点下 Ctrl+P/N 不接管输入历史", () => {
  const focused = harness(
    reduceState(initialState(), { type: "focus-panel", panel: "history" }),
  );
  handleKey(key("p", { ctrl: true }), focused.options);
  handleKey(key("n", { ctrl: true }), focused.options);
  assert.deepEqual(focused.calls, []);
});

test("审批键位：任意键停止自动超时并隐藏倒计时；↑↓ 用几何上界", () => {
  const base = reduceState(initialState(), {
    type: "approval",
    approval: { id: "a1", prompt: "允许?" },
    deadline: 1000,
  });
  const actions: StateAction[] = [];
  const stopped: string[] = [];
  const calls: string[] = [];
  const holder = { state: base };
  let scrollMax = 7;
  const options: Parameters<typeof handleKey>[1] = {
    getState: () => holder.state,
    dispatch: (action) => {
      actions.push(action);
      holder.state = reduceState(holder.state, action);
    },
    submit: () => calls.push("submit"),
    refresh: () => calls.push("refresh"),
    scrollDialogue: () => calls.push("dialogue"),
    scrollActivity: () => calls.push("activity"),
    pageDialogue: () => calls.push("page-dialogue"),
    pageActivity: () => calls.push("page-activity"),
    answerApproval: (allow) => calls.push(`approval:${allow}`),
    closeApproval: () => calls.push("close"),
    requestExit: () => calls.push("exit"),
    stopApprovalTimeout: (id) => stopped.push(id),
    approvalScrollMax: () => scrollMax,
  };
  // 无效键也算「人在场」：停表并隐藏倒计时
  handleKey(key("x"), options);
  assert.deepEqual(stopped, ["a1"]);
  assert.equal(holder.state.approvalDeadline, null, "倒计时隐藏");
  assert.ok(
    actions.some((a) => a.type === "approval-hint"),
    "无效键给提示",
  );
  // ↑/↓ 滚动上界取几何计算值
  scrollMax = 5;
  handleKey(key("up"), options);
  const scroll = actions.find((a) => a.type === "approval-scroll");
  assert.ok(scroll !== undefined && scroll.type === "approval-scroll");
  assert.equal(scroll.max, 5);
  assert.equal(scroll.delta, 1);
});
