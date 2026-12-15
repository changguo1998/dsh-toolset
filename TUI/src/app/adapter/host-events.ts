// TUI/src/app/adapter/host-events.ts — 宿主事件 → `DshEvent` 归一化（7a 子集）
//
// 只做三件事：单活跃会话过滤、`seq` 守卫、字段窄化。输出一律是既有 `DshEvent` 联合
// （`./types/events.ts`），状态转换由 runtime 侧负责。
//
// 7a 接的事件子集：`session/event` 的 turn / step / tool / assistant/message / user/message /
// session/title / goal/change / todo/write / sandbox/mode / approval/policy /
// agent-preset/selected / compaction，另有
// `agent/assistant-stream`（流式增量）与 `agent/status`。审批应答链在 `host-approval.ts`。

import type { DshEvent } from "./types/events.ts";
import type {
  AgentStatus,
  GoalChangeLike,
  GoalSnapshotLike,
  TodoItemLike,
} from "./types/core.ts";
import type { StreamChunk } from "./types/session-events.ts";
import type { TurnEndReason } from "../state/types.ts";
import { estimateOutputTokens } from "../layout/run-virt.ts";
import { ruleInjectionTextOf } from "./normalize.ts";
import { LIVE_PERF_MIN_MS, perfReadingOf, type StepPerf } from "./perf.ts";

/** 宿主 `session/event` 的事件信封（结构面：只读本包用到的字段）。 */
export interface HostSessionEventLike {
  type?: unknown;
  seq?: unknown;
  time?: unknown;
  data?: unknown;
}

/** 宿主 `agent/assistant-stream` 的实时帧（结构面）。 */
interface HostStreamFrameLike {
  type?: unknown;
  attemptId?: unknown;
  turn?: unknown;
  step?: unknown;
  time?: unknown;
  chunk?: unknown;
}

/** 归一化器选项：活跃会话口径由调用方给（决定丢弃哪些事件）。 */
export interface HostEventNormalizerOptions {
  /** 当前活跃会话 id；`null` = 尚未确定（此时不按会话过滤）。 */
  activeSessionId?: () => string | null;
}

/** 归一化结果的附带信息（句柄侧据此判断归属是否可知）。 */
export interface NormalizedEvents {
  readonly sessionId: string;
  readonly events: readonly DshEvent[];
}

/** `turn/end` 的 reason → 归一化收尾原因（未识别回 undefined）。 */
export function turnEndReason(reason: unknown): TurnEndReason | undefined {
  const kind =
    typeof reason === "string"
      ? reason
      : (reason as { kind?: unknown } | null | undefined)?.kind;
  switch (kind) {
    case "completed":
    case "aborted":
    case "error":
    case "blocked":
    case "max-tokens":
    case "interrupted":
      return kind;
    default:
      return undefined;
  }
}

/**
 * 宿主 `goal/activation-changed` 总线事件 → 归一化事件（`goal-activation`）。
 *
 * 载荷 `{ sessionId?, goal?: { id?, activation } }`；**进程本地**事件，不进会话日志、
 * 回放拿不到（重启后宿主为 disarmed），故只按事件存「最后一条原始边」。
 * `activation` 缺省 = 宿主该会话已无当前 goal → 清该会话记录；带 goal 但 activation
 * 非法（宿主契约破坏）→ `undefined`（忽略整条，不误当「无当前 goal」清空）。
 */
export function goalActivationEvent(
  payload: unknown,
  fallbackSessionId: string | null,
): DshEvent | undefined {
  if (payload === null || typeof payload !== "object") return undefined;
  const p = payload as {
    sessionId?: unknown;
    goal?: { id?: unknown; activation?: unknown };
  };
  const activation = p.goal?.activation;
  if (
    p.goal !== undefined &&
    activation !== "armed" &&
    activation !== "disarmed"
  ) {
    return undefined;
  }
  const sessionId =
    typeof p.sessionId === "string" && p.sessionId !== ""
      ? p.sessionId
      : fallbackSessionId;
  if (sessionId === null || sessionId === undefined || sessionId === "") {
    return undefined;
  }
  const goalId = p.goal?.id;
  return {
    type: "goal-activation",
    sessionId,
    ...(typeof goalId === "string" && goalId !== "" ? { goalId } : {}),
    ...(activation === "armed" || activation === "disarmed"
      ? { activation }
      : {}),
  };
}

