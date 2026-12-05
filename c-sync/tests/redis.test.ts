/**
 * 任务 2 用例：Redis 连接与降级。
 *
 * 判据: 缺省 `redisUrl` 为专用实例; 可达时 `get()` 回已连接客户端; 连不上时回 `undefined` 且只告警一次;
 * 关闭后按需重连; 全过程不抛错（不阻塞调用方）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_REDIS_URL, resolveConfig } from "../src/config.ts";
import { createRedisConnector } from "../src/redis.ts";
import { TEST_REDIS_URL, redisReachable } from "./helpers/env.ts";

const reachable = await redisReachable();

test("缺省连接串为专用实例", () => {
  assert.equal(resolveConfig().redisUrl, "redis://127.0.0.1:6379/0");
  assert.equal(DEFAULT_REDIS_URL, "redis://127.0.0.1:6379/0");
});

test("可达时拿到已连接客户端, 关闭后按需重连", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const warnings: string[] = [];
  const connector = createRedisConnector({
    ...resolveConfig({ redisUrl: TEST_REDIS_URL }),
    onUnavailable: (m) => warnings.push(m),
  });
  const first = await connector.get();
  assert.ok(first !== undefined);
  assert.equal(first.isOpen, true);
  assert.equal(await first.ping(), "PONG");
  assert.equal(connector.isAvailable(), true);
  assert.deepEqual(warnings, []);

  await connector.close();
  assert.equal(connector.isAvailable(), false);
  const again = await connector.get();
  assert.ok(again !== undefined, "关闭后应能按需重连");
  assert.equal(await again.ping(), "PONG");
  await connector.close();
});

test("连不上只告警一次且不抛错", async () => {
  const warnings: string[] = [];
  const connector = createRedisConnector({
    ...resolveConfig({
      redisUrl: "redis://127.0.0.1:6399/0",
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
    }),
    onUnavailable: (message) => warnings.push(message),
  });
  const started = Date.now();
  const first = await connector.get();
  const second = await connector.get();
  const third = await connector.get();
  const elapsed = Date.now() - started;
  assert.equal(first, undefined);
  assert.equal(second, undefined);
  assert.equal(third, undefined);
  assert.equal(connector.isAvailable(), false);
  assert.equal(
    warnings.length,
    1,
    `应只告警一次, 实际 ${String(warnings.length)} 次`,
  );
  assert.match(warnings[0] ?? "", /Redis 不可用/);
  // 降级路径不阻塞：后续调用在节流期内直接回 undefined。
  assert.ok(elapsed < 2000, `降级调用不应阻塞（实际 ${String(elapsed)}ms）`);
  await connector.close();
});
