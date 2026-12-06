/**
 * c-guide 的文本载荷抽取与字符串匹配(纯函数, 零 IO)。
 *
 * 职责: 按节点从事件载荷抽文本(消息取文本块拼接, `tool-call` 取工具名加参数原文), 以及
 * 「原文子串包含、大小写不敏感、多条为或」的命中判定。
 * 边界: 不订阅、不去重、不投递; 取不到文本回 `undefined`, 由调用方告警一次并跳过。
 * 字段口径: 宿主消息按 duck type 取 `content` 里的 `type: "text"` 块, 非文本块忽略;
 *   工具调用的工具名取 `toolName` / `name` / `tool`, 参数取 `arguments` / `input` / `args`。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.11 落地要点 2。
 */

import type { GuideNode } from "./types.ts";

/** 文本块拼接: 只取 `type: "text"` 的块, 其余(图片、文件等)忽略; 无文本块回 `undefined`。 */
export function textOfBlocks(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const parts: string[] = [];
  for (const block of value) {
    if (block === null || typeof block !== "object") continue;
    const record = block as Record<string, unknown>;
    if (record["type"] !== "text") continue;
    const text = record["text"];
    if (typeof text === "string") parts.push(text);
  }
  return parts.length === 0 ? undefined : parts.join("\n");
}

/** 取第一个字符串字段(按给定键序)。 */
function firstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

/** 取第一个非空字段(按给定键序)。 */
function firstValue(
  record: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/** 任意值转可匹配原文: 字符串原样, 其余尽力 JSON 化。 */
function asText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? undefined;
  } catch {
    return String(value);
  }
}

/** 消息类载荷: 文本块优先, 其次嵌套载荷与 `text` 字段。 */
function messageText(record: Record<string, unknown>): string | undefined {
  const blocks = textOfBlocks(record["content"]);
  if (blocks !== undefined) return blocks;
  const nested = firstValue(record, ["message", "data", "payload"]);
  if (nested !== undefined && nested !== record) {
    const nestedText = messageTextOrString(nested);
    if (nestedText !== undefined) return nestedText;
  }
  return firstString(record, ["text", "contentText"]);
}

/** 嵌套载荷抽取: 字符串原样, 对象按消息形状再试一次。 */
function messageTextOrString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object") return undefined;
  return messageText(value as Record<string, unknown>);
}

/** 工具调用载荷: 工具名加参数原文。 */
function toolCallText(record: Record<string, unknown>): string | undefined {
  const name = firstString(record, ["toolName", "name", "tool"]);
  const args = asText(firstValue(record, ["arguments", "input", "args"]));
  const parts = [name, args].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length === 0 ? undefined : parts.join(" ");
}

/** 工具结果载荷: 文本块优先, 其次结果字段原文。 */
function toolResultText(record: Record<string, unknown>): string | undefined {
  const blocks = textOfBlocks(record["content"]);
  if (blocks !== undefined) return blocks;
  const nested = firstValue(record, ["result", "output", "data"]);
  const nestedText = asText(nested);
  if (nestedText !== undefined) return nestedText;
  return firstString(record, ["text", "error"]);
}

/**
 * 按节点抽文本载荷; 取不到回 `undefined`。
 *
 * 边界节点不看文本(回空串), 判定为无条件命中。
 */
export function payloadText(
  node: GuideNode,
  payload: unknown,
): string | undefined {
  if (node === "boundary") return "";
  if (typeof payload === "string") return payload;
  if (payload === null || typeof payload !== "object") return undefined;
  const record = payload as Record<string, unknown>;
  switch (node) {
    case "tool-call":
      return toolCallText(record);
    case "tool-result":
      return toolResultText(record);
    default:
      return messageText(record);
  }
}

/** 命中判定: 任一匹配文本是该文本的子串即命中(两侧已统一小写)。 */
export function ruleMatches(match: readonly string[], text: string): boolean {
  const lowered = text.toLowerCase();
  return match.some((needle) => lowered.includes(needle));
}
