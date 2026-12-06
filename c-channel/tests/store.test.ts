/**
 * 用例：收件箱存取（键拼装、落盘、拉取、启动位、释放）。
 *
 * 判据: 消息键为 `c-channel/inbox/<接收方会话 id>/<序号>`; 登记队列资源时不传存活时长
 *   （`ttlMs` 缺省, 键不过期）; 正文进信号位; 拉取按前缀归本会话、按序号升序、挡掉启动位
 *   之前的历史消息; 启动位用不带序号的键; 释放只摘本进程登记的句柄。口径见 `PLAN.md`
 *   第 2 节「数据结构与键空间」与第 7 节定稿结论第 1、2、5、7、8 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import { formatSeq, type ChannelMessageRecord } from "../src/message.ts";
import { ChannelStore } from "../src/store.ts";
import { ChannelError } from "../src/types.ts";
import { FakeCSync } from "./helpers/fakes.ts";

/** 造一条记录。 */
function record(
  to: string,
  seq: number,
  overrides: Partial<ChannelMessageRecord> = {},
): ChannelMessageRecord {
  return {
    id: `m-${to}-${String(seq)}`,
    seq: formatSeq(seq),
    from: "s-a",
    to,
    text: `正文 ${String(seq)}`,
    at: 1_700_000_000_000 + seq,
    ...overrides,
  };
}

/** 造存取层（假 cSync 注入）。 */
function makeStore(
  sync: FakeCSync | undefined,
  keyPrefix = "c-channel/inbox/",
) {
  const warnings: string[] = [];
  const store = new ChannelStore({
    config: resolveConfig({ keyPrefix }),
    getSync: () => sync,
    warn: (message) => warnings.push(message),
  });
  return { store, warnings };
}

test("键拼装: 消息键带序号, 启动位键不带序号", () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  assert.equal(
    store.messageKey("s-b", formatSeq(3)),
    `c-channel/inbox/s-b/${formatSeq(3)}`,
  );
  assert.equal(store.markerKey("s-b"), "c-channel/inbox/s-b");
});

test("写入: 登记队列资源不带存活时长, 正文进信号位", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  const message = record("s-b", 1);
  await store.write(message);

  assert.equal(sync.registrations.length, 1);
  const registration = sync.registrations[0];
  assert.equal(registration?.kind, "queue");
  assert.equal(registration?.key, store.messageKey("s-b", message.seq));
  assert.equal(registration?.owner, "s-a");
  assert.equal(registration?.ttlMs, undefined, "不传存活时长: 键不过期");
  assert.deepEqual(sync.signalOf(registration?.key ?? ""), message);
  assert.equal(store.trackedMessageCount(), 1);
  assert.deepEqual(store.trackedTargets(), ["s-b"]);
});

test("拉取: 只归本会话, 按序号升序, 坏信号跳过", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  await store.write(record("s-b", 2));
  await store.write(record("s-b", 1));
  await store.write(record("s-c", 1));
  sync.seedQueue(store.messageKey("s-b", formatSeq(9)), { garbage: true });

  const pulled = await store.pull("s-b");
  assert.deepEqual(
    pulled.records.map((entry) => entry.id),
    ["m-s-b-1", "m-s-b-2"],
  );
  assert.equal(pulled.epoch, 0);
  // 别的收件箱读不到 s-b 的消息。
  const other = await store.pull("s-c");
  assert.deepEqual(
    other.records.map((entry) => entry.id),
    ["m-s-c-1"],
  );
});

test("启动位: 写 { epoch } 信号, 拉取挡掉更早的历史消息", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  await store.write(record("s-b", 1, { at: 1_000 }));
  await store.markStart("s-b", 2_000);
  assert.deepEqual(sync.signalOf(store.markerKey("s-b")), { epoch: 2_000 });

  const pulled = await store.pull("s-b");
  assert.deepEqual(pulled.records, [], "启动位之前的消息被挡掉");
  assert.equal(pulled.epoch, 2_000);

  await store.write(record("s-b", 2, { at: 2_500 }));
  const after = await store.pull("s-b");
  assert.deepEqual(
    after.records.map((entry) => entry.id),
    ["m-s-b-2"],
  );
  // 再启动一次: 启动位前移, 早先的消息依旧被挡。
  await store.markStart("s-b", 3_000);
  assert.deepEqual((await store.pull("s-b")).records, []);
});

test("取最大序号: 空收件箱回 0", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  assert.equal(await store.highestSeq("s-b"), 0);
  await store.write(record("s-b", 4));
  await store.write(record("s-b", 7));
  assert.equal(await store.highestSeq("s-b"), 7);
});

test("释放: 按目标会话摘句柄, 重复释放无副作用", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  await store.write(record("s-b", 1));
  await store.write(record("s-c", 1));
  assert.equal(sync.handles.size, 2);

  assert.equal(await store.removeLocal("s-b"), 1);
  assert.equal(sync.handles.size, 1);
  assert.deepEqual(store.trackedTargets(), ["s-c"]);
  assert.equal(await store.removeLocal("s-b"), 0);
});

test("卸载: 释放全部句柄（含启动位）, 幂等", async () => {
  const sync = new FakeCSync();
  const { store } = makeStore(sync);
  await store.write(record("s-b", 1));
  await store.markStart("s-a", 2_000);
  assert.equal(sync.handles.size, 2);

  await store.dispose();
  assert.equal(sync.handles.size, 0);
  await store.dispose();
  assert.equal(sync.handles.size, 0);
  assert.equal(store.trackedMessageCount(), 0);
});

test("缺 cSync 面: 写入与拉取都抛未就绪的明示例外", async () => {
  const { store } = makeStore(undefined);
  await assert.rejects(store.write(record("s-b", 1)), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "unavailable");
    assert.match(error.message, /^c-channel: cSync 未就绪/u);
    return true;
  });
  await assert.rejects(store.pull("s-b"), ChannelError);
});

test("写信号失败: 释放登记并回明确失败, 不留句柄", async () => {
  const sync = new FakeCSync({ failWake: true });
  const { store } = makeStore(sync);
  await assert.rejects(store.write(record("s-b", 1)));
  assert.equal(sync.handles.size, 0);
  assert.equal(store.trackedMessageCount(), 0);
});
