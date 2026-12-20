// TUI/tests/app-session-replay.test.ts — 启动即恢复的历史重放
//
// 口径（用户裁定）：起点（`-c` / `--resume`）恢复会话后，把既有消息与工具记录**逐条重放**
// 到会话区——`step/start` 落 step 头行、`tool/call` 与 `tool/result` 各落一条工具行、
// 正文按块折叠、thinking 不还原、整条纯空白的消息丢弃。
// 读取链：`readSurface` → 失败回落 `readSession`；两者都失败给 warn notice 且不阻塞启动。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

/** 宿主会话日志样本（真机形制：正文在 message.content[]，工具结果在 message.content[].text）。 */
function sampleEvents(): Record<string, unknown>[] {
  return [
    {
      type: "user/message",
      data: {
        id: "u1",
        content: [{ type: "text", text: "把 a.ts 改好" }],
        source: { kind: "user" },
      },
    },
    { type: "turn/start", data: { turn: 1 } },
    { type: "step/start", data: { turn: 1, step: 1 } },
    {
      type: "tool/call",
      data: { name: "read_file", arguments: '{"path":"a.ts"}' },
    },
    {
      type: "tool/result",
      data: { message: { content: [{ type: "text", text: "file ok" }] } },
    },
    {
      type: "assistant/message",
      data: {
        message: {
          content: [
            { type: "thinking", thinking: "这段思考不该出现在会话区" },
            { type: "text", text: "改好了" },
          ],
        },
      },
    },
    // 宿主每步补发的纯空白文本块：恢复后不得成为空行
    {
      type: "assistant/message",
      data: { message: { content: [{ type: "text", text: "\n\n" }] } },
    },
    { type: "turn/end", data: { turn: 1, reason: "completed" } },
  ];
}

/** 只挂会话查询面（不挂 sessions：禁用 live 内存事件分支，走 persisted 读取链）。 */
function queryFace(overrides: {
  readSurface?: (id: string) => Promise<unknown>;
  readSession?: (id: string) => Promise<unknown>;
}): () => unknown {
  return () => ({
    listSessions: async () => [],
    ...(overrides.readSurface === undefined
      ? {}
      : { readSurface: overrides.readSurface }),
    ...(overrides.readSession === undefined
      ? {}
      : { readSession: overrides.readSession }),
  });
}

function noticeTexts(app: {
  state: { local: readonly { text?: string }[] };
}): string[] {
  return app.state.local.map((row) => row.text ?? "");
}

test("启动即恢复：既有消息与工具记录逐条重放到会话区（thinking 不还原 / 空白丢弃）", async () => {
  const events = sampleEvents();
  const { app, flush, contentText } = createTestApp({
    resumedAtLaunch: true,
    sessionQuery: queryFace({
      readSurface: async (id: string) => ({ session: { id }, events }),
    }),
  });
  await flush();
  await flush();
  const text = contentText();
  assert.match(text, /把 a\.ts 改好/, "用户消息重放");
  assert.match(text, /read_file a\.ts/, "工具调用行重放（名字 + 参数摘要）");
  assert.match(text, /file ok/, "工具结果行重放");
  assert.match(text, /改好了/, "助手正文重放");
  assert.doesNotMatch(text, /这段思考不该出现/, "thinking 不还原");
  // 空白消息丢弃：节缓存里不存在空文本条目
  const all = [
    ...app.sections.sections,
    ...(app.sections.current === undefined ? [] : [app.sections.current]),
  ];
  for (const section of all) {
    for (const item of section.items) {
      if (item.text === undefined) continue;
      assert.notEqual(item.text, "", "整条纯空白的消息不产出行");
    }
  }
  // 重放产出的节标 `history`（路由层据此归会话区）
  assert.ok(
    app.sections.sections.length > 0 &&
      app.sections.sections.every((section) => section.history === true),
    "历史节带 history 标记",
  );
  app.dispose({ exit: false });
});

