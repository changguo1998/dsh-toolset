// TUI/tests/session-alias-status.test.ts — 会话别名段的渲染位置
//
// 2026-12-12 用户裁定：别名显示在**标题与状态符号之间**（标题栏首行），状态行不再承载。
// 覆盖：设别名后标题栏出现 `@<别名>` 且位于符号组之后、标题之前；状态行不再出现该段；
// ticker 的合并写入不会吞掉别名；窄宽度下别名让位而标题仍在。

import assert from "node:assert/strict";
import { test } from "node:test";

import { frameGeometry } from "../src/app/layout.ts";
import { titleBarSegments } from "../src/app/layout/title-bar.ts";
import { initialState, setSystemStatus } from "../src/app/state.ts";
import { createTestApp } from "./helpers/appHarness.ts";
import { rowText } from "./helpers/rowText.ts";

/** 标题栏首行的纯文本（取渲染器最后一帧第 0 行）。 */
function frameTitle(rows: { segments: { text: string }[] }[]): string {
  return (rows[0]?.segments ?? []).map((segment) => segment.text).join("");
}

/** 造一个带典型状态字段的 state（可选带别名）。 */
function stateWith(alias?: string) {
  let s = initialState(undefined, {});
  s = setSystemStatus(s, { time: "12:00", git: "main", cwd: "~/proj" });
  s = { ...s, sessionTitle: "会话标题" };
  if (alias !== undefined) s = setSystemStatus(s, { alias });
  return s;
}

/** 标题栏首行纯文本（直接调纯函数，避免依赖整帧装配）。 */
function titleLine(alias?: string, width = 100): string {
  return titleBarSegments(
    stateWith(alias),
    {},
    {
      symbolUnify: true,
      notifyEnabled: true,
      taskTarget: "none",
      daemon: false,
    },
    width,
  )
    .map((segment) => segment.text)
    .join("");
}

/** 状态行首行文本。 */
function statusLine(alias?: string, cols = 100): string {
  const geom = frameGeometry(stateWith(alias), { cols, rows: 30 });
  return rowText(geom.statusLines[0]!);
}

test("标题栏：设别名后出现 `@<别名>`，位于状态符号之后、标题之前", () => {
  const row = titleLine("docs");
  assert.ok(row.includes("@docs"), `标题栏应含别名段：${row}`);
  const at = row.indexOf("@docs");
  const titleAt = row.indexOf("会话标题");
  assert.ok(at > 0, `别名左侧应有状态符号：${row}`);
  assert.ok(titleAt > at, `别名应在标题之前：${row}`);
});

test("状态行：不再出现别名段", () => {
  assert.ok(!statusLine("docs").includes("@docs"));
  assert.equal(statusLine("docs"), statusLine());
});

test("ticker 的合并写入不吞掉别名", () => {
  let s = stateWith("docs");
  s = setSystemStatus(s, { time: "12:01", git: "main*", cwd: "~/proj/sub" });
  assert.equal(s.systemStatus.alias, "docs", "别名应被保留");
});

test("窄宽度：别名让位，标题仍在", () => {
  const row = titleLine("a-very-long-alias", 20);
  assert.ok(!row.includes("@"), `窄宽应让掉别名：${row}`);
  assert.ok(row.includes("会话标题"), `标题应保留：${row}`);
});

test("切换会话：新会话无别名时清掉上一个会话的别名（回归）", async () => {
  let list: { sessionId: string; alias: string }[] = [
    { sessionId: "session-1", alias: "otter" },
  ];
  const { renderer } = createTestApp({
    tickerIntervalMs: 5,
    cSync: () => ({
      aliasList: async (): Promise<unknown> => list,
      report: async (): Promise<string> => "otter",
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(
    frameTitle(renderer.frames.at(-1)?.rows ?? []).includes("@otter"),
    "首个会话应显示别名",
  );
  // 模拟切到没有别名的会话：aliasList 不再含本会话
  list = [];
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(
    !frameTitle(renderer.frames.at(-1)?.rows ?? []).includes("@otter"),
    "无别名会话不应继续显示上一个会话的别名",
  );
});
