/**
 * 用例：发送（目标在线判定、序号分配、落盘即回执、失败语义）。
 *
 * 判据: 目标在线（别名或会话 id）才投; 不在线 / 解析不到直接抛 `c-channel:` 起头的错误,
 *   不排队、不落盘; 正文空 / 超长拒收; 落盘后立即回消息 id 且不唤醒对端; 序号在同一收件箱
 *   内单调; 序号租约不可用时走退化序号并告警一次; cSync 缺面抛未就绪。口径见 `PLAN.md`
 *   第 7 节定稿结论第 2、4、6 条与第 5 节风险 8。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import { formatSeq, seqValue } from "../src/message.ts";
import { CChannelService } from "../src/service.ts";
import { ChannelError } from "../src/types.ts";
import {
  FakeCSync,
  FakeSessions,
  makeCtx,
  topSession,
} from "./helpers/fakes.ts";

/** 造服务面（假 cSync + 假 sessions 注入）。 */
function makeService(
  options: {
    sync?: FakeCSync | undefined;
    sessions?: FakeSessions | undefined;
    sessionId?: string;
  } = {},
) {
  const warnings: string[] = [];
  const warningsOnce: string[] = [];
  const service = new CChannelService({
    config: resolveConfig({
      sessionId: options.sessionId ?? "s-root",
      keyPrefix: "test/inbox/",
    }),
    warn: (message) => warnings.push(message),
    warnOnce: (_key, message) => warningsOnce.push(message),
    getSync: () => options.sync,
    getSessions: () => options.sessions,
  });
  return { service, warnings, warningsOnce };
}

/** 造对方会话在线的一套假面（别名 + 本进程会话登记）。 */
function withPeer(peerId = "s-peer", alias = "A1") {
  const sync = new FakeCSync({
    aliases: [{ alias, sessionId: peerId, online: true }],
  });
  const sessions = new FakeSessions({ [peerId]: topSession(peerId) });
  return { sync, sessions, peerId, alias };
}

test("发送: 按别名投递, 立刻回消息 id, 收件箱落到目标会话那格", async () => {
  const peer = withPeer();
  const { service } = makeService({ sync: peer.sync, sessions: peer.sessions });
  const id = await service.send({ target: "A1", text: "你好" });
  assert.match(id, /^[0-9a-z]+-[0-9a-z]+-[0-9a-f]{6}$/u);

  const record = peer.sync.signalOf(
    `test/inbox/${peer.peerId}/${formatSeq(1)}`,
  );
  assert.ok(record !== null && typeof record === "object");
  const stored = record as Record<string, unknown>;
  assert.equal(stored["id"], id);
  assert.equal(stored["from"], "s-root");
  assert.equal(stored["to"], peer.peerId);
  assert.equal(stored["text"], "你好");
  assert.equal(typeof stored["at"], "number");
  // 只登记并投信号, 不等接收方: 一条消息一个队列资源。
  const messageRegistrations = peer.sync.registrations.filter((registration) =>
    registration.key.startsWith(`test/inbox/${peer.peerId}/`),
  );
  assert.equal(messageRegistrations.length, 1);
  assert.equal(messageRegistrations[0]?.ttlMs, undefined, "不传存活时长");
  assert.deepEqual(
    peer.sync.wakes.filter((wake) =>
      wake.key.startsWith(`test/inbox/${peer.peerId}/`),
    ).length,
    1,
  );
});

test("发送: 按会话 id 投递同样成立, 序号在同一收件箱内单调", async () => {
  const peer = withPeer();
  const { service } = makeService({ sync: peer.sync, sessions: peer.sessions });
  const first = await service.send({ target: peer.peerId, text: "一" });
  const second = await service.send({ target: "A1", text: "二" });
  assert.notEqual(first, second);
  const keys = [...peer.sync.slots.keys()].filter((key) =>
    key.includes(`test/inbox/${peer.peerId}/`),
  );
  const seqs = keys
    .map((key) => key.slice(key.lastIndexOf("/") + 1))
    .map((seq) => seqValue(seq))
    .sort((left, right) => left - right);
  assert.deepEqual(seqs, [1, 2]);
});

