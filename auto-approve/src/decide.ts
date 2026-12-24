/**
 * 判定编排：把「纯规则层」+ 指纹状态 + LLM 灰区段串成一次裁定，并组装审计行。
 *
 * 两个挂载点共用本判定核心（决策 1 的「两处裁定共用同一判定核心，避免两套逻辑」）：
 * - `tools/pre-execute` 的监听器（`gate.ts`）：记录参数，并执行**不需要参数即可终结**的拒绝名单；
 *   其余层留给审批层 —— 不提前放行，避免把工具自己的 `ask` 决定吞掉。
 * - `approval/request` 的应答者（`answerer.ts`）：拿 `callId` 反查参数后跑完整阶梯。
 *
 * **单次判定纪律**：一次调用只判一次，裁定缓存进 `CallTable`，同一次调用的后续审批请求直接复用；
 * 审计行也只写一次（由调用方在缓存未命中时写）。
 *
 * 学习层（形态覆盖）在二期接回：本层只依赖可注入的 `FormStore` / `LearnHooks`
 * （`learn-rules.ts` / `learn-decide.ts`）与 `Reviewer` / `AuditGate` 接口。
 */

import type { ResolvedConfig } from "./config.ts";
import { reviewActive } from "./config.ts";
import { FingerprintStore, fingerprintOf } from "./fingerprint.ts";
import type { LearnHooks } from "./learn-decide.ts";
import { commandOfCall, formOfCommand, type FormStore } from "./learn-rules.ts";
import {
  checkCommandAllow,
  checkDenyEscalation,
  checkDenyTools,
  checkEscalationAllow,
  checkPathAllow,
  checkReadonly,
  denialReason,
  isBypassed,
  isGatedOut,
  needsArguments,
  parseEscalationTarget,
} from "./rules.ts";
import type {
  AuditGate,
  AuditLine,
  CallInfo,
  Decision,
  ReviewDecision,
  ReviewHistoryItem,
  ReviewInstructionItem,
  ReviewRequest,
  Reviewer,
  RiskLevel,
} from "./types.ts";

/** 判定的输入（一次工具调用 + 可选的审批理由）。 */
export interface DecisionInput {
  call: CallInfo;
  /** 审批请求自带的理由（`pre-execute` 侧没有）。 */
  reason?: string;
  /** 会话 cwd（`ENVIRONMENT` 段与路径解析）。 */
  cwd: string;
  /** 过滤后的会话历史（LLM 段用）。 */
  history: readonly ReviewHistoryItem[];
  /** 项目规则（LLM 段用）。 */
  projectInstructions: readonly ReviewInstructionItem[];
  signal?: AbortSignal;
}

/** 判定上下文（一次 apply 一份）。 */
export interface DecisionContext {
  config: ResolvedConfig;
  fingerprints: FingerprintStore;
  /** 会话审计闸门；省略时视为可用（b2 单测用；b4 的 runtime 必定传入）。 */
  audit?: AuditGate;
  reviewer?: Reviewer;
  /** 学来的段形态集合（缺省 = 形态层不生效）。 */
  forms?: FormStore;
  /** 学习层钩子（自记裁定 / 首用回填）；缺省 = 不参与学习。 */
  learn?: LearnHooks;
  warn: (message: string) => void;
}

/** 判定结果 + 元信息（审计行从中取字段）。 */
export interface DecisionResult {
  decision: Decision;
  fingerprintHash?: string;
}

/** 该次调用的升级目标模式（审批理由优先，其次 `pre-execute` 侧记录）。 */
export function escalationTargetOf(input: DecisionInput): string | undefined {
  return parseEscalationTarget(input.reason) ?? input.call.escalationTarget;
}

