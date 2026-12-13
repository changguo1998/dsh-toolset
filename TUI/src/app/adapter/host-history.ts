// TUI/src/app/adapter/host-history.ts — 历史会话面板的数据面（列出 / 读内容 / 读标题 / 删除）
//
// 三件事分开：
//   1. 服务面形状守卫（`sessionQuery` / `sessions`），一律结构类型，不 import 宿主包；
//   2. 读取：列表走既有 `session-records.ts`（编辑时间倒序、标题兜底、空会话探针），
//      内容走 `readSurface`（surface fold）→ `readSession`（完整日志）两级回落；
//   3. 删除：守卫「当前活跃 / live」后交 `deleteSessionDir`（单段 id + realpath 包含性校验）。

import { normalizeHistoryMessages } from "./history-normalize.ts";
import { deleteSessionDir, listSessionRecords } from "./session-records.ts";
import type {
  GoalOperation,
  GoalRefLike,
  GoalSnapshotLike,
  HistoryMessage,
  SessionDeleteResult,
  SessionInfo,
  SessionQueryLike,
  SessionStoreLike,
} from "./types.ts";

/** 形状守卫：有可调用的 `listSessions` 才当作会话查询服务。 */
export function asSessionQuery(value: unknown): SessionQueryLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["listSessions"] !== "function") return undefined;
  return value as SessionQueryLike;
}

/** 形状守卫：有可调用的 `get` 才当作会话存储（`sessions`）服务。 */
export function asSessionStore(value: unknown): SessionStoreLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["get"] !== "function") return undefined;
  return value as SessionStoreLike;
}

/**
 * 历史会话列表（编辑时间从晚到早）。
 *
 * 读内容面用于标题兜底与空会话判定；缺 `readMessages` 时跳过该探针（只按官方标题展示）。
 * 服务缺失由调用方先行守卫，这里只把异常抛给面板的 error 阶段。
 */
export async function readHistoryRecords(options: {
  sessionQuery: SessionQueryLike;
  readMessages?: ((id: string) => Promise<HistoryMessage[]>) | undefined;
  activeSessionId?: string | undefined;
}): Promise<SessionInfo[]> {
  return listSessionRecords({
    sessionQuery: options.sessionQuery,
    ...(options.readMessages === undefined
      ? {}
      : { readMessages: options.readMessages }),
    ...(options.activeSessionId === undefined
      ? {}
      : { activeSessionId: options.activeSessionId }),
  });
}

/**
 * 一个会话的归一化消息（只读浏览 / 恢复后的历史重放共用）。
 *
 * 读取顺序与宿主契约一致：live 内存事件（含最新未持久化内容，且带回合边界）→
 * `readSurface`（surface fold，persisted 会话可用）→ `readSession`（完整日志，最后兜底）。
 * **`readSurface` 抛错（日志损坏 / 读失败）也回落 `readSession`**；两者都不可用或都抛错
 * 才抛错（调用方据错误给 warn，不阻塞启动）。
 */
export async function readHistoryMessages(options: {
  sessionQuery: SessionQueryLike;
  sessionStore?: SessionStoreLike | undefined;
  sessionId: string;
}): Promise<HistoryMessage[]> {
  const query = options.sessionQuery;
  // live 会话优先读内存事件（含最新未持久化内容）；缺失事件时回落到 persisted 读取面
  const live = options.sessionStore?.get(options.sessionId);
  if (
    live !== undefined &&
    Array.isArray(live.events) &&
    live.events.length > 0
  ) {
    return normalizeHistoryMessages(live.events);
  }
  let surfaceError: unknown;
  if (typeof query.readSurface === "function") {
    try {
      const snap = await query.readSurface(options.sessionId);
      return normalizeHistoryMessages(snap.events);
    } catch (error) {
      surfaceError = error; // 回落到完整日志；两者皆失败时抛后者的错误（更接近根因）
    }
  }
  if (typeof query.readSession === "function") {
    const snap = await query.readSession(options.sessionId);
    return normalizeHistoryMessages(snap.events);
  }
  throw surfaceError !== undefined
    ? surfaceError
    : new Error(
        "sessionQuery 未暴露 readSession/readSurface，无法读取会话内容",
      );
}

/**
 * 会话日志里**末条** `model/selection`（恢复会话时状态行显示宿主记录的模型）。
 *
 * 读口顺序：`readSession`（完整日志——`model/selection` 是 log-only 事件，surface fold 会滤掉）
 * → `readSurface`（瘦宿主兜底）；两者都不可用 / 读失败 / 无记录 → undefined（保持占位）。
 */
