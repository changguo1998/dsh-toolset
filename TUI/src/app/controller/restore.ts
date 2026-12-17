// TUI/src/app/controller/restore.ts — 会话恢复与显示事实（自 App 控制器搬出, 行为不变）
//
// 职责: 快照回填本地开关、启动/切换时的模型与模式/goal/todo/策略回填、模型段显示事实刷新、
//   恢复会话的历史重放、上下文窗口解析、会话标题补读。
// 边界: 只经 `RestoreDeps` 结构面读写状态与派发; 事件一律回灌控制器的 `applyEvent`（单一入口）,
//   自身不碰 bridge / renderer 内部。

import {
  readAgentSelection,
  readModelReasoning,
  thinkingSuffix,
  type ContextWindowCache,
} from "../adapter/host-model.ts";
import {
  asSessionQuery,
  readHistoryTitle,
  readSessionBootState,
} from "../adapter/host-history.ts";
import type { SessionBootGoalChange } from "../adapter/host-history.ts";
import { modelLabel } from "../layout/status-line.ts";
import {
  restoreOfSnapshot,
  type SessionStateSaver,
} from "../runtime/session-state.ts";
import { replayResumedSession } from "../runtime/session-replay.ts";
import type { DshEvent } from "../adapter/types/events.ts";
import type { HistoryMessage, NoticeTone } from "../adapter/types.ts";
import type { ThemeId } from "../../renderer/theme.ts";
import type { AppState, HistoryRow, StateAction } from "../state.ts";

/** 模型选择事件（restore 侧只处理这一种）。 */
type ModelSelectionEvent = Extract<DshEvent, { type: "model-selection" }>;

/** 控制器交给恢复层的结构面。 */
export interface RestoreDeps {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 事件回灌入口（控制器 `applyEvent`；模型选择要带合并语义）。 */
  applyEvent(event: DshEvent): void;
  notice(text: string, tone?: NoticeTone): void;
  setTheme(id: ThemeId): void;
  /** 会话状态快照读写（`tui-state.json`）。 */
  readonly sessionState: SessionStateSaver;
  /** 快照回填期间置真（跳过落盘，避免回填又触发保存）。 */
  setRestoring(value: boolean): void;
  /** 已进入收尾（异步回执不再落状态）。 */
  disposed(): boolean;
  readonly sessionQuery: (() => unknown) | undefined;
  /** 权限预设服务（缺面时模式默认值降级跳过，不臆造） */
  readonly permissionPresets?: (() => unknown) | undefined;
  readonly llm: (() => unknown) | undefined;
  /** 当前 agent（值不是惰读）。 */
  agent(): unknown;
  readonly windowCache: ContextWindowCache;
  windowInflight(): boolean;
  setWindowInflight(value: boolean): void;
  readHistoryMessages(id: string): Promise<HistoryMessage[]>;
  replayRows(rows: readonly HistoryRow[]): void;
}

/**
 * 按当前会话的快照回填 TUI 本地开关（主题 / 状态列显隐 / 下半区显隐 / 符号统一）。
 * 无快照（新会话、文件缺失、损坏）时不动状态，保持启动配置与缺省值。
 */
export function restoreSessionState(deps: RestoreDeps): void {
  const sessionId = deps.getState().activeSessionId;
  if (sessionId === null) return;
  const restore = restoreOfSnapshot(deps.sessionState.read(sessionId));
  deps.setRestoring(true);
  try {
    if (restore.statusColumn !== undefined) {
      deps.dispatch({ type: "status-column", visible: restore.statusColumn });
    }
    if (restore.lowerPanes !== undefined) {
      deps.dispatch({ type: "lower-panes", visible: restore.lowerPanes });
    }
    if (restore.symbolUnify !== undefined) {
      deps.dispatch({ type: "symbol-unify", on: restore.symbolUnify });
    }
    if (restore.themeId !== undefined) {
      deps.dispatch({ type: "set-theme", themeId: restore.themeId });
      deps.setTheme(restore.themeId);
    }
  } finally {
    deps.setRestoring(false);
  }
}

