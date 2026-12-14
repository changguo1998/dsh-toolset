/**
 * c-memory 的三级库集合：惰性打开、句柄缓存、读写删与跨级检索。
 *
 * 职责：按等级（G / P / S）定位库文件（`c-memory/src/layout.ts`），经
 * `c-memory/src/db.ts` 的打开面缓存连接，提供 `read` / `search` / `write` / `delete`；
 * 检索用 `LIKE` 过滤，得分在进程内按「键 3 / 分类 2 / 正文 1 与出现次数之和」计算。
 *
 * 边界：不做注入（`c-memory/src/context.ts`）、不做工具与命令（tools / command）、
 * 不持有保持位（`c-memory/src/retain.ts`）。读与删只打开已存在的库，不在磁盘上留新文件；
 * 写路径建目录与建库。并发冲突按 `busy_timeout` 与有限重试处理（PLAN 第 5 节第 3 条）。
 */

import type { DatabaseSync } from "node:sqlite";
import { closeQuietly, openDatabase, withBusyRetry } from "./db.ts";
import {
  globalDbPath,
  projectDbPath,
  sessionDbPath,
  type CPathLike,
} from "./layout.ts";
import {
  MEMORY_LEVELS,
  type MemoryDeleteInput,
  type MemoryEntry,
  type MemoryLevel,
  type MemorySearchOptions,
  type MemoryWriteInput,
  type SearchHit,
} from "./types.ts";

/** 条目列（三级库同一张表）。 */
const ENTRY_COLUMNS = "category, key, text, updated_at, tags";

/** 读整表（按更新时间降序，分类与键兜底稳定）。 */
const SELECT_ALL_SQL = `SELECT ${ENTRY_COLUMNS} FROM entries ORDER BY updated_at DESC, category ASC, key ASC`;

/** 按分类读。 */
const SELECT_BY_CATEGORY_SQL = `SELECT ${ENTRY_COLUMNS} FROM entries WHERE category = ? ORDER BY updated_at DESC, key ASC`;

/** 检索：三列任一命中即取回，得分在进程内算。 */
const SELECT_LIKE_SQL = `SELECT ${ENTRY_COLUMNS} FROM entries WHERE (category LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\') ORDER BY updated_at DESC, category ASC, key ASC`;

/** 检索并限定分类。 */
const SELECT_LIKE_CATEGORY_SQL = `SELECT ${ENTRY_COLUMNS} FROM entries WHERE category = ? AND (category LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\') ORDER BY updated_at DESC, key ASC`;

/** 覆盖写：同（分类, 键）即更新。 */
const UPSERT_SQL = `INSERT INTO entries (category, key, text, updated_at, tags) VALUES (?, ?, ?, ?, ?) ON CONFLICT(category, key) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at, tags = excluded.tags`;

/** 按键删。 */
const DELETE_ONE_SQL = "DELETE FROM entries WHERE category = ? AND key = ?";

/** 按分类删。 */
const DELETE_CATEGORY_SQL = "DELETE FROM entries WHERE category = ?";

/** 库里的原始行。 */
interface EntryRow {
  readonly category: string;
  readonly key: string;
  readonly text: string;
  readonly updated_at: number;
  readonly tags: string | null;
}

/** 一个已打开的库（用例与日志用的观测面）。 */
export interface OpenedStore {
  readonly level: MemoryLevel;
  readonly path: string;
}

/** 三级库集合的构造选项。 */
export interface StoreSetOptions {
  /** G 库所在目录（配置 `root`）。 */
  readonly root?: string;
  /** 检索条数缺省上限。 */
  readonly limit: number;
  /** 现取 cPath 服务面（`ctx.get` 可能随宿主就绪变化，故按次读）。 */
  readonly getCPath: () => CPathLike | undefined;
  /** 告警一次（缺面 / 降级用）；不传即静默。 */
  readonly warn?: ((key: string, message: string) => void) | undefined;
}

/** 等级校验：只接受 G / P / S（失败抛明示例外）。 */
export function assertLevel(level: MemoryLevel): MemoryLevel {
  if (level === "G" || level === "P" || level === "S") return level;
  throw new Error(`c-memory: 等级只接受 G / P / S，收到 ${String(level)}`);
}

