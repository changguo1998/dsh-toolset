// TUI/tests/app-question.test.ts — 问答面板（App 侧）：应答链接面板、两窗焦点分派、
// 数字键标记、自定义回答编辑与 caret、整批答案提交、Esc 取消。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import type { AppState } from "../src/app/state.ts";
import type { QuestionAnswer } from "../src/app/adapter/types/session-events.ts";

/** 造一条长题干（行数远超描述窗可视行，便于断言滚动）。 */
function longQuestion(): string {
  return Array.from(
    { length: 40 },
    (_, i) => `第 ${String(i + 1)} 行说明`,
  ).join("\n");
}

const REQUEST = {
  questions: [
    {
      id: "q1",
      question: longQuestion(),
      options: [{ label: "A" }, { label: "B" }],
    },
  ],
};

const NEXT = (): Promise<QuestionAnswer> => Promise.resolve({ answers: [] });

/** 打开问答面板并返回 pending 应答。 */
function openQuestion(
  app: ReturnType<typeof createTestApp>["app"],
  request: unknown = REQUEST,
): Promise<QuestionAnswer> {
  return app.questionAnswerer(request, NEXT);
}

function panel(
  app: ReturnType<typeof createTestApp>["app"],
): NonNullable<AppState["question"]> {
  const value = app.state.question;
  assert.ok(value !== null, "问答面板应已打开");
  return value;
}

test("user-questions/request → 问答面板打开（题干与选项进状态）", () => {
  const { app } = createTestApp();
  const pending = openQuestion(app);
  const state = panel(app);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0]?.options.length, 2);
  assert.equal(state.items[0]?.focus, "options");
  assert.equal(app.state.inputStatus, "waiting");
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  void pending.catch(() => {});
  app.dispose({ exit: false });
});

test("Tab 切焦点窗：↑/↓ 随焦点窗分派（描述窗滚行 / 选项窗移项）", () => {
  const { app } = createTestApp();
  void openQuestion(app).catch(() => {});
  // 缺省焦点在选项窗：↑/↓ 移项
  app.handleKey({ name: "down", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.optionIndex, 1);
  assert.equal(panel(app).items[0]?.descScroll, 0);
  // Tab → 描述窗：↓ 滚行（上界按折行算；↓ = 往更后行看）
  app.handleKey({ name: "tab", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.focus, "desc");
  app.handleKey({ name: "down", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.descScroll, 1);
  // 描述窗内 ↑ 回退
  app.handleKey({ name: "up", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.descScroll, 0);
  // Tab 回选项窗后 ↑/↓ 不再滚描述窗
  app.handleKey({ name: "tab", ctrl: false, meta: false, shift: false });
  app.handleKey({ name: "up", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.focus, "options");
  assert.equal(panel(app).items[0]?.optionIndex, 0);
  app.dispose({ exit: false });
});

test("PgUp/PgDn 整页：描述窗按页滚行、选项窗按页移项", () => {
  const { app } = createTestApp();
  void openQuestion(app).catch(() => {});
  const before = panel(app).items[0]?.descScroll ?? 0;
  app.handleKey({ name: "tab", ctrl: false, meta: false, shift: false });
  app.handleKey({ name: "pagedown", ctrl: false, meta: false, shift: false });
  const afterDesc = panel(app).items[0]?.descScroll ?? 0;
  assert.ok(afterDesc > before + 1, "描述窗整页滚动多于一行");
  // 选项窗：六项里 PgDn 一次跨页移项（clamp 到末位）
  const many = {
    questions: [
      {
        id: "q2",
        question: "选一个",
        options: Array.from({ length: 6 }, (_, i) => ({
          label: `O${String(i + 1)}`,
        })),
      },
    ],
  };
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  void openQuestion(app, many).catch(() => {});
  assert.equal(panel(app).items[0]?.optionIndex, 0);
  app.handleKey({ name: "pagedown", ctrl: false, meta: false, shift: false });
  assert.ok((panel(app).items[0]?.optionIndex ?? 0) > 1, "选项窗整页移项");
  app.handleKey({ name: "pageup", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.optionIndex, 0);
  app.dispose({ exit: false });
});

test("数字键直接标记第 n 项（不提交）", async () => {
  const { app } = createTestApp();
  const pending = openQuestion(app);
  app.handleKey({ name: "2", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.optionIndex, 1);
  assert.deepEqual(panel(app).items[0]?.selected, ["B"]);
  assert.equal(app.state.question !== null, true, "只标记，不提交");
  app.handleKey({ name: "enter", ctrl: false, meta: false, shift: false });
  assert.deepEqual(await pending, {
    answers: [{ id: "q1", selected: ["B"] }],
  });
  assert.equal(app.state.question, null);
  app.dispose({ exit: false });
});

test("自定义回答：可打印字符就地编辑、caret 随 ←/→ 与退格移动", async () => {
  const { app } = createTestApp();
  const pending = openQuestion(app);
  // 选项 2 项 → 自定义兜底项 index = 2
  for (let i = 0; i < 2; i++) {
    app.handleKey({ name: "down", ctrl: false, meta: false, shift: false });
  }
  assert.equal(panel(app).items[0]?.optionIndex, 2);
  app.handleKey({ name: "x", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.custom, "x");
  assert.equal(panel(app).items[0]?.customCaret, 1);
  app.handleKey({ name: "y", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.custom, "xy");
  assert.equal(panel(app).items[0]?.customCaret, 2);
  app.handleKey({ name: "left", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.customCaret, 1, "编辑态 ← 在串内移光标");
  app.handleKey({ name: "backspace", ctrl: false, meta: false, shift: false });
  assert.equal(panel(app).items[0]?.custom, "y");
  assert.equal(panel(app).items[0]?.customCaret, 0);
  // Enter 提交：自定义文本进答案（无 selected）
  app.handleKey({ name: "enter", ctrl: false, meta: false, shift: false });
  assert.equal(app.state.question, null);
  assert.deepEqual(await pending, {
    answers: [{ id: "q1", selected: [], custom: "y" }],
  });
  app.dispose({ exit: false });
});

test("Enter 无标记时提交当前高亮选项；Esc 走 reject", async () => {
  const { app } = createTestApp();
  const answered = openQuestion(app);
  app.handleKey({ name: "enter", ctrl: false, meta: false, shift: false });
  assert.deepEqual(await answered, {
    answers: [{ id: "q1", selected: ["A"] }],
  });
  assert.equal(app.state.question, null);

  const rejected = openQuestion(app);
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  await assert.rejects(rejected, /用户取消了提问/);
  assert.equal(app.state.question, null);
  app.dispose({ exit: false });
});

test("面板打开时普通字符不落入输入区（自定义项之外吞键）", () => {
  const { app } = createTestApp();
  void openQuestion(app).catch(() => {});
  app.handleKey({ name: "z", ctrl: false, meta: false, shift: false });
  assert.equal(app.state.inputText, "");
  assert.equal(panel(app).items[0]?.custom, "");
  app.dispose({ exit: false });
});