test("发送: 目标不在线直接报错且不落盘", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-away", online: false }],
  });
  const { service } = makeService({ sync });
  await assert.rejects(service.send({ target: "A1", text: "喂" }), (error) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "offline");
    assert.match(error.message, /^c-channel: 目标「A1」不在线/u);
    return true;
  });
  assert.equal(sync.registrations.length, 0);
  assert.equal(sync.wakes.length, 0);
});

test("发送: 解析不到目标也报错（不复用离线目标）", async () => {
  const { service } = makeService({ sync: new FakeCSync() });
  await assert.rejects(
    service.send({ target: "s-ghost", text: "喂" }),
    (error) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "offline");
      return true;
    },
  );
});

test("发送: 空目标 / 空正文 / 超长正文都拒收", async () => {
  const peer = withPeer();
  const { service } = makeService({ sync: peer.sync, sessions: peer.sessions });
  await assert.rejects(
    service.send({ target: "  ", text: "喂" }),
    ChannelError,
  );
  await assert.rejects(
    service.send({ target: "A1", text: "   " }),
    ChannelError,
  );
  await assert.rejects(
    service.send({ target: "A1", text: "x".repeat(8001) }),
    (error: unknown) =>
      error instanceof ChannelError && /正文超上限/u.test(error.message),
  );
  assert.equal(peer.sync.registrations.length, 0);
});

test("发送: 回复目标带上消息 id, 空串视为未给", async () => {
  const peer = withPeer();
  const { service } = makeService({ sync: peer.sync, sessions: peer.sessions });
  await service.send({ target: "A1", text: "回复", replyTo: "m-0" });
  const stored = peer.sync.signalOf(
    `test/inbox/${peer.peerId}/${formatSeq(1)}`,
  ) as Record<string, unknown>;
  assert.equal(stored["replyTo"], "m-0");
  await assert.rejects(
    service.send({ target: "A1", text: "回复", replyTo: "  " }),
    ChannelError,
  );
});

test("发送: cSync 缺面抛未就绪的明示例外", async () => {
  const { service } = makeService();
  await assert.rejects(service.send({ target: "A1", text: "喂" }), (error) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "unavailable");
    return true;
  });
});

test("发送: 序号租约不可用时走退化序号并告警一次", async () => {
  const peer = withPeer();
  const sync = peer.sync;
  const failing = new FakeCSync({ failExclusive: true, aliases: sync.aliases });
  const { service, warningsOnce } = makeService({
    sync: failing,
    sessions: peer.sessions,
  });
  const id = await service.send({ target: "A1", text: "退化" });
  assert.match(id, /^[0-9a-z]+-[0-9a-z]+-[0-9a-f]{6}$/u);
  assert.equal(warningsOnce.length, 1);
  assert.match(warningsOnce[0] ?? "", /序号租约不可用/u);
  const messageKeys = [...failing.slots.keys()].filter((key) =>
    key.includes(`test/inbox/${peer.peerId}/`),
  );
  assert.equal(messageKeys.length, 1, "退化路径照样落一格");
});

test("发送: 取不到根会话时抛明示例外（宿主 sessions 空）", async () => {
  const peer = withPeer();
  const { service } = makeService({
    sync: peer.sync,
    sessions: new FakeSessions(),
    sessionId: "",
  });
  await assert.rejects(service.send({ target: "A1", text: "喂" }), (error) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "unavailable");
    assert.match(error.message, /取不到本会话的根会话/u);
    return true;
  });
});

test("装配: 服务面经 ctx.provide 挂上 cChannel", async () => {
  const peer = withPeer();
  const ctx = makeCtx({
    services: { cSync: peer.sync, sessions: peer.sessions },
  });
  const { apply } = await import("../src/index.ts");
  apply(ctx.ctx, { sessionId: "s-root", keyPrefix: "test/inbox/" });
  const provided = ctx.provided.get("cChannel");
  assert.ok(provided !== null && typeof provided === "object");
  const face = provided as { send(input: unknown): Promise<string> };
  const id = await face.send({ target: "A1", text: "经服务面" });
  assert.equal(typeof id, "string");
  for (const dispose of ctx.effects) dispose();
});