/**
 * 模型选择合并：宿主 `model/selection` 未带 `reasoningEffort` 时沿用本会话已选等级。
 *
 * 用途是「`/model` 切换后的回显不被冲掉」：面板提交时先落了带 effort 的选择，宿主随后
 * 落的日志事件若省略 effort（= 跟随宿主默认），直接覆盖会把状态行的等级后缀洗掉。
 * 只在 provider/model 同一目标时沿用；换了模型就该按新事件（跟随默认）显示。
 */
export function mergeModelSelection(
  state: AppState,
  event: ModelSelectionEvent,
): ModelSelectionEvent {
  if (event.reasoningEffort !== undefined) return event;
  const existing = state.modelBySession[event.sessionId];
  if (
    existing === undefined ||
    existing.provider !== event.provider ||
    existing.model !== event.model ||
    existing.reasoningEffort === undefined
  ) {
    return event;
  }
  return { ...event, reasoningEffort: existing.reasoningEffort };
}

/**
 * 状态行模型段刷新（provider/model[:effort]）：思考等级后缀要读宿主推理元数据（异步），
 * 读不到时不给后缀（与旧代同口径：不臆造等级）。模型选择是显示事实，不写宿主设置。
 */
export function applyModelDisplay(
  deps: RestoreDeps,
  event: ModelSelectionEvent,
): void {
  const provider = event.provider;
  const model = event.model;
  if (provider === undefined || model === undefined) return;
  const selection = {
    provider,
    model,
    ...(typeof event.reasoningEffort === "string"
      ? { reasoningEffort: event.reasoningEffort }
      : {}),
  };
  const label = modelLabel(selection);
  deps.dispatch({ type: "status", status: { model: label } });
  void readModelReasoning(deps.llm?.(), provider, model).then((reasoning) => {
    if (deps.disposed()) return;
    // 迟到的回执不覆盖更新后的模型段（期间用户又切了模型）
    if (deps.getState().systemStatus.model !== label) return;
    deps.dispatch({
      type: "status",
      status: {
        modelThinking: thinkingSuffix(reasoning, selection.reasoningEffort),
      },
    });
  });
}

/**
 * 会话切换时清掉**不属于新会话**的显示事实（模型段与思考后缀是全局字段，
 * 其余 goal/todo/模式/策略/预设都按 sessionId 隔离，无需清）。
 * 清理后由 `restoreSessionModel` 按新会话日志末态回填。
 */
export function resetSessionDisplayFacts(deps: RestoreDeps): void {
  deps.dispatch({
    type: "status",
    status: { model: "—", modelThinking: undefined },
  });
}

/**
 * 启动时会话状态回填（旧代 `restoreSessionState` 同口径）：**一次日志读取**折叠出
 * 模型 / 模式（plan / sandbox / permission）/ todo / 审批策略的末条值，并**按 seq 全量**
 * 回放 goal 变更（状态列按会话累积历史，只回填末条会丢旧 goal 与 `roundsStarted`）。
 *
 * 回填链（旧代 `dsh-session.ts:199-389` 同口径）：
 *  - 模型：日志 `model/selection` → TUI 快照 model → 最近 `request/header` → 宿主实时默认；
 *  - 模式：日志末条 → TUI 快照 modes → 宿主 permissionPresets 默认（plan 缺省 off）；
 *  - 策略：日志末条 → TUI 快照 policy → 宿主默认预设 approval。
 * 读不到日志（或无 sessionQuery）时仍用快照/宿主默认兜底，不把状态留空。
 */
