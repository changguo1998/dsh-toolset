/**
 * c-memory 三级库的存放位置解析（只算不建）。
 *
 * 职责：把 G / P / S 三个 SQLite 库的文件路径算出来 ——
 * - G：`<root>/global.db`，`root` 缺省 `DSH_HOME/c-memory`（无该变量回落 `~/.dsh/c-memory`）；
 * - P：`join(await cPath.projectCwd(sessionId), ".dsh/memory/project.db")`；
 * - S：`join(await cPath.resolve(sessionId), "c-memory/session.db")`。
 *
 * 边界：只读 `process.env`、不读写磁盘、不建目录（建目录在 `c-memory/src/db.ts` 与
 * `cPath.ensure`）；cPath 以结构化类型消费，不 import c-path 源码。
 * 口径：三级混合落点与 P 库目录的可 gitignore 说明见 `c-memory/PLAN.md` 第 5 节第 6 条。
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { MemoryLevel } from "./types.ts";

/** G 库文件名（随等级固定）。 */
export const GLOBAL_DB_FILE = "global.db";

/** P 库在项目工作目录下的子目录（与旧代 `memory-base` 的库分开）。 */
export const PROJECT_SUBDIR = join(".dsh", "memory");

/** P 库文件名。 */
export const PROJECT_DB_FILE = "project.db";

/** S 库在会话目录下的子目录。 */
export const SESSION_SUBDIR = "c-memory";

/** S 库文件名。 */
export const SESSION_DB_FILE = "session.db";

/**
 * cPath 服务面的消费侧结构类型（`ctx.get("cPath")`）。
 * 四条方法都是 `Promise<string>`；`projectCwd` 在会话无 `header.cwd` 时抛明示例外。
 * `ensureDir` 是可选面：旧版 cPath 没有它时，建目录回落到本包 `mkdir`（告警一次）。
 */
export interface CPathLike {
  resolve(sessionId: string): Promise<string>;
  ensure(sessionId: string): Promise<string>;
  projectCwd(sessionId: string): Promise<string>;
  ensureDir?: ((dir: string) => Promise<string>) | undefined;
}

/** 三库路径。 */
export interface MemoryPaths {
  readonly G: string;
  readonly P: string;
  readonly S: string;
}

/**
 * 归一 G 库所在目录：显式配置优先；否则 `DSH_HOME/c-memory`；再否则 `~/.dsh/c-memory`。
 * 空串与缺省同义；返回值一律绝对路径。
 */
export function resolveMemoryHome(root?: string): string {
  if (typeof root === "string" && root.length > 0) return resolve(root);
  const home = process.env["DSH_HOME"];
  if (typeof home === "string" && home.length > 0) {
    return resolve(join(home, "c-memory"));
  }
  return resolve(join(homedir(), ".dsh", "c-memory"));
}

/** G 库路径：`<G 库目录>/global.db`。 */
export function globalDbPath(root?: string): string {
  return join(resolveMemoryHome(root), GLOBAL_DB_FILE);
}

/** P 库路径：`<项目工作目录>/.dsh/memory/project.db`。 */
export function projectDbPath(projectCwd: string): string {
  return join(projectCwd, PROJECT_SUBDIR, PROJECT_DB_FILE);
}

/** S 库路径：`<会话目录>/c-memory/session.db`。 */
export function sessionDbPath(sessionDir: string): string {
  return join(sessionDir, SESSION_SUBDIR, SESSION_DB_FILE);
}

/** 解析三库路径的入参。 */
export interface ResolvePathsInput {
  /** 配置的 G 库目录。 */
  readonly root?: string;
  /** 会话 id（P 与 S 都要它）。 */
  readonly sessionId: string;
  /** cPath 服务面；缺失时 P 与 S 抛明示例外（G 不受影响）。 */
  readonly cPath: CPathLike | undefined;
}

/**
 * 解析三库路径（只算不建）。
 *
 * 失败语义（`c-memory/PLAN.md` 第 4 节第 5 条）：cPath 缺面时 P / S 抛明示例外，G 照常；
 * 会话无 `header.cwd` 时 `projectCwd` 自己抛明示例外，只影响 P。
 * S 级用 `cPath.resolve`（只算不建），落点与 `_no-cwd` 桶一致；真正建目录在写盘时经
 * `cPath.ensure`（见 `c-memory/src/store.ts`）。
 */
export async function resolvePaths(
  input: ResolvePathsInput,
): Promise<MemoryPaths> {
  const cPath = input.cPath;
  if (cPath === undefined) {
    throw new Error(
      "c-memory: cPath 服务不可用，无法定位 P（项目）与 S（会话）库；G 级不受影响",
    );
  }
  const sessionId = input.sessionId;
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    throw new Error(
      "c-memory: 定位 P 与 S 库需要非空会话 id（多会话且未给 sessionId 时报此错）",
    );
  }
  const [projectCwd, sessionDir] = await Promise.all([
    cPath.projectCwd(sessionId),
    cPath.resolve(sessionId),
  ]);
  return {
    G: globalDbPath(input.root),
    P: projectDbPath(projectCwd),
    S: sessionDbPath(sessionDir),
  };
}

/**
 * 单个等级的库路径：G 不需要 cPath；P 只查项目 cwd；S 只查会话目录。
 * 只解析该等级要用的那一面，故无 `header.cwd` 的会话仍可定位 S 级。
 */
export async function pathForLevel(
  level: MemoryLevel,
  input: ResolvePathsInput,
): Promise<string> {
  if (level === "G") return globalDbPath(input.root);
  const cPath = input.cPath;
  if (cPath === undefined) {
    throw new Error(
      "c-memory: cPath 服务不可用，无法定位 P（项目）与 S（会话）库；G 级不受影响",
    );
  }
  if (typeof input.sessionId !== "string" || input.sessionId.length === 0) {
    throw new Error(
      "c-memory: 定位 P 与 S 库需要非空会话 id（多会话且未给 sessionId 时报此错）",
    );
  }
  if (level === "P") {
    return projectDbPath(await cPath.projectCwd(input.sessionId));
  }
  return sessionDbPath(await cPath.resolve(input.sessionId));
}
