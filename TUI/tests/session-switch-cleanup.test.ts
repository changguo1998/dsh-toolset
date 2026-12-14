// TUI/tests/session-switch-cleanup.test.ts — 会话切换时按配置清理空会话
//
// 覆盖：`session.autoCleanEmpty` 为真时，切到另一个会话会再拉一次会话列表（清理入口被调用）；
// 为假时不调用；启动识别那一次（activeSessionId 从 null 变为某会话）不算切换。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 计数的 sessionQuery 替身：列表恒为空（不发生真实删除）。 */
function countingQuery(): { calls: () => number; face: () => unknown } {
  let calls = 0;
  return {
    calls: () => calls,
    face: (): unknown => ({
      listSessions: async (): Promise<readonly unknown[]> => {
        calls += 1;
        return [];
      },
    }),
  };
}

test("切换会话时再清一次（autoCleanEmpty 为真）", async () => {
  const query = countingQuery();
  const { app, flush } = createTestApp({
    autoCleanEmpty: true,
    sessionQuery: query.face,
  });
  await flush();
  await settle();
  const before = query.calls();
  assert.ok(before >= 1, "启动时清过一次");
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await settle(20);
  assert.equal(query.calls(), before + 1, "切换后再拉一次会话列表");
  app.dispose({ exit: false });
});

test("autoCleanEmpty 为假：切换不触发清理", async () => {
  const query = countingQuery();
  const { app, flush } = createTestApp({
    autoCleanEmpty: false,
    sessionQuery: query.face,
  });
  await flush();
  await settle();
  const before = query.calls();
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await settle(20);
  assert.equal(query.calls(), before, "开关关闭时切换不清理");
  app.dispose({ exit: false });
});

test("清理清单来自适配层探针：只有系统事件的会话才判空", async () => {
  // 宿主原始 listSessions 不给 `isEmpty`；判定要靠 readSurface 探针，故探针必须被调用
  let probed = 0;
  const { app, flush } = createTestApp({
    autoCleanEmpty: true,
    sessionQuery: () => ({
      listSessions: async (): Promise<readonly unknown[]> => [
        {
          header: { id: "empty-1", cwd: process.cwd(), createdAt: 1 },
          persisted: true,
          live: false,
        },
      ],
      readSurface: async (): Promise<unknown> => {
        probed += 1;
        return { events: [] };
      },
    }),
  });
  await flush();
  await settle(30);
  assert.ok(probed >= 1, "启动清理要经探针判空（否则清单恒为空）");
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await settle(30);
  assert.ok(probed >= 2, "切换清理同样经探针");
  app.dispose({ exit: false });
});
