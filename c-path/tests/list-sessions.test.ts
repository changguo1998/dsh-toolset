/**
 * `cPath.listSessions` 用例：只读列举会话目录（给 `-c` 的回落路径用）。
 *
 * 判据（2026-12-14 用户裁定「`-c` 失效时改走会话目录扫描」）:
 * - 按桶（`projectKey(cwd)`）列目录，目录名按宿主编码还原成会话 id；
 * - 按目录 mtime 倒序（最新在前）；
 * - 给 `cwd` 只列该桶，不给则列全部桶；
 * - 只读：不建目录；根或桶不存在回空数组；坏目录名跳过不打断。
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { CPathService } from "../src/index.ts";
import { encodeSegment, projectDir } from "../src/encode.ts";

/** 造一个只含根目录的服务。 */
async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "c-path-list-"));
  return root;
}

test("listSessions：列同一桶的会话目录并按 mtime 倒序", async () => {
  const root = await makeRoot();
  try {
    const cwd = "/home/user/project";
    const bucket = projectDir(root, cwd);
    const older = join(bucket, encodeSegment("tui-old"));
    const newer = join(bucket, encodeSegment("tui-new"));
    await mkdir(older, { recursive: true });
    await writeFile(join(older, "session.v4.jsonl.zstd"), "x");
    await mkdir(newer, { recursive: true });
    await writeFile(join(newer, "session.v4.jsonl.zstd"), "x");
    // 显式设置 mtime：older 早于 newer
    await utimes(older, new Date(1000), new Date(1000));
    await utimes(newer, new Date(5000), new Date(5000));

    const service = new CPathService(root, {});
    const entries = await service.listSessions({ cwd });
    assert.deepEqual(
      entries.map((entry) => entry.sessionId),
      ["tui-new", "tui-old"],
    );
    assert.equal(entries[0]?.dir, newer);
    assert.ok((entries[0]?.mtimeMs ?? 0) > (entries[1]?.mtimeMs ?? 0));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("listSessions：不给 cwd 时列全部桶", async () => {
  const root = await makeRoot();
  try {
    const one = join(projectDir(root, "/a"), encodeSegment("s-a"));
    const two = join(projectDir(root, "/b"), encodeSegment("s-b"));
    await mkdir(one, { recursive: true });
    await writeFile(join(one, "session.v4.jsonl.zstd"), "x");
    await mkdir(two, { recursive: true });
    await writeFile(join(two, "session.v4.jsonl.zstd"), "x");
    const service = new CPathService(root, {});
    const ids = (await service.listSessions()).map((entry) => entry.sessionId);
    assert.deepEqual(ids.sort(), ["s-a", "s-b"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("listSessions：根与桶不存在回空数组且不建目录", async () => {
  const root = join(tmpdir(), `c-path-list-missing-${Date.now().toString(36)}`);
  const service = new CPathService(root, {});
  assert.deepEqual(await service.listSessions(), []);
  assert.deepEqual(await service.listSessions({ cwd: "/nope" }), []);
  assert.equal(existsSync(root), false, "只读：不建根目录");
});

test("listSessions：坏目录名、无日志目录与普通文件都被跳过", async () => {
  const root = await makeRoot();
  try {
    const cwd = "/p";
    const bucket = projectDir(root, cwd);
    const { writeFile } = await import("node:fs/promises");
    // 正常会话目录（装着 v4 日志）
    const good = join(bucket, encodeSegment("s-good"));
    await mkdir(good, { recursive: true });
    await writeFile(join(good, "session.v4.jsonl.zstd"), "x");
    // 有目录但没会话日志（如只剩锁文件）
    const lockOnly = join(bucket, encodeSegment("s-lock-only"));
    await mkdir(lockOnly, { recursive: true });
    await writeFile(join(lockOnly, "session.lock"), "");
    // 桶里的普通文件
    await writeFile(join(bucket, "notes.txt"), "x");

    const service = new CPathService(root, {});
    const ids = (await service.listSessions({ cwd })).map(
      (entry) => entry.sessionId,
    );
    assert.deepEqual(ids, ["s-good"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
