import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ParseCache, fileStamp } from "../src/cache.ts";

/** 建一个临时目录，跑完删掉。 */
function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "c-parse-cache-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("未改文件命中缓存", () => {
  withTempDir((dir) => {
    const file = join(dir, "a.ts");
    writeFileSync(file, "const a = 1;\n");
    const cache = new ParseCache<string>(10);
    const stamp = fileStamp(file);
    cache.store(file, stamp, "tree-1");
    assert.equal(cache.lookup(file, stamp), "tree-1");
    assert.equal(cache.lookup(file, fileStamp(file)), "tree-1");
  });
});

test("改写文件后判据失配，缓存失效", () => {
  withTempDir((dir) => {
    const file = join(dir, "a.ts");
    writeFileSync(file, "const a = 1;\n");
    const cache = new ParseCache<string>(10);
    cache.store(file, fileStamp(file), "tree-1");
    writeFileSync(file, "const a = 2;\n");
    assert.equal(cache.lookup(file, fileStamp(file)), undefined);
    assert.equal(cache.size, 0);
  });
});

test("超过上限按最近最少用淘汰", () => {
  const cache = new ParseCache<number>(2);
  const stamp = { mtimeMs: 1, size: 1 };
  cache.store("a", stamp, 1);
  cache.store("b", stamp, 2);
  assert.equal(cache.lookup("a", stamp), 1); // a 变成最近使用
  cache.store("c", stamp, 3); // 超限，淘汰最久未用的 b
  assert.deepEqual(cache.keys(), ["a", "c"]);
  assert.equal(cache.lookup("b", stamp), undefined);
});

test("上限为 0 时不缓存", () => {
  const cache = new ParseCache<number>(0);
  const stamp = { mtimeMs: 1, size: 1 };
  cache.store("a", stamp, 1);
  assert.equal(cache.size, 0);
  assert.equal(cache.lookup("a", stamp), undefined);
});

test("清空后无残留", () => {
  const cache = new ParseCache<number>(5);
  cache.store("a", { mtimeMs: 1, size: 1 }, 1);
  cache.clear();
  assert.equal(cache.size, 0);
});
