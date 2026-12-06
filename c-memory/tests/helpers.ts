/**
 * c-memory 用例公共素材：临时目录、假 cPath 面与三级库集合工厂。
 *
 * 边界：只服务 `tests/*.test.ts`，不参与构建产物；不 import c-path 源码（假面按
 * `c-memory/src/layout.ts` 的 `CPathLike` 形状实现），不写仓库内路径。
 */

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CPathLike } from "../src/layout.ts";
import { StoreSet } from "../src/store.ts";

/** 假会话：有 `cwd` 即落项目桶，无 `cwd` 落 `_no-cwd` 桶（与宿主 c-path 口径一致）。 */
export interface FakeSession {
  readonly cwd?: string;
}

/** 临时目录里跑一段，结束后递归删除。 */
export async function withTempDir(
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "c-memory-test-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 造一个假 cPath 面：目录在 `<临时根>/sessions` 下，`ensure` 真建目录（0700）。 */
export function fakeCPath(
  sessionsRoot: string,
  sessions: Record<string, FakeSession>,
): CPathLike {
  const dirFor = (sessionId: string): string => {
    const session = sessions[sessionId];
    if (session === undefined) {
      throw new Error(
        `cPath.resolve: 会话「${sessionId}」不在宿主的 sessions 里`,
      );
    }
    const bucket =
      session.cwd === undefined ? "_no-cwd" : "by-cwd"; /* 仅用例用的简化桶 */
    return join(sessionsRoot, bucket, sessionId);
  };
  return {
    async resolve(sessionId) {
      return dirFor(sessionId);
    },
    async ensure(sessionId) {
      const dir = dirFor(sessionId);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
    async projectCwd(sessionId) {
      const session = sessions[sessionId];
      if (session === undefined) {
        throw new Error(
          `cPath.projectCwd: 会话「${sessionId}」不在宿主的 sessions 里`,
        );
      }
      if (session.cwd === undefined) {
        throw new Error(
          `cPath.projectCwd: 会话「${sessionId}」没有 header.cwd，无法给出项目目录（不回落到 _no-cwd 桶）`,
        );
      }
      return session.cwd;
    },
  };
}

/** 一套用例世界：临时根、假 cPath、三级库集合。 */
export interface FakeWorld {
  /** 临时根目录（G 库放 `<根>/memory`，会话目录放 `<根>/sessions`）。 */
  readonly base: string;
  /** G 库所在目录。 */
  readonly memoryRoot: string;
  /** 假 cPath 面。 */
  readonly cPath: CPathLike;
  /** 三级库集合。 */
  readonly store: StoreSet;
}

/** 造一套世界：`sessions` 给假会话表，`limit` 给检索缺省条数。 */
export function createWorld(
  base: string,
  input: {
    readonly sessions: Record<string, FakeSession>;
    readonly limit?: number;
  },
): FakeWorld {
  const memoryRoot = join(base, "memory");
  const cPath = fakeCPath(join(base, "sessions"), input.sessions);
  const store = new StoreSet({
    root: memoryRoot,
    limit: input.limit ?? 20,
    getCPath: () => cPath,
  });
  return { base, memoryRoot, cPath, store };
}
