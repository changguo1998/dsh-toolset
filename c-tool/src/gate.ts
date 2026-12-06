/**
 * c-tool 的未揭示门禁: 向 cBoundary 注册执行前判别者 `c-tool:unrevealed`。
 *
 * 职责: 受管（非初始、非静态移出）且本会话未揭示的工具回 `{ verdict: "deny", reason }`,
 *   其余一律回 `undefined` 弃权（IMPLEMENTATION 5.3 第 6 条把本包排在判别链第 1 位）。
 * 边界: 不订阅宿主钩子（钩子链由 c-boundary 统一持有）; 不做揭示与投递;
 *   缺 cBoundary 时由接线层按「整体不接管」处理（PLAN 第 5 节第 2 条）。
 */

/** 判别 id（位次表第 1 位, 见 c-boundary 的判别注册顺序）。 */
export const GATE_ID = "c-tool:unrevealed";

/** 本包在判别链上的时机。 */
export const GATE_STAGE = "pre-execute" as const;

/** cBoundary 交给判别者的上下文（只取本包用到的字段）。 */
export interface BoundaryContextLike {
  /** 工具名（模型面名称）。 */
  readonly toolName?: unknown;
  /** 会话 id。 */
  readonly sessionId?: unknown;
}

/** 判别回执: 拦下与固定原因（放行用 `undefined` 弃权）。 */
export interface JudgeVerdict {
  /** 判定词。 */
  readonly verdict: "deny";
  /** 拦下原因。 */
  readonly reason: string;
}

/** 本包注册进 cBoundary 的注册项（结构面, 不 import 对方包）。 */
export interface BoundaryRegistrationLike {
  /** 判别 id。 */
  readonly id: string;
  /** 用途: 判别。 */
  readonly use: "judge";
  /** 时机: 工具执行前。 */
  readonly stage: "pre-execute";
  /** 判别回调: 返回拦下或 `undefined` 弃权。 */
  readonly callback: (context: BoundaryContextLike) => JudgeVerdict | undefined;
}

/** cBoundary 服务面的消费侧结构类型。 */
export interface BoundaryFaceLike {
  /** 注册判别者或观察者, 返回注销函数。 */
  register(registration: BoundaryRegistrationLike): unknown;
}

/** 门禁依赖。 */
export interface GateDeps {
  /** cBoundary 服务面。 */
  readonly boundary: BoundaryFaceLike;
  /** 该工具是否受管（非初始、非静态移出、来源为登记或收编）。 */
  readonly isManaged: (toolName: string) => boolean;
  /** 该会话是否已揭示该工具。 */
  readonly isRevealed: (
    sessionId: string | undefined,
    toolName: string,
  ) => boolean;
}

/** 未揭示拒绝文案（固定, 不随工具面变化）。 */
export function unrevealedReason(toolName: string): string {
  return `tool ${toolName} 未在当前会话揭示, 请先经 c_tool_query 查询后再调用`;
}

/** 从上下文取工具名（非字符串即视为无效上下文）。 */
function toolNameOf(
  context: BoundaryContextLike | undefined,
): string | undefined {
  const name = context?.toolName;
  return typeof name === "string" && name.length > 0 ? name : undefined;
}

/** 从上下文取会话 id。 */
function sessionIdOf(
  context: BoundaryContextLike | undefined,
): string | undefined {
  const sessionId = context?.sessionId;
  return typeof sessionId === "string" && sessionId.length > 0
    ? sessionId
    : undefined;
}

/** 造判别回调: 受管且未揭示即拦, 其余弃权。 */
export function buildJudge(
  deps: Pick<GateDeps, "isManaged" | "isRevealed">,
): (context: BoundaryContextLike) => JudgeVerdict | undefined {
  return (context: BoundaryContextLike): JudgeVerdict | undefined => {
    const toolName = toolNameOf(context);
    if (toolName === undefined) return undefined;
    if (!deps.isManaged(toolName)) return undefined;
    if (deps.isRevealed(sessionIdOf(context), toolName)) return undefined;
    return { verdict: "deny", reason: unrevealedReason(toolName) };
  };
}

/**
 * 注册门禁判别者。
 *
 * @returns 注销函数（幂等）。
 * @throws 注册抛错时原样抛出, 由接线层按「整体不接管」处理。
 */
export function installGate(deps: GateDeps): () => void {
  const registration: BoundaryRegistrationLike = {
    id: GATE_ID,
    use: "judge",
    stage: GATE_STAGE,
    callback: buildJudge(deps),
  };
  const returned = deps.boundary.register(registration);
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
