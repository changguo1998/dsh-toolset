// TUI/tests/app-session-switch-backfill.test.ts — 切换会话后的宿主日志末态回填与退出清理上屏
//
// 覆盖：① 切到另一个会话后立刻按该会话日志末条重填模型段（不等第一条事件）；
// ② 退出确认「退出」时先把空会话清理进度渲染到回合区，再释放句柄退出。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { EXIT_CONFIRM_PANEL_ID } from "../src/app/adapter/exit-guards.ts";

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 宿主会话查询替身：按会话 id 返回固定事件序列（`listSessions` 必需，形状守卫要求） */
function bootQuery(
  byId: Record<string, readonly Record<string, unknown>[]>,
): () => unknown {
  return () => ({
    listSessions: async () => [],
    readSession: async (id: string) => ({ events: byId[id] ?? [] }),
  });
}

test("切换会话：立刻按新会话日志末条回填模型段", async () => {
  const sessionQuery = bootQuery({
    "session-2": [
      { type: "model/selection", data: { provider: "deepseek", model: "v4" } },
    ],
  });
  const { app, flush } = createTestApp({ sessionQuery });
  await flush();
  assert.equal(app.state.systemStatus.model, "—", "首个会话无模型记录");
  app.dispatch({ type: "session-switch", id: "session-2", title: "" });
  await settle();
  assert.equal(app.state.systemStatus.model, "deepseek/v4");
  app.dispose({ exit: false });
});

test("退出确认「退出」：清理进度进回合区，随后退出", async () => {
  const exits: number[] = [];
  const records = [
    {
      id: "empty-1",
      title: "",
      cwd: process.cwd(),
      createdAt: 1,
      updatedAt: 1,
      isEmpty: true,
      persisted: true,
      live: false,
      current: false,
    },
  ];
  const { app, press, contentText } = createTestApp({
    exit: (code) => exits.push(code),
    autoCleanEmpty: true,
    sessionQuery: () => ({ listSessions: async () => records }),
  });
  typeLine(press, "/cleanquit");
  press("enter");
  await settle();
  assert.equal(app.state.question?.id, EXIT_CONFIRM_PANEL_ID);
  // 退出确认面板的选项顺序：取消 / 退出 / 清理并退出（/restart 仅在交接文件声明时）
  const options = app.state.question?.items[0]?.options ?? [];
  const exitIndex = options.findIndex((option) =>
    option.label.startsWith("退出"),
  );
  assert.ok(exitIndex >= 0, "面板应有「退出 dsh」选项");
  for (let i = 0; i < exitIndex; i += 1) press("down");
  press("enter");
  await settle(30);
  assert.match(contentText(), /空会话/);
  assert.deepEqual(exits, [0]);
});
