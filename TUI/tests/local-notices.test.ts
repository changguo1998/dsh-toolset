// TUI/tests/local-notices.test.ts — TUI 本地提示内存缓冲（local-notices）
//
// 覆盖：记录归一化（ts / tone 缺省与显式值、多行正文）、条数上限与 UTF-8 总字节上限淘汰最旧、
// 单条超字节上限保留最新、按 since / limit 取最近记录与时间过滤、清空与容量读数；
// App 接线（#notice / #noticeLines 记 tui，stderr 桥接行记 runtime 且不重复记 tui，缺省不记录）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../src/app/index.ts";
import {
  LOCAL_NOTICE_MAX_BYTES,
  LOCAL_NOTICE_MAX_ENTRIES,
  LOCAL_NOTICE_SOURCES,
  LocalNoticeBuffer,
  type LocalNoticeRecord,
} from "../src/app/adapter/local-notices.ts";
import { SMALL_TERMINAL_NOTICE } from "../src/app/runtime/lifecycle.ts";
import {
  createFakeAgent,
  sectionsText,
  type FakeAgent,
} from "./helpers/appHarness.ts";
import {
  createFakeRenderer,
  type FakeRenderer,
} from "./helpers/fakeRenderer.ts";

/** 记录正文列表（按记录先后）。 */
function texts(records: readonly LocalNoticeRecord[]): string[] {
  return records.map((record) => record.text);
}

/** 依次写入若干条 tui 提示（ts 从 startTs 起每条 +1）。 */
function seed(buffer: LocalNoticeBuffer, count: number, startTs = 1000): void {
  for (let i = 0; i < count; i += 1) {
    buffer.record({ source: "tui", text: `n${i + 1}`, ts: startTs + i });
  }
}

test("来源常量与缺省上限：tui / runtime，500 条 / 256 KiB", () => {
  assert.deepEqual([...LOCAL_NOTICE_SOURCES], ["tui", "runtime"]);
  assert.equal(LOCAL_NOTICE_MAX_ENTRIES, 500);
  assert.equal(LOCAL_NOTICE_MAX_BYTES, 256 * 1024);
});

test("record 归一化：缺省 ts / tone 按来源，显式值原样保留", () => {
  let now = 1000;
  const buffer = new LocalNoticeBuffer({ now: () => now });
  const tui = buffer.record({ source: "tui", text: "操作完成" });
  assert.deepEqual(tui, {
    ts: 1000,
    source: "tui",
    tone: "info",
    text: "操作完成",
  });
  const runtime = buffer.record({
    source: "runtime",
    text: "stderr 行",
    tone: "warn",
    ts: 2500,
  });
  assert.deepEqual(runtime, {
    ts: 2500,
    source: "runtime",
    tone: "warn",
    text: "stderr 行",
  });
  now = 3000;
  const runtimeDefault = buffer.record({
    source: "runtime",
    text: "默认 tone",
  });
  assert.deepEqual(runtimeDefault, {
    ts: 3000,
    source: "runtime",
    tone: "log",
    text: "默认 tone",
  });
  // 多行正文原样保留；非法 ts 回落时钟
  const multi = buffer.record({
    source: "tui",
    text: "第一行\n第二行",
    tone: "success",
    ts: Number.NaN,
  });
  assert.equal(multi.ts, 3000);
  assert.equal(multi.text, "第一行\n第二行");
  assert.equal(multi.tone, "success");
  // ts=0 是合法时刻，不被当成缺省
  const epoch = buffer.record({ source: "tui", text: "零时刻", ts: 0 });
  assert.equal(epoch.ts, 0);
});

test("条数上限：超出淘汰最旧记录，size 随之收缩", () => {
  const buffer = new LocalNoticeBuffer({ maxEntries: 3 });
  seed(buffer, 5);
  assert.equal(buffer.size, 3);
  assert.deepEqual(texts(buffer.read()), ["n3", "n4", "n5"]);
  // 缺省上限 500 条
  const defaults = new LocalNoticeBuffer();
  seed(defaults, 501);
  assert.equal(defaults.size, LOCAL_NOTICE_MAX_ENTRIES);
  assert.equal(defaults.read()[0]?.text, "n2");
  assert.equal(defaults.read().at(-1)?.text, "n501");
});