/** 只做**确定性层**（0-6）；`undefined` = 灰区（交给 LLM 或人工面板）。 */
export function decideDeterministic(
  ctx: DecisionContext,
  input: DecisionInput,
): DecisionResult | undefined {
  const { config, fingerprints } = ctx;
  const { call } = input;
  if (!config.enabled || config.mode === "off") {
    return { decision: { outcome: "next" } };
  }
  if (isBypassed(config, call.name) || isGatedOut(config, call.name)) {
    return { decision: { outcome: "next" } };
  }
  // 取不到会话 id 就无法落审计（也无法记指纹）→ 不裁定（结构面兜底）
  if (call.sessionId === undefined || call.sessionId.length === 0) {
    return { decision: { outcome: "next" } };
  }
  const target = escalationTargetOf(input);
  // 拒绝名单优先于一切放行，也优先于 LLM（这两层都不需要参数原文）
  const denied =
    checkDenyTools(config, call.name) ??
    checkDenyEscalation(config, call.name, target);
  if (denied !== undefined) return { decision: denied };
  // 缺信息不猜：判定要求看参数而参数取不到时一律落人工面板（可配 deny.missingArguments 收紧）
  if (
    call.arguments === undefined &&
    needsArguments(config, call.name, target)
  ) {
    if (config.denyMissingArguments) {
      return {
        decision: {
          outcome: "rejected",
          source: "rule",
          ruleId: "deny.missingArguments",
          reason: denialReason(call.name, "审批请求取不到参数原文"),
        },
      };
    }
    return { decision: { outcome: "next" } };
  }
  const hash = fingerprintOf(call.name, call.arguments, target);
  if (call.sessionId !== undefined && fingerprints.has(call.sessionId, hash)) {
    return {
      decision: {
        outcome: "allowed-once",
        source: "fingerprint",
        ruleId: `fingerprint:${hash}`,
      },
      fingerprintHash: hash,
    };
  }
  const form = coverageOf(ctx, input, hash);
  if (form !== undefined) return form;
  const hit =
    checkReadonly(config, call.name) ??
    checkPathAllow(config, call) ??
    checkCommandAllow(config, call) ??
    checkEscalationAllow(config, call, target);
  if (hit !== undefined) return { decision: hit, fingerprintHash: hash };
  if (config.mode === "all") {
    return {
      decision: { outcome: "allowed-once", source: "rule", ruleId: "mode:all" },
      fingerprintHash: hash,
    };
  }
  return undefined;
}

/**
 * 形态覆盖层（学习层 A / B）：每一段形态都在本会话表里 → `allowed-once`。
 *
 * 只对命令类工具生效；空命令 / 引号不配对 / 段数 0 → 不命中（不猜）。命中记
 * `ruleId: fingerprint:form`、`source: fingerprint`（审计词汇不变），并顺手记原文指纹
 * ——下一次完全相同的调用走更窄的精确层。
 */
function coverageOf(
  ctx: DecisionContext,
  input: DecisionInput,
  hash: string,
): DecisionResult | undefined {
  const { config, forms } = ctx;
  if (!config.learnFromManual || forms === undefined) return undefined;
  const sessionId = input.call.sessionId;
  if (sessionId === undefined) return undefined;
  const command = commandOfCall(input.call);
  if (command === undefined) return undefined;
  const segments = formOfCommand(command);
  if (segments === undefined) return undefined;
  // 首用本会话的学习层：异步回填（一次性、失败降级空集），不阻塞本次判定
  ctx.learn?.ensureRehydrated(sessionId);
  const target = escalationTargetOf(input);
  if (!forms.covers(sessionId, segments, target)) return undefined;
  return {
    decision: {
      outcome: "allowed-once",
      source: "fingerprint",
      ruleId: "fingerprint:form",
    },
    fingerprintHash: hash,
  };
}

