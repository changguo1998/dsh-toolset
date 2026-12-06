/**
 * 用例：后台拉取（5 秒一轮、单飞、卸载停表）与退出清理。
 *
 * 判据: 定时器按 `pollIntervalMs`（缺省 5000）走 cSync 的进程内底座; 一轮未完时后到的触发
 *   跳过（单飞）; 卸载后不再起轮且表和句柄都摘掉（幂等）; 目标会话在宿主 `sessions` 取不到
 *   即认定退出并释放发给它的消息; 跨进程目标不进巡查（不误删）。口径见 `PLAN.md` 第 7 节
 *   定稿结论第 6、8 条与第 5 节风险 5。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import { formatSeq } from "../src/message.ts";
import { CChannelService } from "../src/service.ts";
import { FakeCSync, FakeSessions, topSession } from "./helpers/fakes.ts";

/** 造服务面（可钉 peer 在线）。 */
function makeService(options: {
  sync: FakeCSync;
  sessions?: FakeSessions;
  pollIntervalMs?: number;
}) {
  const warnings: string[] = [];
  const service = new CChannelService({
    config: resolveConfig({
      sessionId: "s-root",
      keyPrefix: "test/inbox/",
      pollIntervalMs: options.pollIntervalMs ?? 5000,
    }),
    warn: (message) => warnings.push(message),
    warnOnce: (_key, message) => warnings.push(message),
    getSync: () => options.sync,
    getSessions: () => options.sessions,
  });
  return { service, warnings };
}

/** 等一轮异步动作落定。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test("定时器: 按 5000 毫秒一轮, 每轮把新消息并入缓冲", async () => {
  const sync = new FakeCSync();
  const { service } = makeService({ sync });
  service.start();
  await settle();
  assert.equal(service.poller.active, true);
  assert.equal(sync.clock.pending, 1, "一个 interval 句柄");

  sync.seedQueue(`test/inbox/s-root/${formatSeq(1)}`, {
    id: "m-1",
    seq: formatSeq(1),
    from: "s-peer",
    to: "s-root",
    text: "定时拉到的",
    at: sync.now(),
  });
  sync.clock.advance(5000);
  await settle();
  // 拉到的消息进了缓冲: 即便随后登记消失仍能读出（见 receive.test.ts 的缓冲用例）。
  const messages = await service.receive();
  assert.deepEqual(
    messages.map((message) => message.id),
    ["m-1"],
  );
  assert.equal(service.poller.running, false);
  await service.dispose();
  assert.equal(sync.clock.pending, 0);
  assert.equal(service.poller.active, false);
});

test("单飞: 一轮未完时后到的触发跳过", async () => {
  const sync = new FakeCSync();
  let concurrent = 0;
  let maxConcurrent = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const service = new CChannelService({
    config: resolveConfig({ sessionId: "s-root", keyPrefix: "test/inbox/" }),
    warn: () => undefined,
    warnOnce: () => undefined,
    getSync: () => sync,
    getSessions: () => undefined,
  });
  const poller = service.poller;
  // 直接驱动轮次: 用服务面的 tick 换成阻塞版, 断言重入被挡住。
  const original = service.tick.bind(service);
  let calls = 0;
  service.tick = async (): Promise<void> => {
    calls += 1;
    concurrent += 1;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    if (calls === 1) await gate;
    concurrent -= 1;
    await original();
  };
  poller.start();
  sync.clock.advance(5000);
  await settle();
  assert.equal(service.poller.running, true, "首轮还在飞");
  sync.clock.advance(5000);
  await settle();
  assert.equal(calls, 1, "在飞时后到的触发被跳过");
  release?.();
  await settle();
  assert.equal(maxConcurrent, 1);
  await service.dispose();
});

test("退出清理: 目标从宿主 sessions 取不到即释放发给它的消息", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-peer", online: true }],
  });
  const sessions = new FakeSessions({ "s-peer": topSession("s-peer") });
  const { service, warnings } = makeService({ sync, sessions });
  await service.send({ target: "A1", text: "喂" });
  const messageKey = `test/inbox/s-peer/${formatSeq(1)}`;
  assert.ok(sync.signalOf(messageKey) !== undefined);

  sessions.remove("s-peer");
  await service.sweepExited();
  assert.equal(sync.signalOf(messageKey), undefined, "登记被摘掉");
  assert.equal(warnings.filter((message) => /已退出/u.test(message)).length, 1);
  await service.dispose();
});

test("退出清理: 跨进程目标不进巡查（本进程 sessions 里没有也不删）", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-remote", online: true }],
  });
  const sessions = new FakeSessions();
  const { service } = makeService({ sync, sessions });
  await service.send({ target: "A1", text: "发给别的进程" });
  const messageKey = `test/inbox/s-remote/${formatSeq(1)}`;
  assert.ok(sync.signalOf(messageKey) !== undefined);

  await service.sweepExited();
  assert.ok(
    sync.signalOf(messageKey) !== undefined,
    "没在本进程看到过活着, 不当成已退出",
  );
  await service.dispose();
});

test("卸载: 摘定时器、释放句柄, 重复卸载无副作用", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-peer", online: true }],
  });
  const sessions = new FakeSessions({ "s-peer": topSession("s-peer") });
  const { service } = makeService({ sync, sessions });
  service.start();
  await settle();
  await service.send({ target: "A1", text: "喂" });
  assert.ok(sync.handles.size > 0);

  await service.dispose();
  assert.equal(sync.handles.size, 0);
  assert.equal(sync.clock.pending, 0);
  assert.equal(service.disposed, true);

  await service.dispose();
  assert.equal(sync.handles.size, 0);
  await assert.rejects(
    service.send({ target: "A1", text: "喂" }),
    (error: unknown) =>
      error instanceof Error && /服务面已卸载/u.test(error.message),
  );
  await assert.rejects(service.receive(), /服务面已卸载/u);
});

test("缺 cSync: 定时器起不来并告警一次, 按需拉取仍走问题路径", () => {
  const warnings: string[] = [];
  const service = new CChannelService({
    config: resolveConfig({ sessionId: "s-root", keyPrefix: "test/inbox/" }),
    warn: (message) => warnings.push(message),
    warnOnce: (_key, message) => warnings.push(message),
    getSync: () => undefined,
    getSessions: () => undefined,
  });
  service.start();
  assert.equal(service.poller.active, false);
  assert.equal(
    warnings.filter((message) => /后台拉取定时器未起/u.test(message)).length,
    1,
  );
});