/** 宿主 agent 状态词 → 状态层 `AgentStatus`（未知值按 idle）。 */
export function normalizeAgentStatus(value: unknown): AgentStatus {
  switch (value) {
    case "running":
    case "thinking":
      return "thinking";
    case "tool":
      return "tool";
    case "idle":
      return "idle";
    case "done":
      return "done";
    default:
      return "idle";
  }
}

/** 工具参数（原始 JSON 串）→ 单行摘要：优先关键字段，非 JSON 原样。 */
export function summarizeToolArguments(args: string): string {
  const raw = args.trim();
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      for (const key of [
        "path",
        "file",
        "url",
        "command",
        "pattern",
        "query",
        "dir",
      ]) {
        const value = obj[key];
        if (typeof value === "string" && value !== "") return value;
      }
      const flat = Object.entries(obj)
        .map(
          ([k, v]) => k + "=" + (typeof v === "string" ? v : JSON.stringify(v)),
        )
        .join(" ");
      if (flat !== "") return flat;
    } catch {
      // 非 JSON：回落原始串
    }
  }
  return raw === "" ? "(无参数)" : raw;
}

/** 工具结果首段文本（宿主 `message.content[].text` 或内层块）。 */
export function toolResultDetail(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return "";
  for (const block of content as unknown[]) {
    const flat = block as Record<string, unknown> | undefined;
    if (
      flat?.["type"] === "text" &&
      typeof flat["text"] === "string" &&
      flat["text"] !== ""
    ) {
      return (flat["text"] as string).split("\n")[0] ?? "";
    }
    const inner = flat?.["content"];
    if (!Array.isArray(inner)) continue;
    for (const part of inner as Array<Record<string, unknown>>) {
      if (
        part?.["type"] === "text" &&
        typeof part["text"] === "string" &&
        part["text"] !== ""
      ) {
        return (part["text"] as string).split("\n")[0] ?? "";
      }
    }
  }
  return "";
}

/** 工具结果是否失败：结构化 `error` 或真机形态的 `message.isError`。 */
export function toolResultFailed(data: Record<string, unknown>): boolean {
  if (data["error"] !== undefined) return true;
  return (
    (data["message"] as { isError?: unknown } | undefined)?.isError === true
  );
}

/** 工具结果与调用的配对键（`message.callId`）。 */
export function toolResultCallId(message: unknown): string | undefined {
  const id = (message as { callId?: unknown } | undefined)?.callId;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** `assistant/message` 的正文（`message.content` 里的 text 块拼接）。 */
export function assistantMessageText(data: Record<string, unknown>): string {
  const content = (data["message"] as { content?: unknown } | undefined)
    ?.content;
  if (!Array.isArray(content)) return "";
  return (content as unknown[])
    .filter(
      (block): block is { type: "text"; text: string } =>
        !!block &&
        typeof block === "object" &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string",
    )
    .map((block) => block.text)
    .join("");
}

/** token 用量载荷（`assistant/message.usage`）结构面。 */
interface UsageLike {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
}

const EMPTY: readonly DshEvent[] = [];

/** 性能采集用时刻：非正 / 非有限时间戳回落当前时刻（与旧代 `>0` 兜底同口径）。 */
function perfTimeOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : Date.now();
}

/**
 * 宿主事件归一化器（有状态：`seq` 守卫按会话存游标，turn/step 作用域按活跃会话跟踪）。
 *
 * 一个实例对应一次装配；`setActiveSession` 在会话建立/切换时调用。
 */
export class HostEventNormalizer {
  readonly #activeSessionId: (() => string | null) | undefined;
  /** 每会话已见的最大 `seq`（`seq <= last` 丢弃，防重放与倒序）。 */
  readonly #lastSeq = new Map<string, number>();
  /** 每个 attempt 的 (turn, step) 归属（实时帧只带 attemptId）。 */
  readonly #attempts = new Map<string, { turn: number; step: number }>();
  /** 每个 step 已输出的正文（结算 `assistant/message` 只补缺失后缀）。 */
  readonly #emitted = new Map<string, string>();
  /** 各 step 的性能采集状态（key = `${sessionId}:${turn}:${step}`；B1 模型性能）。 */
  readonly #stepPerf = new Map<string, StepPerf>();
  #scope: { turn: number; step: number } = { turn: 0, step: 0 };

