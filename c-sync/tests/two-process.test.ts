/**
 * 任务 9 用例：两进程联调（同一 Redis）。
 *
 * 判据: 两个独立进程经同一 Redis 完成 —— 登记对另一进程可见、取号等待与 wake 唤醒、锁不续期到期自动失效、
 * 别名增删跨进程可见。用例内部用 `node:child_process` 起 worker, 不依赖外部终端。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createClient } from "redis";

import { createCSyncService } from "../src/service.ts";
import {
  TEST_REDIS_URL,
  clearPrefix,
  redisReachable,
  uniquePrefix,
} from "./helpers/env.ts";
import { spawnWorker, type WorkerHandle } from "./helpers/worker-client.ts";

const reachable = await redisReachable();
const prefix = uniquePrefix("two-process");
const warnings: string[] = [];
const service = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix, pollIntervalMs: 10 },
  { warn: (message) => warnings.push(message) },
);
const workers: WorkerHandle[] = [];

function start(scenario: string, env?: Record<string, string>): WorkerHandle {
  const worker = spawnWorker(scenario, {
    redisUrl: TEST_REDIS_URL,
    keyPrefix: prefix,
    ...(env !== undefined ? { env } : {}),
  });
  workers.push(worker);
  return worker;
}

async function stopWorker(worker: WorkerHandle): Promise<void> {
  worker.send("exit");
  const code = await worker.waitExit();
  if (code === null) worker.kill();
}

test.after(async () => {
  for (const worker of workers) worker.kill();
  await service.dispose();
  await clearPrefix(prefix);
});

test("登记：一个进程登记, 另一个进程可见", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const worker = start("register-session");
  const registered = await worker.waitFor("registered");
  const handleId = String(registered.data["handleId"]);
  assert.ok(handleId.length > 0);

  const status = await service.status({ kind: "session", key: "sess-A" });
  assert.equal(status.crossProcess, true);
  assert.equal(status.resources.length, 1);
  assert.equal(status.resources[0]?.kind, "session");
  assert.equal(status.resources[0]?.key, "sess-A");
  assert.deepEqual(
    status.resources[0]?.holders.map((holder) => holder.owner),
    ["proc-A"],
  );
  assert.equal(status.resources[0]?.holders[0]?.handleId, handleId);

  await stopWorker(worker);
  const after = await service.status({ kind: "session", key: "sess-A" });
  assert.deepEqual(after.resources, [], "进程退出释放登记后不再列出");
});

test("取号等待与唤醒：B 等 A 归还号位", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = start("hold-ticket");
  const allocatedByA = await holder.waitFor("allocated");
  assert.deepEqual(allocatedByA.data["tickets"], [1]);

  const waiter = start("wait-ticket");
  await waiter.waitFor("enqueuing");
  let waiterDone = false;
  const waiterAllocated = waiter.waitFor("allocated", 10_000).then((event) => {
    waiterDone = true;
    return event;
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(waiterDone, false, "容量被 A 占满时 B 应在等待");

  const waitingStatus = await service.status({ kind: "queue", key: "job" });
  assert.equal(waitingStatus.resources[0]?.issued, 1);
  assert.equal(waitingStatus.resources[0]?.waiting.length, 1);

  holder.send("wake");
  await holder.waitFor("woken");
  const allocatedByB = await waiterAllocated;
  assert.deepEqual(allocatedByB.data["tickets"], [2]);
  const waitedMs = Number(allocatedByB.data["waitedMs"]);
  assert.ok(
    waitedMs >= 100,
    `B 应等过 100ms 才到号（实际 ${String(waitedMs)}ms）`,
  );

  const afterStatus = await service.status({ kind: "queue", key: "job" });
  assert.deepEqual(afterStatus.resources[0]?.lastSignal, { from: "proc-A" });
  assert.deepEqual(afterStatus.resources[0]?.waiting, []);

  await stopWorker(waiter);
  await stopWorker(holder);
});

test("锁到期：不续期的租约由 TTL 自动失效, 另一进程随即取到", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const holder = start("lock-hold", { CSYNC_TEST_LEASE_MS: "250" });
  const locked = await holder.waitFor("locked");
  const token = String(locked.data["token"]);
  assert.ok(token.length > 0);

  const client = createClient({
    url: TEST_REDIS_URL,
    socket: { reconnectStrategy: false },
  });
  client.on("error", () => {});
  await client.connect();
  assert.equal(await client.get(`${prefix}lock:shared-lock`), token);
  const ttl = await client.pTTL(`${prefix}lock:shared-lock`);
  assert.ok(
    ttl > 0 && ttl <= 250,
    `租约 TTL 应在 250ms 内（实际 ${String(ttl)}ms）`,
  );

  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(
    await client.get(`${prefix}lock:shared-lock`),
    null,
    "不续期则锁键到期消失",
  );

  const localLease = await service.exclusive(
    "shared-lock",
    1_000,
    undefined,
    1_000,
  );
  assert.notEqual(localLease.token, token);
  assert.equal(await client.get(`${prefix}lock:shared-lock`), localLease.token);
  await localLease.release();
  await client.close();
  await stopWorker(holder);
});

test("别名增删：跨进程可见, 清除后消失", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const reporter = start("report-alias");
  const reported = await reporter.waitFor("reported");
  const alias = String(reported.data["alias"]);
  assert.match(alias, /^tui-[a-z]+$/u);

  const list = await service.aliasList();
  const entry = list.find((item) => item.alias === alias);
  assert.equal(entry?.sessionId, "sess-A");
  assert.equal(entry?.online, true);

  assert.equal(await service.aliasClear({ alias }), 1);
  assert.equal(
    (await service.aliasList()).some((item) => item.alias === alias),
    false,
  );
  assert.equal(await service.aliasClear({ alias }), 0);

  // 再上报一次, 由 worker 自己清除, 验证另一侧的清除同样落到同一映射。
  const second = start("report-alias");
  const reportedAgain = await second.waitFor("reported");
  const aliasAgain = String(reportedAgain.data["alias"]);
  // 命名取词由会话 id 决定（2026-12-12 口径）：同一会话清除后重报得回同一个别名。
  assert.equal(aliasAgain, alias);
  second.send("clear");
  const cleared = await second.waitFor("cleared");
  assert.equal(cleared.data["count"], 1);
  assert.equal(
    (await service.aliasList()).some((item) => item.alias === aliasAgain),
    false,
  );

  await stopWorker(second);
  await stopWorker(reporter);
});
