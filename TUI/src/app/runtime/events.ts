// TUI/src/app/runtime/events.ts — 事件桥：`DshEvent` → 状态 action + 流水线块交付
//
// 两条出口各管一件事：
//   - 状态 action：回合/步骤/工具/用量/面板等**状态事实**（纯 reducer 消费）；
//   - 块交付（`BlockDelivery`）：会话区与回合区的**内容**（节缓存是唯一渲染来源）。
// 内容只走块交付，不再写本地缓冲，避免同一段文字出现两次。

import type { DshEvent } from "../adapter/types/events.ts";
import type { NoticeTone } from "../adapter/types.ts";
import { formatNoticeLine } from "../adapter/notice-format.ts";
import type { BlockDelivery } from "../layout/pipeline/types.ts";
import {
  codeDispatchLine,
  commandErrorLine,
  commandRunLine,
  hookLine,
  retryStartedLine,
  workflowLine,
} from "../layout/tool-line.ts";
import {
  compactionNoticeText,
  compactionSummaryText,
} from "../state/compaction-text.ts";
import type { StateAction } from "../state.ts";

/** 事件作用域（交付归属；`turn = 0` 表示尚未收到回合边界）。 */
export interface EventScope {
  turn: number;
  step: number;
}

/** 一次事件的两个出口 + 归一化后的作用域。 */
export interface EventPlan {
  actions: StateAction[];
  deliveries: BlockDelivery[];
  scope: EventScope;
}

/** `planEvent` 的附加参数（由桥侧维护的块身份与兜底 id）。 */
export interface EventPlanOptions {
  /** 正文块身份（同块增量续写；换块才递增） */
  assistantIndex?: number | undefined;
  /** 思考块身份（与正文分开成条） */
  reasoningIndex?: number | undefined;
  /** 工具调用缺 `callId` 时的兜底配对键 */
  callIdFallback?: string | undefined;
  /** 辅助行块身份（command / hook / workflow / 重试提示等本地工具行；同 index 才并条） */
  auxIndex?: number | undefined;
  /** 审批超时时刻（`approval` 事件用；缺省不显示倒计时） */
  approvalDeadline?: number | undefined;
  /** 回合结束钩子（声音提醒：一声） */
  onTurnEnd?: (() => void) | undefined;
  /** 需交互钩子（审批 / 问答弹出：响铃并按阈值催促） */
  onInteraction?: (() => void) | undefined;
  /** 子代理活动钩子（即时刷新状态列 Agents 块与 /agents 面板） */
  onSubagentActivity?: (() => void) | undefined;
  /** 问答面板「上文」来源（最近一段正文；缺省不带） */
  questionSource?: (() => string | undefined) | undefined;
}

/** 内容类事件在作用域未知时的判据：`turn = 0` 的交付会开出 0/0 假节，直接丢弃。 */
function scoped(scope: EventScope): boolean {
  return scope.turn > 0;
}

/**
 * 本地辅助行交付（`text` + `source:"tool"`）：command / hook / workflow / 重试提示这类
 * reducer 只写进缓冲的工具行，真机帧里要靠这条交付才可见。
 *
 * `turn = 0` 时返回 undefined（同 `scoped` 口径：不开 0/0 假节）。
 */
function auxRow(
  scope: EventScope,
  index: number,
  text: string,
  tone?: NoticeTone,
): BlockDelivery | undefined {
  if (!scoped(scope)) return undefined;
  return {
    kind: "text",
    turn: scope.turn,
    step: scope.step,
    index,
    source: "tool",
    text,
    ...(tone === undefined ? {} : { tone }),
    full: true,
  };
}

/** 重试 toast 正文（与 `reducer-tool.ts` 的 `retry` 分支逐字同源）。 */
function retryNoticeText(event: {
  attempt: number;
  max: number;
  delayMs: number;
  code: string;
  message?: string | undefined;
}): string {
  return (
    `重试 ${event.attempt}/${event.max} (${(event.delayMs / 1000).toFixed(1)}s): ${event.code}` +
    (event.message ? " " + event.message : "")
  );
}

