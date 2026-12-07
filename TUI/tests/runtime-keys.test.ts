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

test("handleKey：字符写入输入区，Enter 提交，Esc 清空", () => {
  const h = harness();
  handleKey(key("你"), h.options);
  handleKey(key("好"), h.options);
  assert.equal(h.state.inputText, "你好");
  assert.equal(h.state.inputCursor, 2);
  handleKey(key("enter"), h.options);
  assert.deepEqual(h.calls, ["submit"]);
  handleKey(key("escape"), h.options);
  assert.equal(h.state.inputText, "");
});

test("handleKey：Ctrl+L 重绘、Ctrl+C 退出、↑↓ 与 PgUp/PgDn 滚动", () => {
  const h = harness();
  handleKey(key("l", { ctrl: true }), h.options);
  handleKey(key("c", { ctrl: true }), h.options);
  handleKey(key("up"), h.options);
  handleKey(key("down"), h.options);
  handleKey(key("pageup"), h.options);
  handleKey(key("pagedown"), h.options);
  assert.deepEqual(h.calls, [
    "refresh",
    "exit",
    "activity:1",
    "activity:-1",
    "page-dialogue:1",
    "page-dialogue:-1",
  ]);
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
