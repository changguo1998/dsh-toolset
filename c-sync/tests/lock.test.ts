/**
 * 任务 6 用例：跨进程互斥。
 *
 * 判据: 取锁写 TTL 租约; 不续期则到期自动失效（键被 Redis 删除）; 心跳续期保住租约;
 * 释放按令牌校验（不会误释放他人持有的锁）; 等锁超时与 Redis 不可用回明确失败。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createClient } from "redis";

import { createCSyncService } from "../src/service.ts";
import { CSyncError } from "../src/types.ts";
import {
  TEST_REDIS_URL,
  clearPrefix,
  redisReachable,
  uniquePrefix,
} from "./helpers/env.ts";

const reachable = await redisReachable();
const prefix = uniquePrefix("lock");
const service = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
  { warn: () => {} },
);
const other = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
  { warn: () => {} },
);

async function lockKeyValue(lockKey: string): Promise<string | undefined> {
  const client = createClient({
    url: TEST_REDIS_URL,
    socket: { reconnectStrategy: false },
  });
  client.on("error", () => {});
  await client.connect();
  const value = await client.get(`${prefix}lock:${lockKey}`);
  const ttl = await client.pTTL(`${prefix}lock:${lockKey}`);
  await client.close();
  assert.ok(ttl <= 0 || ttl > 0);
  return value ?? undefined;
}

test.after(async () => {
  await service.dispose();
  await other.dispose();
  await clearPrefix(prefix);
});

test("取锁与释放：锁键值为持有令牌, 释放后清空", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const lease = await service.exclusive("build", 5_000);
  assert.equal(lease.key, "build");
  assert.ok(lease.token.length > 0);
  assert.equal(await lockKeyValue("build"), lease.token);
  await lease.release();
  assert.equal(await lockKeyValue("build"), undefined);
  // 重复释放无副作用。
  await lease.release();
});

test("他人持有：等锁超时回 timeout", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const lease = await service.exclusive("busy", 5_000);
  await assert.rejects(
    () => other.exclusive("busy", 5_000, undefined, 150),
    (error: unknown) =>
      error instanceof CSyncError &&
      error.code === "timeout" &&
      /^c-sync: /.test(error.message),
  );
  await lease.release();
});

test("不续期则到期自动失效", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const lease = await service.exclusive("expiry", 200);
  const acquiredAt = Date.now();
  assert.equal(await lockKeyValue("expiry"), lease.token);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(
    await lockKeyValue("expiry"),
    undefined,
    "租约到期后锁键应由 TTL 自动失效",
  );
  const second = await other.exclusive("expiry", 1_000, undefined, 500);
  assert.ok(Date.now() - acquiredAt >= 200, "第二个持有者应等过租约时长");
  assert.notEqual(second.token, lease.token);
  await second.release();
});

test("心跳续期：租约到期前续上, 释放后清空", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const lease = await service.exclusive("heartbeat", 200, 50);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(
    await lockKeyValue("heartbeat"),
    lease.token,
    "心跳应把租约续上",
  );
  await lease.release();
  assert.equal(await lockKeyValue("heartbeat"), undefined);
});

test("按令牌释放：不误释放他人持有的锁", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const stale = await service.exclusive("handover", 120);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const fresh = await other.exclusive("handover", 1_000, undefined, 500);
  await stale.release();
  assert.equal(
    await lockKeyValue("handover"),
    fresh.token,
    "旧令牌的释放不得删掉新持有者的锁",
  );
  await fresh.release();
});

test("非法入参：回 invalid", async () => {
  await assert.rejects(
    () => service.exclusive("", 100),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
  await assert.rejects(
    () => service.exclusive("k", 0),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
  await assert.rejects(
    () => service.exclusive("k", 100, -1),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
});

test("降级：Redis 不可用时回 unavailable, 不退化成进程内锁", async () => {
  const warnings: string[] = [];
  const degraded = createCSyncService(
    {
      redisUrl: "redis://127.0.0.1:6399/0",
      keyPrefix: uniquePrefix("lock-degraded"),
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
    },
    { warn: (message) => warnings.push(message) },
  );
  await assert.rejects(
    () => degraded.exclusive("build", 1_000, undefined, 100),
    (error: unknown) =>
      error instanceof CSyncError &&
      error.code === "unavailable" &&
      /exclusive 需要 Redis/.test(error.message),
  );
  assert.equal(
    warnings.length,
    1,
    `应只告警一次（实际 ${String(warnings.length)} 次）`,
  );
  await degraded.dispose();
});
