// TUI/tests/c-log.test.ts — 模型面工具 `c_log`（shell / notice / tui / runtime 四来源）
//
// 口径：来源必填（shell / notice / tui / runtime）；条数缺省 20 上限 200；起始时间收 ISO 8601 或 epoch 毫秒；
// shell 读会话目录 shell.log（含 .1 轮转副本），notice 从会话事件抽 source.form='notice'，
// tui / runtime 读进程内 LocalNoticeBuffer（仅当前进程、重启清空）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLOG_DEFAULT_LIMIT,
  CLOG_MAX_LIMIT,
  CLOG_SOURCES,
  clock,
  normalizeLimit,
  parseNoticeEvents,
  parseShellLogBlocks,
  parseSince,
  readSessionEventLog,
  readShellLog,
  renderLocalNoticeLog,
  renderNoticeLog,
  renderShellLog,
  takeRecent,
} from "../src/app/adapter/c-log.ts";
import {
  CLOG_PARAMETERS,
  CLOG_TOOL_NAME,
  buildCLogRegistration,
  executeCLog,
  registerCLogTool,
} from "../src/app/adapter/c-log-tool.ts";
import { LocalNoticeBuffer } from "../src/app/adapter/local-notices.ts";

const SESSION_ID = "tui-abc123";
const T0 = Date.UTC(2026, 11, 9, 10, 0, 0);

/** 造一个临时会话根：`<root>/proj-report/<id>` 即该会话目录。 */
function makeSessionRoot(id = SESSION_ID): { root: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), "tui-c-log-"));
  const dir = join(root, "proj-report", id);
  mkdirSync(dir, { recursive: true });
  return { root, dir };
}

