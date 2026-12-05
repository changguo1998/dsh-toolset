/**
 * c-boundary 调用上下文聚合。
 *
 * 职责: 吸收宿主 `tool/call` 会话事件（工具名、原始参数、摘要、时刻、回合 / step、agent 与会话）,
 *   按 `callId` 建进程内两层表（会话 → callId → 记录）, 按 TTL / LRU 清理（待审批条目固定不清理）,
 *   并在 `callId` 缺失时按 agent 与工具名做唯一匹配回退; 最终把一份记录投影成交给注册者的上下文。
 * 边界: 只聚合事实, 不判定、不定义规则; 不落盘; 不复制整段会话历史（只带会话句柄引用）。
 */

import type {
  BoundaryApproval,
  BoundaryContext,
  BoundaryExecutionResult,
  BoundaryStage,
} from "./types.ts";

/** 摘要上限（`工具名` 加原始参数首行, 超过即截断）。 */
export const SUMMARY_MAX_CHARS = 120;

/** 会话内条目上限（LRU 淘汰基数）。 */
export const DEFAULT_MAX_CALLS_PER_SESSION = 256;

/** 闲置淘汰时长（自最后一次访问起算）。 */
export const DEFAULT_IDLE_TTL_MS = 10 * 60 * 1000;

/** 调用记录状态: 未完成 / 待审批（固定不清理） / 已完成。 */
export type CallState = "pending" | "awaiting-approval" | "done";

/** 一份调用记录（内部形态; 对外经 `contextOf` 投影）。 */
export interface CallRecord {
  /** 宿主调用 id（缺省表示未取到）。 */
  callId: string | undefined;
  /** 工具名。 */
  toolName: string;
  /** 模型原始参数。 */
  arguments: unknown;
  /** 摘要。 */
  summary: string;
  /** 收到 `tool/call` 的时刻（Unix 毫秒; 未见该事件时取首次观测时刻）。 */
  time: number;
  /** agent 标识（`agent.session` 的会话键或对象身份）。 */
  agent: string | undefined;
  /** 会话 id。 */
  sessionId: string | undefined;
  /** 会话句柄引用。 */
  session: unknown;
  /** 所在回合。 */
  turn: number | undefined;
  /** 所在步。 */
  step: number | undefined;
  /** 状态。 */
  state: CallState;
  /** 审批请求投影（审批时附加）。 */
  approval: BoundaryApproval | undefined;
  /** 执行结果（执行后附加）。 */
  result: BoundaryExecutionResult | undefined;
  /** 最后一次访问时刻（TTL / LRU 基准）。 */
  lastAccess: number;
  /** 会话表键（内部用, 便于清理）。 */
  sessionKey: string;
}

/** 上下文附加项: 审批时带审批请求, 执行后带执行结果。 */
export interface ContextExtras {
  approval?: BoundaryApproval | undefined;
  result?: BoundaryExecutionResult | undefined;
}

/** 一条调用描述（钩子侧拿到什么就传什么, 缺字段按缺省容忍）。 */
export interface CallDescriptor {
  callId?: string | undefined;
  toolName?: string | undefined;
  arguments?: unknown;
  agent?: unknown;
  session?: unknown;
  turn?: number | undefined;
  step?: number | undefined;
  /** 审批请求缺 `callId` 时置真: 允许按 agent 与工具名做唯一匹配回退。 */
  fallbackByAgent?: boolean | undefined;
}

/** 记录表选项（测试可注入假时钟与更小的阈值）。 */
export interface CallStoreOptions {
  /** 时钟（缺省 `Date.now`）。 */
  now?: (() => number) | undefined;
  /** 闲置淘汰时长。 */
  idleTtlMs?: number | undefined;
  /** 会话内条目上限。 */
  maxCallsPerSession?: number | undefined;
  /** 只报一次的告警出口（多候选回退、上限溢出等）。 */
  warnOnce?: ((key: string, message: string) => void) | undefined;
}

/** 对象身份令牌表（会话 / agent 句柄没有 id 时用）。 */
const identityTokens = new WeakMap<object, string>();
let identitySeq = 0;

/** 对象身份令牌（非对象返回 undefined）。 */
export function identityTokenOf(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const existing = identityTokens.get(value);
  if (existing !== undefined) return existing;
  identitySeq += 1;
  const token = `o:${identitySeq}`;
  identityTokens.set(value, token);
  return token;
}

/** 结构面读对象（非对象回 undefined）。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 结构面读非空字符串。 */
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** 结构面读整数（回合 / step）。 */
function asInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : undefined;
}

/** 会话 id（`session.id`; 读不到返回 undefined）。 */
export function sessionIdOf(session: unknown): string | undefined {
  return asString(asRecord(session)?.["id"]);
}

