// TUI/tests/host-question.test.ts — 问答应答链（`user-questions/request` waterfall 应答者）
//
// 覆盖：请求归一化为 `question` 事件、答完 resolve 整批答案、Esc/reject、收尾拒绝未答请求、
// 单面板约束（并发请求直接拒绝）、形状不符不占用请求（放行 next）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createQuestionBridge } from "../src/app/adapter/host-question.ts";
import type { QuestionAnswer } from "../src/app/adapter/types/session-events.ts";

const REQUEST = {
  questions: [
    {
      id: "q1",
      question: "选一个方案",
      options: [{ label: "A", description: "先做 A" }, { label: "B" }],
    },
  ],
};

/** 记录 emit 的桥 + 一条已发起的请求。 */
function setup(): {
  bridge: ReturnType<typeof createQuestionBridge>;
  events: { type: string; id?: string }[];
} {
  const events: { type: string; id?: string }[] = [];
  const bridge = createQuestionBridge({
    emit: (event) => {
      const id = (event as { id?: unknown }).id;
      events.push({
        type: event.type,
        ...(typeof id === "string" ? { id } : {}),
      });
    },
  });
  return { bridge, events };
}

test("answerer：请求归一化为 question 事件，答完 resolve 整批答案", async () => {
  const { bridge, events } = setup();
  const pending = bridge.answerer(REQUEST, () =>
    Promise.resolve({ answers: [] }),
  );
  assert.deepEqual(events, [{ type: "question", id: "question-0" }]);
  assert.deepEqual(bridge.pendingIds(), ["question-0"]);
  const answer: QuestionAnswer = {
    answers: [{ id: "q1", selected: ["B"] }],
  };
  bridge.answer("question-0", answer);
  assert.deepEqual(await pending, answer);
  assert.deepEqual(bridge.pendingIds(), []);
});

test("answerer：cancel 走 reject（宿主侧拿到失败结果）", async () => {
  const { bridge } = setup();
  const pending = bridge.answerer(REQUEST, () =>
    Promise.resolve({ answers: [] }),
  );
  bridge.cancel("question-0");
  await assert.rejects(pending, /用户取消了提问/);
  assert.deepEqual(bridge.pendingIds(), []);
});

test("answerer：收尾把未答请求按取消拒绝", async () => {
  const { bridge } = setup();
  const pending = bridge.answerer(REQUEST, () =>
    Promise.resolve({ answers: [] }),
  );
  bridge.dispose();
  await assert.rejects(pending, /用户取消了提问/);
  // 收尾后的新请求放行给后续监听者（本包不再占用）
  const nextAnswer: QuestionAnswer = { answers: [] };
  assert.deepEqual(
    await bridge.answerer(REQUEST, () => Promise.resolve(nextAnswer)),
    nextAnswer,
  );
});

test("answerer：并发请求直接拒绝（不覆盖旧 Promise）", async () => {
  const { bridge } = setup();
  const first = bridge.answerer(REQUEST, () =>
    Promise.resolve({ answers: [] }),
  );
  await assert.rejects(
    bridge.answerer(REQUEST, () => Promise.resolve({ answers: [] })),
    /已有待回答的提问/,
  );
  bridge.cancel("question-0");
  await assert.rejects(first, /用户取消了提问/);
});

test("answerer：形状不符（无题 / 非法字段）放行 next", async () => {
  const { bridge, events } = setup();
  const fallback: QuestionAnswer = { answers: [] };
  assert.deepEqual(
    await bridge.answerer({ questions: [] }, () => Promise.resolve(fallback)),
    fallback,
  );
  assert.deepEqual(
    await bridge.answerer({}, () => Promise.resolve(fallback)),
    fallback,
  );
  assert.deepEqual(events, []);
});

test("answerer：abort signal 已中断时立刻拒绝", async () => {
  const { bridge } = setup();
  const controller = new AbortController();
  controller.abort();
  const pending = bridge.answerer(
    { ...REQUEST, signal: controller.signal },
    () => Promise.resolve({ answers: [] }),
  );
  await assert.rejects(pending, /aborted/);
  assert.deepEqual(bridge.pendingIds(), []);
});