test("总字节上限：按 UTF-8 字节淘汰最旧，直到不超限", () => {
  const buffer = new LocalNoticeBuffer({ maxBytes: 10 });
  buffer.record({ source: "tui", text: "aaaa", ts: 1 });
  buffer.record({ source: "tui", text: "bbbb", ts: 2 });
  assert.equal(buffer.bytes, 8);
  buffer.record({ source: "tui", text: "ccccc", ts: 3 });
  assert.equal(buffer.bytes, 9);
  assert.deepEqual(texts(buffer.read()), ["bbbb", "ccccc"]);
  // 中文按 UTF-8 字节计：每个字 3 字节
  const cjk = new LocalNoticeBuffer({ maxBytes: 8 });
  cjk.record({ source: "tui", text: "提示", ts: 1 }); // 6 字节
  assert.equal(cjk.bytes, 6);
  cjk.record({ source: "tui", text: "日志", ts: 2 }); // 6 字节 → 12 超限，淘汰“提示”
  assert.equal(cjk.bytes, 6);
  assert.deepEqual(texts(cjk.read()), ["日志"]);
});

test("单条正文超过字节上限：保留最新一条并淘汰其余", () => {
  const buffer = new LocalNoticeBuffer({ maxBytes: 4 });
  buffer.record({ source: "tui", text: "12345", ts: 1 });
  assert.equal(buffer.size, 1);
  assert.equal(buffer.bytes, 5);
  assert.deepEqual(texts(buffer.read()), ["12345"]);
  buffer.record({ source: "tui", text: "ab", ts: 2 });
  assert.equal(buffer.size, 1);
  assert.equal(buffer.bytes, 2);
  assert.deepEqual(texts(buffer.read()), ["ab"]);
});

test("read：按 since 过滤时间下限，按 limit 取最近 N 条", () => {
  const buffer = new LocalNoticeBuffer({ maxEntries: 20 });
  for (let i = 1; i <= 5; i += 1) {
    buffer.record({ source: "tui", text: `t${i}`, ts: i * 100 });
  }
  assert.deepEqual(texts(buffer.read()), ["t1", "t2", "t3", "t4", "t5"]);
  assert.deepEqual(texts(buffer.read({ limit: 2 })), ["t4", "t5"]);
  assert.deepEqual(texts(buffer.read({ limit: 10 })), [
    "t1",
    "t2",
    "t3",
    "t4",
    "t5",
  ]);
  assert.deepEqual(texts(buffer.read({ since: 300 })), ["t3", "t4", "t5"]);
  assert.deepEqual(texts(buffer.read({ since: 300, limit: 2 })), ["t4", "t5"]);
  assert.deepEqual(texts(buffer.read({ since: 301 })), ["t4", "t5"]);
  assert.deepEqual(texts(buffer.read({ since: 600 })), []);
  // 非正 / 非法 limit 回空；非有限 since 视为未给
  assert.deepEqual(texts(buffer.read({ limit: 0 })), []);
  assert.deepEqual(texts(buffer.read({ limit: -1 })), []);
  assert.deepEqual(texts(buffer.read({ limit: Number.NaN })), []);
  assert.deepEqual(texts(buffer.read({ since: Number.NaN })), [
    "t1",
    "t2",
    "t3",
    "t4",
    "t5",
  ]);
});

test("read 返回新数组：外部改写不影响缓冲内容", () => {
  const buffer = new LocalNoticeBuffer();
  buffer.record({ source: "tui", text: "a", ts: 1 });
  const copy = buffer.read() as LocalNoticeRecord[];
  copy.push({ ts: 2, source: "tui", tone: "info", text: "b" });
  assert.equal(copy.length, 2);
  assert.equal(buffer.size, 1);
  assert.deepEqual(texts(buffer.read()), ["a"]);
});

test("size / bytes 读数与 clear 清空", () => {
  const buffer = new LocalNoticeBuffer();
  buffer.record({ source: "tui", text: "提示", ts: 1 });
  buffer.record({ source: "runtime", text: "err", ts: 2 });
  assert.equal(buffer.size, 2);
  assert.equal(buffer.bytes, 6 + 3);
  buffer.clear();
  assert.equal(buffer.size, 0);
  assert.equal(buffer.bytes, 0);
  assert.deepEqual(buffer.read(), []);
  // 清空后可继续写入
  buffer.record({ source: "tui", text: "再来", ts: 3 });
  assert.equal(buffer.size, 1);
  assert.equal(buffer.bytes, 6);
});

