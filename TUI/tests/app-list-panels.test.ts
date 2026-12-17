// TUI/tests/app-list-panels.test.ts — 共享列表面板族：打开 / 移动 / 翻页 / 主操作 / 关闭 / 缺面降级
//
// 覆盖命名见交付回执：/task（cFlow）、/guard（cBoundary + cConstrain + cGuide）、
// /agents（宿主 sessions + cSync）、/memory（cMemory）、/files（宿主 fileReferences）。
// 数据面一律用结构替身（服务面经 `ctx.get` 惰读，测试直接给惰读函数）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { frameGeometry } from "../src/app/layout/geometry.ts";

const SIZE = { cols: 80, rows: 24 };

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 发一条命令并等异步数据面落定。 */
async function runCommand(
  press: (key: string) => void,
  flush: () => Promise<void>,
  line: string,
): Promise<void> {
  typeLine(press, line);
  press("enter");
  await flush();
  await settle();
}

const cFlow = (): unknown => ({
  status: async () => ({
    rootId: "root",
    currentNodeId: "root/a1",
    currentGoal: "子目标",
    pending: [
      {
        id: "root/a1",
        goal: "子目标",
        status: "running",
        plan: ["先读代码"],
        backend: { kind: "command" },
        retries: 1,
      },
      { id: "root/a2", goal: "第二个子目标", status: "pending" },
    ],
    loop: { state: "advancing", retries: 1, paused: false, message: "已推进" },
  }),
});

const cMemory = (): unknown => ({
  read: async () => [
    {
      level: "G",
      category: "pref",
      key: "风格",
      text: "注释写中文",
      updatedAt: 1,
    },
    {
      level: "P",
      category: "note",
      key: "入口",
      text: "TUI/src/main.ts",
      updatedAt: 2,
    },
  ],
});

const cBoundary = (): unknown => ({
  list: async () => [
    {
      kind: "registration",
      id: "c-run:interpreter",
      owner: "c-run",
      use: "guard",
      stage: "pre-execute",
      order: 1,
    },
    { kind: "face-unavailable", face: "approval", reason: "订阅失败" },
  ],
});

const cConstrain = (): unknown => ({
  list: () => [{ tools: ["bash"], message: "不要直接执行 bash" }],
});

const cGuide = (): unknown => ({
  list: () => [
    {
      id: "rule-1",
      match: ["工具面"],
      nodes: ["user-message"],
      text: "先读 AGENTS.md",
      delivery: "notice",
      source: "config",
    },
  ],
});

const sessions = (): unknown => ({
  list: () => [{ id: "session-1" }, { id: "session-2" }],
  get: () => undefined,
});

const cSync = (): unknown => ({
  aliasList: async () => [
    { alias: "lead", sessionId: "session-1", online: true },
  ],
});

test("/task：打开拉取任务树、移动、翻页、主操作详情", async () => {
  const { app, press, flush, contentText } = createTestApp({ cFlow });
  await runCommand(press, flush, "/task");
  const panel = app.state.commandPanel;
  assert.equal(panel?.kind, "task");
  assert.equal(panel?.rows.length, 2);
  assert.equal(panel?.index, 0);
  assert.equal(panel?.loading, undefined);
  // 行文本：缩进 + 一个状态符号 + 节点短名 + 目标，副文本为节点状态
  assert.equal(panel?.rows[0]?.title, "● a1  子目标");
  assert.equal(panel?.rows[0]?.detail, undefined, "状态词不再重复写进副文本");

  press("down");
  assert.equal(app.state.commandPanel?.index, 1);
  press("down");
  assert.equal(app.state.commandPanel?.index, 1, "已到末行不再下移");
  press("up");
  assert.equal(app.state.commandPanel?.index, 0);

  // PgDn 至少翻 1 行（页高 = 回合区可视行数 - 1）
  const geom = frameGeometry(app.state, SIZE);
  assert.ok(geom.activityH > 1);
  press("pagedown");
  assert.equal(app.state.commandPanel?.index, 1);
  press("pageup");
  assert.equal(app.state.commandPanel?.index, 0);

  // Enter 主操作：关面板 + 详情进会话区（面板占回合区会遮住提示，故先关）
  press("enter");
  await flush();
  assert.equal(app.state.commandPanel, null);
  const text = contentText();
  assert.match(text, /节点 root\/a1（running）/);
  assert.match(text, /循环：advancing/);
  app.dispose({ exit: false });
});

test("面板内 `r` 按同一命令与过滤词手动重拉", async () => {
  let calls = 0;
  const counting = (): unknown => ({
    status: async () => {
      calls += 1;
      return (cFlow() as { status: () => Promise<unknown> }).status();
    },
  });
  const { app, press, flush } = createTestApp({ cFlow: counting });
  // 状态行首拍（immediate tick）会读 cFlow 供标题栏 plan 段位；这里只统计 /task 打开后的增量
  const before = calls;
  await runCommand(press, flush, "/task");
  assert.equal(calls - before, 1, "打开时拉一次");
  press("r");
  await settle();
  assert.equal(calls - before, 2, "`r` 手动重拉一次");
  assert.equal(app.state.commandPanel?.kind, "task", "面板不关");
  app.dispose({ exit: false });
});

