/**
 * 位置表示法用例（`c-file/src/positions.ts`）。
 *
 * 判据: 范围换算后行列 1 基且结构为 `{ path, start, end }`; 紧凑文本同行为
 *   `path:行号`、跨行为 `path:起行-止行`; 位置键只认起点。
 *
 * 边界: 纯函数, 不读文件、不碰解析面。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  isSameLocation,
  locationKey,
  renderLocation,
  toLocation,
} from "../src/positions.ts";

test("toLocation: 范围换算成 start / end 行列", () => {
  const location = toLocation("/a/b.ts", {
    startLine: 3,
    startCol: 5,
    endLine: 9,
    endCol: 2,
  });
  assert.deepEqual(location, {
    path: "/a/b.ts",
    start: { line: 3, column: 5 },
    end: { line: 9, column: 2 },
  });
});

test("toLocation: 范围缺失回落到第 1 行", () => {
  const location = toLocation("/a/b.ts", undefined);
  assert.deepEqual(location.start, { line: 1, column: 1 });
  assert.deepEqual(location.end, { line: 1, column: 1 });
});

test("renderLocation: 跨行写起行-止行, 同行写行号", () => {
  const multi = toLocation("/a/b.ts", {
    startLine: 3,
    startCol: 1,
    endLine: 9,
    endCol: 2,
  });
  assert.equal(renderLocation(multi), "/a/b.ts:3-9");
  const single = toLocation("/a/b.ts", {
    startLine: 7,
    startCol: 4,
    endLine: 7,
    endCol: 8,
  });
  assert.equal(renderLocation(single), "/a/b.ts:7");
});

test("locationKey 与 isSameLocation 只认起点", () => {
  const left = toLocation("/a/b.ts", {
    startLine: 3,
    startCol: 5,
    endLine: 4,
    endCol: 1,
  });
  const right = toLocation("/a/b.ts", {
    startLine: 3,
    startCol: 5,
    endLine: 30,
    endCol: 9,
  });
  assert.equal(locationKey(left), locationKey(right));
  assert.equal(isSameLocation(left, right), true);
  const other = toLocation("/a/b.ts", {
    startLine: 3,
    startCol: 6,
    endLine: 3,
    endCol: 6,
  });
  assert.equal(isSameLocation(left, other), false);
});
