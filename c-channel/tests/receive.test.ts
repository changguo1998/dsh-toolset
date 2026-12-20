/**
 * 用例：接收（一次全取、按消息 id 去重、启动清空、读取不删、缓冲兜底）。
 *
 * 判据: 一次全取本次会话期间到达的消息（不分页、无游标、不设条数上限）; 同一消息 id 只回
 *   一条; 重复读结果一致且不删消息; 会话启动前的历史消息读不到（启动清空）; 发送方登记消失
 *   后仍能从本地缓冲读出; 只读本会话那格。口径见 `PLAN.md` 第 7 节定稿结论第 5、7 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import { formatSeq, type ChannelMessageRecord } from "../src/message.ts";
import { CChannelService } from "../src/service.ts";
import {
  FakeCSync,
  FakeSessions,
  childSession,
  rewindSession,
  sideSession,
  topSession,
} from "./helpers/fakes.ts";

/** 造服务面。 */
function makeService(sync: FakeCSync, sessions = new FakeSessions()) {
  const warningsOnce: string[] = [];
  const service = new CChannelService({
    config: resolveConfig({ sessionId: "s-root", keyPrefix: "test/inbox/" }),
    warn: () => undefined,
    warnOnce: (_key, message) => warningsOnce.push(message),
    getSync: () => sync,
    getSessions: () => sessions,
  });
  return { service, sessions, warningsOnce };
}

/** 造一条记录。 */
function record(
  seq: number,
  overrides: Partial<ChannelMessageRecord> = {},
): ChannelMessageRecord {
  return {
    id: `m-${String(seq)}`,
    seq: formatSeq(seq),
    from: "s-peer",
    to: "s-root",
    text: `正文 ${String(seq)}`,
    at: 1_700_000_000_000 + seq,
    ...overrides,
  };
}

test("接收: 一次全取, 按序号升序, 不分页不截断", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive(); // 先跑启动清空, 让启动位落在过去
  for (const seq of [3, 1, 2]) {
    sync.seedQueue(`test/inbox/s-root/${formatSeq(seq)}`, record(seq));
  }
  const messages = await service.receive();
  assert.deepEqual(
    messages.map((message) => message.id),
    ["m-1", "m-2", "m-3"],
  );
  assert.equal(messages[0]?.from, "s-peer");
  assert.equal(messages[0]?.to, "s-root");
});

test("接收: 同一消息 id 只回一条（按 id 去重）", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive();
  const duplicated = record(1);
  sync.seedQueue(`test/inbox/s-root/${formatSeq(1)}`, duplicated);
  sync.seedQueue(`test/inbox/s-root/${formatSeq(2)}`, {
    ...duplicated,
    seq: formatSeq(2),
  });
  const messages = await service.receive();
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.id, "m-1");
});

test("接收: 读取不删消息, 重复读结果一致", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive();
  sync.seedQueue(`test/inbox/s-root/${formatSeq(1)}`, record(1));
  const first = await service.receive();
  const second = await service.receive();
  assert.deepEqual(first, second);
  assert.equal(
    [...sync.slots.keys()].filter((key) =>
      key.startsWith("queue\u0000test/inbox/s-root/"),
    ).length,
    1,
    "读取不动登记",
  );
});

test("接收: 只看本会话那格, 别人的收件箱读不出来", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive();
  sync.seedQueue(
    `test/inbox/s-other/${formatSeq(1)}`,
    record(1, { to: "s-other" }),
  );
  assert.deepEqual(await service.receive(), []);
});

test("启动清空: 会话启动之前到达的消息读不到", async () => {
  const sync = new FakeCSync();
  // 消息先到（比根会话启动更早）。
  sync.seedQueue(
    `test/inbox/s-root/${formatSeq(1)}`,
    record(1, { at: sync.now() - 5_000 }),
  );
  const { service } = makeService(sync);
  service.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await service.receive(), []);
  assert.deepEqual(
    sync.signalOf("test/inbox/s-root"),
    { epoch: sync.now() },
    "启动位写进不带序号的键",
  );
});

