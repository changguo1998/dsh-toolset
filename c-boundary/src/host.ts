/**
 * c-boundary 宿主观测面（订阅四个面并做载荷收敛与返回词映射）。
 *
 * 职责: 订阅 `session/event`（`tool/call` 与会话步事件）、`approval/request`、
 *   `tools/pre-execute`、`tools/post-execute`; 把宿主载荷收敛成判定链输入, 再把判定词映射成
 *   宿主对应通道（`next()` / 执行前 `{kind:"deny",reason}` / 执行后
 *   `{kind:"block",feedback:[...]}` / `ctx.approval.request` / 裁定词）;
 *   审批监听置前注册, 保证观察者先于界面应答者拿到上下文; 订阅失败按 fail-open 处理并记录
 *   判别面不可用。
 * 边界: 不改写宿主载荷与工具结果, 不做规则判定; 异常一律隔离, 不向宿主抛。
 */

import {
  runApprovalChain,
  runPostExecuteChain,
  runPreExecuteChain,
} from "./chain.ts";
import { contextOf } from "./context.ts";
import type { CallStore } from "./context.ts";
import type { BoundaryRegistry } from "./registry.ts";
import type {
  BoundaryApproval,
  BoundaryExecutionResult,
  BoundaryFace,
  BoundaryFaceStatus,
  BoundaryStage,
} from "./types.ts";

/** 宿主观测面依赖（注册表、上下文表与告警出口）。 */
export interface HostDeps {
  /** 注册表。 */
  registry: BoundaryRegistry;
  /** 调用上下文表。 */
  store: CallStore;
  /** 告警出口。 */
  warn: (message: string) => void;
  /** 只报一次的告警出口。 */
  warnOnce: (key: string, message: string) => void;
}

/** 宿主 logger 结构面: Cordis `LoggerService` 为可调用函数对象, 旧替身可为对象。 */
type HostLoggerLike =
  | {
      (scope: string): { warn?: (message: string) => void } | undefined;
      warn?: (message: string) => void;
    }
  | { warn?: (message: string) => void };

/** 宿主 ctx 的结构面（只声明本包用到的成员）。 */
interface PluginContext {
  on?: (
    event: string,
    handler: (...args: unknown[]) => unknown,
    options?: { prepend?: boolean } | undefined,
  ) => unknown;
  get?: (name: string) => unknown;
  approval?: unknown;
  logger?: HostLoggerLike | undefined;
}

/** 宿主审批服务结构面（`ctx.approval.request`）。 */
interface ApprovalServiceLike {
  request?: (request: Record<string, unknown>) => unknown;
}

/** 结构面读对象。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 结构面读非空字符串。 */
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** `signal` 是否已中断（宿主 `AbortSignal` 结构面）。 */
function isAborted(signal: unknown): boolean {
  const payload = asRecord(signal);
  return payload?.["aborted"] === true;
}

/** 交下一应答者; 没有 `next` 时返回 `undefined`（宿主按缺省继续）。 */
async function callNext(next: unknown): Promise<unknown> {
  if (typeof next !== "function") return undefined;
  return await (next as () => unknown)();
}

/** 审批请求投影（`ApprovalRequest` 的结构子集, 原样带出）。 */
function approvalOf(request: unknown): BoundaryApproval {
  const payload = asRecord(request);
  return {
    id: asString(payload?.["id"]),
    reason: asString(payload?.["reason"]),
    toolName: asString(payload?.["toolName"]),
    callId: asString(payload?.["callId"]),
  };
}

/** 工具结果投影（`value` / `error` 结构面透传）。 */
function resultOf(result: unknown): BoundaryExecutionResult | undefined {
  const payload = asRecord(result);
  if (payload === undefined) return undefined;
  return { value: payload["value"], error: payload["error"] };
}

/**
 * 执行后拦下回执（宿主 `PostToolDecision` 的 block 形态）:
 * `feedback` 是 `ContentBlock[]`, 此处把原因文本作为单个 text 块交回宿主。
 */
