// TUI/tests/app-dispose.test.ts — 收尾：幂等 dispose 与终端恢复
//
// 覆盖：dispose 只恢复终端一次（重复调用不再 close）、`exit: false` 透传给 renderer、
// dispose 之后按键与事件都不再出帧。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

test("dispose 恢复终端且幂等（close 只调一次）", async () => {
  const { app, renderer, press, flush } = createTestApp();
  press("a");
  await flush();
  const framesBefore = renderer.frames.length;
  app.dispose({ exit: false });
  app.dispose({ exit: false });
  assert.equal(renderer.closeCalls.length, 1);
  assert.deepEqual(renderer.closeCalls[0], { exit: false });
  press("b");
  await flush();
  assert.equal(renderer.frames.length, framesBefore);
});

test("默认 dispose 走退出语义（close 参数为 undefined）", () => {
  const { app, renderer } = createTestApp();
  app.dispose();
  assert.equal(renderer.closeCalls.length, 1);
  assert.deepEqual(renderer.closeCalls[0], {});
});

test("dispose 之后 start 不再重新装配订阅", () => {
  const { app, renderer } = createTestApp();
  const handlers = renderer.keyHandlers();
  app.dispose({ exit: false });
  app.start();
  assert.equal(renderer.keyHandlers(), handlers);
});

test("dispose 关闭在册审批（按取消裁定）", async () => {
  const { app } = createTestApp();
  const answer = app.approvalAnswerer({ agent: null, toolName: "bash" }, () =>
    Promise.resolve("unavailable" as const),
  );
  app.dispose({ exit: false });
  assert.equal(await answer, "cancelled");
});