/** 一段 shell.log 记录（形制与 shell-log.ts 的 formatShellRecord 一致）。 */
function shellBlock(time: number, command: string, stdout = "ok"): string {
  return [
    `===== ${new Date(time).toISOString()} · $ ${command}`,
    "cwd: /tmp",
    "--- stdout ---",
    stdout,
    "--- end: exit 0 · 5ms ---",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 参数归一化
// ---------------------------------------------------------------------------

test("normalizeLimit：缺省 20 / 非法回落缺省 / 超上限钳到 200", () => {
  assert.equal(normalizeLimit(undefined), CLOG_DEFAULT_LIMIT);
  assert.equal(normalizeLimit(0), CLOG_DEFAULT_LIMIT);
  assert.equal(normalizeLimit(Number.NaN), CLOG_DEFAULT_LIMIT);
  assert.equal(normalizeLimit(5), 5);
  assert.equal(normalizeLimit(3.7), 3);
  assert.equal(normalizeLimit(9999), CLOG_MAX_LIMIT);
});

test("parseSince：ISO 字符串与 epoch 毫秒都收，非法值回失败", () => {
  assert.deepEqual(parseSince(undefined), { ok: true });
  assert.deepEqual(parseSince("2026-12-09T10:00:00Z"), { ok: true, value: T0 });
  assert.deepEqual(parseSince(T0), { ok: true, value: T0 });
  const bad = parseSince("昨天");
  assert.equal(bad.ok, false);
});

test("clock：epoch ms 渲染为 HH:mm:ss", () => {
  assert.match(clock(T0), /^\d{2}:\d{2}:\d{2}$/);
});

// ---------------------------------------------------------------------------
// shell 来源
// ---------------------------------------------------------------------------

test("parseShellLogBlocks：按段首切段，非段首行归上一段", () => {
  const text = `${shellBlock(T0, "echo a")}${shellBlock(T0 + 1000, "echo b")}`;
  const blocks = parseShellLogBlocks(text);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.startedAt, T0);
  assert.match(blocks[0]?.text ?? "", /echo a/);
  assert.match(blocks[1]?.text ?? "", /echo b/);
});

test("readShellLog：轮转副本在前、主文件在后，缺目录回失败", () => {
  const { root, dir } = makeSessionRoot();
  writeFileSync(join(dir, "shell.log.1"), shellBlock(T0, "old"), "utf8");
  writeFileSync(join(dir, "shell.log"), shellBlock(T0 + 60_000, "new"), "utf8");
  const read = readShellLog({ sessionId: SESSION_ID, roots: [root] });
  assert.equal(read.ok, true);
  assert.deepEqual(
    read.blocks.map((block) => block.startedAt),
    [T0, T0 + 60_000],
  );
  assert.ok((read.path ?? "").endsWith("shell.log"));

  const missing = readShellLog({
    sessionId: "tui-missing",
    roots: [root],
  });
  assert.equal(missing.ok, false);
});

test("readShellLog：目录在但无 shell.log → ok + 空记录 + 说明", () => {
  const { root } = makeSessionRoot();
  const read = readShellLog({ sessionId: SESSION_ID, roots: [root] });
  assert.equal(read.ok, true);
  assert.equal(read.blocks.length, 0);
  assert.match(read.note ?? "", /shell\.log/);
});

test("takeRecent：since 过滤 + 只留最近 limit 条（保持原顺序）", () => {
  const items = [T0, T0 + 1000, T0 + 2000, T0 + 3000];
  assert.deepEqual(
    takeRecent(items, 2, (value) => value),
    [T0 + 2000, T0 + 3000],
  );
  assert.deepEqual(
    takeRecent(items, 10, (value) => value, T0 + 2000),
    [T0 + 2000, T0 + 3000],
  );
});

test("renderShellLog：无记录与有记录两种文案", () => {
  assert.match(renderShellLog(SESSION_ID, [], undefined), /无 \$ 命令记录/);
  const text = renderShellLog(
    SESSION_ID,
    [{ startedAt: T0, text: "===== x · $ echo a\n--- end: exit 0 ---" }],
    "/tmp/shell.log",
  );
  assert.match(text, /最近 1 条/);
  assert.match(text, /\/tmp\/shell\.log/);
  assert.match(text, /echo a/);
});

// ---------------------------------------------------------------------------
// notice 来源
// ---------------------------------------------------------------------------

/** 一条 notice 用户的会话事件（`user/message`）。 */
function noticeEvent(
  id: string,
  kind: string,
  time: number,
  seq: number,
  content = "notice 原文",
): Record<string, unknown> {
  return {
    type: "user/message",
    seq,
    time,
    data: {
      id,
      content: [{ type: "text", text: content }],
      source: { form: "notice", kind, summary: `${kind} 摘要` },
    },
  };
}

test("parseNoticeEvents：抽 notice、按消息 id 去重、跳过非 notice", () => {
  const events = [
    noticeEvent("m1", "tool-jobs", T0, 1),
    // 同 id 的 spliced 副本（后出现，应被去重）
    {
      type: "agent/inbox/spliced",
      seq: 2,
      time: T0 + 1,
      data: {
        inserted: [
          {
            id: "m1",
            content: [{ type: "text", text: "notice 原文" }],
            source: { form: "notice", kind: "tool-jobs" },
          },
        ],
      },
    },
    {
      type: "user/message",
      seq: 3,
      time: T0 + 2,
      data: {
        id: "u1",
        content: [{ type: "text", text: "普通用户消息" }],
        source: { form: "user" },
      },
    },
    {
      type: "agent/inbox/spliced",
      seq: 4,
      time: T0 + 3,
      data: {
        inserted: [
          {
            id: "m2",
            content: [{ type: "text", text: "第二条 notice" }],
            source: { form: "notice", kind: "subagent-settled" },
          },
        ],
      },
    },
  ];
  const entries = parseNoticeEvents(events);
  assert.deepEqual(
    entries.map((entry) => entry.id),
    ["m1", "m2"],
  );
  assert.equal(entries[0]?.kind, "tool-jobs");
  assert.equal(entries[0]?.summary, "tool-jobs 摘要");
  assert.equal(entries[0]?.content, "notice 原文");
  assert.equal(entries[1]?.kind, "subagent-settled");
});

test("renderNoticeLog：无记录与有记录两种文案", () => {
  assert.match(renderNoticeLog(SESSION_ID, []), /无 notice 记录/);
  const text = renderNoticeLog(SESSION_ID, [
    {
      id: "m1",
      kind: "tool-jobs",
      summary: "摘要",
      content: "原文",
      ts: T0,
      seq: 1,
    },
  ]);
  assert.match(text, /最近 1 条 notice 原文/);
  assert.match(text, /kind=tool-jobs/);
  assert.match(text, /摘要: 摘要/);
  assert.match(text, /原文/);
});

// ---------------------------------------------------------------------------
// tui / runtime 来源（进程内缓冲）
// ---------------------------------------------------------------------------

test("CLOG_SOURCES 与 renderLocalNoticeLog：四来源与本地提示文案", () => {
  assert.deepEqual([...CLOG_SOURCES], ["shell", "notice", "tui", "runtime"]);
  const emptyTui = renderLocalNoticeLog(SESSION_ID, "tui", []);
  assert.match(emptyTui, /无 tui 记录/);
  assert.match(emptyTui, /仅当前进程/);
  const emptyRuntime = renderLocalNoticeLog(SESSION_ID, "runtime", []);
  assert.match(emptyRuntime, /无 runtime 记录/);
  assert.match(emptyRuntime, /仅当前进程/);
  const text = renderLocalNoticeLog(SESSION_ID, "tui", [
    { ts: T0, source: "tui", tone: "warn", text: "第一行\n第二行" },
    { ts: T0 + 1000, source: "tui", tone: "info", text: "第二条" },
  ]);
  assert.match(text, /最近 2 条 tui 记录/);
  assert.match(text, /仅当前进程/);
  assert.match(text, /#1 \[.+\] tone=warn/);
  assert.match(text, /第一行\n第二行/);
  assert.match(text, /#2 \[.+\] tone=info/);
  assert.match(text, /第二条/);
});

test("readSessionEventLog：live 走 readEvents，readSession 抛错回落 readSurface，全缺回失败", async () => {
  const liveEvents = [{ type: "user/message", seq: 1, data: {} }];
  const live = await readSessionEventLog({
    sessionId: SESSION_ID,
    sessionStore: {
      get: () => ({
        id: SESSION_ID,
        get events(): never {
          throw new Error("不应读取旧 Session.events");
        },
        readEvents: async () => liveEvents,
      }),
    },
  });
  assert.equal(live.ok, true);
  assert.equal(live.ok && live.events.length, 1);
  assert.equal(live.ok && live.events, liveEvents);

  const surfaceOnly = await readSessionEventLog({
    sessionId: SESSION_ID,
    sessionQuery: {
      listSessions: async () => [],
      readSession: async () => {
        throw new Error("mixed log");
      },
      readSurface: async () => ({
        session: { id: SESSION_ID },
        events: [{ type: "user/message", seq: 2, data: {} }],
      }),
    },
  });
  assert.equal(surfaceOnly.ok, true);

  const missing = await readSessionEventLog({ sessionId: SESSION_ID });
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? "" : missing.error, /sessionQuery/);
});

test("readSessionEventLog：live readEvents 为空/抛错/缺失时回落持久读取面", async () => {
  const persistedEvents = [{ type: "user/message", seq: 5, data: {} }];
  const fromReadSession = await readSessionEventLog({
    sessionId: SESSION_ID,
    sessionStore: {
      get: () => ({ id: SESSION_ID, readEvents: async () => [] }),
    },
    sessionQuery: {
      listSessions: async () => [],
      readSession: async () => ({
        session: { id: SESSION_ID },
        events: persistedEvents,
      }),
    },
  });
  assert.equal(fromReadSession.ok, true);
  assert.equal(fromReadSession.ok && fromReadSession.events[0]?.seq, 5);

  const surfaceEvents = [{ type: "user/message", seq: 7, data: {} }];
  const fromSurface = await readSessionEventLog({
    sessionId: SESSION_ID,
    sessionStore: {
      get: () => ({
        id: SESSION_ID,
        readEvents: async () => {
          throw new Error("live 坏");
        },
      }),
    },
    sessionQuery: {
      listSessions: async () => [],
      readSession: async () => {
        throw new Error("mixed log");
      },
      readSurface: async () => ({
        session: { id: SESSION_ID },
        events: surfaceEvents,
      }),
    },
  });
  assert.equal(fromSurface.ok, true);
  assert.equal(fromSurface.ok && fromSurface.events[0]?.seq, 7);

  const noReadEvents = await readSessionEventLog({
    sessionId: SESSION_ID,
    sessionStore: { get: () => ({ id: SESSION_ID }) },
    sessionQuery: {
      listSessions: async () => [],
      readSession: async () => ({
        session: { id: SESSION_ID },
        events: persistedEvents,
      }),
    },
  });
  assert.equal(noReadEvents.ok, true);
  assert.equal(noReadEvents.ok && noReadEvents.events[0]?.seq, 5);
});

// ---------------------------------------------------------------------------
// 工具执行与登记
// ---------------------------------------------------------------------------

test("executeCLog：来源非法 / 起始时间非法 / 会话不可定位都回明确失败", async () => {
  const badSource = await executeCLog(
    { source: "local" },
    { sessionId: SESSION_ID },
  );
  assert.equal(badSource.ok, false);
  assert.match(badSource.error ?? "", /shell \/ notice \/ tui \/ runtime/);

  const missingSource = await executeCLog({}, { sessionId: SESSION_ID });
  assert.equal(missingSource.ok, false);
  assert.match(missingSource.error ?? "", /来源必填/);

  const badSince = await executeCLog(
    { source: "shell", since: "昨天" },
    { sessionId: SESSION_ID },
  );
  assert.equal(badSince.ok, false);
  assert.match(badSince.error ?? "", /起始时间/);

  const noSession = await executeCLog({ source: "shell" }, undefined);
  assert.equal(noSession.ok, false);
  assert.match(noSession.error ?? "", /会话不可定位/);
});

test("executeCLog：shell 来源按会话目录读取并按 since / limit 截取", async () => {
  const { root, dir } = makeSessionRoot();
  writeFileSync(
    join(dir, "shell.log"),
    [
      shellBlock(T0, "echo old"),
      shellBlock(T0 + 1000, "echo mid"),
      shellBlock(T0 + 2000, "echo new"),
    ].join(""),
    "utf8",
  );
  const receipt = await executeCLog(
    { source: "shell", limit: 1, since: T0 + 500 },
    { sessionId: SESSION_ID },
    { sessionRoots: () => [root] },
  );
  assert.equal(receipt.ok, true);
  assert.equal(receipt.count, 1);
  assert.match(receipt.text, /echo new/);
  assert.doesNotMatch(receipt.text, /echo mid/);
});

test("executeCLog：shell 无记录时文案不重复", async () => {
  const { root } = makeSessionRoot();
  const receipt = await executeCLog(
    { source: "shell" },
    { sessionId: SESSION_ID },
    { sessionRoots: () => [root] },
  );
  assert.equal(receipt.ok, true);
  assert.equal(receipt.count, 0);
  assert.equal(
    receipt.text,
    `会话 ${SESSION_ID}: 无 $ 命令记录（会话目录下没有 shell.log）`,
  );
});

test("executeCLog：notice 来源经 sessionQuery 读取并渲染原文", async () => {
  const service = <T>(name: string): T | undefined => {
    if (name !== "sessionQuery") return undefined;
    return {
      listSessions: async () => [],
      readSession: async () => ({
        session: { id: SESSION_ID },
        events: [
          noticeEvent("m1", "tool-jobs", T0, 1),
          noticeEvent("m2", "subagent-settled", T0 + 1000, 2),
        ],
      }),
    } as unknown as T;
  };
  const receipt = await executeCLog(
    { source: "notice", limit: 5 },
    { sessionId: SESSION_ID },
    { service },
  );
  assert.equal(receipt.ok, true);
  assert.equal(receipt.count, 2);
  assert.match(receipt.text, /kind=tool-jobs/);
  assert.match(receipt.text, /subagent-settled/);
});

test("executeCLog：tui / runtime 读内存缓冲，按来源过滤并按 since / limit 截取", async () => {
  const buffer = new LocalNoticeBuffer();
  buffer.record({ source: "tui", text: "tui-1", tone: "info", ts: T0 });
  buffer.record({ source: "runtime", text: "rt-1", tone: "log", ts: T0 + 500 });
  buffer.record({ source: "tui", text: "tui-2", tone: "warn", ts: T0 + 1000 });
  buffer.record({
    source: "runtime",
    text: "rt-2",
    tone: "error",
    ts: T0 + 1500,
  });
  buffer.record({
    source: "tui",
    text: "tui-3",
    tone: "success",
    ts: T0 + 2000,
  });

  const tui = await executeCLog(
    { source: "tui" },
    { sessionId: SESSION_ID },
    { localNotices: buffer },
  );
  assert.equal(tui.ok, true);
  assert.equal(tui.count, 3);
  assert.match(tui.text, /tui-1/);
  assert.match(tui.text, /tui-3/);
  assert.doesNotMatch(tui.text, /rt-1|rt-2/);

  // 来源过滤先于 limit：runtime 记录不占 tui 的条数
  const tuiLatest = await executeCLog(
    { source: "tui", limit: 1 },
    { sessionId: SESSION_ID },
    { localNotices: buffer },
  );
  assert.equal(tuiLatest.ok, true);
  assert.equal(tuiLatest.count, 1);
  assert.match(tuiLatest.text, /tui-3/);
  assert.doesNotMatch(tuiLatest.text, /tui-2/);

  // since / limit 同时生效
  const runtime = await executeCLog(
    { source: "runtime", since: T0 + 600, limit: 1 },
    { sessionId: SESSION_ID },
    { localNotices: buffer },
  );
  assert.equal(runtime.ok, true);
  assert.equal(runtime.count, 1);
  assert.match(runtime.text, /rt-2/);
  assert.match(runtime.text, /tone=error/);
  assert.doesNotMatch(runtime.text, /rt-1/);
  assert.doesNotMatch(runtime.text, /tui-1|tui-2|tui-3/);

  const tuiSince = await executeCLog(
    { source: "tui", since: T0 + 900, limit: 2 },
    { sessionId: SESSION_ID },
    { localNotices: buffer },
  );
  assert.equal(tuiSince.ok, true);
  assert.equal(tuiSince.count, 2);
  assert.match(tuiSince.text, /tui-2/);
  assert.match(tuiSince.text, /tui-3/);
  assert.doesNotMatch(tuiSince.text, /tui-1/);
});

test("executeCLog：tui / runtime 空结果注明“仅当前进程”，缺缓冲回明确失败", async () => {
  const empty = await executeCLog(
    { source: "tui" },
    { sessionId: SESSION_ID },
    { localNotices: new LocalNoticeBuffer() },
  );
  assert.equal(empty.ok, true);
  assert.equal(empty.count, 0);
  assert.match(empty.text, /无 tui 记录/);
  assert.match(empty.text, /仅当前进程/);

  // 只有 runtime 记录时查 tui 也是空，仍注明“仅当前进程”
  const buffer = new LocalNoticeBuffer();
  buffer.record({ source: "runtime", text: "rt-only", tone: "log", ts: T0 });
  const filtered = await executeCLog(
    { source: "tui" },
    { sessionId: SESSION_ID },
    { localNotices: buffer },
  );
  assert.equal(filtered.ok, true);
  assert.equal(filtered.count, 0);
  assert.match(filtered.text, /仅当前进程/);

  const missing = await executeCLog(
    { source: "runtime" },
    { sessionId: SESSION_ID },
    {},
  );
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? "", /本地提示缓冲不可用/);
  assert.match(missing.text, /本地提示缓冲不可用/);
});

test("buildCLogRegistration：工具名、来源与参数 schema 就位", () => {
  const registration = buildCLogRegistration() as {
    name: string;
    source: string;
    shortDescription: string;
    description: string;
    parameters: Record<string, unknown>;
  };
  assert.equal(registration.name, CLOG_TOOL_NAME);
  assert.equal(registration.source, "TUI");
  assert.match(registration.shortDescription, /shell/);
  assert.match(registration.shortDescription, /tui/);
  assert.match(registration.shortDescription, /runtime/);
  assert.match(registration.description, /仅当前进程/);
  assert.match(registration.description, /runtime/);
  const properties = registration.parameters["properties"] as Record<
    string,
    { enum?: readonly string[] }
  >;
  assert.deepEqual(properties["source"]?.enum, [
    "shell",
    "notice",
    "tui",
    "runtime",
  ]);
  assert.deepEqual(registration.parameters["required"], ["source"]);
  assert.equal(CLOG_PARAMETERS === registration.parameters, true);
});

test("registerCLogTool：缺 cTool 只告警一次且返回可调用的注销函数", () => {
  const warned: string[] = [];
  const dispose = registerCLogTool({
    ctx: { get: () => undefined },
    warn: (key, message) => warned.push(`${key}:${message}`),
  });
  assert.equal(warned.length, 1);
  assert.match(warned[0] ?? "", /no-c-tool/);
  dispose();
  dispose(); // 幂等
});

test("registerCLogTool：经 cTool 登记，注销时释放句柄", async () => {
  let captured: {
    name?: string;
    execute?: (input: unknown, context?: unknown) => Promise<unknown>;
  } = {};
  let disposed = 0;
  const ctx = {
    get: (name: string): unknown =>
      name === "cTool"
        ? {
            register: (registration: unknown) => {
              captured = registration as typeof captured;
              return { dispose: () => (disposed += 1) };
            },
          }
        : undefined,
  };
  const { root, dir } = makeSessionRoot();
  writeFileSync(join(dir, "shell.log"), shellBlock(T0, "echo hi"), "utf8");
  const dispose = registerCLogTool({
    ctx,
    sessionId: SESSION_ID,
    warn: () => {},
    service: () => undefined,
    sessionRoots: () => [root],
  });
  assert.equal(captured.name, CLOG_TOOL_NAME);
  const receipt = (await captured.execute?.(
    { source: "shell" },
    { sessionId: SESSION_ID },
  )) as { ok: boolean; count: number };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.count, 1);
  dispose();
  assert.equal(disposed, 1);
});

test("registerCLogTool：localNotices 透传给 c_log 执行", async () => {
  let captured: {
    execute?: (input: unknown, context?: unknown) => Promise<unknown>;
  } = {};
  const ctx = {
    get: (name: string): unknown =>
      name === "cTool"
        ? {
            register: (registration: unknown) => {
              captured = registration as typeof captured;
              return { dispose: () => {} };
            },
          }
        : undefined,
  };
  const buffer = new LocalNoticeBuffer();
  buffer.record({ source: "runtime", text: "stderr 行", tone: "warn", ts: T0 });
  const dispose = registerCLogTool({
    ctx,
    sessionId: SESSION_ID,
    warn: () => {},
    localNotices: buffer,
  });
  const receipt = (await captured.execute?.(
    { source: "runtime" },
    { sessionId: SESSION_ID },
  )) as { ok: boolean; count: number; text: string };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.count, 1);
  assert.match(receipt.text, /stderr 行/);
  dispose();
});
