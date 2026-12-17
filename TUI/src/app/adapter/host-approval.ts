// TUI/src/app/adapter/host-approval.ts — 审批应答链（`approval/request` waterfall 应答者）
//
// 决策：TUI 以 `cBoundary` 观察者身份注册在 `approval` 时机，**只缓存历史上下文**；
// 面板数据另从宿主 `approval/request` 事件取（本文件同时实现两半）。
//
// 裁定词表（宿主规范值）：`allowed-once` / `rejected` / `cancelled` / `unavailable`。

import type { DshEvent } from "./types/events.ts";
import type {
  ApprovalOutcome,
  ApprovalRequest,
} from "./types/session-events.ts";
import {
  buildApprovalPrompt as buildApprovalPromptOf,
  type ApprovalDetail,
} from "./normalize.ts";

export type { ApprovalDetail } from "./normalize.ts";

/** `cBoundary` 服务面的结构面（只取 7a 用到的两项）。 */
interface CBoundaryFace {
  register(registration: unknown): () => void;
}

/** 审批时观察到的历史上下文（面板展示的辅助材料，不是面板数据来源）。 */
export interface ApprovalHistoryEntry {
  toolName: string;
  summary: string;
  turn?: number | undefined;
  step?: number | undefined;
  sessionId?: string | undefined;
}

/** 历史上下文缓存：按 `callId` 与工具名双索引，容量有限（只服务展示）。 */
export interface ApprovalHistoryCache {
  remember(entry: ApprovalHistoryEntry & { callId?: string }): void;
  /** 按 `callId` 优先、工具名兜底取历史上下文。 */
  find(
    callId: string | undefined,
    toolName: string,
  ): ApprovalHistoryEntry | undefined;
  clear(): void;
}

const HISTORY_MAX = 64;

export function createApprovalHistoryCache(): ApprovalHistoryCache {
  const byCallId = new Map<string, ApprovalHistoryEntry>();
  const byTool = new Map<string, ApprovalHistoryEntry>();
  const trim = (map: Map<string, ApprovalHistoryEntry>): void => {
    while (map.size > HISTORY_MAX) {
      const oldest = map.keys().next();
      if (oldest.done === true) break;
      map.delete(oldest.value);
    }
  };
  return {
    remember(entry): void {
      const value: ApprovalHistoryEntry = {
        toolName: entry.toolName,
        summary: entry.summary,
        ...(entry.turn === undefined ? {} : { turn: entry.turn }),
        ...(entry.step === undefined ? {} : { step: entry.step }),
        ...(entry.sessionId === undefined
          ? {}
          : { sessionId: entry.sessionId }),
      };
      if (entry.callId !== undefined && entry.callId !== "") {
        byCallId.set(entry.callId, value);
        trim(byCallId);
      }
      byTool.set(entry.toolName, value);
      trim(byTool);
    },
    find(callId, toolName): ApprovalHistoryEntry | undefined {
      if (callId !== undefined && callId !== "") {
        const hit = byCallId.get(callId);
        if (hit !== undefined) return hit;
      }
      return byTool.get(toolName);
    },
    clear(): void {
      byCallId.clear();
      byTool.clear();
    },
  };
}

/** 把观察者登记进 `cBoundary`（缺失/形状不符 → 返回空注销，只影响展示辅助材料）。 */
export function registerApprovalObserver(
  boundary: unknown,
  cache: ApprovalHistoryCache,
): () => void {
  const face = boundary as CBoundaryFace | undefined;
  if (face === undefined || typeof face.register !== "function")
    return () => {};
  try {
    const dispose = face.register({
      id: "tui:approval-observer",
      use: "observe",
      stage: "approval",
      callback: (context: {
        toolName?: unknown;
        summary?: unknown;
        callId?: unknown;
        turn?: unknown;
        step?: unknown;
        sessionId?: unknown;
      }): void => {
        if (typeof context?.toolName !== "string") return;
        cache.remember({
          toolName: context.toolName,
          summary: typeof context.summary === "string" ? context.summary : "",
          ...(typeof context.callId === "string" && context.callId !== ""
            ? { callId: context.callId }
            : {}),
          ...(typeof context.turn === "number" ? { turn: context.turn } : {}),
          ...(typeof context.step === "number" ? { step: context.step } : {}),
          ...(typeof context.sessionId === "string"
            ? { sessionId: context.sessionId }
            : {}),
        });
      },
    });
    return typeof dispose === "function" ? dispose : () => {};
  } catch {
    return () => {};
  }
}

/** 审批面板文案：工具名 + 理由 + 命令全文 / 参数摘要（旧代 3.3.3 同口径，多行由渲染层折行）。
 *  `detail` 来自 tool/call 参数登记表（`approval-tool-calls.ts`）；缺失时回落到历史摘要。 */
export function buildApprovalPrompt(
  request: ApprovalRequest,
  history: ApprovalHistoryEntry | undefined,
  detail?: ApprovalDetail,
): string {
  const effective =
    detail ??
    (history !== undefined && history.summary.trim() !== ""
      ? { tool: history.toolName, summary: history.summary }
      : undefined);
  return buildApprovalPromptOf(request, effective);
}

