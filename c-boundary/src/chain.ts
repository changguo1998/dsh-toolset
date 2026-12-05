/**
 * c-boundary 三个时机的判定链。
 *
 * 职责: 每个时机先跑观察者（同一份上下文, 回调完成后才继续, 异常只记日志）, 再按注册表顺序
 *   逐个跑判别者, 并按时机套用短路规则、原因取先注册者、判别者异常按弃权处理。
 * 边界: 只产出判定词与原因, 不碰宿主通道（返回词到宿主钩子的映射在 `c-boundary/src/host.ts`）,
 *   不定义规则。
 */

import type { BoundaryRegistry, RegistryEntry } from "./registry.ts";
import type {
  BoundaryContext,
  BoundaryStage,
  BoundaryVerdict,
  JudgeResult,
} from "./types.ts";

/** 判定链依赖（告警出口与注册表）。 */
export interface ChainDeps {
  /** 注册表。 */
  registry: BoundaryRegistry;
  /** 告警出口。 */
  warn: (message: string) => void;
  /** 只报一次的告警出口。 */
  warnOnce: (key: string, message: string) => void;
}

/** 判定链结果: 判定词加原因（原因取首个命中者）。 */
export interface ChainOutcome {
  /** 判定词。 */
  verdict: BoundaryVerdict;
  /** 原因（判别者未给时用本包兜底文案）。 */
  reason: string | undefined;
  /** 做出该判定的判别 id（诊断用）。 */
  judgeId: string | undefined;
}

/** 判定词白名单（回调返回非法值时按弃权处理）。 */
const VERDICTS: readonly BoundaryVerdict[] = ["allow", "deny", "review"];

/** 纯放行结果。 */
function allow(): ChainOutcome {
  return { verdict: "allow", reason: undefined, judgeId: undefined };
}

/** 结构面读原因（非字符串或空串按缺省）。 */
function reasonOf(result: JudgeResult): string | undefined {
  const reason = result.reason;
  return typeof reason === "string" && reason.length > 0 ? reason : undefined;
}

/**
 * 跑某时机的观察者: 逐个 await（回调完成后才继续）, 异常只记日志、不影响判定。
 * 观察者不参与判定顺序, 也没有返回值语义。
 */
export async function runObservers(
  deps: ChainDeps,
  stage: BoundaryStage,
  context: BoundaryContext,
): Promise<void> {
  for (const entry of deps.registry.observers(stage)) {
    try {
      await entry.callback(context);
    } catch (error) {
      deps.warn(`观察者 ${entry.id} 回调异常（已隔离）：${String(error)}`);
    }
  }
}

/** 调用一个判别者, 异常与非法返回值统一按弃权（`undefined`）处理。 */
async function callJudge(
  deps: ChainDeps,
  entry: RegistryEntry,
  context: BoundaryContext,
): Promise<JudgeResult | undefined> {
  let raw: unknown;
  try {
    raw = await entry.callback(context);
  } catch (error) {
    deps.warn(`判别者 ${entry.id} 回调异常（按弃权处理）：${String(error)}`);
    return undefined;
  }
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object") {
    deps.warn(`判别者 ${entry.id} 返回非对象（按弃权处理）`);
    return undefined;
  }
  const verdict = (raw as { verdict?: unknown }).verdict;
  if (
    typeof verdict !== "string" ||
    !VERDICTS.includes(verdict as BoundaryVerdict)
  ) {
    deps.warn(`判别者 ${entry.id} 返回非法判定词（按弃权处理）`);
    return undefined;
  }
  const reason = (raw as { reason?: unknown }).reason;
  return {
    verdict: verdict as BoundaryVerdict,
    ...(typeof reason === "string" && reason.length > 0 ? { reason } : {}),
  };
}

/**
 * 执行前判定链: 「拦 / 送审」短路、「放」不否决、全部放行才放行; 送审只允许链末位使用,
 * 非末位返回送审按拦处理并告警一次（已定裁定, fail-closed）。
 */
export async function runPreExecuteChain(
  deps: ChainDeps,
  context: BoundaryContext,
): Promise<ChainOutcome> {
  await runObservers(deps, "pre-execute", context);
  const judges = deps.registry.judges("pre-execute");
  for (const [index, entry] of judges.entries()) {
    const result = await callJudge(deps, entry, context);
    if (result === undefined || result.verdict === "allow") continue;
    const reason = result.reason ?? `c-boundary: ${entry.id} 拒绝该工具调用`;
    if (result.verdict === "deny") {
      return { verdict: "deny", reason, judgeId: entry.id };
    }
    // 送审: 仅末位可用
    if (index === judges.length - 1) {
      return { verdict: "review", reason, judgeId: entry.id };
    }
    deps.warnOnce(
      `pre-review-non-last:${entry.id}`,
      `判别者 ${entry.id} 在执行前判别链中非末位却返回送审, 已按拦处理（送审只允许末位判别者使用）`,
    );
    return {
      verdict: "deny",
      reason:
        result.reason ?? `c-boundary: ${entry.id} 非末位返回送审, 按拦处理`,
      judgeId: entry.id,
    };
  }
  return allow();
}

/**
 * 审批时判定链: 「放 / 送审」不短路, 任一拦即拒绝（原因取首个拦者）,
 * 全部无拦则放行（由调用方交下一应答者 `next()`）。
 */
export async function runApprovalChain(
  deps: ChainDeps,
  context: BoundaryContext,
): Promise<ChainOutcome> {
  await runObservers(deps, "approval", context);
  for (const entry of deps.registry.judges("approval")) {
    const result = await callJudge(deps, entry, context);
    if (result === undefined || result.verdict !== "deny") continue;
    return {
      verdict: "deny",
      reason: reasonOf(result) ?? `c-boundary: ${entry.id} 拒绝该审批请求`,
      judgeId: entry.id,
    };
  }
  return allow();
}

/**
 * 执行后判定链: 「放」不短路（继续看后续判别者）, 遇到「拦」或「送审」即拦下
 * （送审告警一次）, 全部放才接受（由调用方交下一应答者 `next()`）。
 */
export async function runPostExecuteChain(
  deps: ChainDeps,
  context: BoundaryContext,
): Promise<ChainOutcome> {
  await runObservers(deps, "post-execute", context);
  for (const entry of deps.registry.judges("post-execute")) {
    const result = await callJudge(deps, entry, context);
    if (result === undefined || result.verdict === "allow") continue;
    if (result.verdict === "review") {
      deps.warnOnce(
        `post-review:${entry.id}`,
        `判别者 ${entry.id} 在执行后返回送审, 已按拦下处理（执行后无审批通道）`,
      );
    }
    return {
      verdict: "deny",
      reason: reasonOf(result) ?? `c-boundary: ${entry.id} 拦下该工具结果`,
      judgeId: entry.id,
    };
  }
  return allow();
}