test("启动即恢复：无恢复标记时不读历史（新会话保持空会话区）", async () => {
  let read = 0;
  const { app, flush, contentText } = createTestApp({
    sessionQuery: queryFace({
      // 模型回读走 readSession；历史重放才走 readSurface（本用例的计数只认后者）
      readSession: async (id: string) => ({ session: { id }, events: [] }),
      readSurface: async (id: string) => {
        read += 1;
        return { session: { id }, events: sampleEvents() };
      },
    }),
  });
  await flush();
  await flush();
  assert.equal(read, 0, "未恢复的起点不读历史");
  assert.equal(contentText(), "", "会话区为空");
  app.dispose({ exit: false });
});

test("启动即恢复：time-context 注入折叠为一行提示（不露外框；同 id 副本去重）", async () => {
  const reminderText =
    "Time sampled while preparing turn 1, step 1: 2026-12-20 09:00:00";
  const timeMsg = (id: string): Record<string, unknown> => ({
    id,
    role: "user",
    content: [
      {
        type: "text",
        text: `<system-reminder>\n${reminderText}\n</system-reminder>`,
      },
    ],
    source: {
      kind: "time-context",
      form: "snapshot",
      sections: [{ name: "time-context", text: reminderText }],
    },
  });
  const first = timeMsg("tc1");
  const second = timeMsg("tc2");
  const events: Record<string, unknown>[] = [
    { type: "turn/start", data: { turn: 1 } },
    { type: "user/message", data: first },
    // 同 id 副本 + 新 id 注入：前者丢弃，后者各出一行提示
    {
      type: "agent/inbox/spliced",
      data: { inserted: [first, second] },
    },
    { type: "step/start", data: { turn: 1, step: 1 } },
    {
      type: "assistant/message",
      data: { message: { content: [{ type: "text", text: "收到" }] } },
    },
    { type: "turn/end", data: { turn: 1, reason: "completed" } },
  ];
  const { app, flush, contentText } = createTestApp({
    resumedAtLaunch: true,
    sessionQuery: queryFace({
      readSurface: async (id: string) => ({ session: { id }, events }),
    }),
  });
  await flush();
  await flush();
  const text = contentText();
  assert.equal(
    (text.match(/时间上下文已更新/g) ?? []).length,
    2,
    "tc1 与 tc2 各出一行提示，同 id 副本不重复",
  );
  assert.doesNotMatch(text, /<system-reminder>|Time sampled/);
  assert.match(text, /收到/, "后续正文照常重放");
  app.dispose({ exit: false });
});

test("启动即恢复：readSurface 抛错回落 readSession（内容仍重放）", async () => {
  const events = sampleEvents();
  const { app, flush, contentText } = createTestApp({
    resumedAtLaunch: true,
    sessionQuery: queryFace({
      readSurface: async () => {
        throw new Error("surface 损坏");
      },
      readSession: async (id: string) => ({ session: { id }, events }),
    }),
  });
  await flush();
  await flush();
  assert.match(contentText(), /改好了/, "回落 readSession 后内容仍在");
  app.dispose({ exit: false });
});

test("启动即恢复：两个读口都失败 → warn notice，不阻塞启动", async () => {
  const { app, flush, contentText } = createTestApp({
    resumedAtLaunch: true,
    sessionQuery: queryFace({
      readSurface: async () => {
        throw new Error("surface 损坏");
      },
      readSession: async () => {
        throw new Error("日志不可读");
      },
    }),
  });
  await flush();
  await flush();
  assert.ok(
    noticeTexts(app).some((text) => text.includes("历史重放失败")),
    "读取失败给 warn notice",
  );
  // 失败时不臆造历史内容（会话区只有那条 warn notice）
  assert.doesNotMatch(contentText(), /改好了|把 a\.ts 改好/);
  assert.equal(
    app.state.activeSessionId,
    "session-1",
    "会话仍建立（启动未受阻）",
  );
  app.dispose({ exit: false });
});

test("启动即恢复：会话查询面缺失 → warn notice，界面照常", async () => {
  const { app, flush } = createTestApp({ resumedAtLaunch: true });
  await flush();
  await flush();
  assert.ok(
    noticeTexts(app).some((text) => text.includes("历史重放失败")),
    "无 sessionQuery 时降级为 warn notice",
  );
  app.dispose({ exit: false });
});