/** 会产出辅助行的通知类事件（桥侧据此递增 `auxIndex`，避免两条行并成一条）。 */
const AUX_ROW_EVENTS: ReadonlySet<DshEvent["type"]> = new Set([
  "retry-started",
  "command",
  "hook",
  "workflow",
  "code-dispatch",
]);

/**
 * 单个归一化事件 → 状态 action 与块交付（纯函数，便于逐事件断言）。
 */
export function planEvent(
  event: DshEvent,
  scope: EventScope,
  now: number,
  options: EventPlanOptions = {},
): EventPlan {
  const next: EventScope = { ...scope };
  const actions: StateAction[] = [];
  const deliveries: BlockDelivery[] = [];
  switch (event.type) {
    case "turn-start": {
      if (event.turn !== undefined) next.turn = event.turn;
      next.step = 0;
      actions.push({
        type: "turn-begin",
        clearActivity: false,
        time: now,
        ...(event.turn === undefined ? {} : { turn: event.turn }),
      });
      actions.push({ type: "input-status", status: "running" });
      if (event.turn !== undefined) {
        deliveries.push({ kind: "turn-start", turn: event.turn, time: now });
      }
      break;
    }
    case "turn-end": {
      options.onTurnEnd?.();
      actions.push(
        event.reason === undefined
          ? { type: "turn-end" }
          : { type: "turn-end", reason: event.reason },
      );
      if (scoped(next)) {
        deliveries.push({
          kind: "finalize",
          turn: next.turn,
          step: next.step,
        });
        deliveries.push({
          kind: "turn-end",
          turn: next.turn,
          step: next.step,
          ...(event.reason === undefined ? {} : { reason: event.reason }),
        });
      }
      break;
    }
    case "step": {
      next.turn = event.turn;
      next.step = event.step;
      actions.push({
        type: "step",
        sessionId: event.sessionId,
        turn: event.turn,
        step: event.step,
        phase: event.phase,
        ...(event.time === undefined ? {} : { time: event.time }),
      });
      if (event.phase === "start") {
        deliveries.push({
          kind: "step-start",
          turn: event.turn,
          step: event.step,
          ...(event.time === undefined ? {} : { time: event.time }),
        });
      }
      break;
    }
    case "tool-call": {
      if (!scoped(next)) break;
      deliveries.push({
        kind: "tool-call",
        turn: next.turn,
        step: next.step,
        callId:
          event.callId ??
          options.callIdFallback ??
          `call:${next.turn}:${next.step}:${event.name}`,
        name: event.name,
        // 参数列表要原始入参（JSON 原序逐条成行）；历史回放没有原文时回落摘要
        args: event.args ?? event.summary,
        full: true,
      });
      break;
    }
    case "tool-result": {
      if (!scoped(next)) break;
      deliveries.push({
        kind: "tool-result",
        turn: next.turn,
        step: next.step,
        ok: event.ok,
        detail: event.detail,
        ...(event.meta === undefined ? {} : { meta: event.meta }),
        ...(event.callId === undefined ? {} : { callId: event.callId }),
      });
      break;
    }
    case "stream": {
      actions.push({ type: "append", text: event.text, time: now });
      if (!scoped(next)) break;
      deliveries.push({
        kind: "text",
        turn: next.turn,
        step: next.step,
        index: options.assistantIndex ?? 0,
        source: "assistant",
        text: event.text,
      });
      break;
    }
    case "thinking": {
      actions.push({ type: "thinking", text: event.text, time: now });
      if (!scoped(next)) break;
      deliveries.push({
        kind: "text",
        turn: next.turn,
        step: next.step,
        index: options.reasoningIndex ?? 0,
        source: "reasoning",
        text: event.text,
      });
      break;
    }
    case "notice": {
      // 宿主事件态 notice：展示文本补统一前缀（`[hh:mm:ss tui] 正文`），状态缓冲与交付同源
      const shown = formatNoticeLine(event.text, now);
      actions.push({
        type: "notice",
        text: shown,
        ...(event.tone === undefined ? {} : { tone: event.tone }),
        ...(event.error === undefined ? {} : { error: event.error }),
      });
      deliveries.push({
        kind: "notice",
        text: shown,
        ...(event.tone === undefined ? {} : { tone: event.tone }),
      });
      break;
    }
    case "finalize": {
      // assistant/message 结算：标记 step 可冻结；interrupted 时另交 interrupted 块（旧代口径）
      if (scoped(next)) {
        deliveries.push({
          kind: "finalize",
          turn: event.turn,
          step: event.step,
        });
        if (event.interrupted === true) {
          deliveries.push({
            kind: "interrupted",
            turn: event.turn,
            step: event.step,
          });
        }
      }
      break;
    }
    case "agent-status": {
      actions.push({ type: "agent-status", status: event.status });
      break;
    }
    case "session-title": {
      actions.push({
        type: "session-identify",
        id: event.sessionId,
        title: event.title,
      });
      break;
    }
    case "goal-change": {
      if (event.operation === "clear") {
        actions.push({
          type: "goal-change",
          sessionId: event.sessionId,
          operation: "clear",
          cleared: event.cleared,
          ...(event.clearedAt === undefined
            ? {}
            : { clearedAt: event.clearedAt }),
        });
      } else {
        actions.push({
          type: "goal-change",
          sessionId: event.sessionId,
          operation: event.operation,
          goal: event.goal,
          ...(event.roundsStarted === undefined
            ? {}
            : { roundsStarted: event.roundsStarted }),
          ...(event.createdAt === undefined
            ? {}
            : { createdAt: event.createdAt }),
          ...(event.updatedAt === undefined
            ? {}
            : { updatedAt: event.updatedAt }),
        });
      }
      break;
    }
    case "goal-activation": {
      // 状态列 Goal 块的自动续轮开关（⟳）：只存宿主给的原始边，缺省 = 清该会话记录
      actions.push({
        type: "goal-activation",
        sessionId: event.sessionId,
        ...(event.goalId === undefined ? {} : { goalId: event.goalId }),
        ...(event.activation === undefined
          ? {}
          : { activation: event.activation }),
      });
      break;
    }
    case "todo-write": {
      actions.push({
        type: "todo-write",
        sessionId: event.sessionId,
        todos: event.todos,
      });
      break;
    }
    case "model-selection": {
      // 宿主 `model/selection` → 状态层模型选择（modelBySession；状态行模型段由 App 另路刷新）
      actions.push({
        type: "model-selection",
        sessionId: event.sessionId,
        ...(event.provider === undefined ? {} : { provider: event.provider }),
        ...(event.model === undefined ? {} : { model: event.model }),
        ...(event.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: event.reasoningEffort }),
      });
      break;
    }
    case "mode": {
      actions.push({
        type: "mode",
        sessionId: event.sessionId,
        kind: event.kind,
        value: event.value,
      });
      break;
    }
    case "approval-policy": {
      // 标题栏审批策略符号（ask / never）：latest-wins 落 policyBySession
      actions.push({
        type: "approval-policy",
        sessionId: event.sessionId,
        policy: event.policy,
      });
      break;
    }
    case "agent-preset": {
      // 标题栏 preset 段名：latest-wins 落 presetBySession
      actions.push({
        type: "agent-preset",
        sessionId: event.sessionId,
        preset: event.preset,
      });
      break;
    }
    case "compaction": {
      // 压缩过程提示：状态层（`state.local`，旧代渲染来源）与节缓存（新代唯一渲染来源）双写。
      // 只派发状态 action 时提示只进缓冲，真机帧里看不到（本条目即此缺陷）。
      // 正文与宿主 `/compact` 回执同口径（英文句式）；前缀 `[hh:mm:ss tui]` 由交付侧补。
      const text = formatNoticeLine(compactionNoticeText(event.phase), now);
      const tone: NoticeTone = event.phase === "start" ? "info" : "success";
      actions.push({
        type: "compaction",
        phase: event.phase,
        ...(event.sessionId === undefined
          ? {}
          : { sessionId: event.sessionId }),
      });
      deliveries.push({ kind: "notice", text, tone });
      break;
    }
    case "compaction-summary": {
      // 压缩摘要 toast（`Compacted history items: <首行>`，空摘要给占位）；原始载荷同时交状态层留档。
      // 与 `compaction` 同口径：状态 action 写缓冲、notice 交付写节缓存，两者齐备才可见。
      const text = formatNoticeLine(compactionSummaryText(event.text), now);
      actions.push({
        type: "compaction-summary",
        sessionId: event.sessionId,
        text: event.text,
        raw: event.raw,
      });
      deliveries.push({ kind: "notice", text, tone: "success" });
      break;
    }
    case "subagent": {
      actions.push({
        type: "subagent",
        sessionId: event.sessionId,
        label: event.label,
        mode: event.mode,
      });
      break;
    }
    case "subagent-activity": {
      // 即时刷新状态列 Agents 块与 /agents 面板（旧代同口径；事件面不可靠时轮询兜底）
      options.onSubagentActivity?.();
      break;
    }
    case "command": {
      actions.push({
        type: "command",
        sessionId: event.sessionId,
        phase: event.phase,
        name: event.name,
        ...(event.text === undefined ? {} : { text: event.text }),
        ...(event.ok === undefined ? {} : { ok: event.ok }),
      });
      // 运行灰行 / 失败红行；成功静默（结果由命令自身 notice 呈现，避免重复）
      const row =
        event.phase === "run"
          ? auxRow(
              next,
              options.auxIndex ?? 0,
              commandRunLine(event.name),
              "log",
            )
          : event.ok === false
            ? auxRow(
                next,
                options.auxIndex ?? 0,
                commandErrorLine(event.name, event.text ?? ""),
                "error",
              )
            : undefined;
      if (row !== undefined) deliveries.push(row);
      break;
    }
    case "hook": {
      actions.push({
        type: "hook",
        sessionId: event.sessionId,
        phase: event.phase,
        point: event.point,
        ...(event.decision === undefined ? {} : { decision: event.decision }),
        ok: event.ok,
      });
      const row = auxRow(
        next,
        options.auxIndex ?? 0,
        hookLine(event.phase, event.point, event.decision, event.ok),
        event.phase === "result" && !event.ok ? "error" : "log",
      );
      if (row !== undefined) deliveries.push(row);
      break;
    }
    case "workflow": {
      actions.push({
        type: "workflow",
        sessionId: event.sessionId,
        phase: event.phase,
        label: event.label,
        ...(event.detail === undefined ? {} : { detail: event.detail }),
      });
      if (event.phase === "run-end") {
        // 结束折叠为 toast（与 reducer 同文案；交付侧补 `[hh:mm:ss tui]` 前缀）
        deliveries.push({
          kind: "notice",
          text: formatNoticeLine(
            "workflow 结束" + (event.detail ? " (" + event.detail + ")" : ""),
            now,
          ),
          tone: "success",
        });
        break;
      }
      const row = auxRow(
        next,
        options.auxIndex ?? 0,
        workflowLine(event.phase, event.label, event.detail),
        event.phase === "agent-end" ? "success" : "info",
      );
      if (row !== undefined) deliveries.push(row);
      break;
    }
    case "compaction-prune": {
      actions.push({
        type: "compaction-prune",
        sessionId: event.sessionId,
        nodeCount: event.nodeCount,
        tokenCount: event.tokenCount,
      });
      // 被遮蔽的宿主事件号 → 流水线 box 层打灰（旧代 adapter 直接交付 shadow，不另出提示）
      if (event.seqs !== undefined && event.seqs.length > 0) {
        deliveries.push({ kind: "shadow", seqs: event.seqs });
      }
      break;
    }
    case "code-dispatch": {
      actions.push({
        type: "code-dispatch",
        sessionId: event.sessionId,
        phase: event.phase,
        name: event.name,
        summary: event.summary,
        ok: event.ok,
      });
      // 开始灰行；失败红行；成功结算静默降噪（子调用多，避免刷屏）
      const row =
        event.phase === "start"
          ? auxRow(
              next,
              options.auxIndex ?? 0,
              codeDispatchLine(event.name, event.summary),
              "log",
            )
          : event.ok
            ? undefined
            : auxRow(next, options.auxIndex ?? 0, "✗ " + event.name, "error");
      if (row !== undefined) deliveries.push(row);
      break;
    }
    case "schedule": {
      actions.push({
        type: "schedule",
        sessionId: event.sessionId,
        operation: event.operation,
        ...(event.id === undefined ? {} : { id: event.id }),
      });
      // 仅 dispatch 到点提示（create/delete 降噪，无用户可见价值）
      if (event.operation === "dispatch") {
        const text = formatNoticeLine("计划提醒触发", now);
        deliveries.push({ kind: "notice", text, tone: "log" });
      }
      break;
    }
    case "feedback": {
      actions.push({
        type: "feedback",
        sessionId: event.sessionId,
        text: event.text,
      });
      deliveries.push({
        kind: "notice",
        text: formatNoticeLine("反馈已记录", now),
        tone: "success",
      });
      break;
    }
    case "retry-started": {
      actions.push({
        type: "retry-started",
        sessionId: event.sessionId,
        attempt: event.attempt,
      });
      const row = auxRow(
        next,
        options.auxIndex ?? 0,
        retryStartedLine(event.attempt),
        "log",
      );
      if (row !== undefined) deliveries.push(row);
      break;
    }
    case "retry": {
      // 模型重试 toast：状态层（缓冲）与节缓存（渲染唯一来源）双写，与压缩提示同口径
      actions.push({
        type: "retry",
        attempt: event.attempt,
        max: event.max,
        delayMs: event.delayMs,
        code: event.code,
        ...(event.message === undefined ? {} : { message: event.message }),
      });
      deliveries.push({
        kind: "notice",
        text: formatNoticeLine(retryNoticeText(event), now),
        tone: "warn",
      });
      break;
    }
    case "jobs-changed": {
      actions.push({
        type: "jobs-changed",
        sessionId: event.sessionId,
        jobs: event.jobs,
      });
      break;
    }
    case "agents-changed": {
      actions.push({
        type: "agents-changed",
        sessionId: event.sessionId,
        agents: event.agents,
      });
      break;
    }
    case "inbox-claim": {
      // 核心摘除已认领的排队项：本地排队块在 `user/message` 认领路径已转正，这里不重复派发
      break;
    }
    case "rule-injection": {
      const text = `规则注入：${event.text.split("\n")[0] ?? ""}`;
      actions.push({ type: "notice", text, tone: "info" });
      deliveries.push({
        kind: "notice",
        text: formatNoticeLine(text, now),
        tone: "info",
      });
      break;
    }
    case "usage": {
      actions.push({
        type: "usage",
        sessionId: event.sessionId,
        input: event.input,
        output: event.output,
        cacheRead: event.cacheRead,
        ...(event.contextWindow === undefined
          ? {}
          : { contextWindow: event.contextWindow }),
      });
      break;
    }
    case "performance": {
      actions.push({
        type: "performance",
        sessionId: event.sessionId,
        turn: event.turn,
        step: event.step,
        ...(event.ttfbMs === undefined ? {} : { ttfbMs: event.ttfbMs }),
        ...(event.avgTokensPerSec === undefined
          ? {}
          : { avgTokensPerSec: event.avgTokensPerSec }),
        streamed: event.streamed,
      });
      break;
    }
    case "approval": {
      options.onInteraction?.();
      actions.push({
        type: "approval",
        approval: { id: event.id, prompt: event.prompt },
        ...(options.approvalDeadline === undefined
          ? {}
          : { deadline: options.approvalDeadline }),
      });
      break;
    }
    case "approval-closed": {
      const text =
        event.reason === "timeout"
          ? "审批已超时（按拒绝处理）"
          : "审批已失效（请求被取消）";
      actions.push({ type: "approval", approval: null });
      actions.push({ type: "notice", text, tone: "warn" });
      deliveries.push({
        kind: "notice",
        text: formatNoticeLine(text, now),
        tone: "warn",
      });
      break;
    }
    case "question": {
      // 宿主 `user-questions/request` 归一化的提问（应答链在 `adapter/host-question.ts`）
      options.onInteraction?.();
      const source = options.questionSource?.();
      actions.push({
        type: "question-open",
        id: event.id,
        questions: event.questions,
        ...(source === undefined || source.trim() === "" ? {} : { source }),
      });
      break;
    }
    default:
      break;
  }
  return { actions, deliveries, scope: next };
}

