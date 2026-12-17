// TUI/tests/p5-blank-chunk.test.ts — P5：宿主每 step 末尾纯空白分片不落空行（旧代 runtime/frame.ts 同口径）
//
// 判据：整段仅空白且末项来源与本分片不同（或尚无内容）→ 丢弃；同来源内部空白分片保留
// （软换行 / 段落空行语义不变）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { createSections } from "../src/app/layout/pipeline/sections.ts";

function itemsOf(
  sections: ReturnType<typeof createSections>,
): { source?: string; text?: string }[] {
  return [
    ...sections.sections,
    ...(sections.current === undefined ? [] : [sections.current]),
  ].flatMap((s) => s.items);
}

test("P5：思考后的纯空白分片不落节；正文后的同来源空白保留", () => {
  const { app } = createTestApp();
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
  });
  app.applyEvent({ type: "thinking", sessionId: "session-1", text: "想" });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "\n\n" });
  assert.equal(
    itemsOf(app.sections).some(
      (item) => item.source === "assistant" && item.text === "\n\n",
    ),
    false,
    "跨来源纯空白被丢弃",
  );
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "答" });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: " \n" });
  assert.ok(
    itemsOf(app.sections).some(
      (item) => item.source === "assistant" && (item.text ?? "").includes("\n"),
    ),
    "同来源内部空白保留",
  );
  app.dispose({ exit: false });
});

test("P5：首条交付即纯空白 → 尚无内容，丢弃", () => {
  const { app } = createTestApp();
  app.applyEvent({ type: "turn-start", turn: 1 });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn: 1,
    step: 1,
    phase: "start",
  });
  app.applyEvent({ type: "stream", sessionId: "session-1", text: "\n\n" });
  assert.equal(
    itemsOf(app.sections).some(
      (item) => item.source === "assistant" && item.text === "\n\n",
    ),
    false,
    "无内容时纯空白不落节",
  );
  app.dispose({ exit: false });
});
