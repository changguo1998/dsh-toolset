/**
 * 任务 7 用例：会话上报与别名。
 *
 * 判据: `report` 分配别名并写双向映射; `aliasList` 读同一映射并给在线状态;
 * `aliasClear` 按别名 / 会话 id / 全量三路清除; 卸载时撤销本进程上报。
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
const prefix = uniquePrefix("alias");
const service = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
  { warn: () => {} },
);
const peer = createCSyncService(
  { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
  { warn: () => {} },
);

async function redisGet(key: string): Promise<string | undefined> {
  const client = createClient({
    url: TEST_REDIS_URL,
    socket: { reconnectStrategy: false },
  });
  client.on("error", () => {});
  await client.connect();
  const value = await client.get(`${prefix}${key}`);
  await client.close();
  return value ?? undefined;
}

test.after(async () => {
  await service.dispose();
  await peer.dispose();
  await clearPrefix(prefix);
});

test("上报：分配别名并写双向映射与在线登记", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const alias = await service.report("sess-a");
  assert.match(alias, /^tui-[a-z]+$/u);
  assert.equal(await redisGet(`alias:${alias}`), "sess-a");
  assert.equal(await redisGet(`aliasrev:sess-a`), alias);

  const list = await service.aliasList();
  const entry = list.find((item) => item.alias === alias);
  assert.equal(entry?.sessionId, "sess-a");
  assert.equal(entry?.online, true);

  // 幂等：同一会话再上报拿到同一别名。
  assert.equal(await service.report("sess-a"), alias);

  // 另一个进程视角：别名与在线状态都能看到。
  const peerList = await peer.aliasList();
  assert.equal(peerList.find((item) => item.alias === alias)?.online, true);
});

test("清除：按别名清除返回 1, 映射双路删除", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const alias = await service.report("sess-b");
  assert.equal(await service.aliasClear({ alias }), 1);
  assert.equal(await redisGet(`alias:${alias}`), undefined);
  assert.equal(await redisGet(`aliasrev:sess-b`), undefined);
  assert.equal(
    (await service.aliasList()).some((item) => item.alias === alias),
    false,
  );
  assert.equal(await service.aliasClear({ alias }), 0, "重复清除返回 0");
});

test("清除：按会话 id 清除; 两路不一致时不误删", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const alias = await service.report("sess-c");
  assert.equal(
    await service.aliasClear({ alias: "session-999", sessionId: "sess-c" }),
    0,
  );
  assert.equal(await service.aliasClear({ sessionId: "sess-c" }), 1);
  assert.equal(await redisGet(`alias:${alias}`), undefined);
});

test("清除：不带过滤条件时清空全部", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const first = await service.report("sess-d");
  const second = await peer.report("sess-e");
  const cleared = await service.aliasClear();
  assert.ok(cleared >= 2, `应清掉两条以上（实际 ${String(cleared)} 条）`);
  assert.equal(
    (await service.aliasList()).some(
      (item) => item.alias === first || item.alias === second,
    ),
    false,
  );
});

test("卸载即撤销：本进程上报在 dispose 后消失", async (t) => {
  if (!reachable) {
    t.skip("Redis 不可达, 记未执行");
    return;
  }
  const own = createCSyncService(
    { redisUrl: TEST_REDIS_URL, keyPrefix: prefix },
    { warn: () => {} },
  );
  const alias = await own.report("sess-f");
  assert.equal(await redisGet(`alias:${alias}`), "sess-f");
  await own.dispose();
  assert.equal(await redisGet(`alias:${alias}`), undefined);
  assert.equal(await redisGet(`aliasrev:sess-f`), undefined);
});

test("非法入参：空会话 id 回 invalid", async () => {
  await assert.rejects(
    () => service.report(""),
    (error: unknown) => error instanceof CSyncError && error.code === "invalid",
  );
});

test("降级：Redis 不可用时别名只在本进程可见且告警一次", async () => {
  const warnings: string[] = [];
  const local = createCSyncService(
    {
      redisUrl: "redis://127.0.0.1:6399/0",
      keyPrefix: uniquePrefix("alias-degraded"),
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
    },
    { warn: (message) => warnings.push(message) },
  );
  const alias = await local.report("sess-local");
  assert.match(alias, /^tui-[a-z]+$/u);
  const list = await local.aliasList();
  assert.equal(
    list.find((item) => item.alias === alias)?.sessionId,
    "sess-local",
  );
  assert.equal(list.find((item) => item.alias === alias)?.online, true);
  assert.equal(await local.aliasClear({ alias }), 1);
  assert.deepEqual(await local.aliasList(), []);
  assert.equal(
    warnings.length,
    1,
    `应只告警一次（实际 ${String(warnings.length)} 次）`,
  );
  await local.dispose();
});