// ---------------------------------------------------------------------------
// App 接线：tui / runtime 记录归属
// ---------------------------------------------------------------------------

/** 起一个最小 App（不连宿主；只验证本地提示缓冲接线）。 */
function startApp(
  options: {
    localNotices?: LocalNoticeBuffer;
    size?: { cols: number; rows: number };
  } = {},
): { app: App; renderer: FakeRenderer; agent: FakeAgent } {
  const renderer = createFakeRenderer(options.size ?? { cols: 80, rows: 24 });
  const agent = createFakeAgent("session-local-notices");
  const app = new App({
    renderer,
    agent,
    sessionId: "session-local-notices",
    tickerIntervalMs: 60_000,
    warn: () => {},
    ...(options.localNotices === undefined
      ? {}
      : { localNotices: options.localNotices }),
  });
  app.start();
  return { app, renderer, agent };
}

/** 逐字敲入一行并回车（经 renderer 按键回调，与真机同路）。 */
function submitLine(renderer: FakeRenderer, line: string): void {
  for (const ch of line) {
    renderer.emitKey({ name: ch, ctrl: false, meta: false, shift: false });
  }
  renderer.emitKey({ name: "enter", ctrl: false, meta: false, shift: false });
}

test("App 接线：#notice 提示记入 tui（终端过小告警）", () => {
  const buffer = new LocalNoticeBuffer();
  const { app } = startApp({
    localNotices: buffer,
    size: { cols: 10, rows: 5 },
  });
  try {
    const records = buffer.read();
    assert.equal(records.length, 1);
    const record = records[0];
    assert.ok(record !== undefined);
    assert.equal(record.source, "tui");
    assert.equal(record.tone, "warn");
    assert.equal(record.text, SMALL_TERMINAL_NOTICE);
    assert.ok(Number.isFinite(record.ts));
  } finally {
    app.dispose({ exit: false });
  }
});

test("App 接线：/help 多行提示记入 tui（一条记录、含换行）", async () => {
  const buffer = new LocalNoticeBuffer();
  const { app, renderer } = startApp({ localNotices: buffer });
  try {
    submitLine(renderer, "/help");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const help = buffer.read().find((record) => record.text.includes("按键："));
    assert.ok(help !== undefined, "应有 /help 提示记录");
    assert.equal(help.source, "tui");
    assert.equal(help.tone, "info");
    assert.ok(help.text.includes("\n"), "多行提示按一条记录保存");
    assert.ok(help.text.includes("/help"));
  } finally {
    app.dispose({ exit: false });
  }
});

test("App 接线：stderr 桥接行记入 runtime 且不重复记 tui", () => {
  const buffer = new LocalNoticeBuffer();
  const { app } = startApp({ localNotices: buffer });
  try {
    assert.equal(buffer.read().length, 0, "启动无提示时缓冲为空");
    const line = "external runtime warn: 磁盘空间不足";
    process.stderr.write(`${line}\n`);
    const records = buffer.read();
    assert.equal(records.length, 1, "一条外部日志只记一条");
    const record = records[0];
    assert.ok(record !== undefined);
    assert.equal(record.source, "runtime");
    assert.equal(record.tone, "warn");
    assert.equal(record.text, line);
    assert.equal(
      records.filter((item) => item.source === "tui").length,
      0,
      "不得重复记入 tui",
    );
    // 展示路径不变：外部日志行仍进回合区
    assert.ok(sectionsText(app.sections).includes(line));
  } finally {
    app.dispose({ exit: false });
  }
});

test("App 接线：未传 localNotices 时不记录、不抛错", async () => {
  const { app, renderer } = startApp();
  try {
    submitLine(renderer, "/help");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const line = "runtime line without buffer";
    process.stderr.write(`${line}\n`);
    assert.ok(sectionsText(app.sections).includes("按键："));
    assert.ok(sectionsText(app.sections).includes(line));
  } finally {
    app.dispose({ exit: false });
  }
});