/** 会话表键: 有 id 用 `s:<id>`, 否则用对象身份。 */
export function sessionKeyOf(session: unknown): string {
  const id = sessionIdOf(session);
  if (id !== undefined) return `s:${id}`;
  return identityTokenOf(session) ?? "s:unknown";
}

/** agent 标识: 取其 `session` 的会话键, 取不到会话再用对象身份。 */
export function agentKeyOf(agent: unknown): string | undefined {
  if (agent === undefined || agent === null) return undefined;
  const sessionKey = sessionKeyOf(asRecord(agent)?.["session"]);
  if (sessionKey !== "s:unknown") return sessionKey;
  return identityTokenOf(agent);
}

/** 原始参数首行（字符串按换行切, 其余做 JSON 序列化后按换行切）。 */
function firstLineOf(args: unknown): string {
  if (args === undefined || args === null) return "";
  let text: string;
  if (typeof args === "string") {
    text = args;
  } else {
    try {
      text = JSON.stringify(args) ?? "";
    } catch {
      text = String(args);
    }
  }
  const newline = text.indexOf("\n");
  return (newline >= 0 ? text.slice(0, newline) : text).trim();
}

/** 摘要: `工具名` 加原始参数首行, 截断到 120 字符。 */
export function summarizeCall(toolName: string, args: unknown): string {
  const line = firstLineOf(args);
  const text = line === "" ? toolName : `${toolName} ${line}`;
  if (text.length <= SUMMARY_MAX_CHARS) return text;
  return `${text.slice(0, SUMMARY_MAX_CHARS - 1)}…`;
}

/** 把记录投影成交给注册者的上下文（附带审批请求 / 执行结果与会话句柄引用）。 */
export function contextOf(
  record: CallRecord,
  stage: BoundaryStage,
  extras: ContextExtras = {},
): BoundaryContext {
  const context: BoundaryContext = {
    stage,
    toolName: record.toolName,
    summary: record.summary,
    time: record.time,
  };
  if (record.callId !== undefined) context.callId = record.callId;
  if (record.arguments !== undefined) context.arguments = record.arguments;
  if (record.agent !== undefined) context.agent = record.agent;
  if (record.sessionId !== undefined) context.sessionId = record.sessionId;
  if (record.session !== undefined && record.session !== null) {
    context.session = record.session;
  }
  if (record.turn !== undefined) context.turn = record.turn;
  if (record.step !== undefined) context.step = record.step;
  const approval = extras.approval ?? record.approval;
  if (approval !== undefined) context.approval = approval;
  const result = extras.result ?? record.result;
  if (result !== undefined) context.result = result;
  return context;
}

/** 进程内调用记录表（会话 → callId → 记录, 外加 callId 全局索引）。 */
export class CallStore {
  readonly #sessions = new Map<string, Map<string, CallRecord>>();
  /** callId → 记录（只为按 callId 直查, 免去遍历会话表）。 */
  readonly #byCallId = new Map<string, CallRecord>();
  /** 会话 → 当前回合 / step（`tool/call` 发生时不在载荷里, 靠步事件跟踪）。 */
  readonly #positions = new Map<
    string,
    { turn: number | undefined; step: number | undefined }
  >();
  readonly #now: () => number;
  readonly #idleTtlMs: number;
  readonly #maxCallsPerSession: number;
  readonly #warnOnce: (key: string, message: string) => void;
  /** 无 callId 记录的自增键计数。 */
  #anonSeq = 0;

  constructor(options: CallStoreOptions = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    this.#maxCallsPerSession =
      options.maxCallsPerSession ?? DEFAULT_MAX_CALLS_PER_SESSION;
    this.#warnOnce = options.warnOnce ?? (() => {});
  }

  /** 吸收 `tool/call` 会话事件（载荷 `{callId?, name, arguments?}`）。 */
  absorbToolCall(session: unknown, data: unknown): CallRecord | undefined {
    const payload = asRecord(data);
    if (payload === undefined) return undefined;
    const toolName = asString(payload["name"]);
    if (toolName === undefined) return undefined;
    const callId = asString(payload["callId"]);
    const args = payload["arguments"];
    const sessionKey = sessionKeyOf(session);
    const existing =
      callId === undefined ? undefined : this.#byCallId.get(callId);
    const position = this.#positions.get(sessionKey);
    const now = this.#now();
    const record: CallRecord = existing ?? {
      callId,
      toolName,
      arguments: undefined,
      summary: "",
      time: now,
      agent: undefined,
      sessionId: sessionIdOf(session) ?? undefined,
      session,
      turn: undefined,
      step: undefined,
      state: "pending",
      approval: undefined,
      result: undefined,
      lastAccess: now,
      sessionKey,
    };
    // 已有记录（同 callId 重复观测）就地更新事实, 时刻仍以首次收到 `tool/call` 为准;
    // 表键以首次登记为准, 不因后续观测到的会话句柄变化而搬家（否则表与 callId 索引会脱节）
    record.toolName = toolName;
    record.arguments = args;
    record.summary = summarizeCall(toolName, args);
    if (record.session === undefined || record.session === null) {
      record.session = session;
    }
    if (record.sessionId === undefined) record.sessionId = sessionIdOf(session);
    if (record.state === "done") record.state = "pending";
    if (record.turn === undefined) record.turn = position?.turn;
    if (record.step === undefined) record.step = position?.step;
    record.lastAccess = now;
    if (existing === undefined) this.#insert(sessionKey, record);
    this.#sweep(record.sessionKey);
    return record;
  }