/** 审批应答链选项。 */
export interface ApprovalBridgeOptions {
  /** 超时时刻（ms）；到点按拒绝裁定（比取消保守）。 */
  timeoutMs?: number | undefined;
  /** 归一化事件出口（面板开关与提示都经它）。 */
  emit: (event: DshEvent) => void;
  /** 历史上下文缓存（缺省自建，装配方传入以便与观察者共用）。 */
  history?: ApprovalHistoryCache | undefined;
  /** tool/call 参数明细查询（旧代 ToolCallCache；按 req.callId 取命令全文） */
  detailOf?:
    ((callId: string | undefined) => ApprovalDetail | undefined) | undefined;
  /** 裁定/超时/abort 后清理参数明细登记（旧代同口径，避免长会话堆积） */
  forgetCall?: ((callId: string | undefined) => void) | undefined;
  /** 定时器入口（测试注入；缺省 setTimeout/clearTimeout）。 */
  schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  cancelSchedule?: ((handle: unknown) => void) | undefined;
  now?: (() => number) | undefined;
}

/** 审批应答链：waterfall 应答者 + 面板裁定入口。 */
export interface ApprovalBridge {
  /** 宿主 `approval/request` 应答者（cordis waterfall 两参签名）。 */
  answerer(
    request: unknown,
    next: () => Promise<ApprovalOutcome>,
  ): Promise<ApprovalOutcome>;
  /** 面板裁定：true = 允许一次，false = 拒绝。 */
  approve(id: string, allow: boolean): void;
  /** 取消（Esc / 面板关闭）。 */
  cancel(id: string): void;
  /** 宿主侧裁定（超时 / abort）：关闭面板并提示失效。 */
  settle(
    id: string,
    outcome: ApprovalOutcome,
    reason?: "timeout" | "abort",
  ): void;
  /** 用户已开始操作 → 停止自动裁定（幂等）。 */
  stopTimeout(id: string): void;
  /** 面板倒计时起点（epoch ms）或 undefined（无倒计时）。 */
  deadlineOf(id: string): number | undefined;
  /** 超时毫秒数（面板倒计时同源）。 */
  readonly timeoutMs: number;
  /** 在册审批 id（测试与收尾用）。 */
  pendingIds(): string[];
  dispose(): void;
}

interface PendingApproval {
  resolve: (outcome: ApprovalOutcome) => void;
  timer: unknown;
  deadline: number;
  callId?: string | undefined;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export function createApprovalBridge(
  options: ApprovalBridgeOptions,
): ApprovalBridge {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const history = options.history ?? createApprovalHistoryCache();
  const now = options.now ?? ((): number => Date.now());
  const schedule =
    options.schedule ??
    ((fn: () => void, ms: number): unknown => setTimeout(fn, ms));
  const cancelSchedule =
    options.cancelSchedule ??
    ((handle: unknown): void => clearTimeout(handle as NodeJS.Timeout));
  const pending = new Map<string, PendingApproval>();
  let seq = 0;
  let disposed = false;

  const settle = (
    id: string,
    outcome: ApprovalOutcome,
    reason?: "timeout" | "abort",
  ): void => {
    const entry = pending.get(id);
    if (entry === undefined) return;
    pending.delete(id);
    cancelSchedule(entry.timer);
    if (entry.callId !== undefined) options.forgetCall?.(entry.callId);
    if (reason !== undefined)
      options.emit({ type: "approval-closed", id, reason });
    entry.resolve(outcome);
  };

  return {
    timeoutMs,
    answerer(request, next): Promise<ApprovalOutcome> {
      if (disposed) return next();
      const req = request as ApprovalRequest;
      if (typeof req?.toolName !== "string") return next();
      const id = "approval-" + seq++;
      const entry = history.find(req.callId, req.toolName);
      const detail = options.detailOf?.(req.callId);
      const deadline = now() + timeoutMs;
      const timer = schedule(
        () => settle(id, "rejected", "timeout"),
        timeoutMs,
      );
      options.emit({
        type: "approval",
        id,
        prompt: buildApprovalPrompt(req, entry, detail),
      });
      return new Promise<ApprovalOutcome>((resolve) => {
        pending.set(id, {
          resolve,
          timer,
          deadline,
          ...(req.callId === undefined ? {} : { callId: req.callId }),
        });
        const signal = req.signal;
        if (signal?.aborted === true) {
          settle(id, "cancelled", "abort");
          return;
        }
        signal?.addEventListener(
          "abort",
          () => settle(id, "cancelled", "abort"),
          { once: true },
        );
      });
    },
    approve(id, allow): void {
      settle(id, allow ? "allowed-once" : "rejected");
    },
    cancel(id): void {
      settle(id, "cancelled");
    },
    settle,
    stopTimeout(id): void {
      const entry = pending.get(id);
      if (entry !== undefined) cancelSchedule(entry.timer);
    },
    deadlineOf(id): number | undefined {
      return pending.get(id)?.deadline;
    },
    pendingIds(): string[] {
      return [...pending.keys()];
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const id of [...pending.keys()]) settle(id, "cancelled");
      history.clear();
    },
  };
}
