// TUI/tests/symbol-unify-app.test.ts — 符号统一开关与渲染管线接线（App 侧）
//
// 覆盖：`/symbol-unify` on 时渲染管线归一正文、off 原文透传、再 on 恢复（历史行缓存失效）；
// 服务缺失时原文透传并提示「未挂载」；onReview 写本地提示（活跃会话 / 非活跃 / off 过滤）；
// 开关提示与实际生效一致（on / off / 缺失三态文案）；用户块不被归一。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createSymbolNormalizerRuntime,
  resolveSymbolRules,
} from "../src/app/symbol-normalizer.ts";
import { createTestApp } from "./helpers/appHarness.ts";

function settle(ms = 8): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 送一条完整助手回合（一步正文） */
function feedReply(
  app: ReturnType<typeof createTestApp>["app"],
  text: string,
  turn = 1,
): void {
  app.applyEvent({ type: "turn-start", turn });
  app.applyEvent({
    type: "step",
    sessionId: "session-1",
    turn,
    step: 1,
    phase: "start",
  });
  app.applyEvent({ type: "stream", sessionId: "session-1", text });
  app.applyEvent({ type: "turn-end", reason: "completed" });
}

test("渲染管线：/symbol-unify on 归一正文，off 原文透传，再 on 恢复（含历史行缓存失效）", async () => {
  const runtime = createSymbolNormalizerRuntime(resolveSymbolRules());
  const t = createTestApp({
    symbolNormalizer: () => runtime.service,
    size: { cols: 80, rows: 40 },
  });
  feedReply(t.app, "✔ 完成 ❌ 失败");
  await t.flush();
  t.app.paintNow();
  const onText = t.renderer.frameTexts().join("\n");
  assert.match(onText, /✓ 完成 ✗ 失败/, "on：渲染管线替换为推荐符号");
  assert.doesNotMatch(onText, /✔/);

  typeLine((ch) => t.press(ch), "/symbol-unify off");
  t.press("enter");
  await settle();
  t.app.paintNow();
  assert.equal(t.app.state.symbolUnify, false);
  const offText = t.renderer.frameTexts().join("\n");
  assert.match(
    offText,
    /✔ 完成 ❌ 失败/,
    "off：原文透传（历史行不复用归一缓存）",
  );
  assert.match(t.contentText(), /模型输出符号统一：off（原样，不替换不提醒）/);

  typeLine((ch) => t.press(ch), "/symbol-unify on");
  t.press("enter");
  await settle();
  t.app.paintNow();
  assert.equal(t.app.state.symbolUnify, true);
  assert.match(
    t.renderer.frameTexts().join("\n"),
    /✓ 完成 ✗ 失败/,
    "再 on：恢复归一",
  );
  assert.match(
    t.contentText(),
    /模型输出符号统一：on（变体替换为推荐符号并提醒）/,
  );
  t.app.dispose({ exit: false });
});

test("渲染管线：服务缺失时原文透传；/symbol-unify on 提示未挂载并告警", async () => {
  const t = createTestApp();
  feedReply(t.app, "✔ 原始 ❌ 符号");
  await t.flush();
  t.app.paintNow();
  assert.match(
    t.renderer.frameTexts().join("\n"),
    /✔ 原始 ❌ 符号/,
    "服务缺失：不归一",
  );
  typeLine((ch) => t.press(ch), "/symbol-unify on");
  t.press("enter");
  await settle();
  assert.match(
    t.contentText(),
    /模型输出符号统一：on（未挂载 symbol-normalizer 服务，输出原文透传）/,
  );
  assert.ok(t.app.state.symbolUnify, "开关仍照常记账");
  t.app.dispose({ exit: false });
});

test("渲染管线：归一作用于助手正文（含引用 / 列表 / 表格），用户块与代码块保持原文", async () => {
  const runtime = createSymbolNormalizerRuntime(resolveSymbolRules());
  const t = createTestApp({
    symbolNormalizer: () => runtime.service,
    size: { cols: 80, rows: 40 },
  });
  // 用户输入含变体：用户块按原文显示（归一针对模型输出正文）
  typeLine((ch) => t.press(ch), "✔ 用户输入");
  t.press("enter");
  await settle();
  feedReply(
    t.app,
    [
      "模型回复 ✔ 完成",
      "",
      "- 列表 ✔",
      "> 引用 ❌",
      "",
      "| 项 |",
      "| --- |",
      "| 表格 ⚠ |",
      "",
      "```",
      "代码 ❌",
      "```",
    ].join("\n"),
  );
  await t.flush();
  t.app.paintNow();
  const frame = t.renderer.frameTexts().join("\n");
  assert.match(frame, /✔ 用户输入/, "用户块不归一");
  assert.match(frame, /✓ 完成/, "助手正文归一");
  assert.doesNotMatch(frame, /模型回复 ✔/, "助手正文的变体已替换");
  assert.match(frame, /列表 ✓/, "列表条目归一");
  assert.match(frame, /引用 ✗/, "引用块归一");
  assert.match(frame, /表格 △/, "表格单元格归一");
  assert.match(frame, /代码 ❌/, "代码块不归一（符号引用示例保持原文）");
  t.app.dispose({ exit: false });
});

test("onReview：活跃会话写本地提示；非活跃会话与 off 后不提示", async () => {
  const runtime = createSymbolNormalizerRuntime(resolveSymbolRules());
  const t = createTestApp({ symbolNormalizer: () => runtime.service });
  // 首帧 / start 已绑定 onReview
  runtime.emitReview({
    sessionId: "session-1",
    notice: "[符号规范] 活跃会话提示",
    feedback: null,
  });
  await settle();
  assert.match(t.contentText(), /符号规范\] 活跃会话提示/);
  // 非活跃会话：不提示（旧代 TUI 会话过滤同口径）
  runtime.emitReview({
    sessionId: "other-session",
    notice: "[符号规范] 别的会话提示",
    feedback: null,
  });
  await settle();
  assert.doesNotMatch(t.contentText(), /别的会话提示/);
  // off：不提示
  typeLine((ch) => t.press(ch), "/symbol-unify off");
  t.press("enter");
  await settle();
  runtime.emitReview({
    sessionId: "session-1",
    notice: "[符号规范] off 后提示",
    feedback: null,
  });
  await settle();
  assert.doesNotMatch(t.contentText(), /off 后提示/);
  // 再 on：恢复提示（同一订阅仍有效）
  typeLine((ch) => t.press(ch), "/symbol-unify on");
  t.press("enter");
  await settle();
  runtime.emitReview({
    sessionId: "session-1",
    notice: "[符号规范] 恢复提示",
    feedback: null,
  });
  await settle();
  assert.match(t.contentText(), /符号规范\] 恢复提示/);
  t.app.dispose({ exit: false });
});
