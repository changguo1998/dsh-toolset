/**
 * c-memory 的 SQLite 打开面：一库一指纹、三条 PRAGMA、建表与忙等重试。
 *
 * 职责：用内置 `node:sqlite` 打开某个等级库（G / P / S），做指纹（`application_id`）与
 * 版本（`user_version`）守卫，设 `journal_mode=WAL` 与 `busy_timeout=5000`，把库文件权限
 * 归一到 0600；对 `SQLITE_BUSY` / `SQLITE_LOCKED` 做有限次重试。
 *
 * 边界：不认识路径（`c-memory/src/layout.ts`）、不做条目读写（`c-memory/src/store.ts`）；
 * 不引入第三方原生包（内置 `node:sqlite`，见 `c-memory/PLAN.md` 第 2 节第 10 条）。
 * 失败语义：指纹或版本不符一律拒绝打开，不重置、不清空（PLAN 第 5 节第 4 条）。
 */

import { chmod, mkdir, open } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { MemoryLevel } from "./types.ts";

/** 当前 schema 版本；不兼容变更时 +1，版本不符拒绝打开。 */
export const SCHEMA_VERSION = 1;

/**
 * 各等级库的 SQLite application id（一库一指纹）。
 * 取值是四个 ASCII 字符的大端数值：`CMMG` / `CMMP` / `CMMS`，拿错等级即拒绝打开。
 */
export const APPLICATION_IDS: Readonly<Record<MemoryLevel, number>> =
  Object.freeze({
    G: 0x434d4d47,
    P: 0x434d4d50,
    S: 0x434d4d53,
  });

/** 建表语句：三级共用一张 `entries`，按（分类, 键）唯一。 */
const ENTRIES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS entries (
    category   TEXT NOT NULL,
    key        TEXT NOT NULL,
    text       TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    tags       TEXT,
    PRIMARY KEY (category, key)
  ) STRICT
`;

/** 忙等重试次数上限（首次之外再试 2 次）。 */
export const BUSY_RETRIES = 2;

/** 打开选项。 */
export interface OpenDatabaseOptions {
  /** 等级（决定指纹）。 */
  readonly level: MemoryLevel;
  /** 是否允许建库（写路径 true，读 / 删路径 false：读不该在磁盘上留新文件）。 */
  readonly create: boolean;
  /**
   * 建目录入口：传了就走它（`cPath.ensureDir`，0700 幂等），不传才在本包 `mkdir`。
   * 落地「库路径定位与建目录经 cPath」（`PACKAGES.md` 第 2 节）。
   */
  readonly ensureDir?: ((dir: string) => Promise<unknown>) | undefined;
}

/** 仅创建缺失的库文件，权限 0600；已存在则保留内容。 */
async function createDatabaseFile(path: string): Promise<void> {
  try {
    const handle = await open(path, "wx", 0o600);
    await handle.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

/** 库里的用户表名（排除 sqlite 内部表）。 */
function listUserTables(db: DatabaseSync): string[] {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    )
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

/** 读整数型 PRAGMA（不支持参数绑定，故 SQL 用常量）。 */
function readPragmaInt(db: DatabaseSync, name: string): number {
  const row = db.prepare(`PRAGMA ${name}`).get() as
    Record<string, unknown> | undefined;
  const value = row?.[name];
  return typeof value === "number" ? value : 0;
}

/** 空库初始化：写指纹、版本与表。 */
function initialize(db: DatabaseSync, level: MemoryLevel): void {
  db.exec(`PRAGMA application_id = ${APPLICATION_IDS[level]}`);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  db.exec(ENTRIES_TABLE_SQL);
}

/**
 * 打开某个等级的库。
 *
 * @param path 库文件绝对路径。
 * @param options 等级与是否允许建库。
 * @returns 已打开的连接；`create: false` 且文件不存在时返回 `undefined`。
 */
export async function openDatabase(
  path: string,
  options: OpenDatabaseOptions,
): Promise<DatabaseSync | undefined> {
  const { level, create } = options;
  if (!create && !existsSync(path)) return undefined;
  if (create) {
    const dir = dirname(path);
    if (options.ensureDir === undefined) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
    } else {
      await options.ensureDir(dir);
    }
    await createDatabaseFile(path);
    await chmod(path, 0o600);
  }
  const db = new DatabaseSync(path);
  try {
    const expected = APPLICATION_IDS[level];
    const appId = readPragmaInt(db, "application_id");
    const version = readPragmaInt(db, "user_version");
    if (appId === 0) {
      if (!create) {
        throw new Error(
          `c-memory: 库「${path}」没有本包指纹，拒绝按 ${level} 级读取（处置交用户，不自动重建）`,
        );
      }
      if (listUserTables(db).length > 0) {
        throw new Error(
          `c-memory: 库「${path}」非空且非本包库，拒绝按 ${level} 级打开（处置交用户，不自动重建）`,
        );
      }
      initialize(db, level);
    } else if (appId !== expected) {
      throw new Error(
        `c-memory: 库「${path}」指纹 ${appId} 与 ${level} 级（${expected}）不符，拒绝打开`,
      );
    } else if (version !== SCHEMA_VERSION) {
      throw new Error(
        `c-memory: 库「${path}」版本 ${version} 与当前 ${SCHEMA_VERSION} 不符，拒绝打开（无可用迁移）`,
      );
    }
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA busy_timeout = 5000");
    if (create) db.exec(ENTRIES_TABLE_SQL);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** 是否 SQLite 忙 / 锁冲突（可重试）。 */
function isBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  if (code === 5 || code === 6) return true;
  const text = error instanceof Error ? error.message : String(error);
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(
    text,
  );
}

/** 退避等待（毫秒）。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 忙等重试：`SQLITE_BUSY` / `SQLITE_LOCKED` 按 10ms、20ms 退避重试 2 次后抛明示例外；
 * 其它异常原样抛出（不掩盖真实原因）。
 */
export async function withBusyRetry<T>(
  operation: string,
  run: () => T,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= BUSY_RETRIES; attempt += 1) {
    try {
      return run();
    } catch (error) {
      if (!isBusy(error)) throw error;
      lastError = error;
      if (attempt < BUSY_RETRIES) await sleep(10 * (attempt + 1));
    }
  }
  const reason =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `c-memory: ${operation} 重试 ${BUSY_RETRIES} 次后仍被占用（${reason}）`,
  );
}

/** 关闭连接；失败只吞掉（释放路径不应影响其它清理）。 */
export function closeQuietly(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    /* 已关闭或连接已失效 */
  }
}