function postExecuteBlock(reason: string): {
  kind: "block";
  feedback: Array<{ type: "text"; text: string }>;
} {
  return { kind: "block", feedback: [{ type: "text", text: reason }] };
}

/** 审批服务读取: 先走 `ctx.get`（cordis 严格模式禁直读未注入服务）, 再退回属性。 */
function approvalServiceOf(
  ctx: PluginContext,
): ApprovalServiceLike | undefined {
  try {
    const fromGet = ctx.get?.("approval");
    if (asRecord(fromGet) !== undefined) return fromGet as ApprovalServiceLike;
  } catch {
    // 严格模式读未注入服务会抛, 退回下面的属性面
  }
  try {
    if (asRecord(ctx.approval) !== undefined) {
      return ctx.approval as ApprovalServiceLike;
    }
  } catch {
    // 属性面同样可能抛（getter 守卫）, 视作缺面
  }
  return undefined;
}

/** 宿主观测面装配: 四个面的订阅、返回词映射与缺面报告。 */
export class HostBinding {
  readonly #deps: HostDeps;
  /** 订阅失败的面（`list()` 的缺面报告项来源）。 */
  readonly #faces: BoundaryFaceStatus[] = [];
  /** 订阅与卸载函数（ctx 释放时逐个调用）。 */
  readonly #disposers: Array<() => void> = [];

  constructor(deps: HostDeps) {
    this.#deps = deps;
  }

