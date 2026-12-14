/**
 * c-path 插件入口（DSH bundle 接入面）。
 *
 * 角色：把「宿主把会话目录放在哪」收敛成仓内唯一事实源。`c-path/src/encode.ts` 复刻宿主的目录编码，
 * `c-path/src/root.ts` 归一 sessions 根，本文件把它们包成服务面 `cPath`（`provide: ["cPath"]`），供
 * 后续批次（如 `c-memory`）按会话 id 直接取目录，不再各自推导路径。
 *
 * 服务面（`ctx.get("cPath")`，语义见 `docs/new-generation/IMPLEMENTATION.md` 5.8 与 `PLAN.md`）：
 * - `resolve(sessionId)`：只算不建 —— 经宿主 `sessions` 取该会话的 `header.cwd`（缺失按宿主的
 *   `_no-cwd` 桶），再算 `<root>/<projectKey(cwd)>/<encodeSegment(id)>`；不探测、不落盘。
 * - `ensure(sessionId)`：本包唯一写盘入口 —— 同一路径 `mkdir -p` + `chmod 0700`，幂等。
 *
 * 失败语义：空会话 id / `sessions` 缺失 / 会话取不到，一律抛明示例外且不建目录
 * （`PLAN.md` 第 5 节第 4 条）。宿主依赖姿态：**不写进 `inject`**，`sessions` 只在两个方法里
 * 可选读取；`apply` 只注册服务面、不读 profile（用户 2026-12-05 裁定，`PLAN.md` 第 5 节第 6 条）。
 */