/** 排队认领结果：本次被核心摘走的排队项文本（按提交顺序）。 */
export interface QueuedClaim {
  target: "next-turn" | "next-step";
  texts: readonly string[];
}

/** 事件桥选项。 */
export interface EventBridgeOptions {
  dispatch: (action: StateAction) => void;
  /** 节缓存交付入口（App 侧写入 `state.pipeline`） */
  applyDelivery: (delivery: BlockDelivery) => void;
  now?: (() => number) | undefined;
  /** 审批超时时长（`approval` 事件的倒计时起点 = 收到时刻 + 它） */
  approvalTimeoutMs?: number | undefined;
  /**
   * 排队认领（TUI 侧登记 → 转正）：回合开始摘一条 followup、step 开始摘整批 steer。
   * 回调里由 App 派发 `queued-claim` / `queued-claim-steer` 并交回被摘走的文本，
   * 桥把它们交付成用户块（宿主 `user/message` 不回显，本地回显是唯一上屏路径）。
   */
  claimQueued?:
    ((target: "next-turn" | "next-step") => QueuedClaim) | undefined;
  /** 回合结束钩子（声音提醒：任务运行结束只响一声） */
  onTurnEnd?: (() => void) | undefined;
  /** 需交互钩子（审批 / 问答面板弹出：响一声并按阈值开始催促） */
  onInteraction?: (() => void) | undefined;
  /** 子代理活动钩子（状态列 Agents 块与 /agents 面板即时刷新） */
  onSubagentActivity?: (() => void) | undefined;
  /** 问答面板「上文」来源（最近一段正文；缺省不带） */
  questionSource?: (() => string | undefined) | undefined;
}

