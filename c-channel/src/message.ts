/**
 * 消息记录、id / 序号拼装与正文校验。
 *
 * 职责: 定义落盘记录 `ChannelMessageRecord`（正文落 cSync 队列资源的信号位）, 负责
 *   id 拼装、序号定宽、记录编解码（坏信号视为不可读并跳过）与正文校验。
 * 边界: 不碰 Redis / 不碰宿主; 键名拼装归 `store.ts`。
 * 口径: 序号定宽 18 位十进制, 字符串比较即数值比较（收件箱按序号先后排序）;
 *   id 取 `<到达毫秒 base36>-<序号 base36>-<随机 6 位>`, 唯一性不依赖序号单调。
 */

import { randomBytes } from "node:crypto";

import { ChannelError } from "./types.ts";
import type { CChannelMessage } from "./types.ts";

/** 序号定宽（十进制位数）: 18 位容纳毫秒退化的序号, 且字符串序等于数值序。 */
export const SEQ_WIDTH = 18;

/** 落盘记录（存进 cSync 队列资源的 `signal` 位, 由 cSync 序列化为 JSON）。 */
export interface ChannelMessageRecord {
  /** 消息 id。 */
  readonly id: string;
  /** 序号（定宽十进制字符串, 同一收件箱单调）。 */
  readonly seq: string;
  /** 发送方会话 id。 */
  readonly from: string;
  /** 接收方会话 id。 */
  readonly to: string;
  /** 正文。 */
  readonly text: string;
  /** 到达时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 回复目标（被回复的消息 id）; 未回复时省略。 */
  readonly replyTo?: string;
}

/** 序号定宽化：非负有限整数, 超出宽度时按原样返回（不截断）。 */
export function formatSeq(seq: number): string {
  if (!Number.isFinite(seq) || seq < 0) {
    throw new ChannelError(
      "invalid",
      `序号必须是非负有限数（收到 ${String(seq)}）`,
    );
  }
  return String(Math.trunc(seq)).padStart(SEQ_WIDTH, "0");
}

/** 取随机段（6 位十六进制）; `random` 可注入以便用例固定取值。 */
export function randomSuffix(random?: () => string): string {
  if (random !== undefined) return random();
  return randomBytes(3).toString("hex");
}

/** 拼消息 id：`<到达毫秒 base36>-<序号 base36>-<随机 6 位>`。 */
export function buildMessageId(
  at: number,
  seq: string,
  random?: () => string,
): string {
  const ordinal = Number.parseInt(seq, 10);
  const base = Number.isFinite(ordinal) ? ordinal : 0;
  return `${Math.trunc(at).toString(36)}-${base.toString(36)}-${randomSuffix(random)}`;
}

/** 序号字符串转数值（解析不了回 -1, 只用于取最大值）。 */
export function seqValue(seq: string): number {
  const value = Number.parseInt(seq, 10);
  return Number.isFinite(value) ? value : -1;
}

/** 正文校验：非空、去空白后非空、长度不超上限; 不合法即抛明示例外。 */
export function checkText(text: unknown, maxChars: number): string {
  if (typeof text !== "string") {
    throw new ChannelError(
      "invalid",
      `正文必须是字符串（收到 ${typeof text}）`,
    );
  }
  if (text.trim() === "") {
    throw new ChannelError("invalid", "正文不能为空");
  }
  if (text.length > maxChars) {
    throw new ChannelError(
      "invalid",
      `正文超上限（${String(text.length)} 字符 > ${String(maxChars)}）; 超长正文拒收, 不截断`,
    );
  }
  return text;
}

/** 记录转公开视图（只留五字段与可选 `replyTo`）。 */
export function toView(record: ChannelMessageRecord): CChannelMessage {
  return {
    id: record.id,
    from: record.from,
    to: record.to,
    text: record.text,
    at: record.at,
    ...(record.replyTo === undefined ? {} : { replyTo: record.replyTo }),
  };
}

/** 取非空字符串字段; 不合法回 `undefined`。 */
function readString(
  source: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = source[key];
  if (typeof value !== "string" || value === "") return undefined;
  return value;
}

/**
 * 解码落盘记录：字段不全或类型不符一律回 `undefined`（坏信号跳过, 不抛错）。
 *
 * cSync 把信号按 JSON 存进队列元信息, 读回来是 `unknown`; 这里做结构校验。
 */
export function decodeRecord(value: unknown): ChannelMessageRecord | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const id = readString(source, "id");
  const seq = readString(source, "seq");
  const from = readString(source, "from");
  const to = readString(source, "to");
  const text = readString(source, "text");
  const rawAt = source["at"];
  if (
    id === undefined ||
    seq === undefined ||
    from === undefined ||
    to === undefined ||
    text === undefined ||
    typeof rawAt !== "number" ||
    !Number.isFinite(rawAt)
  ) {
    return undefined;
  }
  const replyTo = readString(source, "replyTo");
  return {
    id,
    seq,
    from,
    to,
    text,
    at: rawAt,
    ...(replyTo === undefined ? {} : { replyTo }),
  };
}
