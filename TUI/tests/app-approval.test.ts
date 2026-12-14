// TUI/tests/app-approval.test.ts — App 侧的审批面板与应答
//
// 覆盖：approval/request 事件打开面板（带倒计时）、y/n 应答并关闭、
// Esc 取消、waterfall 应答者把裁定交回宿主。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

const REQUEST = { agent: null, toolName: "bash", reason: "执行命令" };

test("approval/request → 面板打开，文案来自请求事件", async () => {
  const { app, flush } = createTestApp({
    approvalTimeoutMs: 1000,
    now: () => 100,
  });
  const answer = app.approvalAnswerer(REQUEST, () =>
    Promise.resolve("unavailable" as const),
  );
  await flush();
  assert.equal(app.state.approval?.prompt, "允许工具 bash 执行?：执行命令");
  assert.equal(app.state.approvalDeadline, 1100);
  assert.equal(app.state.inputStatus, "waiting");
  app.handleKey({ name: "y", ctrl: false, meta: false, shift: false });
  assert.equal(await answer, "allowed-once");
  assert.equal(app.state.approval, null);
  app.dispose({ exit: false });
});

test("n 拒绝并关闭面板", async () => {
  const { app } = createTestApp();
  const answer = app.approvalAnswerer(REQUEST, () =>
    Promise.resolve("unavailable" as const),
  );
  app.handleKey({ name: "n", ctrl: false, meta: false, shift: false });
  assert.equal(await answer, "rejected");
  assert.equal(app.state.approval, null);
  app.dispose({ exit: false });
});

test("Esc 按取消裁定（宿主收到 cancelled）", async () => {
  const { app } = createTestApp();
  const answer = app.approvalAnswerer(REQUEST, () =>
    Promise.resolve("unavailable" as const),
  );
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  assert.equal(await answer, "cancelled");
  assert.equal(app.state.approval, null);
  app.dispose({ exit: false });
});

test("面板打开时普通字符不进输入区", async () => {
  const { app, flush } = createTestApp();
  void app.approvalAnswerer(REQUEST, () =>
    Promise.resolve("unavailable" as const),
  );
  await flush();
  app.handleKey({ name: "x", ctrl: false, meta: false, shift: false });
  assert.equal(app.state.inputText, "");
  assert.equal(app.state.approvalHint, "按 1/y 允许 · 2/n 拒绝 · Esc 取消");
  app.dispose({ exit: false });
});