test("/task：数据源未挂载时只 warn，不开空面板", async () => {
  const { app, press, flush, contentText } = createTestApp();
  await runCommand(press, flush, "/task");
  assert.equal(app.state.commandPanel, null);
  assert.match(contentText(), /cFlow 服务不可用/);
  app.dispose({ exit: false });
});

test("/memory：条目列表与正文详情", async () => {
  const { app, press, flush, contentText } = createTestApp({ cMemory });
  await runCommand(press, flush, "/memory");
  const panel = app.state.commandPanel;
  assert.equal(panel?.kind, "search");
  assert.equal(panel?.rows.length, 2);
  assert.equal(panel?.rows[0]?.title, "G/pref/风格");
  press("down");
  press("enter");
  await flush();
  assert.match(contentText(), /记忆 P\/note\/入口/);
  app.dispose({ exit: false });
});

test("/files <关键词>：查询词进数据面、Enter 展示路径", async () => {
  const seen: string[] = [];
  const files = (): unknown => ({
    list: async (_agent: unknown, query: string) => {
      seen.push(query);
      return [{ path: `src/${query}.ts`, kind: "file" }];
    },
  });
  const { app, press, flush, contentText } = createTestApp({
    fileReferences: files,
  });
  await runCommand(press, flush, "/files app");
  assert.deepEqual(seen, ["app"]);
  assert.equal(app.state.commandPanel?.rows[0]?.title, "src/app.ts");
  press("enter");
  await flush();
  assert.match(contentText(), /文件：src\/app\.ts/);
  app.dispose({ exit: false });
});

test("/agents：在线会话 + 别名；/guard：三类来源合并", async () => {
  const agentsApp = createTestApp({ sessions, cSync });
  await runCommand(agentsApp.press, agentsApp.flush, "/agents");
  const agentsPanel = agentsApp.app.state.commandPanel;
  assert.equal(agentsPanel?.kind, "agents");
  assert.equal(agentsPanel?.rows.length, 2);
  assert.match(agentsPanel?.rows[0]?.title ?? "", /lead  session-/);
  agentsApp.app.dispose({ exit: false });

  const guardApp = createTestApp({ boundary: cBoundary, cConstrain, cGuide });
  await runCommand(guardApp.press, guardApp.flush, "/guard");
  const guardPanel = guardApp.app.state.commandPanel;
  assert.equal(guardPanel?.kind, "guard");
  // 判别 1 + 缺面报告 1 + 静态约束 1 + 注入规则 1
  assert.equal(guardPanel?.rows.length, 4);
  assert.match(guardPanel?.rows[0]?.title ?? "", /c-run:interpreter/);
  guardApp.app.dispose({ exit: false });
});

test("面板态按键不落输入区：Esc 关闭后才轮到编辑键", async () => {
  const { app, press, flush } = createTestApp({ cFlow });
  await runCommand(press, flush, "/task");
  assert.notEqual(app.state.commandPanel, null);
  // 面板打开时字符键与 Tab 被吞（不进输入区、不触发全局键）
  press("x");
  press("tab");
  press("1");
  assert.equal(app.state.inputText, "");
  assert.notEqual(app.state.commandPanel, null);
  press("escape");
  assert.equal(app.state.commandPanel, null);
  // 关闭后编辑键恢复
  press("a");
  assert.equal(app.state.inputText, "a");
  app.dispose({ exit: false });
});

test("面板内 Enter 是主操作（关闭面板 + 详情），不是提交输入", async () => {
  const { app, press, flush, agent } = createTestApp({ cFlow });
  await runCommand(press, flush, "/task");
  press("enter");
  await flush();
  assert.equal(app.state.commandPanel, null);
  assert.equal(agent.messages.length, 0, "面板态 Enter 绝不发给模型");
  app.dispose({ exit: false });
});

test("列表面板打开/关闭时输入区与提示行总高不变", async () => {
  const { app, press, flush } = createTestApp({ cFlow });
  const metrics = (): Record<string, number> => {
    const geom = frameGeometry(app.state, SIZE);
    return {
      contentTopH: geom.contentTopH,
      footerPlusHint: geom.footerHeight + geom.hintHeight,
      statusHeight: geom.statusHeight,
      activityH: geom.activityH,
      dialogueH: geom.dialogueH,
    };
  };
  const before = metrics();
  await runCommand(press, flush, "/task");
  assert.notEqual(app.state.commandPanel, null);
  assert.deepEqual(metrics(), before);
  press("escape");
  await settle();
  assert.deepEqual(metrics(), before);
  app.dispose({ exit: false });
});
