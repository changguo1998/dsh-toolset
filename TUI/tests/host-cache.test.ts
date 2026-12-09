// TUI/tests/host-cache.test.ts — 缓存命中判定读面
//
// 覆盖：回执形状守卫（只收已知 state 与有限数值、tolerance 必需）、服务缺失 / 抛错 → undefined。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cacheJudgeOf,
  readCacheJudge,
  type CacheHitMonitorLike,
} from "../src/app/adapter/host-cache.ts";

test("cacheJudgeOf：合法回执归一化", () => {
  assert.deepEqual(
    cacheJudgeOf({
      state: "stale",
      lastHitRate: 0.42,
      runMinHitRate: 0.3,
      tolerance: 0.2,
    }),
    { state: "stale", lastHitRate: 0.42, runMinHitRate: 0.3, tolerance: 0.2 },
  );
  // 未知 state 丢弃，数值缺失留 undefined
  const loose = cacheJudgeOf({ state: "weird", tolerance: 0.1 });
  assert.equal(loose?.state, undefined);
  assert.equal(loose?.lastHitRate, undefined);
});

test("cacheJudgeOf：非对象 / 缺 tolerance / 非法数值 → undefined", () => {
  assert.equal(cacheJudgeOf(null), undefined);
  assert.equal(cacheJudgeOf("x"), undefined);
  assert.equal(cacheJudgeOf({ state: "normal" }), undefined);
  assert.equal(
    cacheJudgeOf({ tolerance: Number.NaN, lastHitRate: "0.5" })?.lastHitRate,
    undefined,
  );
});

test("readCacheJudge：缺面 / 无会话 / 抛错 → undefined", () => {
  const monitor: CacheHitMonitorLike = {
    summary: () => ({ state: "normal", tolerance: 0.2 }),
  };
  assert.equal(readCacheJudge(monitor, "s1")?.state, "normal");
  assert.equal(readCacheJudge(undefined, "s1"), undefined);
  assert.equal(readCacheJudge(monitor, ""), undefined);
  const throwing: CacheHitMonitorLike = {
    summary: () => {
      throw new Error("boom");
    },
  };
  assert.equal(readCacheJudge(throwing, "s1"), undefined);
});