test("启动清空: 启动后到达的消息照常读到", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive();
  sync.seedQueue(
    `test/inbox/s-root/${formatSeq(1)}`,
    record(1, { at: sync.now() + 10 }),
  );
  const messages = await service.receive();
  assert.deepEqual(
    messages.map((message) => message.id),
    ["m-1"],
  );
});

test("缓冲兜底: 消息登记被释放后仍能读出（发送方进程退出）", async () => {
  const sync = new FakeCSync();
  const { service } = makeService(sync);
  await service.receive();
  const key = `test/inbox/s-root/${formatSeq(1)}`;
  sync.seedQueue(key, record(1));
  assert.equal((await service.receive()).length, 1);
  // 模拟发送方释放登记（跨进程里它的句柄随进程退出消失）。
  sync.slots.delete(`queue\u0000${key}`);
  const after = await service.receive();
  assert.deepEqual(
    after.map((message) => message.id),
    ["m-1"],
    "缓冲里留一份, 不会因为对方释放就丢消息",
  );
});

test("拉取失败: 空收件箱回空并告警一次（不静默吞掉不可用）", async () => {
  const failing = new FakeCSync({ failStatus: true });
  const second = makeService(failing);
  const messages = await second.service.receive();
  assert.deepEqual(messages, []);
  assert.equal(second.warningsOnce.length, 1);
  assert.match(second.warningsOnce[0] ?? "", /收件箱拉取失败/u);
});

test("取不到根会话: receive 抛明示例外", async () => {
  const sync = new FakeCSync();
  const service = new CChannelService({
    config: resolveConfig({ keyPrefix: "test/inbox/" }),
    warn: () => undefined,
    warnOnce: () => undefined,
    getSync: () => sync,
    getSessions: () => new FakeSessions(),
  });
  await assert.rejects(service.receive(), /取不到本会话的根会话/u);
});

test("根会话取顶层会话（子代理会话不参与）", async () => {
  const sync = new FakeCSync();
  const sessions = new FakeSessions({
    "s-child": {
      id: "s-child",
      header: { id: "s-child", createdAt: 1, origin: "subagent" },
    },
    "s-root": topSession("s-root", 5),
  });
  const { service } = makeService(sync, sessions);
  await service.receive();
  assert.equal(service.rootSessionId, "s-root");
  assert.ok(sync.signalOf("test/inbox/s-root") !== undefined);
});

test("根会话排除 side 会话，保留 rewind（配置未钉住时按顶层候选）", async () => {
  const sync = new FakeCSync();
  const sessions = new FakeSessions({
    "s-side": sideSession("s-side", 1),
    "s-rewind": rewindSession("s-rewind", 3),
  });
  const service = new CChannelService({
    config: resolveConfig({ keyPrefix: "test/inbox/" }),
    warn: () => undefined,
    warnOnce: () => undefined,
    getSync: () => sync,
    getSessions: () => sessions,
  });
  await service.receive();
  assert.equal(service.rootSessionId, "s-rewind");
  assert.ok(sync.signalOf("test/inbox/s-rewind") !== undefined);
});

test("根会话候选全为 side / 子代理: receive 抛明示例外（不回落到被排除会话）", async () => {
  const sync = new FakeCSync();
  const sessions = new FakeSessions({
    "s-side": sideSession("s-side", 1),
    "s-child": childSession("s-child", 2),
  });
  const service = new CChannelService({
    config: resolveConfig({ keyPrefix: "test/inbox/" }),
    warn: () => undefined,
    warnOnce: () => undefined,
    getSync: () => sync,
    getSessions: () => sessions,
  });
  assert.equal(service.rootSessionId, undefined);
  await assert.rejects(service.receive(), /取不到本会话的根会话/u);
});