export async function readSessionModelSelection(
  sessionQuery: SessionQueryLike | undefined,
  sessionId: string,
): Promise<
  { provider: string; model: string; reasoningEffort?: string } | undefined
> {
  if (sessionQuery === undefined) return undefined;
  let events: readonly Record<string, unknown>[] | undefined;
  if (typeof sessionQuery.readSession === "function") {
    try {
      events = (await sessionQuery.readSession(sessionId)).events;
    } catch {
      events = undefined;
    }
  }
  if (events === undefined && typeof sessionQuery.readSurface === "function") {
    try {
      events = (await sessionQuery.readSurface(sessionId)).events;
    } catch {
      events = undefined;
    }
  }
  if (events === undefined) return undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event?.["type"] !== "model/selection") continue;
    const data = (event["data"] ?? {}) as Record<string, unknown>;
    const provider = data["provider"];
    const model = data["model"];
    if (typeof provider !== "string" || provider === "") return undefined;
    if (typeof model !== "string" || model === "") return undefined;
    const effort = data["reasoningEffort"];
    return {
      provider,
      model,
      ...(typeof effort === "string" && effort !== ""
        ? { reasoningEffort: effort }
        : {}),
    };
  }
  return undefined;
}

/**
 * 会话日志里的一条 `goal/change`（恢复时按 seq 原序回放；判别联合与状态 action
 * `goal-change` 对齐：非 clear 为全量快照 + 轮次元数据，clear 为墓碑）。
 */
export type SessionBootGoalChange =
  | {
      operation: Exclude<GoalOperation, "clear">;
      goal: GoalSnapshotLike;
      roundsStarted?: number;
      createdAt?: number;
      updatedAt?: number;
    }
  | {
      operation: "clear";
      cleared: GoalRefLike;
      clearedAt?: number;
    };

/** goal/change 的非 clear 操作动词（日志里出现别的值按未知事件丢弃，不猜）。 */
const GOAL_SET_OPERATIONS = [
  "create",
  "edit",
  "pause",
  "resume",
  "complete",
  "block",
] as const;

function asGoalSetOperation(
  value: unknown,
): Exclude<GoalOperation, "clear"> | undefined {
  return (GOAL_SET_OPERATIONS as readonly unknown[]).includes(value)
    ? (value as Exclude<GoalOperation, "clear">)
    : undefined;
}

/**
 * 宽松折叠一条 `goal/change` 载荷（结构面见 `GoalChangeLike`）：非 clear 需 goal 快照对象，
 * clear 需 cleared 墓碑；字段按宿主可选面原样透传（`roundsStarted` / `createdAt` / `updatedAt`）。
 */
function bootGoalChangeOf(
  data: Record<string, unknown>,
): SessionBootGoalChange | undefined {
  const operation = data["operation"];
  if (operation === "clear") {
    const cleared = data["cleared"];
    if (cleared === null || typeof cleared !== "object") return undefined;
    const clearedAt = data["clearedAt"];
    return {
      operation: "clear",
      cleared: cleared as unknown as GoalRefLike,
      ...(typeof clearedAt === "number" ? { clearedAt } : {}),
    };
  }
  const setOperation = asGoalSetOperation(operation);
  if (setOperation === undefined) return undefined;
  const goal = data["goal"] ?? data["snapshot"];
  if (goal === null || typeof goal !== "object") return undefined;
  const roundsStarted = data["roundsStarted"];
  const createdAt = data["createdAt"];
  const updatedAt = data["updatedAt"];
  return {
    operation: setOperation,
    goal: goal as unknown as GoalSnapshotLike,
    ...(typeof roundsStarted === "number" ? { roundsStarted } : {}),
    ...(typeof createdAt === "number" ? { createdAt } : {}),
    ...(typeof updatedAt === "number" ? { updatedAt } : {}),
  };
}

/**
 * 恢复会话时的一次性状态回填（旧代 `restoreSessionState` 同口径）：从**同一次**日志读取里
 * 折叠出 model / 模式（plan / sandbox / permission）/ todo / 审批策略的末条值，以及
 * **按 seq 全量**的 goal 变更序列（状态列按会话累积 goal 历史，只取末条会丢旧 goal 与轮次进度）。
 *
 * 读口顺序与 `readSessionModelSelection` 一致（`readSession` → `readSurface`）；
 * 读不到日志 → 返回 `undefined`（调用方保持配置默认值）。
 */
