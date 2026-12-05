/**
 * 任务 4 用例：登记、释放与只读快照。
 *
 * 判据: 登记同时写进程内表与 Redis 登记键; `status` 每次直读键空间（不缓存）并剔除到期项;
 * `unregister` 摘掉持有者且幂等; 非法入参回 `invalid`。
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
const prefix = uniquePrefix("resource");
const warnings: string[] = [];
const service = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
  { warn: (message) => warnings.push(message) },
);

test.after(async () => {
  await service.dispose();
  await clearPrefix(prefix);
});

test("登记：句柄带种类 / 键 / 持有者, 快照直读键空间", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const handle = await service.register({
    kind: "session",
    key: "sess-a",
    owner: "agent-a",
    ttlMs: 60_000,
  });
  assert.equal(handle.kind, "session");
  assert.equal(handle.key, "sess-a");
  assert.equal(handle.owner, "agent-a");
  assert.equal(handle.closed, false);
  assert.ok(typeof handle.expiresAt === "number");

  const status = await service.status({ kind: "session", key: "sess-a" });
  assert.equal(status.crossProcess, true);
  assert.equal(status.resources.length, 1);
  const resource = status.resources[0];
  assert.equal(resource?.kind, "session");
  assert.equal(resource?.key, "sess-a");
  assert.deepEqual(
    resource?.holders.map((holder) => holder.owner),
    ["agent-a"],
  );
  assert.deepEqual(warnings, []);

  // 键空间实写：登记键落在 `<前缀>reg:session:<键>` 的哈希里。
  const client = createClient({
    url: TEST_REDIS_URL,
    socket: { reconnectStrategy: false },
  });
  client.on("error", () => {});
  await client.connect();
  const hash = await client.hGetAll(`${prefix}reg:session:sess-a`);
  const values = Object.values(hash);
  assert.equal(values.length, 1);
  assert.match(values[0] ?? "", /"owner":"agent-a"/);
  const ttl = await client.pTTL(`${prefix}reg:session:sess-a`);
  assert.ok(
    ttl > 0 && ttl <= 60_000,
    `登记键应带存活时长 TTL（实际 ${String(ttl)}ms）`,
  );
  await client.close();
});

test("释放：摘掉持有者, 句柄关闭, 重复释放无副作用", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const handle = await service.register({
    kind: "queue",
    key: "job-1",
    owner: "consumer",
    ttlMs: 60_000,
    capacity: 2,
  });
  assert.equal(handle.capacity, 2);
  await service.unregister(handle);
  assert.equal(handle.closed, true);
  await service.unregister(handle);
  const status = await service.status({ kind: "queue", key: "job-1" });
  assert.deepEqual(status.resources, []);
});

test("快照不缓存：同一资源多次登记, 每次直读", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const first = await service.register({
    kind: "lock",
    key: "build",
    owner: "p1",
    ttlMs: 60_000,
  });
  const before = await service.status({ kind: "lock", key: "build" });
  assert.equal(before.resources[0]?.holders.length, 1);
  const second = await service.register({
    kind: "lock",
    key: "build",
    owner: "p2",
    ttlMs: 60_000,
  });
  const after = await service.status({ kind: "lock", key: "build" });
  assert.deepEqual(
    after.resources[0]?.holders.map((holder) => holder.owner).sort(),
    ["p1", "p2"],
  );
  await service.unregister(first);
  await service.unregister(second);
});

test("到期剔除：存活时长过后快照不再列出", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  await service.register({
    kind: "time",
    key: "cron",
    owner: "timer-a",
    ttlMs: 80,
  });
  const fresh = await service.status({ kind: "time", key: "cron" });
  assert.equal(fresh.resources.length, 1);
  assert.equal(
    fresh.resources[0]?.waiting.length,
    1,
    "到期时刻应作为时间资源的等待条目",
  );
  await new Promise((resolve) => setTimeout(resolve, 160));
  const later = await service.status({ kind: "time", key: "cron" });
  assert.deepEqual(later.resources, []);
});

test("非法入参：回 invalid 且消息以 c-sync 起头", async () => {
  await assert.rejects(
    () => service.register({ kind: "nope" as never, key: "k", owner: "o" }),
    (error: unknown) =>
      error instanceof CSyncError &&
      error.code === "invalid" &&
      /^c-sync: /.test(error.message),
  );
  await assert.rejects(
    () => service.register({ kind: "session", key: "", owner: "o" }),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
  await assert.rejects(
    () =>
      service.register({ kind: "queue", key: "q", owner: "o", capacity: 0 }),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
  await assert.rejects(
    () =>
      service.unregister({
        id: "h-unknown",
        kind: "session",
        key: "x",
        owner: "o",
        closed: false,
      }),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
});
