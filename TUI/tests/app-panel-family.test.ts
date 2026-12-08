// TUI/tests/app-panel-family.test.ts — 面板族（批次 B）：/jobs /skills /tools /search
//
// 覆盖：数据面归一化（任务 / 技能 / 工具 / 搜索结果）、缺面时只 warn 不开空面板、
// Enter 主操作（jobs 取消任务、skills 取正文、tools 取参数 schema）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import {
  normalizeJobRows,
  normalizeSearchRows,
  normalizeSkillRows,
  normalizeToolRows,
  readToolDetail,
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

test("normalizeToolRows：只按名称匹配；toolDetail 拼描述与参数", () => {
  const schemas = [
    { name: "bash", description: "执行命令" },
    { name: "read", description: "读文件" },
  ];
  assert.equal(normalizeToolRows(schemas, "ba").length, 1);
  const detail = readToolDetail(
    {
      schemas: () => schemas,
      get: () => ({ description: "执行命令", parameters: { type: "object" } }),
    },
    "bash",
  );
  assert.match(detail ?? "", /bash/);
  assert.match(detail ?? "", /参数/);
  assert.match(detail ?? "", /object/);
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
    schemas: () => [{ name: "bash", description: "执行命令" }],
    get: () => ({ description: "执行命令", parameters: { type: "object" } }),
  });
  const t2 = createTestApp({ tools });
  typeLine(t2.press, "/tools");
  t2.press("enter");
  await t2.flush();
  await settle();
  t2.press("enter");
  await settle();
  assert.match(t2.contentText(), /参数/);
  t2.app.dispose({ exit: false });
});
