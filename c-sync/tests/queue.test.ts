/**
 * 任务 5 用例：取号等待与唤醒。
 *
 * 判据: 有序集合按到达时间与序号排（FIFO）; 到号摘除并经 `wake` 通知; 截止时间到回 `timeout`;
 * 等待中被释放回 `closed`; 唤醒投递的信号可在快照里看到; Redis 不可用时队列退化为进程内实现。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createCSyncService } from "../src/service.ts";
import { CSyncError } from "../src/types.ts";
import {
  TEST_REDIS_URL,
  clearPrefix,
  redisReachable,
  uniquePrefix,
} from "./helpers/env.ts";

const reachable = await redisReachable();
const prefix = uniquePrefix("queue");
const warnings: string[] = [];
const service = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix, pollIntervalMs: 10 },
  { warn: (message) => warnings.push(message) },
);

test.after(async () => {
  await service.dispose();
  await clearPrefix(prefix);
});

test("取号：队首当场领号, 号码递增", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const queue = await service.register({
    kind: "queue",
    key: "job-fifo",
    owner: "consumer-a",
  });
  const first = await service.allocate(queue, 1, 1_000);
  assert.deepEqual(first, [1]);
  const status = await service.status({ kind: "queue", key: "job-fifo" });
  assert.equal(status.resources[0]?.issued, 1);
  assert.equal(status.resources[0]?.capacity, 1);
  assert.deepEqual(status.resources[0]?.waiting, []);
  await service.wake(queue);
  const second = await service.allocate(queue, 1, 1_000);
  assert.deepEqual(second, [2]);
  await service.wake(queue);
  await service.unregister(queue);
});

test("等待：容量占满时排队, wake 后到号", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = await service.register({
    kind: "queue",
    key: "job-wait",
    owner: "holder",
  });
  const waiter = await service.register({
    kind: "queue",
    key: "job-wait",
    owner: "waiter",
  });
  assert.deepEqual(await service.allocate(holder, 1, 1_000), [1]);

  let settled = false;
  const started = Date.now();
  const pending = service.allocate(waiter, 1, 5_000).then((tickets) => {
    settled = true;
    return tickets;
  });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(settled, false, "容量占满时应排队等待, 不立即领号");
  const waiting = await service.status({ kind: "queue", key: "job-wait" });
  assert.equal(waiting.resources[0]?.waiting.length, 1);
  assert.equal(waiting.resources[0]?.issued, 1);

  await service.wake(holder, { released: "holder" });
  const tickets = await pending;
  const waited = Date.now() - started;
  assert.deepEqual(tickets, [2]);
  assert.ok(waited >= 100, `应等待至少 100ms（实际 ${String(waited)}ms）`);
  const after = await service.status({ kind: "queue", key: "job-wait" });
  assert.deepEqual(after.resources[0]?.waiting, [], "到号即摘除");
  assert.deepEqual(after.resources[0]?.lastSignal, { released: "holder" });
  await service.unregister(holder);
  await service.unregister(waiter);
});

test("FIFO：先到先领号", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = await service.register({
    kind: "queue",
    key: "job-order",
    owner: "holder",
  });
  const earlier = await service.register({
    kind: "queue",
    key: "job-order",
    owner: "earlier",
  });
  const later = await service.register({
    kind: "queue",
    key: "job-order",
    owner: "later",
  });
  assert.deepEqual(await service.allocate(holder, 1, 1_000), [1]);

  const order: string[] = [];
  const earlierPending = service.allocate(earlier, 1, 5_000).then((tickets) => {
    order.push(`earlier:${tickets.join(",")}`);
    return tickets;
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const laterPending = service.allocate(later, 1, 5_000).then((tickets) => {
    order.push(`later:${tickets.join(",")}`);
    return tickets;
  });
  await new Promise((resolve) => setTimeout(resolve, 80));

  await service.wake(holder);
  await earlierPending;
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(order, ["earlier:2"], "第一个空位归先到者, 后到者继续等");
  await service.wake(earlier);
  await laterPending;
  assert.deepEqual(order, ["earlier:2", "later:3"]);

  await service.unregister(holder);
  await service.unregister(earlier);
  await service.unregister(later);
});

test("超时：等了没等到回 timeout 并摘除等待条目", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = await service.register({
    kind: "queue",
    key: "job-timeout",
    owner: "holder",
  });
  const waiter = await service.register({
    kind: "queue",
    key: "job-timeout",
    owner: "waiter",
  });
  assert.deepEqual(await service.allocate(holder, 1, 1_000), [1]);
  await assert.rejects(
    () => service.allocate(waiter, 1, 120),
    (error: unknown) =>
      error instanceof CSyncError &&
      error.code === "timeout" &&
      /^c-sync: /.test(error.message),
  );
  const status = await service.status({ kind: "queue", key: "job-timeout" });
  assert.deepEqual(status.resources[0]?.waiting, []);
  await service.unregister(holder);
  await service.unregister(waiter);
});

test("等待中被释放：回 closed", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = await service.register({
    kind: "queue",
    key: "job-closed",
    owner: "holder",
  });
  const waiter = await service.register({
    kind: "queue",
    key: "job-closed",
    owner: "waiter",
  });
  assert.deepEqual(await service.allocate(holder, 1, 1_000), [1]);
  const pending = service.allocate(waiter, 1, 5_000);
  await new Promise((resolve) => setTimeout(resolve, 80));
  await service.unregister(waiter);
  await assert.rejects(
    () => pending,
    (error: unknown) => error instanceof CSyncError && error.code === "closed",
  );
  await service.unregister(holder);
});

test("一次取多号：容量足够时按数量发号", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const queue = await service.register({
    kind: "queue",
    key: "job-batch",
    owner: "batch",
    capacity: 3,
  });
  assert.deepEqual(await service.allocate(queue, 2, 1_000), [1, 2]);
  await assert.rejects(
    () => service.allocate(queue, 2, 80),
    (error: unknown) => error instanceof CSyncError && error.code === "timeout",
    "剩余容量 1 时取 2 个号应等不到",
  );
  await service.wake(queue);
  await service.wake(queue);
  await service.wake(queue);
  assert.deepEqual(await service.allocate(queue, 3, 1_000), [3, 4, 5]);
  await service.unregister(queue);
});

test("降级：Redis 不可用时队列用进程内实现且告警一次", async () => {
  const degradedWarnings: string[] = [];
  const local = createCSyncService(
    {
      redisUrl: "redis://127.0.0.1:6399/0",
      keyPrefix: uniquePrefix("queue-degraded"),
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
      pollIntervalMs: 5,
    },
    { warn: (message) => degradedWarnings.push(message) },
  );
  const queue = await local.register({
    kind: "queue",
    key: "local-job",
    owner: "local",
  });
  assert.deepEqual(await local.allocate(queue, 1, 500), [1]);
  await local.wake(queue);
  assert.deepEqual(await local.allocate(queue, 1, 500), [2]);
  const status = await local.status({ kind: "queue", key: "local-job" });
  assert.equal(status.crossProcess, false);
  assert.equal(
    degradedWarnings.length,
    1,
    `应只告警一次（实际 ${String(degradedWarnings.length)} 次）`,
  );
  await local.dispose();
});
