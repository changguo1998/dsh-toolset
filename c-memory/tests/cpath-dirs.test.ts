/**
 * 批 1 修复用例：库目录的「建目录」这一步必须经 cPath（`PACKAGES.md` 第 2 节）。
 *
 * 判据:
 * - 写 G / P / S 三级时，`cPath.ensureDir` 各被调用一次，参数是该级库文件所在目录；
 * - 旧版 cPath（没有 `ensureDir`）时回落本包 `mkdir`，库仍可写（行为不变）；
 * - 读路径（`create: false`）不建目录、不调 `ensureDir`。
 *
 * 边界: 假 cPath + 临时目录里的真实库文件，不起宿主进程。
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { StoreSet } from "../src/store.ts";
import type { CPathLike } from "../src/layout.ts";
import { withTempDir } from "./helpers.ts";

/** 记下每次 `ensureDir` 调用并真建目录的 cPath 面。 */
function recordingCPath(
  base: string,
  sessionId: string,
  calls: string[],
): CPathLike {
  const sessionDir = join(base, "sessions", sessionId);
  return {
    async resolve() {
      return sessionDir;
    },
    async ensure() {
      return sessionDir;
    },
    async projectCwd() {
      return join(base, "project");
    },
    async ensureDir(dir: string) {
      calls.push(dir);
      const { mkdir } = await import("node:fs/promises");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      return dir;
    },
  };
}

test("G / P / S 三级建目录都经 cPath.ensureDir", async () => {
  await withTempDir(async (base) => {
    const sessionId = "sess-cpath";
    const calls: string[] = [];
    const cPath = recordingCPath(base, sessionId, calls);
    const store = new StoreSet({
      root: join(base, "memory"),
      limit: 20,
      getCPath: () => cPath,
    });
    for (const level of ["G", "P", "S"] as const) {
      await store.write({
        level,
        category: "note",
        key: "k",
        text: level,
        sessionId,
      });
    }
    store.closeAll();
    assert.deepEqual(calls, [
      join(base, "memory"),
      join(base, "project", ".dsh", "memory"),
      join(base, "sessions", sessionId, "c-memory"),
    ]);
  });
});

test("旧版 cPath 无 ensureDir：回落本包 mkdir，库照常可写", async () => {
  await withTempDir(async (base) => {
    const sessionId = "sess-legacy";
    const warned: string[] = [];
    const legacy: CPathLike = {
      async resolve() {
        return join(base, "sessions", sessionId);
      },
      async ensure() {
        return join(base, "sessions", sessionId);
      },
      async projectCwd() {
        return join(base, "project");
      },
    };
    const store = new StoreSet({
      root: join(base, "memory"),
      limit: 20,
      getCPath: () => legacy,
      warn: (key, message) => warned.push(`${key}:${message}`),
    });
    const written = await store.write({
      level: "P",
      category: "note",
      key: "k",
      text: "回落",
      sessionId,
    });
    store.closeAll();
    assert.equal(written.text, "回落");
    assert.ok(
      warned.some((line) => line.startsWith("cpath-ensure-dir:")),
      `应告警一次（实际: ${warned.join(" / ")}）`,
    );
  });
});

test("读路径不建目录、不调 ensureDir", async () => {
  await withTempDir(async (base) => {
    const sessionId = "sess-read";
    const calls: string[] = [];
    const cPath = recordingCPath(base, sessionId, calls);
    const store = new StoreSet({
      root: join(base, "memory"),
      limit: 20,
      getCPath: () => cPath,
    });
    const entries = await store.read(["P"], undefined, sessionId);
    store.closeAll();
    assert.deepEqual(entries, []);
    assert.deepEqual(calls, []);
  });
});