export function restoreSessionModel(deps: RestoreDeps): void {
  const sessionId = deps.getState().activeSessionId;
  if (sessionId === null) return;
  const snapshot = deps.sessionState.read(sessionId);
  const bootFallback = (
    boot: Awaited<ReturnType<typeof readSessionBootState>>,
  ): void => {
    // —— 模型：宿主显式意图 → TUI 快照 → 最近实际使用 → 宿主实时默认 ——
    const chosen = boot?.model ?? snapshot?.model ?? boot?.requestModel;
    if (chosen !== undefined) {
      deps.applyEvent({
        type: "model-selection",
        sessionId,
        provider: chosen.provider,
        model: chosen.model,
        ...(chosen.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: chosen.reasoningEffort }),
      });
    } else {
      applySessionModel(deps);
    }
    // —— 宿主默认预设（全新会话会被 pin 的值；缺服务/缺项时跳过对应旋钮） ——
    const svc = deps.permissionPresets?.() as
      | {
          defaultPreset?: unknown;
          presets?: Record<string, { sandbox?: unknown; approval?: unknown }>;
        }
      | undefined;
    const defName =
      typeof svc?.defaultPreset === "string" ? svc.defaultPreset : undefined;
    const defSpec =
      defName !== undefined &&
      svc?.presets !== null &&
      typeof svc?.presets === "object"
        ? svc.presets[defName]
        : undefined;
    const defSandbox =
      typeof defSpec?.sandbox === "string" ? defSpec.sandbox : undefined;
    const defPolicy =
      defSpec?.approval === "ask" || defSpec?.approval === "never"
        ? defSpec.approval
        : undefined;
    // —— 模式：日志末条 → 快照 → 宿主默认（plan 为 opt-in，仍无记录即 off） ——
    const plan = boot?.modes?.plan ?? snapshot?.modes?.plan ?? "off";
    deps.applyEvent({
      type: "mode",
      sessionId,
      kind: "plan",
      value: plan,
    });
    const sandbox =
      boot?.modes?.sandbox ?? snapshot?.modes?.sandbox ?? defSandbox;
    if (sandbox !== undefined) {
      deps.applyEvent({
        type: "mode",
        sessionId,
        kind: "sandbox",
        value: sandbox,
      });
    }
    const permission =
      boot?.modes?.permission ?? snapshot?.modes?.permission ?? defName;
    if (permission !== undefined) {
      deps.applyEvent({
        type: "mode",
        sessionId,
        kind: "permission",
        value: permission,
      });
    }
    const policy = boot?.policy ?? snapshot?.modes?.policy ?? defPolicy;
    if (policy !== undefined) {
      deps.applyEvent({
        type: "approval-policy",
        sessionId,
        policy,
      });
    }
  };
  const sessionQuery = asSessionQuery(deps.sessionQuery?.());
  if (sessionQuery === undefined) {
    bootFallback(undefined);
    return;
  }
  void readSessionBootState(sessionQuery, sessionId).then(
    (boot) => {
      if (deps.disposed()) return;
      if (deps.getState().activeSessionId !== sessionId) return;
      if (boot === undefined) {
        bootFallback(undefined);
        return;
      }
      bootFallback(boot);
      if (boot.todos !== undefined) {
        deps.applyEvent({
          type: "todo-write",
          sessionId,
          todos: [...boot.todos] as never,
        });
      }
      if (boot.goals !== undefined) {
        for (const change of boot.goals) restoreGoal(deps, change);
      }
    },
    () => {
      if (deps.disposed()) return;
      if (deps.getState().activeSessionId !== sessionId) return;
      bootFallback(undefined);
    },
  );
}

/**
 * 回填一条日志里的 goal 变更（按 seq 顺序逐条调用）：非 clear 走常规 `goal-change`
 * （透传 `roundsStarted` / `createdAt` / `updatedAt`——状态列 `n/999` 进度靠它），
 * `clear` 走 clear 变体（出栈，历史 goal 不残留）。
 */