  /** 订阅四个面并挂 ctx 释放钩子; 返回卸载函数（幂等）。 */
  install(ctx: unknown): () => void {
    const c = (ctx ?? {}) as PluginContext;
    // 上下文面: `tool/call` 与回合 / step 跟踪
    this.#subscribe(
      c,
      "context",
      undefined,
      "session/event",
      (session, event) => this.absorb(session, event),
    );
    // 审批面置前: 观察者先于界面应答者拿到上下文
    this.#subscribe(
      c,
      "approval",
      "approval",
      "approval/request",
      (request, next) => this.#handleApproval(request, next),
      true,
    );
    this.#subscribe(
      c,
      "pre-execute",
      "pre-execute",
      "tools/pre-execute",
      (exec, next) => this.#handlePreExecute(c, exec, next),
      true,
    );
    this.#subscribe(
      c,
      "post-execute",
      "post-execute",
      "tools/post-execute",
      (exec, result, next) => this.#handlePostExecute(exec, result, next),
      true,
    );
    this.#watchDispose(c);
    return () => this.#teardown();
  }

  /** 缺面报告（`list()` 在其后追加）。 */
  faceStatuses(): readonly BoundaryFaceStatus[] {
    return [...this.#faces];
  }

  /** 吸收会话事件（`tool/call` / `step/start` / `turn/start`）; 异常隔离, 不向宿主抛。 */
  absorb(session: unknown, event: unknown): void {
    try {
      const payload = asRecord(event);
      const type = payload?.["type"];
      if (typeof type !== "string") return;
      const data = payload?.["data"];
      if (type === "tool/call") {
        this.#deps.store.absorbToolCall(session, data);
      } else if (type === "step/start") {
        this.#deps.store.noteStep(session, data);
      } else if (type === "turn/start") {
        this.#deps.store.noteTurn(session, data);
      }
    } catch (error) {
      this.#deps.warn(`会话事件吸收异常（已隔离）：${String(error)}`);
    }
  }

  /** 订阅一个面, 失败只告警一次并记缺面（不阻塞宿主启动）。 */
  #subscribe(
    ctx: PluginContext,
    face: BoundaryFace,
    stage: BoundaryStage | undefined,
    event: string,
    handler: (...args: unknown[]) => unknown,
    prepend = false,
  ): void {
    if (typeof ctx.on !== "function") {
      this.#markUnavailable(face, stage, "ctx.on 不可用");
      this.#deps.warnOnce(
        `no-on:${face}`,
        `ctx.on 不可用, ${face} 面未订阅（服务面仍可用, 判定不生效）`,
      );
      return;
    }
    try {
      const disposer = ctx.on(
        event,
        handler,
        prepend ? { prepend: true } : undefined,
      );
      this.#rememberDisposer(disposer);
    } catch (error) {
      this.#markUnavailable(face, stage, String(error));
      this.#deps.warnOnce(
        `subscribe:${face}`,
        `${event} 订阅失败（fail-open, 该面判定不生效）：${String(error)}`,
      );
    }
  }

  /** 挂 ctx 释放钩子: 宿主卸载时注销全部订阅、清空注册表与上下文表。 */
  #watchDispose(ctx: PluginContext): void {
    if (typeof ctx.on !== "function") return;
    try {
      ctx.on("dispose", () => {
        this.#teardown();
      });
    } catch {
      // 释放钩子挂不上不影响主路径: 宿主 fiber 卸载时仍会回收订阅
    }
  }

  /** 记缺面（同一面只记一次）。 */
  #markUnavailable(
    face: BoundaryFace,
    stage: BoundaryStage | undefined,
    reason: string,
  ): void {
    if (this.#faces.some((status) => status.face === face)) return;
    this.#faces.push({ kind: "face-unavailable", face, stage, reason });
  }

  /** 记卸载函数（兼容返回函数与返回 `{dispose}` 两种宿主形态）。 */
  #rememberDisposer(disposer: unknown): void {
    if (typeof disposer === "function") {
      this.#disposers.push(disposer as () => void);
      return;
    }
    const dispose = asRecord(disposer)?.["dispose"];
    if (typeof dispose === "function") {
      this.#disposers.push(() => {
        (dispose as () => unknown).call(disposer);
      });
    }
  }

  /** 卸载: 逐个调用订阅卸载函数, 再清空注册与上下文表（幂等）。 */
  #teardown(): void {
    for (const dispose of this.#disposers.splice(0)) {
      try {
        dispose();
      } catch {
        // 卸载失败不影响后续清理
      }
    }
    this.#deps.registry.clear();
    this.#deps.store.clear();
  }

  /** 审批面: `signal` 前后各查一次, 拦截后不再调用观察者 / 判别者 / `next()`。 */
  async #handleApproval(request: unknown, next: unknown): Promise<unknown> {
    const payload = asRecord(request);
    const signal = payload?.["signal"];
    const approval = approvalOf(request);
    // 调用前检查: 已中断直接按取消返回
    if (isAborted(signal)) return "cancelled";
    try {
      const agent = payload?.["agent"];
      const toolName = asString(payload?.["toolName"]) ?? "";
      const callId = asString(payload?.["callId"]);
      const record = this.#deps.store.recordFor({
        callId,
        toolName,
        agent,
        // 审批请求本身不带参数与 callId 时才走唯一匹配回退
        fallbackByAgent: callId === undefined,
      });
      this.#deps.store.markAwaiting(record, approval);
      const context = contextOf(record, "approval", { approval });
      const outcome = await runApprovalChain(this.#deps, context);
      // 调用后检查: 判定期间被中断, 不再交下一应答者
      if (isAborted(signal)) {
        this.#deps.store.settleApproval(record, "cancelled");
        return "cancelled";
      }
      if (outcome.verdict === "deny") {
        this.#deps.store.settleApproval(record, "rejected");
        return "rejected";
      }
      const nextOutcome = await callNext(next);
      this.#deps.store.settleApproval(
        record,
        typeof nextOutcome === "string" ? nextOutcome : "unavailable",
      );
      return nextOutcome;
    } catch (error) {
      // 本包异常按 fail-open: 交下一应答者, 不替宿主下裁定
      this.#deps.warn(`审批判定异常（交下一应答者）：${String(error)}`);
      return callNext(next);
    }
  }

  /** 执行前面: 拦即拒, 送审交宿主审批, 放与无判别者交 `next()`。 */
  async #handlePreExecute(
    ctx: PluginContext,
    exec: unknown,
    next: unknown,
  ): Promise<unknown> {
    try {
      const payload = asRecord(exec);
      const toolName = asString(payload?.["name"]) ?? "";
      const callId = asString(payload?.["callId"]);
      const record = this.#deps.store.recordFor({
        callId,
        toolName,
        arguments: payload?.["arguments"],
        agent: payload?.["agent"],
      });
      const context = contextOf(record, "pre-execute");
      const outcome = await runPreExecuteChain(this.#deps, context);
      if (outcome.verdict === "deny") {
        return {
          kind: "deny",
          reason: outcome.reason ?? `c-boundary: 拒绝工具 ${toolName}`,
        };
      }
      if (outcome.verdict === "review") {
        return await this.#requestReview(ctx, exec, outcome.reason, next);
      }
      return await callNext(next);
    } catch (error) {
      // 判定异常 fail-open: 本次工具照常执行
      this.#deps.warn(`执行前判定异常（本次工具照常放行）：${String(error)}`);
      return await callNext(next);
    }
  }

  /** 执行前送审: 走宿主审批服务, 一次性放行才继续执行, 其余按拦处理。 */
  async #requestReview(
    ctx: PluginContext,
    exec: unknown,
    reason: string | undefined,
    next: unknown,
  ): Promise<unknown> {
    const payload = asRecord(exec);
    const toolName = asString(payload?.["name"]) ?? "";
    const callId = asString(payload?.["callId"]);
    const service = approvalServiceOf(ctx);
    const fallbackReason = reason ?? `c-boundary: 工具 ${toolName} 需审批`;
    if (service === undefined || typeof service.request !== "function") {
      this.#deps.warnOnce(
        "pre-review-no-approval",
        "执行前送审需要宿主审批服务, 当前不可用（该调用按拦处理）",
      );
      return { kind: "deny", reason: fallbackReason };
    }
    try {
      const outcome = await service.request({
        agent: payload?.["agent"],
        toolName,
        ...(callId === undefined ? {} : { callId }),
        reason: fallbackReason,
      });
      if (outcome === "allowed-once") return await callNext(next);
      return {
        kind: "deny",
        reason: `审批未通过（${typeof outcome === "string" ? outcome : "unavailable"}）：${fallbackReason}`,
      };
    } catch (error) {
      this.#deps.warn(`执行前送审异常（按拦处理）：${String(error)}`);
      return { kind: "deny", reason: fallbackReason };
    }
  }

  /** 执行后面: 拦与送审按宿主 block 回执拦下（feedback 带原因）, 放与无判别者交 `next()`。 */
  async #handlePostExecute(
    exec: unknown,
    result: unknown,
    next: unknown,
  ): Promise<unknown> {
    try {
      const payload = asRecord(exec);
      const toolName = asString(payload?.["name"]) ?? "";
      const callId = asString(payload?.["callId"]);
      const record = this.#deps.store.recordFor({
        callId,
        toolName,
        agent: payload?.["agent"],
      });
      const executionResult = resultOf(result);
      if (executionResult !== undefined) {
        this.#deps.store.attachResult(record, executionResult);
      }
      const context = contextOf(record, "post-execute", {
        ...(executionResult === undefined ? {} : { result: executionResult }),
      });
      const outcome = await runPostExecuteChain(this.#deps, context);
      if (outcome.verdict === "deny") {
        return postExecuteBlock(
          outcome.reason ?? `c-boundary: 拦下工具 ${toolName} 的结果`,
        );
      }
      return await callNext(next);
    } catch (error) {
      this.#deps.warn(`执行后判定异常（本次结果照常接受）：${String(error)}`);
      return await callNext(next);
    }
  }
}
