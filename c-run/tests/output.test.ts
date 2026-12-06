/**
 * 输出截断与溢写用例(PLAN 第 2 节第 4 条、第 7 节第 3 项)。
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { SpillStore, StreamCollector } from "../src/output.ts";
import { makeTempDir, makeWarnLog, removeTempDir } from "./helpers.ts";

test("尾窗只保留上限内的尾部", () => {
  const collector = new StreamCollector({ maxChars: 10 });
  collector.push(Buffer.from("0123456789"));
  collector.push(Buffer.from("abcdef"));
  const snapshot = collector.snapshot();
  assert.equal(snapshot.text, "6789abcdef");
  assert.equal(snapshot.truncated, true);
});

test("未超上限不置截断", () => {
  const collector = new StreamCollector({ maxChars: 10 });
  collector.push(Buffer.from("short"));
  const snapshot = collector.snapshot();
  assert.equal(snapshot.text, "short");
  assert.equal(snapshot.truncated, false);
});

test("单块超上限按字符切尾", () => {
  const collector = new StreamCollector({ maxChars: 5 });
  collector.push(Buffer.from("0123456789"));
  assert.equal(collector.snapshot().text, "56789");
});

test("含非 UTF-8 字节不抛错, 按可解码前缀保留", () => {
  const collector = new StreamCollector({ maxChars: 100 });
  collector.push(Buffer.from([0x61, 0xff, 0x62]));
  const snapshot = collector.snapshot();
  assert.ok(snapshot.text.startsWith("a"));
  assert.ok(snapshot.text.includes("b"));
});

test("大输出内存窗口不随总量增长", () => {
  const collector = new StreamCollector({ maxChars: 8 });
  for (let index = 0; index < 1000; index += 1) {
    collector.push(Buffer.from(`${index},`));
  }
  const snapshot = collector.snapshot();
  assert.equal(snapshot.truncated, true);
  assert.ok(snapshot.text.length <= 8);
  assert.ok(snapshot.text.endsWith(","));
});

test("溢写文件写全量, 快照仍是尾部窗口", async () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, "stdout.log");
    const collector = new StreamCollector({ maxChars: 4, spillPath: file });
    collector.push(Buffer.from("0123456789"));
    await collector.close();
    assert.equal(readFileSync(file, "utf8"), "0123456789");
    assert.equal(collector.snapshot().text, "6789");
  } finally {
    removeTempDir(dir);
  }
});

test("溢写目录权限 0700, 日志权限 0600", async () => {
  const base = makeTempDir();
  const warns = makeWarnLog();
  const store = new SpillStore({ keep: 5, warnOnce: warns.warnOnce });
  try {
    const session = store.create(join(base, "c-run", "tmp"));
    assert.ok(session !== undefined);
    assert.equal(statSync(session.dir).mode & 0o777, 0o700);
    const collector = new StreamCollector({
      maxChars: 100,
      spillPath: session.fileFor("stdout"),
    });
    collector.push(Buffer.from("hi"));
    await collector.close();
    assert.equal(statSync(session.fileFor("stdout")).mode & 0o777, 0o600);
    store.clearAll();
  } finally {
    removeTempDir(base);
  }
});

test("超过保留个数删最旧", () => {
  const base = makeTempDir();
  const store = new SpillStore({ keep: 2, warnOnce: makeWarnLog().warnOnce });
  try {
    const first = store.create(base);
    const second = store.create(base);
    const third = store.create(base);
    assert.ok(
      first !== undefined && second !== undefined && third !== undefined,
    );
    assert.equal(existsSync(first.dir), false);
    assert.equal(existsSync(second.dir), true);
    assert.equal(existsSync(third.dir), true);
    store.clearAll();
    assert.equal(existsSync(third.dir), false);
  } finally {
    removeTempDir(base);
  }
});

test("discard 只删本次目录", () => {
  const base = makeTempDir();
  const store = new SpillStore({ keep: 5, warnOnce: makeWarnLog().warnOnce });
  try {
    const session = store.create(base);
    assert.ok(session !== undefined);
    store.discard(session);
    assert.equal(existsSync(session.dir), false);
    assert.deepEqual(store.dirs(), []);
  } finally {
    removeTempDir(base);
  }
});

test("基目录不可写时降级系统临时目录并告警一次", () => {
  const base = makeTempDir();
  const warns = makeWarnLog();
  const store = new SpillStore({ keep: 5, warnOnce: warns.warnOnce });
  try {
    // 让「基目录」落在一个普通文件之下, mkdir 必然失败
    const blocker = join(base, "blocker");
    writeFileSync(blocker, "x");
    const session = store.create(join(blocker, "c-run", "tmp"));
    assert.ok(session !== undefined);
    assert.ok(warns.lines.some((line) => line.includes("系统临时目录")));
    assert.equal(
      store.create(join(blocker, "c-run", "tmp")) !== undefined,
      true,
    );
    // 告警去重: 第二次降级不重复告警
    assert.equal(
      warns.lines.filter((line) => line.includes("系统临时目录")).length,
      1,
    );
    store.clearAll();
  } finally {
    removeTempDir(base);
  }
});

test("基目录为 undefined 时静默用系统临时目录", () => {
  const warns = makeWarnLog();
  const store = new SpillStore({ keep: 5, warnOnce: warns.warnOnce });
  const session = store.create(undefined);
  assert.ok(session !== undefined);
  assert.equal(existsSync(session.dir), true);
  assert.equal(warns.lines.length, 0);
  store.clearAll();
  assert.equal(existsSync(session.dir), false);
});
