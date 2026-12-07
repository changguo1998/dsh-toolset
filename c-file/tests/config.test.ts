/**
 * 配置归一用例（`c-file/src/config.ts`）。
 *
 * 判据: 三个键缺省值正确; 非法值回缺省并各记一条 notice; 空 `ignoreDirs` 数组是合法显式值。
 *
 * 边界: 纯函数, 不读文件、不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_IGNORE_DIRS,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_HITS,
  resolveConfig,
} from "../src/config.ts";

test("缺省: 三个键回缺省且无 notice", () => {
  const resolved = resolveConfig(undefined);
  assert.deepEqual(resolved.ignoreDirs, [...DEFAULT_IGNORE_DIRS]);
  assert.equal(resolved.maxFiles, 2000);
  assert.equal(resolved.maxHits, 200);
  assert.equal(DEFAULT_MAX_FILES, 2000);
  assert.equal(DEFAULT_MAX_HITS, 200);
  assert.deepEqual(resolved.notices, []);
});

test("合法值原样收下", () => {
  const resolved = resolveConfig({
    ignoreDirs: ["build"],
    maxFiles: 5,
    maxHits: 3,
  });
  assert.deepEqual(resolved.ignoreDirs, ["build"]);
  assert.equal(resolved.maxFiles, 5);
  assert.equal(resolved.maxHits, 3);
  assert.deepEqual(resolved.notices, []);
});

test("空 ignoreDirs 数组是显式选择（不忽略任何目录）", () => {
  const resolved = resolveConfig({ ignoreDirs: [] });
  assert.deepEqual(resolved.ignoreDirs, []);
  assert.deepEqual(resolved.notices, []);
});

test("非法值各回缺省并记一条 notice", () => {
  const resolved = resolveConfig({
    ignoreDirs: "node_modules",
    maxFiles: 0,
    maxHits: "200",
  });
  assert.deepEqual(resolved.ignoreDirs, [...DEFAULT_IGNORE_DIRS]);
  assert.equal(resolved.maxFiles, DEFAULT_MAX_FILES);
  assert.equal(resolved.maxHits, DEFAULT_MAX_HITS);
  assert.equal(resolved.notices.length, 3);
  assert.equal(
    resolved.notices.some((notice) => notice.includes("maxFiles")),
    true,
  );
  assert.equal(
    resolved.notices.some((notice) => notice.includes("maxHits")),
    true,
  );
  assert.equal(
    resolved.notices.some((notice) => notice.includes("ignoreDirs")),
    true,
  );
});

test("非整数与负数回缺省; 非对象整体回缺省", () => {
  const fractional = resolveConfig({ maxFiles: 1.5, maxHits: -1 });
  assert.equal(fractional.maxFiles, DEFAULT_MAX_FILES);
  assert.equal(fractional.maxHits, DEFAULT_MAX_HITS);
  const notObject = resolveConfig("x");
  assert.equal(notObject.maxFiles, DEFAULT_MAX_FILES);
  assert.equal(notObject.notices.length, 1);
});
