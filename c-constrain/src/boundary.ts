/**
 * c-constrain 的判别接线: 向 cBoundary 注册「工具执行前」判别者 `c-constrain:tool-list`。
 *
 * 职责: 从宿主 ctx 取 cBoundary 服务面（结构面, 不 import 对方包）, 注册一次判别者并记注销
 *   函数; 回调是稳定闭包, 查规则表当前内容。
 * 边界: 不订阅宿主钩子（钩子链由 c-boundary 统一持有）, 不定义规则本体。
 * 失败语义: 缺面或注册抛错由装配层按 fail-closed 处理 —— 服务面照挂, `register` 抛明确错误
 *   （见 `c-constrain/PLAN.md` 第 5 节第 1 条）。
 */

import { buildJudge, JUDGE_ID, JUDGE_STAGE, JUDGE_USE } from "./judge.ts";
import type { BoundaryFaceLike, BoundaryRegistrationLike } from "./types.ts";

/** 判别面不可用时的固定错误文案（服务面 `register` 抛出）。 */
export const JUDGE_UNAVAILABLE_MESSAGE =
  "c-constrain: cBoundary 判别面不可用, 静态约束无法登记";

/** 从宿主 ctx 取 cBoundary 服务面; 取不到或结构不符回 `undefined`。 */
export function readBoundaryFace(
  ctx: Record<string, unknown>,
): BoundaryFaceLike | undefined {
  const get = ctx["get"];
  if (typeof get !== "function") return undefined;
  let face: unknown;
  try {
    face = (get as (name: string) => unknown).call(ctx, "cBoundary");
  } catch {
    return undefined;
  }
  if (face === null || typeof face !== "object") return undefined;
  const register = (face as { register?: unknown }).register;
  if (typeof register !== "function") return undefined;
  return face as BoundaryFaceLike;
}

/**
 * 注册判别者。
 *
 * @returns 注销函数（幂等; cBoundary 已卸载时忽略其抛错）。
 * @throws 注册抛错时原样抛出, 由装配层按 fail-closed 处理。
 */
export function installJudge(deps: {
  readonly face: BoundaryFaceLike;
  readonly lookup: (tool: string) => string | undefined;
}): () => void {
  const registration: BoundaryRegistrationLike = {
    id: JUDGE_ID,
    use: JUDGE_USE,
    stage: JUDGE_STAGE,
    callback: buildJudge(deps.lookup),
  };
  const returned = deps.face.register(registration);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (typeof returned !== "function") return;
    try {
      (returned as () => void)();
    } catch {
      /* 已随 cBoundary 卸载, 忽略 */
    }
  };
}