/** 事件是否触发排队认领（回合开始认领 followup、step 开始认领 steer）。 */
function claimTargetOf(event: DshEvent): "next-turn" | "next-step" | undefined {
  if (event.type === "turn-start") return "next-turn";
  if (event.type === "step" && event.phase === "start") return "next-step";
  return undefined;
}

/** 事件桥：持有作用域与块身份，把事件展开成两条出口。 */
export interface EventBridge {
  get scope(): { readonly turn: number; readonly step: number };
  /** 同步宿主末回合号（历史重放 / 会话切换后）：`onUserSubmit` 的本地预测从该号 +1 起算。
   *  `turn = 0` 表示尚无已知回合（新会话；下一次提交预测为 1）。 */
  syncTurn(turn: number): void;
  onEvent(event: DshEvent): void;
  /** 用户提交（本地预测回合号）：开新回合 + 用户块交付 + 状态事实。
   *  `echoText` 是本地回显文本（缺省同发送文本）：`/init` 回显 `/init` 而发送初始化指令。 */
  onUserSubmit(text: string, echoText?: string): void;
}

export function createEventBridge(options: EventBridgeOptions): EventBridge {
  const now = options.now ?? ((): number => Date.now());
  let scope: EventScope = { turn: 0, step: 0 };
  let assistantIndex = 0;
  let reasoningIndex = 0;
  let auxIndex = 0;
  let callSeq = 0;
  // 同一宿主事件（同一 seq）可拆出多条交付（finalize + turn-end、多块增量、通知等）；
  // 用事件内序号区分，接收层按 `seq:seqPart` 去重，避免同事件的后几条被当重复丢弃。
  let hostSeq: number | undefined;
  let hostSeqPart = 0;

  const apply = (plan: EventPlan, seq?: number): void => {
    if (seq !== undefined && seq !== hostSeq) {
      hostSeq = seq;
      hostSeqPart = 0;
    }
    for (const delivery of plan.deliveries) {
      options.applyDelivery(
        seq === undefined
          ? delivery
          : { ...delivery, seq, seqPart: hostSeqPart++ },
      );
    }
    for (const action of plan.actions) options.dispatch(action);
    scope = plan.scope;
  };

  return {
    get scope(): { readonly turn: number; readonly step: number } {
      return scope;
    },
    syncTurn(turn: number): void {
      scope = { turn: Math.max(0, Math.trunc(turn)), step: 0 };
    },
    onEvent(event: DshEvent): void {
      if (event.type === "step" && event.phase === "start") {
        assistantIndex = 0;
        reasoningIndex = 0;
        auxIndex = 0;
      }
      if (event.type === "tool-call") assistantIndex += 1;
      if (AUX_ROW_EVENTS.has(event.type)) auxIndex += 1;
      const plan = planEvent(event, scope, now(), {
        assistantIndex,
        reasoningIndex,
        auxIndex,
        callIdFallback: `call-${callSeq++}`,
        ...(options.onTurnEnd === undefined
          ? {}
          : { onTurnEnd: options.onTurnEnd }),
        ...(options.onInteraction === undefined
          ? {}
          : { onInteraction: options.onInteraction }),
        ...(options.onSubagentActivity === undefined
          ? {}
          : { onSubagentActivity: options.onSubagentActivity }),
        ...(options.questionSource === undefined
          ? {}
          : { questionSource: options.questionSource }),
        ...(options.approvalTimeoutMs === undefined
          ? {}
          : { approvalDeadline: now() + options.approvalTimeoutMs }),
      });
      // 排队认领：交付被摘走的文本（回合号取本次事件归一化后的作用域；0/0 = 尚未收到
      // 回合边界，交付会开出假节，故跳过——登记仍由 App 的 claim 回调清掉）
      const target = claimTargetOf(event);
      if (target !== undefined && options.claimQueued !== undefined) {
        const claim = options.claimQueued(target);
        if (claim.texts.length > 0 && plan.scope.turn > 0) {
          // steer 认领＝插队送达：先给上一条用户输入打「被续接」（与恢复路径同口径）
          if (target === "next-step") {
            plan.deliveries.push({ kind: "user-flag", steerContinued: true });
          }
          plan.deliveries.push({
            kind: "user",
            turn: plan.scope.turn,
            step: target === "next-turn" ? 0 : plan.scope.step,
            text: claim.texts.join("\n"),
            ...(target === "next-step" ? { queued: "steer" as const } : {}),
          });
        }
      }
      apply(plan, event.seq);
    },
    onUserSubmit(text: string, echoText?: string): void {
      const time = now();
      const turn = scope.turn + 1;
      scope = { turn, step: 0 };
      assistantIndex = 0;
      reasoningIndex = 0;
      const shown = echoText ?? text;
      options.applyDelivery({ kind: "turn-start", turn, time });
      options.applyDelivery({ kind: "user", turn, step: 0, text: shown });
      options.dispatch({ type: "turn-begin", clearActivity: true, time, turn });
      options.dispatch({ type: "user-line", text: shown });
      options.dispatch({ type: "input-status", status: "running" });
    },
  };
}