import { chmod, mkdir, readdir, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { join } from "node:path";

import { decodeSegment, projectDir, sessionDir } from "./encode.ts";
import { readService, resolveRoot } from "./root.ts";
import type { SessionStoreLike } from "./root.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-path";

/** 服务面挂载声明：其他包经 `ctx.get("cPath")` 取用。 */
export const provide = ["cPath"];

/** 服务面；语义见 5.8 与 `PLAN.md`。 */
export interface CPath {
  /** 只算不建：按会话 id 推导会话目录。 */
  resolve(sessionId: string): Promise<string>;
  /** 唯一写盘入口：0700、幂等。 */
  ensure(sessionId: string): Promise<string>;
  /**
   * 唯一写盘入口的通用形态：把一个目录建成 0700（幂等），回同一路径。
   * 供需要「非会话目录」的消费方用（如 `c-memory` 的 G / P 库目录），
   * 使「建目录」这一步统一落在本包，而不是各消费方自己 `mkdir`。
   */
  ensureDir(dir: string): Promise<string>;
  /**
   * 只算不建：按会话 id 取项目工作目录（宿主 `header.cwd`）。
   * 供需要「项目目录」而非「会话目录」的消费方用（如 `c-memory` 的 P 库落在
   * `<项目目录>/.dsh/memory`）；会话没有 `header.cwd` 时抛明示例外，不回落到 `_no-cwd` 桶。
   */
  projectCwd(sessionId: string): Promise<string>;
  /**
   * 只读列举会话目录（按目录 mtime 倒序，最新的在前）。
   *
   * 给「宿主会话索引读不出会话时的回落路径」用（如 TUI 的 `-c`：`sessionQuery` 未挂载或
   * 回执为空）：只认磁盘上真实存在的会话目录，不建目录、不读会话内容。
   *
   * @param options.cwd - 给了就只列该项目桶（`projectKey(cwd)`）；不给则列全部桶。
   */
  listSessions(options?: {
    readonly cwd?: string | undefined;
  }): Promise<readonly SessionDirEntry[]>;
}

/** 一个已存在的会话目录（`cPath.listSessions` 的条目）。 */
export interface SessionDirEntry {
  /** 会话 id（目录名按宿主编码还原）。 */
  readonly sessionId: string;
  /** 会话目录绝对路径。 */
  readonly dir: string;
  /** 目录 mtime（ms）。 */
  readonly mtimeMs: number;
}

/** 服务实现：构造期归一 sessions 根一次；`cwd` 与目录串每次调用现算，不缓存。 */
export class CPathService implements CPath {
  readonly #root: string;
  readonly #ctx: unknown;

  constructor(root?: string, ctx?: unknown) {
    this.#root = resolveRoot(root);
    this.#ctx = ctx;
  }

  async resolve(sessionId: string): Promise<string> {
    return sessionDir(
      this.#root,
      this.#cwdForSession(sessionId, "resolve"),
      sessionId,
    );
  }

  async ensure(sessionId: string): Promise<string> {
    const dir = await this.resolve(sessionId);
    return await this.ensureDir(dir);
  }

  async ensureDir(dir: string): Promise<string> {
    if (dir.length === 0) {
      throw new Error("cPath.ensureDir: 目录路径不能为空");
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // 已存在的目录（如宿主建好的会话目录）也归一到同一权限口径；chmod 幂等。
    await chmod(dir, 0o700);
    return dir;
  }

  async projectCwd(sessionId: string): Promise<string> {
    const cwd = this.#cwdForSession(sessionId, "projectCwd");
    if (cwd === undefined) {
      throw new Error(
        `cPath.projectCwd: 会话「${sessionId}」没有 header.cwd，无法给出项目目录（不回落到 _no-cwd 桶）`,
      );
    }
    return cwd;
  }

  /**
   * 只读列举会话目录：`<root>/<桶>/<encodeSegment(id)>`，按目录 mtime 倒序。
   *
   * 只读磁盘（`readdir` + `stat`），不建目录、不读会话内容；根或桶不存在时回空数组。
   * 目录名解不回来（不是本仓编码）或 stat 失败时跳过该条，不让单个坏目录打断列举。
   */
  async listSessions(options?: {
    readonly cwd?: string | undefined;
  }): Promise<readonly SessionDirEntry[]> {
    const root = this.#root;
    let buckets: string[];
    try {
      const cwd = options?.cwd;
      buckets =
        cwd === undefined
          ? (await readdir(root, { withFileTypes: true }))
              .filter((item) => item.isDirectory())
              .map((item) => join(root, item.name))
          : [projectDir(root, cwd)];
    } catch {
      return [];
    }
    const out: SessionDirEntry[] = [];
    for (const bucket of buckets) {
      let entries: Dirent[];
      try {
        entries = await readdir(bucket, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir = join(bucket, entry.name);
        let sessionId: string;
        try {
          sessionId = decodeSegment(entry.name);
        } catch {
          continue;
        }
        // 只认真正装着会话日志的目录（`session.v4.jsonl.zstd` 这类；`session.lock` 不算）
        let hasLog: boolean;
        try {
          const files = await readdir(dir);
          hasLog = files.some((name) =>
            /^session.*\.jsonl(\.zstd|\.gz)?$/u.test(name),
          );
        } catch {
          continue;
        }
        if (!hasLog) continue;
        try {
          const info = await stat(dir);
          out.push({ sessionId, dir, mtimeMs: info.mtimeMs });
        } catch {
          continue;
        }
      }
    }
    return out.sort((left, right) => right.mtimeMs - left.mtimeMs);
  }

  /**
   * 按会话 id 取宿主记下的 `header.cwd`（`sessions` 只做可选读取）。
   * 空 id / 服务缺失 / 会话取不到都抛明示例外；`caller` 只用于报错前缀，
   * 便于区分是哪个服务方法调过来的。
   */
  #cwdForSession(sessionId: string, caller: string): string | undefined {
    if (sessionId.length === 0) {
      throw new Error(`cPath.${caller}: 会话 id 不能为空，无法解析会话目录`);
    }
    const sessions = readService<SessionStoreLike>(this.#ctx, "sessions");
    if (sessions === undefined || typeof sessions.get !== "function") {
      throw new Error(
        `cPath.${caller}: 宿主 sessions 服务不可用，无法解析会话 cwd（本包对 sessions 只做可选读取）`,
      );
    }
    const session = sessions.get(sessionId);
    if (session === undefined || session === null) {
      throw new Error(
        `cPath.${caller}: 会话「${sessionId}」不在宿主的 sessions 里，无法解析其 cwd`,
      );
    }
    const cwd = session.header?.cwd;
    return typeof cwd === "string" ? cwd : undefined;
  }
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CPathConfig {
  /** sessions 根；缺省读 `DSH_HOME` → `<DSH_HOME>/sessions`，无该变量回落 `~/.dsh/sessions`。 */
  root?: string;
}

/** 挂载：把服务面挂到 ctx（cordis `provide`）；极简 ctx 无 `provide` 时退回直接属性挂载。 */
export function apply(ctx: unknown, config?: CPathConfig): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-path] warn: ctx 无 provide，服务面 cPath 未注册\n",
    );
    return;
  }
  const service = new CPathService(config?.root, ctx);
  const c = ctx as Record<string, unknown>;
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cPath", service);
    } catch (error) {
      process.stderr.write(`[c-path] warn: 服务面注册失败：${String(error)}\n`);
    }
    return;
  }
  try {
    c["cPath"] = service;
  } catch (error) {
    process.stderr.write(`[c-path] warn: 服务面注册失败：${String(error)}\n`);
  }
}