  constructor(options: HostEventNormalizerOptions = {}) {
    this.#activeSessionId = options.activeSessionId;
  }

  /** 当前 turn/step 作用域（交付归属；0/0 表示尚未收到边界事件）。 */
  get scope(): { readonly turn: number; readonly step: number } {
    return this.#scope;
  }

  /** 活跃会话切换：丢弃旧会话的 attempt、正文累计与性能采集（序号游标按会话保留）。 */
  setActiveSession(): void {
    this.#attempts.clear();
    this.#emitted.clear();
    this.#stepPerf.clear();
    this.#scope = { turn: 0, step: 0 };
  }

  /** `session/event`（宿主 `(session, event)` 两参）。 */
  onSessionEvent(session: unknown, raw: unknown): readonly DshEvent[] {
    const event = raw as HostSessionEventLike | undefined;
    if (event === undefined || typeof event !== "object") return EMPTY;
    const type = event.type;
    if (typeof type !== "string") return EMPTY;
    const sessionId =
      (session as { id?: unknown } | null | undefined)?.id ??
      this.#activeSessionId?.() ??
      undefined;
    if (typeof sessionId !== "string" || sessionId === "") return EMPTY;
    const active = this.#activeSessionId?.();
    // 单活跃会话：其他 live 会话（子代理 / 后台会话）的事件不进本会话视图
    if (active !== undefined && active !== null && sessionId !== active)
      return EMPTY;
    // seq 守卫：同 seq 重复 / 倒序丢弃（缺 seq 的事件不参与守卫）
    const seq = event.seq;
    if (typeof seq === "number") {
      const last = this.#lastSeq.get(sessionId) ?? 0;
      if (seq <= last) return EMPTY;
      this.#lastSeq.set(sessionId, seq);
    }
    const data = (event.data ?? {}) as Record<string, unknown>;
    const time = typeof event.time === "number" ? event.time : Date.now();
    const events = this.#normalize(type, sessionId, data, time);
    return events === EMPTY ? EMPTY : events;
  }

