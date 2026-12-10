/**
 * 任务 1 用例：配置归一与键空间分区。
 *
 * 判据: 缺省 redisUrl 为专用实例 `redis://127.0.0.1:6379/0`; 五类资源的键名只经 `createKeys` 生成,
 * 前缀可注入; 等待队列 score 同刻按序号排; TTL 口径缺省不过期。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_KEY_PREFIX,
  DEFAULT_REDIS_URL,
  resolveConfig,
} from "../src/config.ts";
import { createKeys, formatAlias, queueScore, ttlMs } from "../src/keys.ts";

test("配置缺省值：专用实例与固定前缀", () => {
  const config = resolveConfig();
  assert.equal(config.redisUrl, "redis://127.0.0.1:6379/0");
  assert.equal(config.redisUrl, DEFAULT_REDIS_URL);
  assert.equal(config.keyPrefix, "dshtoolset:csync:v1:");
  assert.equal(config.keyPrefix, DEFAULT_KEY_PREFIX);
  assert.equal(config.connectTimeoutMs, 500);
  assert.equal(config.connectTimeoutMs, DEFAULT_CONNECT_TIMEOUT_MS);
  assert.deepEqual(
    resolveConfig({
      redisUrl: "redis://127.0.0.1:6379/15",
      keyPrefix: "t:",
      connectTimeoutMs: 50,
    }),
    {
      redisUrl: "redis://127.0.0.1:6379/15",
      keyPrefix: "t:",
      connectTimeoutMs: 50,
      retryIntervalMs: 5000,
      pollIntervalMs: 20,
      presenceTtlMs: 60000,
    },
  );
});

test("配置非法值：早暴露", () => {
  assert.throws(() => resolveConfig({ redisUrl: "" }), /redisUrl/);
  assert.throws(() => resolveConfig({ keyPrefix: "" }), /keyPrefix/);
  assert.throws(
    () => resolveConfig({ connectTimeoutMs: -1 }),
    /connectTimeoutMs/,
  );
});

test("键空间：五类资源各一个键形态", () => {
  const keys = createKeys("t:");
  assert.equal(keys.registration("queue", "job"), "t:reg:queue:job");
  assert.equal(keys.queue("queue", "job"), "t:q:queue:job");
  assert.equal(keys.queueMeta("queue", "job"), "t:qmeta:queue:job");
  assert.equal(keys.queueTicket("queue", "job"), "t:qticket:queue:job");
  assert.equal(keys.lock("build"), "t:lock:build");
  assert.equal(keys.time("cron"), "t:time:cron");
  assert.equal(keys.alias("session-1"), "t:alias:session-1");
  assert.equal(keys.aliasReverse("sess-a"), "t:aliasrev:sess-a");
  assert.equal(keys.aliasSeq(), "t:aliasseq");
  assert.equal(keys.wakeChannel("queue", "job"), "t:wake:queue:job");
});

test("键空间：前缀隔离, 别名三类不互相串", () => {
  const a = createKeys("p1:");
  const b = createKeys("p2:");
  assert.notEqual(a.lock("k"), b.lock("k"));
  assert.notEqual(a.alias("x"), a.aliasReverse("x"));
  assert.notEqual(a.alias("x"), a.aliasSeq());
  assert.ok(a.lock("k").startsWith("p1:"));
});

test("等待队列 score：同刻到达按序号先后", () => {
  assert.ok(queueScore(1000, 1) < queueScore(1000, 2));
  assert.ok(queueScore(999, 999) < queueScore(1000, 0));
  assert.equal(queueScore(1000, 0), 1000);
  assert.throws(() => queueScore(Number.NaN, 0), /到达时刻/);
});

test("TTL 口径：缺省与零表示不过期", () => {
  assert.equal(ttlMs(undefined), undefined);
  assert.equal(ttlMs(0), undefined);
  assert.equal(ttlMs(-5), undefined);
  assert.equal(ttlMs(1500.4), 1500);
  assert.equal(ttlMs(0.2), 1);
});

test("别名格式固定", () => {
  assert.equal(formatAlias(1), "session-1");
  assert.equal(formatAlias(0), "session-0");
});
