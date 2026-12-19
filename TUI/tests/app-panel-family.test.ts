// TUI/tests/app-panel-family.test.ts — 面板族（批次 B）：/jobs /skills /tools /search
//
// 覆盖：数据面归一化（任务 / 技能 / 工具 / 搜索结果）、缺面时只 warn 不开空面板、
// Enter 主操作（jobs 取消任务、skills 取正文、tools 取参数 schema）；/tools 按 rc.4
// `tools.getAll(scope?)` / `tools.get(name, scope?)` 读面并以当前活跃 agent 为 scope。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import {
  asTools,
  normalizeJobRows,
  normalizeSearchRows,
  normalizeSkillRows,
  normalizeToolRows,
  readToolDetail,
  readToolRows,
} from "../src/app/adapter/host-panels.ts";

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test("normalizeJobRows：id 作载荷、kind·status 作副文本", () => {
  const rows = normalizeJobRows([
    { id: "j1", kind: "shell", label: "长任务", status: "running" },
    { id: "j2", kind: "shell", label: "失败任务", status: "failed" },
    { nope: true },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.title, "长任务");
  assert.equal(rows[0]?.detail, "shell · running");
  assert.equal(rows[0]?.status, "running");
  assert.equal(rows[0]?.payload, "j1");
  assert.equal(rows[1]?.status, "failed");
});

test("normalizeSkillRows：过滤词命中名称或描述，描述取首行", () => {
  const entries = [
    { name: "commit", description: "写提交信息\n第二行" },
    { name: "review", description: "代码审阅" },
  ];
  assert.equal(normalizeSkillRows(entries).length, 2);
  const filtered = normalizeSkillRows(entries, "审阅");
  assert.deepEqual(
    filtered.map((r) => r.title),
    ["review"],
  );
  assert.equal(normalizeSkillRows(entries)[0]?.detail, "写提交信息");
});

test("normalizeToolRows：只按名称匹配过滤词", () => {
  const views = [
    { name: "bash", description: "执行命令" },
    { name: "read", description: "读文件" },
  ];
  assert.equal(normalizeToolRows(views).length, 2);
  assert.deepEqual(
    normalizeToolRows(views, "ba").map((r) => r.title),
    ["bash"],
  );
  assert.equal(normalizeToolRows(views, "执行").length, 0, "描述不参与过滤");
});

test("asTools：要求 rc.4 getAll；旧 schemas-only 服务判为不可用", () => {
  assert.notEqual(
    asTools({ getAll: () => [], get: () => undefined }),
    undefined,
  );
  assert.equal(asTools({ schemas: () => [] }), undefined);
  assert.equal(asTools(undefined), undefined);
});

test("readToolRows / readToolDetail：投影三字段并透传 scope", () => {
  const scope = { id: "agent-1" };
  const received: unknown[] = [];
  const tools = {
    getAll: (s?: unknown): readonly unknown[] => {
      received.push(s);
      return [
        {
          name: "bash",
          description: "执行命令\n第二行",
          parameters: { type: "object" },
          execute: () => undefined,
          output: { schema: {} },
        },
        { name: "read", description: "读文件" },
        { name: "", description: "无名项跳过" },
      ];
    },
    get: (name: string, s?: unknown): Record<string, unknown> | undefined => {
      received.push([name, s]);
      return name === "bash"
        ? {
            name: "bash",
            description: "执行命令",
            parameters: { type: "object" },
            execute: () => undefined,
          }
        : undefined;
    },
  };
  const rows = readToolRows(tools, "", scope);
  assert.deepEqual(
    rows.map((r) => r.title),
    ["bash", "read"],
  );
  assert.equal(rows[0]?.detail, "执行命令", "描述取首行");
  assert.equal(rows[0]?.payload, "bash");
  assert.equal(received[0], scope, "getAll 收到 scope");
  const detail = readToolDetail(tools, "bash", scope);
  assert.match(detail ?? "", /bash/);
  assert.match(detail ?? "", /参数/);
  assert.match(detail ?? "", /object/);
  assert.deepEqual(received[1], ["bash", scope], "get 收到 name 与 scope");
  assert.equal(readToolDetail(tools, "nope", scope), undefined);
  assert.equal(readToolDetail(undefined, "bash"), undefined);
  // 未传 scope 走全局视图（不给 getAll 传第二参）
  const beforeGlobal = received.length;
  readToolRows(tools, "re");
  assert.equal(received.length, beforeGlobal + 1);
  assert.equal(
    received[beforeGlobal],
    undefined,
    "未传 scope 时 getAll() 不带第二参",
  );
});

test("PTC 根口径：getAll 只列 run_code 程序入口（其余工具不经服务读面）", () => {
  // rc.4：PTC 根只暴露程序入口 run_code；程序内绑定工具无法经 getAll/get 读到
  const runCode = {
    name: "run_code",
    description: "在程序内调用工具",
    parameters: { type: "object" },
    execute: () => undefined,
  };
  const ptc = {
    getAll: (): readonly unknown[] => [runCode],
    get: (name: string): Record<string, unknown> | undefined =>
      name === "run_code" ? runCode : undefined,
  };
  assert.deepEqual(
    readToolRows(ptc, "").map((r) => r.title),
    ["run_code"],
  );
  assert.equal(readToolDetail(ptc, "bash"), undefined);
  assert.match(readToolDetail(ptc, "run_code") ?? "", /参数/);
});

test("normalizeSearchRows：标题回落 URL host，payload 为 url", () => {
  const rows = normalizeSearchRows([
    { url: "https://example.com/a", snippet: "摘要" },
    { url: "https://example.org/b", title: "有标题" },
  ]);
  assert.equal(rows[0]?.title, "example.com");
  assert.equal(rows[0]?.payload, "https://example.com/a");
  assert.equal(rows[1]?.title, "有标题");
});

test("/jobs 缺面时只 warn，不开面板", async () => {
  const { app, press, contentText } = createTestApp();
  typeLine(press, "/jobs");
  press("enter");
  await settle();
  assert.equal(app.state.commandPanel, null);
  assert.match(contentText(), /jobs 服务不可用/);
  app.dispose({ exit: false });
});

test("/tools 缺面时只 warn，不开面板", async () => {
  const { app, press, contentText } = createTestApp();
  typeLine(press, "/tools");
  press("enter");
  await settle();
  assert.equal(app.state.commandPanel, null);
  assert.match(contentText(), /宿主工具服务 服务不可用/);
  app.dispose({ exit: false });
});

test("/jobs 有数据面时开面板，Enter 取消任务", async () => {
  const killed: string[] = [];
  const jobs = (): unknown => ({
    list: () => [
      { id: "j1", kind: "shell", label: "长任务", status: "running" },
    ],
    kill: (id: string) => killed.push(id),
  });
  const { app, press, flush } = createTestApp({ jobs });
  typeLine(press, "/jobs");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.commandPanel?.kind, "jobs");
  assert.equal(app.state.commandPanel?.rows.length, 1);
  press("enter");
  await flush();
  assert.deepEqual(killed, ["j1"]);
  assert.equal(app.state.commandPanel, null);
  app.dispose({ exit: false });
});

