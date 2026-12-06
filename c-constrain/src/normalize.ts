/**
 * c-constrain 的入参归一: 工具名单与固定提示。
 *
 * 职责: 单名与名单同义、逐项去首尾空白、去重保序、非法入参抛 `TypeError`; 提示只校验
 *   trim 后非空, 不改写原文（命中时原样作判定原因）; 另给出名单里含大写字母的项供登记期告警。
 * 边界: 只做入参整形与校验, 不写规则表, 不告警（告警出口在服务面）。
 * 口径: 名单按去首尾空白后精确匹配, 不折叠大小写、不做别名（用户 2026-12-05 裁定）。
 */

import type { ConstrainInput } from "./types.ts";

/** 归一后的登记内容。 */
export interface NormalizedInput {
  /** 去首尾空白并去重后的工具名（保序）。 */
  readonly tools: readonly string[];
  /** 固定提示原文。 */
  readonly message: string;
}

/** 名单归一: 单名当一项, 数组逐项去首尾空白, 去重保序; 空名单与非字符串项抛错。 */
export function normalizeTools(value: unknown): readonly string[] {
  const raw: unknown = typeof value === "string" ? [value] : value;
  if (!Array.isArray(raw)) {
    throw new TypeError("c-constrain: 工具名单需要字符串或字符串数组");
  }
  const tools: string[] = [];
  const seen = new Set<string>();
  for (const item of raw as readonly unknown[]) {
    if (typeof item !== "string") {
      throw new TypeError(`c-constrain: 工具名单含非字符串项：${String(item)}`);
    }
    const tool = item.trim();
    if (tool.length === 0) {
      throw new TypeError("c-constrain: 工具名单含空白项（trim 后为空）");
    }
    if (seen.has(tool)) continue;
    seen.add(tool);
    tools.push(tool);
  }
  // 空数组也按参数错误处理: 不登记一张永不命中的规则
  if (tools.length === 0) {
    throw new TypeError("c-constrain: 工具名单不能为空");
  }
  return tools;
}

/** 提示归一: 去首尾空白后须非空, 返回原文（不改写、不加前缀）。 */
export function normalizeMessage(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("c-constrain: 固定提示需要非空字符串");
  }
  return value;
}

/** 登记入参归一: 校验入参形态后收名单与提示。 */
export function normalizeInput(input: unknown): NormalizedInput {
  if (input === null || typeof input !== "object") {
    throw new TypeError("c-constrain: register 需要 { tools, message } 对象");
  }
  const { tools, message } = input as Partial<ConstrainInput>;
  return {
    tools: normalizeTools(tools),
    message: normalizeMessage(message),
  };
}

/** 名单里含大写字母（ASCII）的项: 登记期告警一次用, 只报不改。 */
export function upperCaseTools(tools: readonly string[]): readonly string[] {
  return tools.filter((tool) => /[A-Z]/.test(tool));
}