  /** `agent/assistant-stream`：实时流帧 → 增量事件（`stream` / `thinking`）与性能读数。 */
  onAssistantFrame(payload: unknown): readonly DshEvent[] {
    const p = payload as
      | {
          agent?: { session?: { id?: unknown } };
          frame?: HostStreamFrameLike;
        }
      | undefined;
    const sessionId = p?.agent?.session?.id;
    const frame = p?.frame;
    if (typeof sessionId !== "string" || sessionId === "") return EMPTY;
    const active = this.#activeSessionId?.();
    if (active !== undefined && active !== null && sessionId !== active)
      return EMPTY;
    if (frame === undefined || typeof frame !== "object") return EMPTY;
    const attemptId =
      typeof frame.attemptId === "string" ? frame.attemptId : "";
    if (frame.type === "start") {
      if (typeof frame.turn === "number") {
        this.#scope = {
          turn: frame.turn,
          step: typeof frame.step === "number" ? frame.step : 0,
        };
        if (attemptId !== "") {
          this.#attempts.set(attemptId, {
            turn: this.#scope.turn,
            step: this.#scope.step,
          });
        }
      }
      return EMPTY;
    }
    if (frame.type === "end") {
      if (attemptId !== "") this.#attempts.delete(attemptId);
      return EMPTY;
    }
    if (frame.type !== "chunk") return EMPTY;
    const meta = attemptId === "" ? undefined : this.#attempts.get(attemptId);
    if (meta === undefined) return EMPTY;
    const chunk = frame.chunk as StreamChunk | undefined;
    if (chunk === undefined || chunk === null) return EMPTY;
    const events: DshEvent[] = [];
    // B1（模型性能）: 记本 step 首块到达时刻并累计输出内容估算 token（TTFB 终点；
    // `time` 在 frame 层，缺省以当前时刻兜底）。usage / finish 控制块不算输出内容。
    if (chunk.type !== "usage" && chunk.type !== "finish") {
      const now = perfTimeOf(frame.time);
      const sk = this.#perfKey(sessionId, meta.turn, meta.step);
      const perf = this.#stepPerf.get(sk) ?? {};
      // 输出内容都计入估算 token：正文 / 思考 / 工具调用参数（三者的 delta 文本）
      const chunkText =
        chunk.type === "text-delta" || chunk.type === "reasoning-delta"
          ? chunk.text
          : chunk.type === "tool-call-delta"
            ? (chunk.argumentsDelta ?? "")
            : "";
      const estTokens =
        (perf.estTokens ?? 0) +
        (chunkText === "" ? 0 : estimateOutputTokens(chunkText));
      this.#stepPerf.set(sk, {
        ...perf,
        firstChunkTime: perf.firstChunkTime ?? now,
        estTokens,
      });
      const perfEvent = this.#emitLivePerformance(
        sessionId,
        sk,
        meta.turn,
        meta.step,
        now,
      );
      if (perfEvent !== undefined) events.push(perfEvent);
    }
    if (chunk.type === "text-delta" && chunk.text !== "") {
      this.#markEmitted(meta.turn, meta.step, chunk.text);
      events.push({ type: "stream", sessionId, text: chunk.text });
    } else if (chunk.type === "reasoning-delta" && chunk.text !== "") {
      events.push({ type: "thinking", sessionId, text: chunk.text });
    }
    return events.length === 0 ? EMPTY : events;
  }

  /** `agent/status`：`{agent, status}` → `agent-status`（未识别状态按 idle）。 */
  onAgentStatus(payload: unknown): DshEvent | undefined {
    const p = payload as
      { agent?: { session?: { id?: unknown } }; status?: unknown } | undefined;
    const sessionId = p?.agent?.session?.id ?? this.#activeSessionId?.();
    if (typeof sessionId !== "string" || sessionId === "") return undefined;
    const active = this.#activeSessionId?.();
    if (active !== undefined && active !== null && sessionId !== active)
      return undefined;
    return {
      type: "agent-status",
      sessionId,
      status: normalizeAgentStatus(p?.status),
    };
  }

  /** 性能采集键（会话 + 步）。 */
  #perfKey(sessionId: string, turn: number, step: number): string {
    return `${sessionId}:${turn}:${step}`;
  }

  /** 事件自带 turn/step 优先，缺省回落到当前作用域（工具事件可带归属字段）。 */
  #eventScope(data: Record<string, unknown>): { turn: number; step: number } {
    return {
      turn: typeof data["turn"] === "number" ? data["turn"] : this.#scope.turn,
      step: typeof data["step"] === "number" ? data["step"] : this.#scope.step,
    };
  }

  /** B1: 实时投递本 step 的性能（首块到达即投一次, 其后按 `LIVE_PERF_MIN_MS` 节流）。
   *  读数口径见 `perf.ts`：TTFB 实际测量；速率 = 上一采样以来的 Δtoken ÷ Δ时间。 */
  #emitLivePerformance(
    sessionId: string,
    sk: string,
    turn: number,
    step: number,
    now: number,
  ): DshEvent | undefined {
    const perf = this.#stepPerf.get(sk);
    if (perf === undefined) return undefined;
    if (
      perf.lastPerfEmit !== undefined &&
      now - perf.lastPerfEmit < LIVE_PERF_MIN_MS
    ) {
      return undefined;
    }
    const reading = perfReadingOf(perf, now);
    if (reading === undefined) return undefined;
    // 采样写回：下一投递（≥1s 后）的速率以本次的累计 token 为窗口起点
    this.#stepPerf.set(sk, {
      ...perf,
      lastPerfEmit: now,
      lastSampleAt: now,
      lastSampleTokens: perf.estTokens ?? 0,
    });
    return {
      type: "performance",
      sessionId,
      turn,
      step,
      ttfbMs: reading.ttfbMs,
      avgTokensPerSec: reading.avgTokensPerSec,
      streamed: true,
    };
  }

  /** B1: 把一段输出内容（工具调用参数 / 工具结果等非 chunk 内容）的估算 token 计入本步,
   *  并补投一次读数。首块未到时以该内容作为首块起点（工具调用本身也是模型的输出）。 */
  #addPerfContent(
    sessionId: string,
    scope: { turn: number; step: number },
    text: string,
    now: number,
  ): readonly DshEvent[] {
    if (text === "") return EMPTY;
    const sk = this.#perfKey(sessionId, scope.turn, scope.step);
    const perf = this.#stepPerf.get(sk);
    if (perf === undefined) return EMPTY;
    this.#stepPerf.set(sk, {
      ...perf,
      firstChunkTime: perf.firstChunkTime ?? now,
      estTokens: (perf.estTokens ?? 0) + estimateOutputTokens(text),
    });
    const event = this.#emitLivePerformance(
      sessionId,
      sk,
      scope.turn,
      scope.step,
      now,
    );
    return event === undefined ? EMPTY : [event];
  }

  #markEmitted(turn: number, step: number, text: string): void {
    const key = `${turn}:${step}`;
    this.#emitted.set(key, (this.#emitted.get(key) ?? "") + text);
  }

  /** 按事件类型窄化（只处理 7a 子集；其余返回空数组 = 静默忽略）。 */
  #normalize(
    type: string,
    sessionId: string,
    data: Record<string, unknown>,
    time: number,
  ): readonly DshEvent[] {
    switch (type) {
      case "turn/start": {
        const turn =
          typeof data["turn"] === "number" ? data["turn"] : undefined;
        if (turn !== undefined) {
          this.#scope = { turn, step: 0 };
          return [{ type: "turn-start", turn }];
        }
        this.#scope = { turn: 0, step: 0 };
        return [{ type: "turn-start" }];
      }
      case "turn/end": {
        this.#emitted.clear();
        const reason = turnEndReason(data["reason"]);
        return [
          reason === undefined
            ? { type: "turn-end" }
            : { type: "turn-end", reason },
        ];
      }
      case "step/start":
      case "step/end": {
        const turn =
          typeof data["turn"] === "number" ? data["turn"] : this.#scope.turn;
        const step =
          typeof data["step"] === "number" ? data["step"] : this.#scope.step;
        this.#scope = { turn, step };
        if (type === "step/start") {
          // B1（模型性能）: 记本 step 起点时刻（TTFB 近似口径的起点；
          // 非流式 provider 的收尾读数也以此起算）
          const sk = this.#perfKey(sessionId, turn, step);
          this.#stepPerf.set(sk, {
            ...this.#stepPerf.get(sk),
            start: perfTimeOf(time),
          });
        }
        return [
          {
            type: "step",
            sessionId,
            turn,
            step,
            phase: type === "step/start" ? "start" : "end",
            time,
          },
        ];
      }
      case "tool/call": {
        const name = data["name"];
        if (typeof name !== "string" || name === "") return EMPTY;
        const args =
          typeof data["arguments"] === "string" ? data["arguments"] : "";
        const callId =
          typeof data["callId"] === "string" ? data["callId"] : undefined;
        // 工具调用参数属模型输出 → 计入本步速率（判据：只要是输出内容都算）
        const perfEvents = this.#addPerfContent(
          sessionId,
          this.#eventScope(data),
          args,
          perfTimeOf(time),
        );
        return [
          ...perfEvents,
          {
            type: "tool-call",
            sessionId,
            name,
            summary: summarizeToolArguments(args),
            // 摘要供会话区单行显示；原文另行携带，回合区参数列表逐条成行
            ...(args === "" ? {} : { args }),
            ...(callId === undefined ? {} : { callId }),
          },
        ];
      }
      case "tool/result": {
        const failed = toolResultFailed(data);
        const message = data["message"];
        const detail = toolResultDetail(message);
        const err = data["error"] as
          { name?: string; code?: string } | undefined;
        const meta = data["meta"];
        // 工具结果也是输出内容 → 计入本步速率
        const perfEvents = this.#addPerfContent(
          sessionId,
          this.#eventScope(data),
          detail,
          perfTimeOf(time),
        );
        return [
          ...perfEvents,
          {
            type: "tool-result",
            sessionId,
            ok: !failed,
            detail: err
              ? (err.name ? err.name + ": " : "") + (detail || err.code || "")
              : detail,
            ...(meta === undefined ? {} : { meta }),
          },
        ];
      }
      case "assistant/message": {
        const events: DshEvent[] = [];
        const usage = data["usage"] as UsageLike | undefined;
        if (usage !== undefined) {
          events.push({
            type: "usage",
            sessionId,
            input: usage.inputTokens ?? 0,
            output: usage.outputTokens ?? 0,
            cacheRead: usage.cacheReadTokens ?? 0,
          });
        }
        const turn =
          typeof data["turn"] === "number" ? data["turn"] : this.#scope.turn;
        const step =
          typeof data["step"] === "number" ? data["step"] : this.#scope.step;
        // B1（模型性能）: 本 step 收尾即归零——两个数字是该步运行中的实时值，不持续显示
        // 已结束步骤的读数（归零后渲染为 `0ms 0 t/s`）。
        const sk = this.#perfKey(sessionId, turn, step);
        if (this.#stepPerf.delete(sk)) {
          events.push({
            type: "performance",
            sessionId,
            turn,
            step,
            ttfbMs: 0,
            avgTokensPerSec: 0,
            streamed: true,
          });
        }
        const text = assistantMessageText(data);
        // 结算事件是整块正文：只补实时增量尚未上屏的后缀（append-only 显示面）
        const done = this.#emitted.get(`${turn}:${step}`) ?? "";
        this.#emitted.delete(`${turn}:${step}`);
        if (text !== "") {
          const rest =
            done === ""
              ? text
              : text.startsWith(done)
                ? text.slice(done.length)
                : "";
          if (rest !== "")
            events.push({ type: "stream", sessionId, text: rest });
        }
        if (data["interrupted"] === true) {
          events.push({
            type: "notice",
            text: "（模型输出已中断）",
            tone: "info",
          });
        }
        return events;
      }
      case "user/message": {
        // 人工输入由本地回显覆盖，不重复上屏；但**插件注入**（c-guide 的推进提示等）必须上屏，
        // 否则「模型收到了什么」在界面上完全不可见（真机表现：提示只进模型、界面一片空白）。
        const injected = ruleInjectionTextOf(data);
        if (injected !== undefined) {
          const rawId = data["id"];
          return [
            {
              type: "rule-injection",
              id: typeof rawId === "string" ? rawId : `${sessionId}:${time}`,
              text: injected,
            },
          ];
        }
        // 事件本身仍推进 seq 游标
        return EMPTY;
      }
      case "session/title": {
        const title = data["title"];
        if (typeof title !== "string" || title.trim() === "") return EMPTY;
        return [{ type: "session-title", sessionId, title }];
      }
      case "goal/change": {
        const change = data as unknown as GoalChangeLike;
        if (change.operation === "clear") {
          return [
            {
              type: "goal-change",
              sessionId,
              operation: "clear",
              cleared: change.cleared,
            },
          ];
        }
        if (change.goal === undefined) return EMPTY;
        const goal = change.goal as GoalSnapshotLike;
        return [
          {
            type: "goal-change",
            sessionId,
            operation: change.operation,
            goal,
            ...(change.roundsStarted === undefined
              ? {}
              : { roundsStarted: change.roundsStarted }),
            ...(change.createdAt === undefined
              ? {}
              : { createdAt: change.createdAt }),
            ...(change.updatedAt === undefined
              ? {}
              : { updatedAt: change.updatedAt }),
          },
        ];
      }
      case "todo/write": {
        const todos = data["todos"];
        if (!Array.isArray(todos)) return EMPTY;
        return [
          {
            type: "todo-write",
            sessionId,
            todos: todos as TodoItemLike[],
          },
        ];
      }
      case "sandbox/mode": {
        const mode = data["mode"];
        if (typeof mode !== "string") return EMPTY;
        return [{ type: "mode", sessionId, kind: "sandbox", value: mode }];
      }
      case "approval/policy": {
        // 标题栏审批策略符号的取值来源（宿主 setPolicy 的落库事件，latest-wins）
        const policy = data["policy"];
        if (policy !== "ask" && policy !== "never") return EMPTY;
        return [{ type: "approval-policy", sessionId, policy }];
      }
      case "model/selection": {
        // 宿主把会话内生效的模型选择持久记成 `model/selection`（log-only，切换会话不重放）：
        // 恢复会话时状态行据此显示宿主记录的模型；`/model` 切换后宿主也会落一条。
        // provider / model 缺一即忽略整条（半条记录不能当选择）；effort 缺省 = 跟随宿主默认。
        const provider = data["provider"];
        const model = data["model"];
        if (typeof provider !== "string" || provider === "") return EMPTY;
        if (typeof model !== "string" || model === "") return EMPTY;
        const effort = data["reasoningEffort"];
        return [
          {
            type: "model-selection",
            sessionId,
            provider,
            model,
            ...(typeof effort === "string" && effort !== ""
              ? { reasoningEffort: effort }
              : {}),
          },
        ];
      }
      case "agent-preset/selected": {
        // 标题栏 preset 段名（payload 字段为 `agentPreset`；空值视为未选中 → 省略该段）
        const preset = data["agentPreset"];
        if (typeof preset !== "string" || preset === "") return EMPTY;
        return [{ type: "agent-preset", sessionId, preset }];
      }
      case "subagent/descriptor": {
        const label = data["label"];
        const provider = data["provider"];
        return [
          {
            type: "subagent",
            sessionId,
            label:
              typeof label === "string" && label !== ""
                ? label
                : typeof provider === "string"
                  ? provider
                  : "subagent",
            mode: data["mode"] === "continuable" ? "continuable" : "one-shot",
          },
        ];
      }
      case "subagent/start":
      case "subagent/end": {
        // 子代理生命周期变化：状态列 Agents 块与 /agents 面板即时刷新
        return [{ type: "subagent-activity" }];
      }
      case "llm/retry":
      case "llm/retry-started": {
        // 宿主重试记账事件：`llm/retry` 带失败事实与退避（转重试 toast），
        // `llm/retry-started` 只带轮次（转「重试中」辅助行）
        const retry = data["retry"];
        const attempt = typeof retry === "number" ? retry : 1;
        if (type === "llm/retry-started") {
          return [{ type: "retry-started", sessionId, attempt }];
        }
        const failure = (data["failure"] ?? {}) as Record<string, unknown>;
        const maxRetries = data["maxRetries"];
        return [
          {
            type: "retry",
            attempt,
            // `mode: "always"` 的载荷没有 maxRetries：退一格用 attempt + 1
            max: typeof maxRetries === "number" ? maxRetries : attempt + 1,
            delayMs: typeof data["delayMs"] === "number" ? data["delayMs"] : 0,
            code:
              typeof failure["code"] === "string" ? failure["code"] : "RETRY",
            ...(typeof failure["message"] === "string"
              ? { message: failure["message"] }
              : {}),
          },
        ];
      }
      case "tool-workflow/run-start":
      case "tool-workflow/agent-start":
      case "tool-workflow/agent-end":
      case "tool-workflow/run-end": {
        // 工作流运行记账（`tool-workflow/*`）：run 开头与成员上下屏成辅助行，run-end 折叠 toast
        const runId = data["runId"];
        const run = typeof runId === "string" ? runId : "";
        const seq = data["seq"];
        const seqDetail =
          typeof seq === "number" ? { detail: String(seq) } : {};
        if (type === "tool-workflow/run-start") {
          const name = data["name"];
          return [
            {
              type: "workflow",
              sessionId,
              phase: "run-start",
              label: typeof name === "string" ? name : "",
              runId: run,
            },
          ];
        }
        if (type === "tool-workflow/agent-start") {
          const label = data["label"];
          return [
            {
              type: "workflow",
              sessionId,
              phase: "agent-start",
              label: typeof label === "string" ? label : "",
              ...seqDetail,
              runId: run,
            },
          ];
        }
        if (type === "tool-workflow/agent-end") {
          return [
            {
              type: "workflow",
              sessionId,
              phase: "agent-end",
              label: "",
              ...seqDetail,
              runId: run,
            },
          ];
        }
        const stop = data["stopReason"];
        return [
          {
            type: "workflow",
            sessionId,
            phase: "run-end",
            label: "",
            ...(typeof stop === "string" ? { detail: stop } : {}),
            runId: run,
          },
        ];
      }
      case "command/run":
      case "command/done": {
        const name = data["name"];
        return [
          {
            type: "command",
            sessionId,
            phase: type === "command/run" ? "run" : "done",
            name: typeof name === "string" ? name : "",
            ...(typeof data["text"] === "string" ? { text: data["text"] } : {}),
            ...(type === "command/done"
              ? { ok: data["kind"] === "success" }
              : {}),
          },
        ];
      }
      case "hook/invoked":
      case "hook/result": {
        return [
          {
            type: "hook",
            sessionId,
            phase: type === "hook/invoked" ? "invoked" : "result",
            point: typeof data["point"] === "string" ? data["point"] : "hook",
            ...(typeof data["decision"] === "string"
              ? { decision: data["decision"] }
              : {}),
            ok: data["ok"] !== false && data["kind"] !== "blocked",
          },
        ];
      }
      case "compaction/start":
      case "compaction/end": {
        return [
          {
            type: "compaction",
            phase: type === "compaction/start" ? "start" : "end",
            sessionId,
          },
        ];
      }
      default:
        return EMPTY;
    }
  }
}
