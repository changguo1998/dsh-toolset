/**
 * c-memory 的注入渲染（纯函数，零 IO）：把保持位快照渲染成运行时上下文段正文。
 *
 * 职责：定义段名与 `order`（内置上下文序 `SUBAGENT_DELEGATION`(120) 与
 * `HARNESS_SOURCE`(200) 之间）、单条正文截断上限，以及按所有者字典序的正文渲染；
 * 另给降级路径构造 user 消息（宿主 `agent/pre-step` 折叠用）。
 * 边界：不注册通道（`c-memory/src/context.ts`）、不读保持位表（`c-memory/src/retain.ts`）；
 * 无保持位时渲染空串（该段不贡献），清场消息由宿主投。
 */

import { randomUUID } from "node:crypto";

import type { RetainedMemory } from "./types.ts";

/** 运行时上下文段名（宿主 `systemPrompt.context()` 的唯一键）。 */
export const RETAIN_CONTEXT_NAME = "c-memory:retain";

/** 段序：介于 `SUBAGENT_DELEGATION`(120) 与 `HARNESS_SOURCE`(200) 之间。 */
export const RETAIN_CONTEXT_ORDER = 130;

/** 单条保持项注入字符上限（配置 `injectMaxChars` 的缺省）。 */
export const DEFAULT_INJECT_MAX_CHARS = 4000;

/** 注入消息的来源标记（降级路径按它认出本包产的消息）。 */
export const RETAIN_SOURCE_KIND = "c-memory";

/** 降级路径的 user 消息（宿主 `UserMessage` 的结构子集）。 */
export interface RetainMessageLike {
  readonly id: string;
  readonly role: "user";
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly source: { readonly kind: string };
}

/** 归一注入上限：正有限数取整，其余回退缺省。 */
export function normalizeInjectMaxChars(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : DEFAULT_INJECT_MAX_CHARS;
}

/**
 * 渲染保持位段正文：无保持位返回空串（该段不贡献）。
 *
 * 形态（按所有者字典序，单条正文超过 `maxChars` 截断并加省略号）：
 * ```
 * [c-memory] 跨压缩保持项（2 条；本会话内一直有效）：
 * 1. owner-a
 *    正文……
 * 2. owner-b
 *    正文……
 * ```
 */
export function renderRetainSnapshot(
  items: readonly RetainedMemory[],
  maxChars: number,
): string {
  if (items.length === 0) return "";
  const limit = normalizeInjectMaxChars(maxChars);
  const lines = [
    `[c-memory] 跨压缩保持项（${items.length} 条；本会话内一直有效）：`,
  ];
  items.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.owner}`);
    const body =
      item.text.length > limit ? `${item.text.slice(0, limit)}…` : item.text;
    for (const line of body.split("\n")) lines.push(`   ${line}`);
  });
  return lines.join("\n");
}

/** 由渲染正文构造一条 user 消息（降级路径用；空串返回 `undefined`）。 */
export function retainMessage(text: string): RetainMessageLike | undefined {
  if (typeof text !== "string" || text.length === 0) return undefined;
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: RETAIN_SOURCE_KIND },
  };
}
