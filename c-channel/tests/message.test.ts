/**
 * 用例：消息记录、id / 序号拼装与正文校验。
 *
 * 判据: 序号定宽 18 位且字符串序等于数值序; id 形如 `<base36 时刻>-<base36 序号>-<6 位>`;
 *   坏信号解码回 `undefined`（不抛）; 空正文 / 超长正文抛 `c-channel:` 起头的错误;
 *   视图省略未给的 `replyTo`。口径见 `PLAN.md` 第 2 节第 4 条与第 5 节风险 8。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  SEQ_WIDTH,
  buildMessageId,
  checkText,
  decodeRecord,
  formatSeq,
  randomSuffix,
  seqValue,
  toView,
  type ChannelMessageRecord,
} from "../src/message.ts";
import { ChannelError } from "../src/types.ts";

/** 造一条合法记录。 */
function record(
  overrides: Partial<ChannelMessageRecord> = {},
): ChannelMessageRecord {
  return {
    id: "m-1",
    seq: formatSeq(1),
    from: "s-a",
    to: "s-b",
    text: "你好",
    at: 1_700_000_000_000,
    ...overrides,
  };
}

test("序号: 定宽 18 位, 字符串序等于数值序", () => {
  assert.equal(formatSeq(1), "0".repeat(SEQ_WIDTH - 1) + "1");
  assert.equal(formatSeq(1).length, SEQ_WIDTH);
  const pool = [10, 2, 100, 1].map((value) => formatSeq(value)).sort();
  assert.deepEqual(
    pool.map((seq) => seqValue(seq)),
    [1, 2, 10, 100],
  );
});

test("序号: 负数与非有限数抛明示例外", () => {
  assert.throws(
    () => formatSeq(-1),
    (error: unknown) =>
      error instanceof ChannelError &&
      error.code === "invalid" &&
      error.message.startsWith("c-channel:"),
  );
  assert.throws(() => formatSeq(Number.NaN), ChannelError);
});

test("id: 三段式且随机段可注入", () => {
  const id = buildMessageId(1_700_000_000_000, formatSeq(7), () => "abcdef");
  const parts = id.split("-");
  assert.equal(parts.length, 3);
  assert.equal(parts[1], (7).toString(36));
  assert.equal(parts[2], "abcdef");
  assert.equal(Number.parseInt(parts[0] ?? "", 36), 1_700_000_000_000);
});

test("随机段缺省 6 位十六进制", () => {
  assert.match(randomSuffix(), /^[0-9a-f]{6}$/u);
});

test("解码: 合法记录原样回, 缺字段 / 类型不符回 undefined", () => {
  const good = record();
  assert.deepEqual(decodeRecord(good), good);
  assert.equal(decodeRecord(null), undefined);
  assert.equal(decodeRecord("text"), undefined);
  assert.equal(decodeRecord({}), undefined);
  assert.equal(decodeRecord({ ...good, at: "yesterday" }), undefined);
  assert.deepEqual(decodeRecord({ ...good, extra: 1 }), good);
});

test("解码: replyTo 可选, 空串视为未给", () => {
  const withReply = record({ replyTo: "m-0" });
  assert.equal(decodeRecord(withReply)?.replyTo, "m-0");
  const decoded = decodeRecord({ ...record(), replyTo: "" });
  assert.equal(decoded?.replyTo, undefined);
});

test("正文校验: 空 / 全空白 / 超长都拒收, 正常正文原样返回", () => {
  assert.equal(checkText("正文", 10), "正文");
  assert.throws(
    () => checkText("", 10),
    (error: unknown) =>
      error instanceof ChannelError && /正文不能为空/u.test(error.message),
  );
  assert.throws(() => checkText("   \n ", 10), ChannelError);
  assert.throws(
    () => checkText("x".repeat(11), 10),
    (error: unknown) =>
      error instanceof ChannelError && /正文超上限/u.test(error.message),
  );
  assert.throws(() => checkText(42, 10), ChannelError);
});

test("视图: 五字段加可选 replyTo, 未给时不带该键", () => {
  const view = toView(record());
  assert.deepEqual(Object.keys(view).sort(), [
    "at",
    "from",
    "id",
    "text",
    "to",
  ]);
  const replied = toView(record({ replyTo: "m-0" }));
  assert.equal(replied.replyTo, "m-0");
});
