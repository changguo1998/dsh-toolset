/**
 * 三库路径解析用例（`c-memory/src/layout.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 6 条与 `TASKS.md` 第 2 项）：
 * - G / P / S 三条落点各一条，`DSH_HOME` 归一与 `root` 覆盖各一条；
 * - S 级接受宿主 `_no-cwd` 桶（只拼子目录，不判 cwd 有无）；
 * - 缺 cPath 时 P / S 抛明示例外而 G 照常；会话无 `header.cwd` 只影响 P；
 * - 只算不建（解析完目录仍不存在）。
 *
 * 边界：用假 cPath 面驱动，不 import c-path 源码；磁盘只读不写。
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  globalDbPath,
  pathForLevel,
  projectDbPath,
  resolveMemoryHome,
  resolvePaths,
  sessionDbPath,
  type CPathLike,
} from "../src/layout.ts";

/** 假 cPath 面的素材：会话目录与项目 cwd。 */
interface FakePaths {
  readonly dirs: Record<string, string>;
  readonly cwds: Record<string, string | undefined>;
}

/** 造假 cPath 面：`resolve` / `ensure` 取 `dirs`，`projectCwd` 取 `cwds`（无值即抛）。 */
function fakeCPath(paths: FakePaths): CPathLike {
  const requireDir = (id: string): string => {
    const dir = paths.dirs[id];
    if (dir === undefined) {
      throw new Error(`cPath.resolve: 会话「${id}」不在宿主的 sessions 里`);
    }
    return dir;
  };
  return {
    async resolve(id) {
      return requireDir(id);
    },
    async ensure(id) {
      return requireDir(id);
    },
    async projectCwd(id) {
      const cwd = paths.cwds[id];
      if (cwd === undefined) {
        throw new Error(
          `cPath.projectCwd: 会话「${id}」没有 header.cwd，无法给出项目目录（不回落到 _no-cwd 桶）`,
        );
      }
      return cwd;
    },
  };
}

/** 临时改 `DSH_HOME` 跑一段，结束后复原。 */
function withDshHome<T>(value: string | undefined, run: () => T): T {
  const previous = process.env["DSH_HOME"];
  if (value === undefined) delete process.env["DSH_HOME"];
  else process.env["DSH_HOME"] = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env["DSH_HOME"];
    else process.env["DSH_HOME"] = previous;
  }
}

test("G 库：缺省 DSH_HOME/c-memory/global.db", () => {
  withDshHome("/tmp/fake-dsh-home", () => {
    assert.equal(resolveMemoryHome(undefined), "/tmp/fake-dsh-home/c-memory");
    assert.equal(
      globalDbPath(undefined),
      "/tmp/fake-dsh-home/c-memory/global.db",
    );
  });
});

test("G 库：无 DSH_HOME 时回落 ~/.dsh/c-memory", () => {
  withDshHome(undefined, () => {
    assert.equal(
      globalDbPath(undefined),
      join(homedir(), ".dsh", "c-memory", "global.db"),
    );
  });
});

test("G 库：配置 root 覆盖（目录，不是文件）", () => {
  withDshHome("/tmp/fake-dsh-home", () => {
    assert.equal(
      globalDbPath("/tmp/custom-root"),
      "/tmp/custom-root/global.db",
    );
  });
});

test("P 库：<项目 cwd>/.dsh/memory/project.db", () => {
  assert.equal(
    projectDbPath("/repo/project"),
    "/repo/project/.dsh/memory/project.db",
  );
});

test("S 库：<会话目录>/c-memory/session.db，接受 _no-cwd 桶", () => {
  const noCwdDir = "/sessions/_no-cwd/abc";
  assert.equal(
    sessionDbPath(noCwdDir),
    "/sessions/_no-cwd/abc/c-memory/session.db",
  );
});

test("resolvePaths：三路径一次算全（只算不建）", async () => {
  const dirs = { s1: "/sessions/proj-1/s1" };
  const cwds = { s1: "/repo/project" };
  const paths = await resolvePaths({
    root: "/tmp/memory-root",
    sessionId: "s1",
    cPath: fakeCPath({ dirs, cwds }),
  });
  assert.deepEqual(paths, {
    G: "/tmp/memory-root/global.db",
    P: "/repo/project/.dsh/memory/project.db",
    S: "/sessions/proj-1/s1/c-memory/session.db",
  });
  assert.equal(existsSync("/sessions/proj-1/s1"), false);
  assert.equal(existsSync("/repo/project/.dsh/memory"), false);
});

test("pathForLevel：S 级落在宿主 _no-cwd 桶也不报错（不碰 P）", async () => {
  const path = await pathForLevel("S", {
    sessionId: "no-cwd-session",
    cPath: fakeCPath({
      dirs: { "no-cwd-session": "/sessions/_no-cwd/no-cwd-session" },
      cwds: { "no-cwd-session": undefined },
    }),
  });
  assert.equal(path, "/sessions/_no-cwd/no-cwd-session/c-memory/session.db");
});

test("resolvePaths：缺 cPath 时抛明示例外", async () => {
  await assert.rejects(
    resolvePaths({ sessionId: "s1", cPath: undefined }),
    /cPath 服务不可用/,
  );
});

test("resolvePaths：空会话 id 抛明示例外", async () => {
  await assert.rejects(
    resolvePaths({
      sessionId: "",
      cPath: fakeCPath({ dirs: { s1: "/sessions/s1" }, cwds: {} }),
    }),
    /需要非空会话 id/,
  );
});

test("resolvePaths：会话无 header.cwd 时 P 级抛错", async () => {
  await assert.rejects(
    resolvePaths({
      sessionId: "s1",
      cPath: fakeCPath({
        dirs: { s1: "/sessions/_no-cwd/s1" },
        cwds: { s1: undefined },
      }),
    }),
    /没有 header\.cwd/,
  );
});

test("pathForLevel：G 不需要 cPath，P / S 需要", async () => {
  withDshHome("/tmp/fake-dsh-home", () => {
    assert.equal(
      globalDbPath(undefined),
      "/tmp/fake-dsh-home/c-memory/global.db",
    );
  });
  const cPath = fakeCPath({
    dirs: { s1: "/sessions/s1" },
    cwds: { s1: "/repo/project" },
  });
  assert.equal(
    await pathForLevel("G", { sessionId: "s1", cPath }),
    globalDbPath(undefined),
  );
  assert.equal(
    await pathForLevel("P", { sessionId: "s1", cPath }),
    "/repo/project/.dsh/memory/project.db",
  );
  assert.equal(
    await pathForLevel("S", { sessionId: "s1", cPath }),
    "/sessions/s1/c-memory/session.db",
  );
  // G 级在 cPath 缺面时照常
  assert.equal(
    await pathForLevel("G", { sessionId: "s1", cPath: undefined }),
    globalDbPath(undefined),
  );
  await assert.rejects(
    pathForLevel("S", { sessionId: "s1", cPath: undefined }),
    /cPath 服务不可用/,
  );
});
