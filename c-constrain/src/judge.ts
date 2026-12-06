/**
 * c-constrain 的判定回调: 在 cBoundary 的「工具执行前」判别里按名单判定。
 *
 * 职责: 从上下文取工具名, 名单内回拦加拼接后的固定提示, 名单外与无效上下文一律弃权
 *   （`undefined`）; 回调是稳定的一份闭包, 查的是规则表当前内容, 故登记与注销都不重注册。
 * 边界: 不读阶段 / 参数 / 会话 id / 回合等其余字段, 也不判断工具是否已被揭示
 *   （IMPLEMENTATION 5.12 第 2 条「即使该工具已被揭示」）; 命中不记日志（第 4 条）。
 */

import type { JudgeContextLike, JudgeVerdict } from "./types.ts";

/** 判别 id（位次表第 2 位, 见 c-boundary 的判别注册顺序）。 */
export const JUDGE_ID = "c-constrain:tool-list";

/** 本包在判别链上的时机。 */
export const JUDGE_STAGE = "pre-execute" as const;

/** 本包注册进 cBoundary 的用途。 */
export const JUDGE_USE = "judge" as const;

/** 从上下文取工具名: 非字符串或空串视为无效上下文（弃权）。 */
export function toolNameOf(
  context: JudgeContextLike | undefined,
): string | undefined {
  const name = context?.toolName;
  return typeof name === "string" && name.length > 0 ? name : undefined;
}

/** 造判别回调: 名单内即拦, 其余弃权（从不回放行, 放行由链上「全部弃权」得出）。 */
export function buildJudge(
  lookup: (tool: string) => string | undefined,
): (context: JudgeContextLike) => JudgeVerdict | undefined {
  return (context: JudgeContextLike): JudgeVerdict | undefined => {
    const toolName = toolNameOf(context);
    if (toolName === undefined) return undefined;
    // 工具名按上下文本值精确匹配（名单侧已在登记时去首尾空白）, 不折叠大小写
    const reason = lookup(toolName);
    if (reason === undefined) return undefined;
    return { verdict: "deny", reason };
  };
}