/** 等级列表校验并去重（保持给定次序）。 */
function assertLevels(levels: readonly MemoryLevel[]): readonly MemoryLevel[] {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new Error("c-memory: 等级列表不能为空（G / P / S 至少给一个）");
  }
  const seen = new Set<MemoryLevel>();
  const out: MemoryLevel[] = [];
  for (const level of levels) {
    const valid = assertLevel(level);
    if (seen.has(valid)) continue;
    seen.add(valid);
    out.push(valid);
  }
  return out;
}

/** 非空字符串校验。 */
function assertText(value: string, what: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`c-memory: ${what}不能为空`);
  }
  return value;
}

/** 归一检索条数：正有限数取整，其余回退缺省。 */
function normalizeLimit(value: number, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return fallback;
}

/** 标签归一：字符串数组，去空串；给了空数组时返回空数组。 */
function normalizeTags(
  tags: readonly string[] | undefined,
): readonly string[] | undefined {
  if (tags === undefined) return undefined;
  if (!Array.isArray(tags)) {
    throw new Error("c-memory: 标签必须是字符串数组");
  }
  const out: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== "string") {
      throw new Error("c-memory: 标签必须是字符串数组");
    }
    if (tag.trim().length === 0) continue;
    out.push(tag);
  }
  return out;
}

/** 行转条目（标签列存 JSON 数组文本）。 */
function toEntry(row: EntryRow, level: MemoryLevel): MemoryEntry {
  const tags = parseTags(row.tags);
  return {
    level,
    category: row.category,
    key: row.key,
    text: row.text,
    updatedAt: row.updated_at,
    ...(tags === undefined ? {} : { tags }),
  };
}

/** 解析标签列；空值或坏 JSON 一律视为无标签（不因历史脏数据中断读）。 */
function parseTags(raw: string | null): readonly string[] | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return undefined;
    const tags = value.filter(
      (item): item is string => typeof item === "string",
    );
    return tags.length === 0 ? undefined : tags;
  } catch {
    return undefined;
  }
}

/** LIKE 模式转义（`%`、`_` 与反斜杠按 `ESCAPE '\'` 规则）。 */
function likePattern(keyword: string): string {
  const escaped = keyword.replace(/[\\%_]/g, (match) => `\\${match}`);
  return `%${escaped}%`;
}

/** 子串出现次数（大小写不敏感，按小写后逐次前进）。 */
function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

/**
 * 检索得分：键命中 3、分类命中 2、正文命中 1 与其在正文内出现次数之和。
 * 公式与示例见 `c-memory/DESIGN.md`。
 */
function scoreRow(row: EntryRow, needle: string): number {
  let score = 0;
  if (row.key.toLowerCase().includes(needle)) score += 3;
  if (row.category.toLowerCase().includes(needle)) score += 2;
  const hits = countOccurrences(row.text.toLowerCase(), needle);
  if (hits > 0) score += 1 + hits;
  return score;
}

/** 等级在固定次序里的位置（检索排序兜底）。 */
function levelRank(level: MemoryLevel): number {
  const index = MEMORY_LEVELS.indexOf(level);
  return index < 0 ? MEMORY_LEVELS.length : index;
}

/** 检索排序：得分降序 → 更新时间降序 → 等级次序 → 分类 → 键。 */
function compareHits(left: SearchHit, right: SearchHit): number {
  if (right.score !== left.score) return right.score - left.score;
  if (right.updatedAt !== left.updatedAt)
    return right.updatedAt - left.updatedAt;
  const byLevel = levelRank(left.level) - levelRank(right.level);
  if (byLevel !== 0) return byLevel;
  if (left.category !== right.category) {
    return left.category < right.category ? -1 : 1;
  }
  return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
}

/** 三级库集合：惰性打开、句柄缓存、读写删与检索。 */
export class StoreSet {
  readonly #options: StoreSetOptions;
  /** 已打开的库：键为「等级 + 会话 id」。 */
  readonly #handles = new Map<string, DatabaseSync>();
  /** 打开过的库（落点证据面）。 */
  readonly #opened: OpenedStore[] = [];
  /** 本进程见过的会话 id（S / P 级的唯一会话兜底依据）。 */
  readonly #sessions = new Set<string>();

  constructor(options: StoreSetOptions) {
    this.#options = options;
  }