export interface SessionBootState {
  model?: { provider: string; model: string; reasoningEffort?: string };
  modes?: { plan?: string; sandbox?: string; permission?: string };
  /** 日志里全部 `goal/change`（原序；`clear` 走墓碑分支） */
  goals?: readonly SessionBootGoalChange[];
  todos?: readonly unknown[];
  policy?: "ask" | "never";
}

export async function readSessionBootState(
  sessionQuery: SessionQueryLike | undefined,
  sessionId: string,
): Promise<SessionBootState | undefined> {
  if (sessionQuery === undefined) return undefined;
  let events: readonly Record<string, unknown>[] | undefined;
  if (typeof sessionQuery.readSession === "function") {
    try {
      events = (await sessionQuery.readSession(sessionId)).events;
    } catch {
      events = undefined;
    }
  }
  if (events === undefined && typeof sessionQuery.readSurface === "function") {
    try {
      events = (await sessionQuery.readSurface(sessionId)).events;
    } catch {
      events = undefined;
    }
  }
  if (events === undefined) return undefined;
  const out: {
    model?: SessionBootState["model"];
    modes: { plan?: string; sandbox?: string; permission?: string };
    goals: SessionBootGoalChange[];
    todos?: readonly unknown[];
    policy?: "ask" | "never";
  } = { modes: {}, goals: [] };
  for (const event of events) {
    const type = event["type"];
    const data = (event["data"] ?? {}) as Record<string, unknown>;
    if (type === "model/selection") {
      const provider = data["provider"];
      const model = data["model"];
      if (
        typeof provider === "string" &&
        provider !== "" &&
        typeof model === "string" &&
        model !== ""
      ) {
        const effort = data["reasoningEffort"];
        out.model = {
          provider,
          model,
          ...(typeof effort === "string" && effort !== ""
            ? { reasoningEffort: effort }
            : {}),
        };
      }
      continue;
    }
    if (type === "plan/mode") {
      const active = data["active"] ?? data["mode"];
      if (typeof active === "string") out.modes.plan = active;
      continue;
    }
    if (type === "sandbox/mode") {
      const mode = data["mode"];
      if (typeof mode === "string") out.modes.sandbox = mode;
      continue;
    }
    if (type === "permission/preset") {
      const preset = data["preset"];
      if (typeof preset === "string") out.modes.permission = preset;
      continue;
    }
    if (type === "approval/policy") {
      const policy = data["policy"];
      if (policy === "ask" || policy === "never") out.policy = policy;
      continue;
    }
    if (type === "goal/change") {
      const change = bootGoalChangeOf(data);
      if (change !== undefined) out.goals.push(change);
      continue;
    }
    if (type === "todo/write") {
      const todos = data["todos"];
      if (Array.isArray(todos)) out.todos = todos;
    }
  }
  const result: SessionBootState = {};
  const hasModes =
    out.modes.plan !== undefined ||
    out.modes.sandbox !== undefined ||
    out.modes.permission !== undefined;
  if (out.model !== undefined) result.model = out.model;
  if (hasModes) result.modes = out.modes;
  if (out.goals.length > 0) result.goals = out.goals;
  if (out.todos !== undefined) result.todos = out.todos;
  if (out.policy !== undefined) result.policy = out.policy;
  return result;
}

/** 官方标题（`sessionQuery.readTitle`；缺失 / 抛错 / 空标题都回 undefined，调用方本地兜底）。 */
export async function readHistoryTitle(
  sessionQuery: SessionQueryLike | undefined,
  sessionId: string,
): Promise<string | undefined> {
  if (sessionQuery === undefined) return undefined;
  if (typeof sessionQuery.readTitle !== "function") return undefined;
  try {
    const snapshot = await sessionQuery.readTitle(sessionId);
    const title = snapshot?.title;
    return typeof title === "string" && title !== "" ? title : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 删除一个持久化会话目录。
 *
 * 守卫与旧代一致：当前活跃会话 / 内存中的 live 会话一律拒绝（面板侧另有可删性前置判断）；
 * 其余交 `deleteSessionDir` 做路径安全校验与 rm。
 */
export function deleteHistorySession(options: {
  sessionId: string;
  activeSessionId?: string | undefined;
  sessionStore?: SessionStoreLike | undefined;
}): SessionDeleteResult {
  if (
    options.activeSessionId !== undefined &&
    options.sessionId === options.activeSessionId
  ) {
    return { ok: false, reason: "当前活跃会话不可删除" };
  }
  if (options.sessionStore?.get(options.sessionId) !== undefined) {
    return {
      ok: false,
      reason: "live 会话不可删除（仅可删除已持久化且不在内存中的会话）",
    };
  }
  const outcome = deleteSessionDir(options.sessionId);
  return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason };
}