export function restoreGoal(
  deps: RestoreDeps,
  change: SessionBootGoalChange,
): void {
  const sessionId = deps.getState().activeSessionId;
  if (sessionId === null) return;
  if (change.operation === "clear") {
    deps.applyEvent({
      type: "goal-change",
      sessionId,
      operation: "clear",
      cleared: change.cleared,
      ...(change.clearedAt === undefined
        ? {}
        : { clearedAt: change.clearedAt }),
    });
    return;
  }
  deps.applyEvent({
    type: "goal-change",
    sessionId,
    operation: change.operation,
    goal: change.goal,
    ...(change.roundsStarted === undefined
      ? {}
      : { roundsStarted: change.roundsStarted }),
    ...(change.createdAt === undefined ? {} : { createdAt: change.createdAt }),
    ...(change.updatedAt === undefined ? {} : { updatedAt: change.updatedAt }),
  });
}

/**
 * 启动时会话模型的显示初值（兜底）：宿主 `Agent.model.current()`（恢复的会话已有记录）。
 * 只补空白占位（`—`），已有取值（日志回读或模型事件先到）不覆盖。
 */
export function applySessionModel(deps: RestoreDeps): void {
  if (deps.getState().systemStatus.model !== "—") return;
  const selection = readAgentSelection(deps.agent());
  if (selection === undefined) return;
  applyModelDisplay(deps, {
    type: "model-selection",
    sessionId: deps.getState().activeSessionId ?? "",
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
  });
}

/**
 * 启动即恢复的历史重放（`-c` / `--resume`）：异步读既有消息 → 折历史行 → 重放成节缓存。
 * 不阻塞首帧；读失败或会话已切走就丢弃（warn notice 由重放器给）。
 */
export function replayResumedSessionOf(deps: RestoreDeps): Promise<void> {
  return replayResumedSession({
    sessionId: () => deps.getState().activeSessionId,
    title: () => deps.getState().sessionTitle,
    readMessages: (id) => deps.readHistoryMessages(id),
    dispatch: (action) => deps.dispatch(action),
    replay: (rows) => deps.replayRows(rows),
    notice: (text, tone) => deps.notice(text, tone),
    isCurrent: (id) =>
      !deps.disposed() && deps.getState().activeSessionId === id,
  });
}

/**
 * 启动 / 切换恢复时补读会话标题（宿主 `sessionQuery.readTitle` 折叠 `session/title` 日志）。
 *
 * 标题栏真源仍是 `session/title` 事件：读到的值经同一事件链路回填，不另立状态字段；
 * 读不到（无标题事件 / 服务缺失 / 会话已切走）就不动，保持占位。
 */
export function restoreSessionTitle(deps: RestoreDeps): void {
  const sessionId = deps.getState().activeSessionId;
  const sessionQuery = asSessionQuery(deps.sessionQuery?.());
  if (sessionId === null || sessionQuery === undefined) return;
  void readHistoryTitle(sessionQuery, sessionId).then((title) => {
    if (title === undefined) return;
    if (deps.getState().activeSessionId !== sessionId) return;
    deps.applyEvent({ type: "session-title", sessionId, title });
  });
}

/** 上下文窗口解析（`llm.resolveModelInfo`，按 provider/model 缓存；失败静默保持只显绝对量）。 */
export function resolveUsageWindow(deps: RestoreDeps): void {
  const usage = deps.getState().usage;
  if (usage === undefined || usage.contextWindow !== undefined) return;
  const selection = readAgentSelection(deps.agent());
  if (selection === undefined) return;
  const known = deps.windowCache.known(selection.provider, selection.model);
  if (known !== undefined) {
    deps.dispatch({ type: "usage-window", window: known });
    return;
  }
  if (deps.windowInflight()) return;
  deps.setWindowInflight(true);
  void deps.windowCache
    .resolve(selection.provider, selection.model)
    .then((window) => {
      deps.setWindowInflight(false);
      if (window === undefined || deps.disposed()) return;
      const current = deps.getState().usage;
      if (current === undefined || current.contextWindow !== undefined) return;
      deps.dispatch({ type: "usage-window", window });
    });
}