test("/skills 与 /tools：Enter 取详情进会话区", async () => {
  const skills = (): unknown => ({
    list: () => [{ name: "commit", description: "写提交信息" }],
    get: async () => ({ content: "技能正文" }),
  });
  const t1 = createTestApp({ skills });
  typeLine(t1.press, "/skills");
  t1.press("enter");
  await t1.flush();
  await settle();
  assert.equal(t1.app.state.commandPanel?.kind, "skills");
  t1.press("enter");
  await settle();
  assert.match(t1.contentText(), /技能正文/);
  t1.app.dispose({ exit: false });

  const tools = (): unknown => ({
    getAll: () => [
      { name: "bash", description: "执行命令", parameters: { type: "object" } },
    ],
    get: () => ({
      name: "bash",
      description: "执行命令",
      parameters: { type: "object" },
    }),
  });
  const t2 = createTestApp({ tools });
  typeLine(t2.press, "/tools");
  t2.press("enter");
  await t2.flush();
  await settle();
  assert.equal(t2.app.state.commandPanel?.kind, "tools");
  t2.press("enter");
  await settle();
  assert.match(t2.contentText(), /参数/);
  t2.app.dispose({ exit: false });
});

test("/tools 读面以当前活跃 agent 为 scope（getAll / get 均收到 agent）", async () => {
  const scopes: unknown[] = [];
  const tools = (): unknown => ({
    getAll: (scope?: unknown) => {
      scopes.push(scope);
      return [
        {
          name: "bash",
          description: "执行命令",
          parameters: { type: "object" },
        },
      ];
    },
    get: (_name: string, scope?: unknown) => {
      scopes.push(scope);
      return {
        name: "bash",
        description: "执行命令",
        parameters: { type: "object" },
      };
    },
  });
  const t = createTestApp({ tools });
  typeLine(t.press, "/tools");
  t.press("enter");
  await t.flush();
  await settle();
  assert.equal(t.app.state.commandPanel?.kind, "tools");
  assert.ok(
    scopes.length >= 1 && scopes.every((scope) => scope === t.agent),
    "getAll 收到当前活跃 agent 作为 scope",
  );
  t.press("enter");
  await settle();
  assert.match(t.contentText(), /参数/);
  assert.ok(
    scopes.length >= 2 && scopes.every((scope) => scope === t.agent),
    "get 收到当前活跃 agent 作为 scope",
  );
  t.app.dispose({ exit: false });
});

test("/tools 详情读取抛错时只 warn「详情读取失败」，不崩", async () => {
  const tools = (): unknown => ({
    getAll: () => [{ name: "bash", description: "执行命令" }],
    get: () => {
      // rc.4 get() 在根未就绪 / 歧义时会抛错；Enter 详情应落到提示而不是抛穿按键处理
      throw new Error("TOOL_REGISTRY_UNAVAILABLE");
    },
  });
  const t = createTestApp({ tools });
  typeLine(t.press, "/tools");
  t.press("enter");
  await t.flush();
  await settle();
  assert.equal(t.app.state.commandPanel?.kind, "tools");
  t.press("enter");
  await t.flush();
  await settle();
  assert.equal(t.app.state.commandPanel, null);
  assert.match(t.contentText(), /bash（详情读取失败）/);
  t.app.dispose({ exit: false });
});