  /** 登记一个已知会话（显式 sessionId 的调用都会登记）。 */
  trackSession(sessionId: string): void {
    if (typeof sessionId === "string" && sessionId.length > 0) {
      this.#sessions.add(sessionId);
    }
  }

  /**
   * 取本次调用用的会话 id：显式优先；未给时按本进程唯一已知会话兜底；
   * 零个或多个已知会话时抛明示例外（PLAN 第 5 节第 2 条，不退化为写错会话）。
   */
  resolveSessionId(explicit?: string): string {
    if (typeof explicit === "string" && explicit.length > 0) {
      this.#sessions.add(explicit);
      return explicit;
    }
    if (this.#sessions.size === 1) {
      const only = [...this.#sessions][0];
      if (only !== undefined) return only;
    }
    if (this.#sessions.size === 0) {
      throw new Error(
        "c-memory: S / P 级需要会话 id，但本进程还没有已知会话；请显式传 sessionId",
      );
    }
    throw new Error(
      `c-memory: S / P 级未给 sessionId，且本进程有 ${this.#sessions.size} 个已知会话，不猜目标会话`,
    );
  }

  /** 已打开的库（落点证据面）。 */
  opened(): readonly OpenedStore[] {
    return this.#opened;
  }

  /** 已打开的连接数（释放用例观测用）。 */
  get openCount(): number {
    return this.#handles.size;
  }

  /** 读：按等级列表逐库读回；库未创建视为无条目。 */
  async read(
    levels: readonly MemoryLevel[],
    category?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]> {
    const wanted = assertLevels(levels);
    const filter =
      category === undefined ? undefined : assertText(category, "分类");
    const session = wanted.some((level) => level !== "G")
      ? this.resolveSessionId(sessionId)
      : "";
    const entries: MemoryEntry[] = [];
    for (const level of wanted) {
      const db = await this.#open(level, session, false);
      if (db === undefined) continue;
      const rows = (filter === undefined
        ? db.prepare(SELECT_ALL_SQL).all()
        : db
            .prepare(SELECT_BY_CATEGORY_SQL)
            .all(filter)) as unknown as EntryRow[];
      for (const row of rows) entries.push(toEntry(row, level));
    }
    return entries;
  }

  /** 跨级检索：`LIKE` 过滤加进程内评分，按得分降序截断。 */
  async search(
    keyword: string,
    options?: MemorySearchOptions,
  ): Promise<readonly SearchHit[]> {
    const raw = typeof keyword === "string" ? keyword.trim() : "";
    if (raw.length === 0) {
      throw new Error("c-memory: 检索关键词不能为空");
    }
    const needle = raw.toLowerCase();
    const wanted =
      options?.levels === undefined
        ? MEMORY_LEVELS
        : assertLevels(options.levels);
    const category =
      options?.category === undefined
        ? undefined
        : assertText(options.category, "分类");
    const session = wanted.some((level) => level !== "G")
      ? this.resolveSessionId(options?.sessionId)
      : "";
    const limit = normalizeLimit(
      options?.limit ?? this.#options.limit,
      this.#options.limit,
    );
    const pattern = likePattern(raw);
    const hits: SearchHit[] = [];
    for (const level of wanted) {
      const db = await this.#open(level, session, false);
      if (db === undefined) continue;
      const rows = (category === undefined
        ? db.prepare(SELECT_LIKE_SQL).all(pattern, pattern, pattern)
        : db
            .prepare(SELECT_LIKE_CATEGORY_SQL)
            .all(category, pattern, pattern, pattern)) as unknown as EntryRow[];
      for (const row of rows) {
        const score = scoreRow(row, needle);
        if (score > 0) hits.push({ ...toEntry(row, level), score });
      }
    }
    hits.sort(compareHits);
    return hits.slice(0, limit);
  }

  /** 写：按（等级, 分类, 键）覆盖写，返回写入条目与更新时间。 */
  async write(input: MemoryWriteInput): Promise<MemoryEntry> {
    const level = assertLevel(input.level);
    const category = assertText(input.category, "分类");
    const key = assertText(input.key, "键");
    if (typeof input.text !== "string" || input.text.length === 0) {
      throw new Error("c-memory: 写入条目需要非空正文");
    }
    const tags = normalizeTags(input.tags);
    const session = level === "G" ? "" : this.resolveSessionId(input.sessionId);
    const db = await this.#open(level, session, true);
    if (db === undefined) {
      throw new Error(
        `c-memory: 无法打开 ${level} 级库（会话 ${session || "-"}）`,
      );
    }
    const updatedAt = Date.now();
    const statement = db.prepare(UPSERT_SQL);
    await withBusyRetry(`写入 ${level} 级条目`, () => {
      statement.run(
        category,
        key,
        input.text,
        updatedAt,
        tags === undefined ? null : JSON.stringify(tags),
      );
    });
    return {
      level,
      category,
      key,
      text: input.text,
      updatedAt,
      ...(tags === undefined ? {} : { tags }),
    };
  }

  /** 删：给键删单条，缺键删整个分类；库未创建时记 0 条。 */
  async delete(input: MemoryDeleteInput): Promise<number> {
    const level = assertLevel(input.level);
    const category = assertText(input.category, "分类");
    const key =
      input.key === undefined ? undefined : assertText(input.key, "键");
    const session = level === "G" ? "" : this.resolveSessionId(input.sessionId);
    const db = await this.#open(level, session, false);
    if (db === undefined) return 0;
    return withBusyRetry(`删除 ${level} 级条目`, () => {
      const result =
        key === undefined
          ? db.prepare(DELETE_CATEGORY_SQL).run(category)
          : db.prepare(DELETE_ONE_SQL).run(category, key);
      return Number(result.changes);
    });
  }

  /** 关闭全部连接并清缓存（释放路径）。 */
  closeAll(): void {
    for (const db of this.#handles.values()) closeQuietly(db);
    this.#handles.clear();
  }

  /** 等级的库路径（`create: true` 时 S 级经 `cPath.ensure` 建会话目录）。 */
  async #pathFor(
    level: MemoryLevel,
    sessionId: string,
    create: boolean,
  ): Promise<string> {
    if (level === "G") return globalDbPath(this.#options.root);
    const cPath = this.#options.getCPath();
    if (cPath === undefined) {
      throw new Error(
        "c-memory: cPath 服务不可用，无法定位 P（项目）与 S（会话）库；G 级不受影响",
      );
    }
    if (sessionId.length === 0) {
      throw new Error(
        "c-memory: 定位 P 与 S 库需要非空会话 id（多会话且未给 sessionId 时报此错）",
      );
    }
    if (level === "P") {
      const cwd = await cPath.projectCwd(sessionId);
      return projectDbPath(cwd);
    }
    const sessionDir = create
      ? await cPath.ensure(sessionId)
      : await cPath.resolve(sessionId);
    return sessionDbPath(sessionDir);
  }

  /** 取库连接：已打开则复用，否则按落点惰性打开。 */
  async #open(
    level: MemoryLevel,
    sessionId: string,
    create: boolean,
  ): Promise<DatabaseSync | undefined> {
    // G 库不随会话变化，句柄键不带会话，避免同一文件被两个键各开一次
    const key = `${level}\u0000${level === "G" ? "" : sessionId}`;
    const cached = this.#handles.get(key);
    if (cached !== undefined) return cached;
    const path = await this.#pathFor(level, sessionId, create);
    const ensureDir = this.#ensureDirFace(create);
    const db = await openDatabase(path, {
      level,
      create,
      ...(ensureDir === undefined ? {} : { ensureDir }),
    });
    if (db === undefined) return undefined;
    this.#handles.set(key, db);
    this.#opened.push({ level, path });
    return db;
  }

  /**
   * 建目录入口：取 cPath 的 `ensureDir`（0700、幂等，唯一写盘入口）。
   *
   * 旧版 cPath 无该方法时返回 `undefined`，由 `openDatabase` 回落本包 `mkdir` 并告警一次
   * （`PACKAGES.md` 第 2 节「库路径定位与建目录经 cPath」的兜底）。
   */
  #ensureDirFace(
    create: boolean,
  ): ((dir: string) => Promise<unknown>) | undefined {
    if (!create) return undefined;
    const cPath = this.#options.getCPath();
    const face = cPath?.ensureDir;
    if (typeof face !== "function") {
      this.#options.warn?.(
        "cpath-ensure-dir",
        "cPath.ensureDir 不可用，库目录回落到本包 mkdir（cPath 需升级到带 ensureDir 的版本）",
      );
      return undefined;
    }
    return (dir: string) => face.call(cPath, dir);
  }
}
