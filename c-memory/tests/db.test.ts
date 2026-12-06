/**
 * 库打开与指纹用例（`c-memory/src/db.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 2 节第 3 条、第 5 节第 3、4 条与 `TASKS.md` 第 3 项）：
 * - 新库建文件 0600、建 `entries` 表、写 `application_id` 与 `user_version`；
 * - 三条 PRAGMA 生效（WAL / busy_timeout=5000）；
 * - 重开幂等且数据不丢；`create: false` 且文件不存在返回 `undefined`；
 * - 指纹不符、版本不符、非空非本包库一律拒绝打开且不重置；
 * - 忙等重试：非忙异常原样抛出，忙异常重试 2 次后抛明示例外。
 *
 * 边界：全部在临时目录里建真实库文件，结束后删除；不起宿主进程。
 */

import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  APPLICATION_IDS,
  BUSY_RETRIES,
  SCHEMA_VERSION,
  closeQuietly,
  openDatabase,
  withBusyRetry,
} from "../src/db.ts";

/** 临时目录里跑一段，结束后删。 */
async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "c-memory-db-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 读整数 PRAGMA。 */
function pragmaInt(db: DatabaseSync, name: string): number {
  const row = db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>;
  return Number(row[name]);
}

/** 读文本 PRAGMA。 */
function pragmaText(db: DatabaseSync, name: string): string {
  const row = db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>;
  return String(row[name]);
}

test("新库：建文件 0600、建表、写指纹与版本", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "nested", "global.db");
    const db = await openDatabase(path, { level: "G", create: true });
    assert.ok(db !== undefined);
    try {
      const mode = (await stat(path)).mode & 0o777;
      assert.equal(mode, 0o600, "库文件权限应为 0600");
      assert.equal(pragmaInt(db, "application_id"), APPLICATION_IDS.G);
      assert.equal(pragmaInt(db, "user_version"), SCHEMA_VERSION);
      assert.equal(pragmaText(db, "journal_mode"), "wal");
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        )
        .all() as Array<{ name: string }>;
      assert.deepEqual(
        tables.map((row) => row.name),
        ["entries"],
      );
      const columns = db.prepare("PRAGMA table_info(entries)").all() as Array<{
        name: string;
      }>;
      assert.deepEqual(
        columns.map((column) => column.name),
        ["category", "key", "text", "updated_at", "tags"],
      );
    } finally {
      closeQuietly(db);
    }
  });
});

test("busy_timeout 归一到 5000", async () => {
  await withTempDir(async (dir) => {
    const db = await openDatabase(join(dir, "p.db"), {
      level: "P",
      create: true,
    });
    assert.ok(db !== undefined);
    try {
      // SQLite 的 `PRAGMA busy_timeout` 结果列名是 `timeout`
      const row = db.prepare("PRAGMA busy_timeout").get() as Record<
        string,
        unknown
      >;
      assert.equal(Number(row["timeout"]), 5000);
    } finally {
      closeQuietly(db);
    }
  });
});

test("重开幂等：数据不丢、指纹与版本不变", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "session.db");
    const first = await openDatabase(path, { level: "S", create: true });
    assert.ok(first !== undefined);
    first
      .prepare(
        "INSERT INTO entries (category, key, text, updated_at, tags) VALUES (?, ?, ?, ?, ?)",
      )
      .run("cat", "k", "body", 1, null);
    closeQuietly(first);

    const second = await openDatabase(path, { level: "S", create: true });
    assert.ok(second !== undefined);
    try {
      assert.equal(pragmaInt(second, "application_id"), APPLICATION_IDS.S);
      assert.equal(pragmaInt(second, "user_version"), SCHEMA_VERSION);
      const rows = second
        .prepare("SELECT text FROM entries WHERE category = ? AND key = ?")
        .all("cat", "k") as Array<{ text: string }>;
      assert.deepEqual(
        rows.map((row) => row.text),
        ["body"],
      );
    } finally {
      closeQuietly(second);
    }
  });
});

test("create: false 且文件不存在时返回 undefined（读不留新文件）", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "absent.db");
    const db = await openDatabase(path, { level: "G", create: false });
    assert.equal(db, undefined);
    assert.equal(existsSync(path), false);
  });
});

test("指纹不符：拿 G 库当 P 库打开被拒", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "global.db");
    const seed = await openDatabase(path, { level: "G", create: true });
    assert.ok(seed !== undefined);
    closeQuietly(seed);
    await assert.rejects(
      openDatabase(path, { level: "P", create: true }),
      /指纹 .* 与 P 级/,
    );
  });
});

test("版本不符：拒绝打开，不改写版本", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "global.db");
    const db = await openDatabase(path, { level: "G", create: true });
    assert.ok(db !== undefined);
    db.exec("PRAGMA user_version = 99");
    closeQuietly(db);
    await assert.rejects(
      openDatabase(path, { level: "G", create: false }),
      /版本 99 与当前/,
    );
    const probe = new DatabaseSync(path);
    try {
      assert.equal(pragmaInt(probe, "user_version"), 99);
    } finally {
      closeQuietly(probe);
    }
  });
});

test("非空非本包库：拒绝打开且不重置", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "foreign.db");
    const foreign = new DatabaseSync(path);
    foreign.exec("CREATE TABLE other (x INTEGER)");
    closeQuietly(foreign);
    await assert.rejects(
      openDatabase(path, { level: "G", create: true }),
      /非空且非本包库/,
    );
    const probe = new DatabaseSync(path);
    try {
      const tables = probe
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      assert.deepEqual(
        tables.map((row) => row.name),
        ["other"],
      );
      assert.equal(pragmaInt(probe, "application_id"), 0);
    } finally {
      closeQuietly(probe);
    }
  });
});

test("create: false 打开已有本包库（读路径）", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "global.db");
    const seed = await openDatabase(path, { level: "G", create: true });
    assert.ok(seed !== undefined);
    closeQuietly(seed);
    const db = await openDatabase(path, { level: "G", create: false });
    assert.ok(db !== undefined);
    closeQuietly(db);
  });
});

test("忙等重试：非忙异常原样抛出", async () => {
  await assert.rejects(
    withBusyRetry("测试操作", () => {
      throw new Error("磁盘只读");
    }),
    /磁盘只读/,
  );
});

test("忙等重试：忙异常重试后抛明示例外", async () => {
  let attempts = 0;
  await assert.rejects(
    withBusyRetry("测试操作", () => {
      attempts += 1;
      throw new Error("SQLITE_BUSY: database is locked");
    }),
    /测试操作 重试 2 次后仍被占用/,
  );
  assert.equal(attempts, BUSY_RETRIES + 1);
});

test("忙等重试：首次失败后成功即返回", async () => {
  let attempts = 0;
  const value = await withBusyRetry("测试操作", () => {
    attempts += 1;
    if (attempts === 1) throw new Error("database table is locked");
    return "ok";
  });
  assert.equal(value, "ok");
  assert.equal(attempts, 2);
});