  /** 吸收 `step/start`（载荷 `{turn, step}`）: 记当前回合 / step。 */
  noteStep(session: unknown, data: unknown): void {
    const payload = asRecord(data);
    if (payload === undefined) return;
    const sessionKey = sessionKeyOf(session);
    const current = this.#positions.get(sessionKey);
    this.#positions.set(sessionKey, {
      turn: asInteger(payload["turn"]) ?? current?.turn,
      step: asInteger(payload["step"]) ?? current?.step,
    });
  }

  /** 吸收 `turn/start`（载荷 `{turn}`）: 回合切换时把 step 归零。 */
  noteTurn(session: unknown, data: unknown): void {
    const payload = asRecord(data);
    if (payload === undefined) return;
    const sessionKey = sessionKeyOf(session);
    this.#positions.set(sessionKey, {
      turn: asInteger(payload["turn"]) ?? this.#positions.get(sessionKey)?.turn,
      step: undefined,
    });
  }

  /**
   * 取（或建）一份记录: 先按 `callId` 直查; `fallbackByAgent` 为真时再按 agent 与工具名
   * 做唯一匹配回退; 都没有就按描述新建一条（首次观测时刻即为 `time`）。
   */
  recordFor(descriptor: CallDescriptor): CallRecord {
    const now = this.#now();
    const callId = descriptor.callId;
    const existing =
      callId === undefined ? undefined : this.#byCallId.get(callId);
    if (existing !== undefined) {
      this.#merge(existing, descriptor, now);
      this.#sweep(existing.sessionKey);
      return existing;
    }
    if (callId === undefined && descriptor.fallbackByAgent === true) {
      const fallback = this.#uniqueFallback(descriptor);
      if (fallback !== undefined) {
        this.#merge(fallback, descriptor, now);
        this.#sweep(fallback.sessionKey);
        return fallback;
      }
    }
    const agentKey =
      descriptor.agent === undefined ? undefined : agentKeyOf(descriptor.agent);
    const session =
      descriptor.session ?? asRecord(descriptor.agent)?.["session"];
    const sessionKey = agentKey ?? sessionKeyOf(session);
    const position = this.#positions.get(sessionKey);
    const toolName = descriptor.toolName ?? "";
    const record: CallRecord = {
      callId,
      toolName,
      arguments: descriptor.arguments,
      summary: summarizeCall(toolName, descriptor.arguments),
      time: now,
      agent: agentKey,
      sessionId: sessionIdOf(session),
      session,
      turn: descriptor.turn ?? position?.turn,
      step: descriptor.step ?? position?.step,
      state: "pending",
      approval: undefined,
      result: undefined,
      lastAccess: now,
      sessionKey,
    };
    this.#insert(sessionKey, record);
    this.#sweep(sessionKey);
    return record;
  }

  /** 记审批请求: 状态转「待审批」（此后不参与 TTL / LRU 清理）。 */
  markAwaiting(record: CallRecord, approval: BoundaryApproval): void {
    record.approval = approval;
    record.state = "awaiting-approval";
    record.lastAccess = this.#now();
  }

  /**
   * 审批裁定落地: 一次性放行则回到「未完成」等执行结果, 拒绝 / 取消 / 不可用则整条丢弃
   * （该调用不会再有执行结果）。同时消掉「固定不清理」标记。
   */
  settleApproval(record: CallRecord, outcome: string): void {
    if (outcome === "allowed-once") {
      record.state = "pending";
      record.lastAccess = this.#now();
      return;
    }
    this.#drop(record);
  }

  /** 记执行结果: 状态转「已完成」。 */
  attachResult(record: CallRecord, result: BoundaryExecutionResult): void {
    record.result = result;
    record.state = "done";
    record.lastAccess = this.#now();
  }

  /** 某会话键下的全部记录（用例与自查用）。 */
  records(sessionKey: string): readonly CallRecord[] {
    return [...(this.#sessions.get(sessionKey)?.values() ?? [])];
  }

  /** 全部记录（用例与自查用）。 */
  allRecords(): readonly CallRecord[] {
    const out: CallRecord[] = [];
    for (const table of this.#sessions.values()) out.push(...table.values());
    return out;
  }

  /** 清空全部表（ctx 释放时用）。 */
  clear(): void {
    this.#sessions.clear();
    this.#byCallId.clear();
    this.#positions.clear();
  }

  /** 插入记录（维持会话表与 callId 索引）。 */
  #insert(sessionKey: string, record: CallRecord): void {
    let table = this.#sessions.get(sessionKey);
    if (table === undefined) {
      table = new Map<string, CallRecord>();
      this.#sessions.set(sessionKey, table);
    }
    this.#anonSeq += 1;
    const key = record.callId ?? `anon:${this.#anonSeq}`;
    table.set(key, record);
    if (record.callId !== undefined) this.#byCallId.set(record.callId, record);
  }

  /** 丢弃一条记录。 */
  #drop(record: CallRecord): void {
    const table = this.#sessions.get(record.sessionKey);
    if (table === undefined) return;
    for (const [key, value] of table) {
      if (value === record) {
        table.delete(key);
        break;
      }
    }
    if (table.size === 0) this.#sessions.delete(record.sessionKey);
    if (record.callId !== undefined) this.#byCallId.delete(record.callId);
  }

  /** 把描述里取到的事实合并进已有记录（缺什么都不覆盖已有值）。 */
  #merge(record: CallRecord, descriptor: CallDescriptor, now: number): void {
    const toolName = descriptor.toolName;
    if (toolName !== undefined && toolName.length > 0) {
      record.toolName = toolName;
    }
    if (descriptor.arguments !== undefined) {
      record.arguments = descriptor.arguments;
      record.summary = summarizeCall(record.toolName, descriptor.arguments);
    }
    const agentKey =
      descriptor.agent === undefined ? undefined : agentKeyOf(descriptor.agent);
    if (agentKey !== undefined) record.agent = agentKey;
    const session =
      descriptor.session ?? asRecord(descriptor.agent)?.["session"];
    if (record.session === undefined || record.session === null) {
      if (session !== undefined) record.session = session;
    }
    if (record.sessionId === undefined) record.sessionId = sessionIdOf(session);
    const position = this.#positions.get(record.sessionKey);
    if (record.turn === undefined)
      record.turn = descriptor.turn ?? position?.turn;
    if (record.step === undefined)
      record.step = descriptor.step ?? position?.step;
    record.lastAccess = now;
  }

  /**
   * `callId` 缺失时的唯一匹配回退: 该 agent 所属会话内同工具名且未完成的记录恰好一条才取;
   * 多条候选不猜（告警一次, 由调用方只带审批请求字段）, 零条候选同样不猜（不告警）。
   */
  #uniqueFallback(descriptor: CallDescriptor): CallRecord | undefined {
    const agent = descriptor.agent;
    const agentKey = agent === undefined ? undefined : agentKeyOf(agent);
    if (agentKey === undefined) return undefined;
    const toolName = descriptor.toolName ?? "";
    const candidates = this.records(agentKey).filter(
      (record) => record.state !== "done" && record.toolName === toolName,
    );
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) {
      this.#warnOnce(
        `approval-fallback:${agentKey}:${toolName}`,
        `审批请求缺 callId 且 ${toolName} 有 ${candidates.length} 个未完成调用, 不做猜测（本次只带审批请求字段）`,
      );
    }
    return undefined;
  }

  /** 清理: 先按 TTL 淘汰闲置条目, 再按会话上限做 LRU 淘汰; 待审批条目一律跳过。 */
  #sweep(sessionKey: string): void {
    const table = this.#sessions.get(sessionKey);
    if (table === undefined) return;
    const now = this.#now();
    for (const record of [...table.values()]) {
      if (record.state === "awaiting-approval") continue;
      if (now - record.lastAccess > this.#idleTtlMs) this.#drop(record);
    }
    if (table.size <= this.#maxCallsPerSession) return;
    const evictable = [...table.values()]
      .filter((record) => record.state !== "awaiting-approval")
      .sort((left, right) => left.lastAccess - right.lastAccess);
    let excess = table.size - this.#maxCallsPerSession;
    for (const record of evictable) {
      if (excess <= 0) break;
      this.#drop(record);
      excess -= 1;
    }
    if (excess > 0) {
      this.#warnOnce(
        `overflow:${sessionKey}`,
        `会话内条目超出上限 ${this.#maxCallsPerSession}, 待审批条目占满后不再让位（剩余 ${excess} 条）`,
      );
    }
  }
}
