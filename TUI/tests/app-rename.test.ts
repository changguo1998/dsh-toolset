// TUI/tests/app-rename.test.ts — `/rename <标题>`：写宿主 sessionTitle、标题栏由事件刷新
//
// 口径：`rename(session, title)` 首参是 **live Session 对象**（不是 id）；TUI 不手工改
// `state.sessionTitle`——成功提示到此为止，标题栏等 `session/title` 事件到达才更新。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { renameCommandDecision } from "../src/app/commands.ts";

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("/rename：成功时调宿主 rename(live Session, 标题)，标题栏等事件刷新", async () => {
  const calls: { session: unknown; title: string }[] = [];
  const service = {
    rename(session: unknown, title: string) {
      calls.push({ session, title });
      return { title };
    },
  };
  const { app, agent, press, flush } = createTestApp({
    sessionTitle: () => service,
  });
  typeLine(press, "/rename 新标题");
  press("enter");
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.title, "新标题");
  assert.equal(calls[0]?.session, agent.session, "首参是 live Session 对象");
  // 宿主事件到达前不动标题栏（不靠本地改状态）
  assert.equal(app.state.sessionTitle, "");
  const success = app.state.local.map((line) => line.text).join("\n");
  assert.match(success, /已重命名为「新标题」/);
  // 宿主 session/title 事件 → 标题栏刷新
  app.onSessionEvent(
    { id: "session-1" },
    { type: "session/title", seq: 3, time: 3, data: { title: "新标题" } },
  );
  await flush();
  assert.equal(app.state.sessionTitle, "新标题");
  app.dispose({ exit: false });
});

test("/rename：服务未挂载 → warn 提示不可用（不静默）", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/rename 新标题");
  press("enter");
  await flush();
  const notice = app.state.local.map((line) => line.text).join("\n");
  assert.match(notice, /重命名失败：sessionTitle 服务不可用/);
  app.dispose({ exit: false });
});

test("/rename：宿主 rename 抛错（标题非法 / 会话非 live）→ 提示错误原因", async () => {
  const service = {
    rename() {
      throw new Error("会话不在 live store 中");
    },
  };
  const { app, press, flush } = createTestApp({
    sessionTitle: () => service,
  });
  typeLine(press, "/rename 标题");
  press("enter");
  await flush();
  const notice = app.state.local.map((line) => line.text).join("\n");
  assert.match(notice, /重命名失败：会话不在 live store 中/);
  app.dispose({ exit: false });
});

test("/rename：无参给用法、空白参数本地拒绝（不发服务调用）", async () => {
  const calls: string[] = [];
  const service = {
    rename(_session: unknown, title: string) {
      calls.push(title);
      return { title };
    },
  };
  const { app, press, flush } = createTestApp({
    sessionTitle: () => service,
  });
  // 无参：`/rename` 后直接回车 → 用法提示
  typeLine(press, "/rename");
  press("enter");
  await flush();
  assert.match(
    app.state.local.map((line) => line.text).join("\n"),
    /用法：\/rename <标题>/,
  );
  // 仅空白参数：提交路径会 trim 整行，故用纯函数层面覆盖该分支（旧代同口径）
  assert.deepEqual(renameCommandDecision("/rename   "), {
    kind: "invalid",
    reason: "标题不能为空",
  });
  assert.equal(calls.length, 0, "非法标题不发服务调用");
  app.dispose({ exit: false });
});