/** 完整判定（含 LLM 灰区与失败兜底）。 */
export async function decide(
  ctx: DecisionContext,
  input: DecisionInput,
): Promise<DecisionResult> {
  // 会话审计不可用 → 退回人工面板（决策 5 第 4 条）：任何裁定都不得静默放行
  if (ctx.audit !== undefined && ctx.audit.sessionUsable() === false) {
    return { decision: { outcome: "next" } };
  }
  const deterministic = decideDeterministic(ctx, input);
  if (deterministic !== undefined) return deterministic;
  if (!reviewActive(ctx.config)) return { decision: { outcome: "next" } };
  const reviewer = ctx.reviewer;
  if (reviewer === undefined) return failure(ctx, "LLM 审查器不可用");
  const target = escalationTargetOf(input);
  let reviewed: ReviewDecision;
  try {
    reviewed = await runReview(
      reviewer,
      {
        ...(input.call.sessionId === undefined
          ? {}
          : { sessionId: input.call.sessionId }),
        toolName: input.call.name,
        arguments: input.call.arguments,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(target === undefined ? {} : { escalationTarget: target }),
        cwd: input.cwd,
        history: input.history,
        projectInstructions: input.projectInstructions,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
      ctx.config.review.timeoutMs,
      input.signal,
    );
  } catch (error) {
    return failure(ctx, String(error));
  }
  const withinRisk =
    reviewed.decision === "allow" &&
    riskAtMost(reviewed.risk, ctx.config.review.maxRiskAllow);
  const applied = applyReviewDecision(
    withinRisk ? reviewed : { ...reviewed, decision: "deny" },
    input.call.name,
  );
  const hash = fingerprintOf(input.call.name, input.call.arguments, target);
  return {
    decision: {
      outcome: applied.outcome,
      source: "llm",
      ruleId: `llm:${reviewed.risk}`,
      risk: applied.risk,
      reviewerDecision: applied.reviewerDecision,
      ...(reviewed.model === undefined
        ? {}
        : { reviewerModel: reviewed.model }),
      ...(applied.reason === undefined ? {} : { reason: applied.reason }),
    },
    ...(applied.outcome === "allowed-once" ? { fingerprintHash: hash } : {}),
  };
}

/**
 * 一次 LLM 灰区审查（超时与外部中止归一）。
 *
 * 超时与外部 signal 都经同一个 `AbortController` 通知审查器；超时另行结束等待，
 * 保证忽略 signal 的审查器也不会挂住判定（错误信息 `review timeout`）。
 */
export async function runReview(
  reviewer: Reviewer,
  request: ReviewRequest,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<ReviewDecision> {
  const controller = new AbortController();
  const onExternalAbort = (): void => controller.abort(externalSignal?.reason);
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error("review timeout");
      // 先落超时裁定，再通知审查器中止：race 结果稳定为 review timeout
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      reviewer.review({ ...request, signal: controller.signal }),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (externalSignal !== undefined) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

/** 失败兜底（R7）：`panel` 交人工 / 原路径，`reject` 直接拒；两条都**不静默放行**。 */
function failure(ctx: DecisionContext, detail: string): DecisionResult {
  if (ctx.config.review.onFailure === "reject") {
    return {
      decision: {
        outcome: "rejected",
        source: "llm",
        ruleId: "llm:failure",
        fallback: "reject",
        reason: `auto-approve 拒绝了这次调用：LLM 审查不可用（${detail}），已按 onFailure: reject 拒绝。`,
      },
    };
  }
  ctx.warn(`LLM 审查失败，交人工面板：${detail}`);
  return { decision: { outcome: "next", fallback: "panel" } };
}

/** 风险档比较：`risk` 不高于 `max`。 */
export function riskAtMost(risk: RiskLevel, max: RiskLevel): boolean {
  const order: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2 };
  return order[risk] <= order[max];
}

/** 把审查裁定折算为本插件的判定（名单已优先，故这里只处理风险档）。 */
export function applyReviewDecision(
  decision: ReviewDecision,
  toolName: string,
): {
  outcome: "allowed-once" | "rejected";
  risk: RiskLevel;
  reviewerDecision: "allow" | "deny";
  reason?: string;
} {
  if (decision.decision === "allow") {
    return {
      outcome: "allowed-once",
      risk: decision.risk,
      reviewerDecision: "allow",
    };
  }
  const detail =
    decision.reason === undefined
      ? `LLM 审查判定 ${decision.risk} 风险`
      : `LLM 审查判定 ${decision.risk} 风险：${decision.reason}`;
  return {
    outcome: "rejected",
    risk: decision.risk,
    reviewerDecision: "deny",
    reason: `auto-approve 拒绝了工具 "${toolName}" 的这次调用：${detail}。本次调用未执行。`,
  };
}

/** 判定后记账：放行记指纹（只有 `allowed-once` 进放行集；拒绝不记）。 */
export function recordApproval(
  ctx: DecisionContext,
  input: DecisionInput,
  result: DecisionResult,
): void {
  if (result.decision.outcome !== "allowed-once") return;
  const sessionId = input.call.sessionId;
  if (sessionId === undefined) return;
  const hash =
    result.fingerprintHash ??
    fingerprintOf(
      input.call.name,
      input.call.arguments,
      escalationTargetOf(input),
    );
  ctx.fingerprints.approve(sessionId, hash, input.call.name, "decision");
  // 自记「这次是本插件裁的」：decided 事件不带 decider，学习层靠它排除自己的裁定
  ctx.learn?.noteSelfDecision(input.call.callId);
}

/** 审计行（判定层组装；写入器只负责落盘）。 */
export function auditLineOf(
  ctx: DecisionContext,
  input: DecisionInput,
  result: DecisionResult,
  outcome: "allowed-once" | "rejected",
): AuditLine {
  const decision = result.decision;
  return {
    t: new Date().toISOString(),
    sessionId: input.call.sessionId ?? "",
    ...(input.call.agentId === undefined
      ? {}
      : { agentId: input.call.agentId }),
    ...(input.call.callId === undefined ? {} : { callId: input.call.callId }),
    toolName: input.call.name,
    outcome,
    source: decision.source ?? "rule",
    ...(decision.ruleId === undefined ? {} : { ruleId: decision.ruleId }),
    ...(decision.risk === undefined ? {} : { risk: decision.risk }),
    ...(decision.reviewerDecision === undefined
      ? {}
      : { reviewerDecision: decision.reviewerDecision }),
    ...(decision.reviewerModel === undefined
      ? {}
      : { reviewerModel: decision.reviewerModel }),
    ...(decision.fallback === undefined ? {} : { fallback: decision.fallback }),
    mode: ctx.config.mode,
    ...(result.fingerprintHash === undefined
      ? {}
      : { fingerprintHash: result.fingerprintHash }),
  };
}
