// TUI/src/app/controller/panels.ts — 面板宿主出口与列表数据装载（自 App 控制器搬出, 行为不变）
//
// 职责: 把「各面板需要的宿主出口对象」与「列表命令的行装载 / 可用性判定 / Enter 主操作」收在一处,
//   控制器只留装配与派发。宿主侧一律经 `PanelDeps` 的结构面调用, 本文件不 import App。
// 边界: 不改面板键位与渲染（那些在 `runtime/*-panel.ts` 与 `layout/`）; 不持有状态, 状态一律现读。

import {
  asJobs,
  asSkills,
  asTools,
  asWeb,
  killJob,
  readJobRows,
  readSearchRows,
  readSkillDetail,
  readSkillRows,
  readToolDetail,
  readToolRows,
} from "../adapter/host-panels.ts";
import {
  asCBoundary,
  asCConstrain,
  asCGuide,
  asCFlow,
  asCMemory,
  asCSync,
  asFileReferences as asListFileReferences,
  asSessionsList,
  normalizeFileRows,
  normalizeFlowRows,
  normalizeGuardRows,
  normalizeMemberRows,
  normalizeMemoryRows,
} from "../adapter/host-lists.ts";
import {
  readModelCatalog,
  readModelReasoning,
  selectAgentModel,
} from "../adapter/host-model.ts";
import {
  asAgentsFace,
  createAgentFromData,
  newSessionId,
  type AgentSessionHandle,
} from "../adapter/host-agents.ts";
import {
  asSessionQuery,
  asSessionStore,
  deleteHistorySession,
  readHistoryMessages,
  readHistoryRecords,
  readHistoryTitle,
} from "../adapter/host-history.ts";
import { setApprovalPolicy as writeApprovalPolicy } from "../adapter/host-policy.ts";
import { forkErrorMessage } from "../adapter/session-records.ts";
import { maxDescScrollFor } from "../components/QuestionPrompt.ts";
import { frameGeometry } from "../layout/geometry.ts";
import type { Size } from "../../renderer/index.ts";
import { LIST_PANEL_KIND, openListPanel } from "../runtime/list-panels.ts";
import type {
  ListPanelCommand,
  ListPanelHost,
} from "../runtime/list-panels.ts";
import { openModelPicker } from "../runtime/model-panel.ts";
import type { ModelPanelHost } from "../runtime/model-panel.ts";
import {
  continueRecentSession,
  openHistoryClean,
  openHistoryPanel,
  startNewSession,
} from "../runtime/history-panel.ts";
import type { HistoryPanelHost } from "../runtime/history-panel.ts";
import { SessionSwitchBusyError } from "./session-switch.ts";
import { policyStatusPanel } from "../runtime/status-panel.ts";
import type { StatusPanelHost } from "../runtime/status-panel.ts";
import type { LocalCommandHost } from "../runtime/local-commands.ts";
import { isSymbolNormalizerService } from "../symbol-normalizer.ts";
import type { QuestionPanelHost } from "../runtime/question-panel.ts";
import {
  EXIT_CONFIRM_PANEL_ID,
  restartHandoffPath,
} from "../adapter/exit-guards.ts";
import type {
  CommandPanelKind,
  CommandPanelRow,
  HistoryMessage,
  NoticeTone,
  SessionInfo,
} from "../adapter/types.ts";
import type { QuestionAnswer } from "../adapter/types/session-events.ts";
import type {
  ForkSessionDataLike,
  ReadonlySessionDataLike,
} from "../adapter/types/session.ts";
import type { ThemeId } from "../../renderer/theme.ts";
import type {
  AppState,
  HistoryRow,
  NoticeLine,
  StateAction,
} from "../state.ts";

/** `cMemory` 三级库（G 全局 / P 项目 / S 会话）：`/memory` 面板一次性列三级。 */
const MEMORY_LEVELS = ["G", "P", "S"] as const;

/** 面板用到的宿主服务面（一律惰读；`undefined` = 服务未挂载）。 */
export interface PanelServices {
  /** 当前 agent（值不是惰读；切换会话后由控制器换新）。 */
  readonly agent: () => unknown;
  /** `agents` 服务惰读（`/fork` 的 `createFromData` 子 Agent 创建面）。 */
  readonly agents?: (() => unknown) | undefined;
  readonly approval?: (() => unknown) | undefined;
  readonly llm?: (() => unknown) | undefined;
  readonly agentDefaultModel?: (() => unknown) | undefined;
  readonly jobs?: (() => unknown) | undefined;
  readonly skills?: (() => unknown) | undefined;
  readonly tools?: (() => unknown) | undefined;
  readonly web?: (() => unknown) | undefined;
  readonly cFlow?: (() => unknown) | undefined;
  readonly boundary?: (() => unknown) | undefined;
  readonly cConstrain?: (() => unknown) | undefined;
  readonly cGuide?: (() => unknown) | undefined;
  readonly sessions?: (() => unknown) | undefined;
  readonly cSync?: (() => unknown) | undefined;
  readonly cMemory?: (() => unknown) | undefined;
  readonly fileReferences?: (() => unknown) | undefined;
  readonly sessionQuery?: (() => unknown) | undefined;
  /** symbol-normalizer 服务惰读（/symbol-unify 可用性说明） */
  readonly symbolNormalizer?: (() => unknown) | undefined;
}

/** 控制器交给面板层的结构面（只暴露面板实际用到的成员）。 */
export interface PanelDeps {
  readonly services: PanelServices;
  /** 建 `/fork` 子 Agent 的模型路由（与 `/new`、`/session` 切换同源；缺省不传）。 */
  readonly agentOptions?: Record<string, unknown> | undefined;
  /** 登记 `/fork` 产出的 live 子 Agent 句柄（控制器在切换 / 退出 / 卸载时统一释放）。 */
  registerForkHandle(handle: AgentSessionHandle, sessionId: string): void;
  /** 该会话是否由本 TUI 持有在册 `/fork` 子句柄（`/session` 可直接采纳切换）。 */
  hasForkHandle(id: string): boolean;
  getState(): AppState;
  dispatch(action: StateAction): void;
  notice(text: string, tone?: NoticeTone): void;
  noticeLines(lines: readonly NoticeLine[], tone?: NoticeTone): void;
  /** 渲染器尺寸（面板整页行数与描述窗上限按当前几何算）。 */
  size(): Size;
  readonly questionBridge: {
    answer(id: string, answer: QuestionAnswer): void;
    cancel(id: string): void;
  };
  answerExitConfirm(answer: QuestionAnswer): void;
  setTheme(id: ThemeId): void;
  clearTranscript(): void;
  openPermissionPanel(): void;
  applyPolicy(policy: "ask" | "never"): void;
  forwardHostCommand(line: string): void;
  renameSession(title: string): Promise<void>;
  runSettings(): void;
  runConfig(line: string): void;
  copyLastReply(): void;
  sendInitPrompt(): void;
  reprobeCharWidth(): void;
  selectModelSpec(spec: string): void;
  selectProvider(provider: string): void;
  selectEffort(level: string): void;
  quitRestart(): void;
  /** 退出：先 dispose 再 exit；`cleanCurrent` 为真时同时删本会话记录（控制器实现）。 */
  quit(options?: { cleanCurrent?: boolean }): void;
  exit(code: number): void;
  stopPanelKeepalive(): void;
  /** 起一份面板保鲜定时（控制器持有句柄）。 */
  startKeepalive(
    command: ListPanelCommand,
    query: string,
    host: ListPanelHost,
  ): () => void;
  panelRefreshMs(): number;
  panelQuery():
    | { command: ListPanelCommand; query: string; kind: CommandPanelKind }
    | undefined;
  setPanelQuery(
    value:
      | { command: ListPanelCommand; query: string; kind: CommandPanelKind }
      | undefined,
  ): void;
  inflight: Set<AbortController>;
  replayRows(rows: readonly HistoryRow[]): void;
  resumeHostSession(id: string): Promise<void>;
  createHostSession(): Promise<{ id: string }>;
  warnOnce(key: string, message: string): void;
}

/** 本地命令面（`/help` `/model` `/session` `/jobs` 等）的宿主出口。 */
export function localCommandHost(deps: PanelDeps): LocalCommandHost {
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    notice: (text, tone) => deps.notice(text, tone),
    noticeLines: (lines, tone) => deps.noticeLines(lines, tone),
    setTheme: (id) => deps.setTheme(id),
    clearTranscript: () => deps.clearTranscript(),
    openModelPicker: (phase) => {
      void openModelPicker(modelPanelHost(deps), phase);
    },
    openPolicyPanel: () => {
      const state = deps.getState();
      const sessionId = state.activeSessionId;
      const current =
        sessionId === null ? undefined : state.policyBySession[sessionId];
      deps.dispatch({
        type: "status-panel-open",
        panel: policyStatusPanel(current),
      });
    },
    openPermissionPanel: () => deps.openPermissionPanel(),
    setApprovalPolicy: (policy) => {
      deps.applyPolicy(policy);
    },
    forwardHostCommand: (line) => deps.forwardHostCommand(line),
    openHistoryPanel: (options) => {
      if (options?.clean === true)
        void openHistoryClean(historyPanelHost(deps));
      else void openHistoryPanel(historyPanelHost(deps));
    },
    createNewSession: () => {
      void startNewSession(historyPanelHost(deps));
    },
    continueLatestSession: () => {
      void continueRecentSession(historyPanelHost(deps));
    },
    renameSession: (title) => {
      void deps.renameSession(title);
    },
    forkSession: () => {
      // rc.4 路线 A：live 会话只读数据 → sessionData.fork → agents.createFromData；不切活跃
      void forkCurrentSession(deps);
    },
    openListPanel: (command: ListPanelCommand, query: string) => {
      deps.stopPanelKeepalive();
      openListPanel(command, query, listPanelHost(deps));
      // 保鲜定时只在面板真的开着时起（同 kind 无过滤词的二次调用是「关闭」）
      const panel = deps.getState().commandPanel;
      if (panel === null || panel.kind !== LIST_PANEL_KIND[command]) {
        deps.setPanelQuery(undefined);
        return;
      }
      // 记下当前命令与过滤词：面板内 `r` 手动重拉走同一份
      deps.setPanelQuery({ command, query, kind: panel.kind });
      const intervalMs = deps.panelRefreshMs();
      if (intervalMs > 0) {
        deps.startKeepalive(command, query, listPanelHost(deps));
      }
    },
    quit: (options) => {
      // `/quit` 与 `/cleanquit` 共用清理链（finishExit 内部负责 dispose 与 exit）
      deps.quit(options);
    },
    copyLastReply: () => deps.copyLastReply(),
    sendInitPrompt: () => deps.sendInitPrompt(),
    symbolNormalizerAvailable: () =>
      isSymbolNormalizerService(deps.services.symbolNormalizer?.()),
    runSettings: () => deps.runSettings(),
    runConfig: (line) => deps.runConfig(line),
    reprobeCharWidth: () => deps.reprobeCharWidth(),
    selectModelSpec: (spec) => deps.selectModelSpec(spec),
    selectProvider: (provider) => deps.selectProvider(provider),
    selectEffort: (level) => deps.selectEffort(level),
    requestRestart: () => {
      // 无启动器声明交接文件时只提示、不退出（旧代 /restart 口径；退出确认面板不列该项）
      if (restartHandoffPath() === undefined) {
        deps.notice(
          "重启不可用：需由启动器启动（未设置 DSH_TUI_RESTART_FILE 或 DSH_RESTART_FILE）",
          "warn",
        );
        return;
      }
      deps.quitRestart();
    },
  };
}

/**
 * `/fork`（宿主 rc.4 路线 A）：读取当前活跃会话的只读数据 → `data.fork(childId, { at })` →
 * `agents.createFromData(child, { mode: 'create', agentOptions })`。
 *
 * 旧语义：只创建并登记 live 子会话，不切换活跃；子 Agent 句柄交控制器在切换会话 /
 * 退出 / 卸载时释放；在册期间 `/session` 选中该子会话时由控制器采纳其句柄直接切换。
 * `at` 必填，取源最后事件 seq（`seq - 1`）；空会话没有合法 `at`，明确提示并失败。
 * 所有错误映射为中文提示，不抛穿宿主错误对象。
 */
export async function forkCurrentSession(deps: PanelDeps): Promise<void> {
  const sessionId = deps.getState().activeSessionId;
  if (sessionId === null || sessionId === "") {
    deps.notice("当前无活跃会话，无法分叉", "warn");
    return;
  }
  // 源数据：live 会话 readonlyView()（rc.4 Session 无 events；不读 events）
  const store = asSessionStore(deps.services.sessions?.());
  if (store === undefined) {
    deps.notice("sessions 服务不可用", "warn");
    return;
  }
  const live = store.get(sessionId);
  if (live === undefined) {
    deps.notice(
      `分叉失败：${forkErrorMessage({ code: "SESSION_NOT_FOUND" })}`,
      "warn",
    );
    return;
  }
  const source = readForkSourceData(live);
  if (source === undefined) {
    deps.notice(
      "分叉失败：当前会话未提供只读数据（宿主缺少 sessionData）",
      "warn",
    );
    return;
  }
  // 先确认子 Agent 创建面可用，避免子数据已在存储建好却无人收编
  const agents = asAgentsFace(deps.services.agents?.());
  if (agents === undefined || typeof agents.createFromData !== "function") {
    deps.notice("agents 服务不可用（宿主未暴露 createFromData）", "warn");
    return;
  }
  const at = forkBoundaryOf(source);
  if (at === null) {
    deps.notice("分叉失败：当前会话为空，无法分叉", "warn");
    return;
  }
  if (at === undefined) {
    deps.notice(
      `分叉失败：${forkErrorMessage({ code: "INVALID_BOUNDARY" })}`,
      "warn",
    );
    return;
  }
  const childId = newSessionId();
  let child: ForkSessionDataLike;
  try {
    child = await source.fork(childId, { at });
  } catch (err) {
    deps.notice(`分叉失败：${forkErrorMessage(err)}`, "warn");
    return;
  }
  let handle: AgentSessionHandle;
  try {
    handle = await createAgentFromData({
      agents,
      data: child,
      ...(deps.agentOptions === undefined
        ? {}
        : { agentOptions: deps.agentOptions }),
    });
  } catch (err) {
    await closeForkData(child);
    deps.notice(`分叉失败：${forkErrorMessage(err)}`, "warn");
    return;
  }
  const newId = agentSessionIdOf(handle.agent) ?? childId;
  deps.registerForkHandle(handle, newId);
  deps.notice(`已分叉新会话 ${newId}（可用 /session 查看或切换）`, "success");
}

/** 从 live 会话句柄读只读分叉源数据（rc.4 `Session.readonlyView()`；不读 `events`）。 */
function readForkSourceData(
  session: unknown,
): ReadonlySessionDataLike | undefined {
  if (session === null || typeof session !== "object") return undefined;
  const view = (session as { readonlyView?: unknown }).readonlyView;
  if (typeof view !== "function") return undefined;
  let data: unknown;
  try {
    data = (view as () => unknown).call(session);
  } catch {
    return undefined;
  }
  if (data === null || typeof data !== "object") return undefined;
  if (typeof (data as { fork?: unknown }).fork !== "function") return undefined;
  return data as ReadonlySessionDataLike;
}

/**
 * `at` 取值：源最后事件 seq = `seq - 1`。
 * @returns `null` = 空会话（rc.4 无合法边界）；`undefined` = `seq` 非法。
 */
function forkBoundaryOf(
  source: ReadonlySessionDataLike,
): number | null | undefined {
  const seq = source.seq;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    return undefined;
  }
  return seq === 0 ? null : seq - 1;
}

/** 子会话 id（优先取 `createFromData` 回执的 agent.session.id，读不到回退生成 id）。 */
function agentSessionIdOf(agent: unknown): string | undefined {
  const id = (agent as { session?: { id?: unknown } } | null | undefined)
    ?.session?.id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** 子数据失败兜底关闭（宿主契约已负责 close；`SessionData.close()` 幂等）。 */
async function closeForkData(child: unknown): Promise<void> {
  if (child === null || typeof child !== "object") return;
  const close = (child as { close?: unknown }).close;
  if (typeof close !== "function") return;
  try {
    await Promise.resolve((close as () => unknown).call(child));
  } catch {
    // 关闭失败不覆盖主错误提示
  }
}

/** 问答面板宿主出口：描述窗滚动上界与整页行数按当前几何算（面板高 = 回合区高）。 */
export function questionPanelHost(deps: PanelDeps): QuestionPanelHost {
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    answer: (id, answer) => {
      // 退出确认面板是合成面板（不在宿主应答链里），答案直接驱动退出动作
      if (id === EXIT_CONFIRM_PANEL_ID) {
        deps.answerExitConfirm(answer);
        return;
      }
      deps.questionBridge.answer(id, answer);
    },
    cancel: (id) => {
      // 合成面板的取消 = 留在 TUI
      if (id === EXIT_CONFIRM_PANEL_ID) return;
      deps.questionBridge.cancel(id);
    },
    descScrollMax: () => {
      const state = deps.getState();
      const panel = state.question;
      if (panel === null) return 0;
      const geom = frameGeometry(state, deps.size());
      return maxDescScrollFor(panel, geom.activityH, geom.activityTextW);
    },
    pageRows: (focus) => {
      const geom = frameGeometry(deps.getState(), deps.size());
      // 描述窗上限 = 面板体 2/3（与 QuestionPrompt 的行数分配同口径）
      return focus === "desc"
        ? Math.max(1, Math.floor((geom.activityH * 2) / 3))
        : Math.max(1, geom.activityH);
    },
  };
}

/** 模型选择面板宿主出口（目录/元数据取宿主 `llm`；切换走 `Agent.model.select`）。 */
export function modelPanelHost(deps: PanelDeps): ModelPanelHost {
  const { services } = deps;
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    readCatalog: () =>
      readModelCatalog({
        llm: services.llm?.(),
        defaultModel: services.agentDefaultModel?.(),
        agent: services.agent(),
      }),
    readReasoning: (provider, model) =>
      readModelReasoning(services.llm?.(), provider, model),
    selectModel: (selection) => selectAgentModel(services.agent(), selection),
    sessionId: () => deps.getState().activeSessionId ?? "",
    notice: (text, tone) => deps.notice(text, tone),
    warnOnce: deps.warnOnce,
  };
}

/** 状态选项面板宿主出口（policy 写审批策略 / permission 转发宿主命令）。 */
export function statusPanelHost(deps: PanelDeps): StatusPanelHost {
  const { services } = deps;
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    setApprovalPolicy: (policy) =>
      writeApprovalPolicy(services.approval?.(), services.agent(), policy),
    forwardHostCommand: (line) => deps.forwardHostCommand(line),
    notice: (text, tone) => deps.notice(text, tone),
  };
}

/** 面板（占回合区）的整页行数：可视行数减标题行，至少 1 行。 */
export function panelPageRows(deps: PanelDeps): number {
  const geom = frameGeometry(deps.getState(), deps.size());
  return Math.max(1, geom.activityH - 1);
}

/** 状态列聚焦时的整页滚动（一页 = 状态列可视高；`dir` 1 = 上一页 → 偏移为负）。 */
export function pageStatus(deps: PanelDeps, dir: 1 | -1): void {
  const geom = frameGeometry(deps.getState(), deps.size());
  const rows = Math.max(1, geom.contentTopH);
  deps.dispatch({ type: "status-column-scroll", delta: -dir * rows });
}

/** 共享列表面板宿主出口：数据面全在 `adapter/host-lists.ts`（服务缺失 → 抛错 / 前置 warn）。 */
export function listPanelHost(deps: PanelDeps): ListPanelHost {
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    notice: (text, tone) => deps.notice(text, tone),
    pageRows: () => panelPageRows(deps),
    available: (command) => listServiceAvailable(deps, command),
    load: (command, query) => loadPanelRows(deps, command, query),
    refresh: () => {
      const current = deps.panelQuery();
      if (current === undefined) return;
      const { command, query, kind } = current;
      void loadPanelRows(deps, command, query).then(
        (rows) => {
          if (deps.getState().commandPanel?.kind !== kind) return;
          deps.dispatch({ type: "command-panel-data", kind, rows });
        },
        () => undefined,
      );
    },
    currentCommand: () => deps.panelQuery()?.command,
    enter: (command, row) => enterListRow(deps, command, row),
  };
}

/** 面板 Enter 主操作：/jobs 取消任务，/skills /tools 取详情，其余展示 payload（旧代三动作） */
export function enterListRow(
  deps: PanelDeps,
  command: ListPanelCommand,
  row: { title: string; payload?: string | undefined },
): void {
  const { services } = deps;
  // 先关面板：提示被面板遮住就看不到（旧代同序）
  deps.dispatch({ type: "command-panel-close" });
  if (command === "jobs") {
    const id = row.payload ?? row.title;
    void killJob(
      asJobs(services.jobs?.()),
      id,
      deps.getState().activeSessionId ?? undefined,
    ).then(
      () => deps.notice(`已请求取消任务：${row.title}`, "info"),
      (error: unknown) =>
        deps.notice(
          error instanceof Error ? error.message : String(error),
          "warn",
        ),
    );
    return;
  }
  if (command === "skills" || command === "tools") {
    const name = row.payload ?? row.title;
    const detail =
      command === "skills"
        ? readSkillDetail(asSkills(services.skills?.()), name)
        : Promise.resolve().then(() =>
            readToolDetail(asTools(services.tools?.()), name, services.agent()),
          );
    void detail.then(
      (text) => {
        deps.notice(text ?? `${name}（无详情）`, "info");
      },
      () => deps.notice(`${name}（详情读取失败）`, "warn"),
    );
    return;
  }
  deps.notice(row.payload ?? row.title, "info");
}

/** 列表命令的数据源是否已挂载（同步判断；缺面时命令只 warn，不开空面板）。 */
export function listServiceAvailable(
  deps: PanelDeps,
  command: ListPanelCommand,
): boolean {
  const { services } = deps;
  switch (command) {
    case "task":
      return asCFlow(services.cFlow?.()) !== undefined;
    case "guard":
      return (
        asCBoundary(services.boundary?.()) !== undefined ||
        asCConstrain(services.cConstrain?.()) !== undefined ||
        asCGuide(services.cGuide?.()) !== undefined
      );
    case "agents":
      return (
        asSessionsList(services.sessions?.()) !== undefined ||
        asCSync(services.cSync?.()) !== undefined
      );
    case "memory":
      return asCMemory(services.cMemory?.()) !== undefined;
    case "files":
      return asListFileReferences(services.fileReferences?.()) !== undefined;
    case "jobs":
      return asJobs(services.jobs?.()) !== undefined;
    case "skills":
      return asSkills(services.skills?.()) !== undefined;
    case "tools":
      return asTools(services.tools?.()) !== undefined;
    case "search":
      return asWeb(services.web?.()) !== undefined;
  }
}

/** 拉一个列表命令的行（服务面惰读 + 归一；异常由调用方关面板并提示）。 */
export async function loadPanelRows(
  deps: PanelDeps,
  command: ListPanelCommand,
  query: string,
): Promise<CommandPanelRow[]> {
  const { services } = deps;
  const state = deps.getState();
  switch (command) {
    case "task": {
      const flow = asCFlow(services.cFlow?.());
      if (flow?.status === undefined) throw new Error("cFlow 服务不可用");
      let status: unknown;
      try {
        status = await Promise.resolve(
          flow.status({
            ...(state.activeSessionId === null
              ? {}
              : { sessionId: state.activeSessionId }),
          }),
        );
      } catch (error) {
        // cFlow 对「本会话还没起过任务树」抛错：这是空态而不是服务故障
        const message = String(error instanceof Error ? error.message : error);
        if (message.includes("还没有任务树")) return [];
        throw error;
      }
      return normalizeFlowRows(status);
    }
    case "guard": {
      const boundary = asCBoundary(services.boundary?.());
      const constrain = asCConstrain(services.cConstrain?.());
      const guide = asCGuide(services.cGuide?.());
      const listed =
        boundary?.list === undefined
          ? undefined
          : await Promise.resolve(boundary.list());
      return normalizeGuardRows({
        ...(Array.isArray(listed) ? { boundary: listed } : {}),
        ...(constrain?.list === undefined
          ? {}
          : { constrain: constrain.list() }),
        ...(guide?.list === undefined ? {} : { guide: guide.list() }),
      });
    }
    case "agents": {
      // 编组的数据面 = 在线会话（宿主 sessions.list）+ 会话别名（cSync.aliasList）；
      // c-group 只有模型工具、没有服务面，组对象本身读不到
      const sessions = asSessionsList(services.sessions?.());
      const sync = asCSync(services.cSync?.());
      const live = sessions?.list === undefined ? undefined : sessions.list();
      const aliases =
        sync?.aliasList === undefined
          ? undefined
          : await Promise.resolve(sync.aliasList());
      return normalizeMemberRows({
        ...(Array.isArray(live) ? { sessions: live } : {}),
        ...(Array.isArray(aliases) ? { aliases } : {}),
      });
    }
    case "memory": {
      const memory = asCMemory(services.cMemory?.());
      if (memory?.read === undefined) throw new Error("cMemory 服务不可用");
      const entries = await Promise.resolve(
        memory.read(
          MEMORY_LEVELS,
          undefined,
          state.activeSessionId ?? undefined,
        ),
      );
      return normalizeMemoryRows(entries);
    }
    case "files": {
      const files = asListFileReferences(services.fileReferences?.());
      if (files?.list === undefined) {
        throw new Error("宿主 fileReferences 服务不可用");
      }
      // 查询词即命令参数（空串 = 列全部候选）；过期请求由 AbortSignal 取消
      const controller = new AbortController();
      deps.inflight.add(controller);
      try {
        const raw = await Promise.resolve(
          files.list(services.agent(), query, controller.signal),
        );
        return normalizeFileRows(raw);
      } finally {
        deps.inflight.delete(controller);
      }
    }
    case "jobs":
      return readJobRows(
        asJobs(services.jobs?.()),
        state.activeSessionId ?? undefined,
      );
    case "skills":
      return readSkillRows(asSkills(services.skills?.()), query);
    case "tools":
      return readToolRows(asTools(services.tools?.()), query, services.agent());
    case "search":
      return readSearchRows(asWeb(services.web?.()), query);
  }
}

/** 历史会话面板宿主出口（列表 / 内容 / 切换 / 新建 / 删除都在 adapter 层实现）。 */
export function historyPanelHost(deps: PanelDeps): HistoryPanelHost {
  const { services } = deps;
  return {
    getState: () => deps.getState(),
    dispatch: (action) => deps.dispatch(action),
    notice: (text, tone) => deps.notice(text, tone),
    replay: (rows) => deps.replayRows(rows),
    pageRows: () => panelPageRows(deps),
    listRecords: () => readHistoryRecordsOrUndefined(deps),
    readMessages: (id) => readHistoryMessagesOf(deps, id),
    readTitle: (id) =>
      readHistoryTitle(asSessionQuery(services.sessionQuery?.()), id),
    resumeTo: async (id) => {
      try {
        await deps.resumeHostSession(id);
        return true;
      } catch (error) {
        // 会话忙: 一行提示行, 不切会话也不进面板错误阶段
        if (error instanceof SessionSwitchBusyError) {
          deps.notice(error.message, "warn");
          return false;
        }
        throw error;
      }
    },
    canAdoptLive: (id) => deps.hasForkHandle(id),
    newSession: () => deps.createHostSession(),
    deleteSession: async (id) => {
      const state = deps.getState();
      const store = asSessionStore(services.sessions?.());
      return deleteHistorySession({
        sessionId: id,
        ...(state.activeSessionId === null
          ? {}
          : { activeSessionId: state.activeSessionId }),
        ...(store === undefined ? {} : { sessionStore: store }),
      });
    },
  };
}

/** 会话列表读取（服务未挂载 → undefined，面板不空开）。 */
export function readHistoryRecordsOrUndefined(
  deps: PanelDeps,
): Promise<SessionInfo[]> | undefined {
  const sessionQuery = asSessionQuery(deps.services.sessionQuery?.());
  if (sessionQuery === undefined) return undefined;
  const state = deps.getState();
  return readHistoryRecords({
    sessionQuery,
    readMessages: (id) => readHistoryMessagesOf(deps, id),
    ...(state.activeSessionId === null
      ? {}
      : { activeSessionId: state.activeSessionId }),
  });
}

/** 一个会话的归一化消息（标题兜底、切换后重放与历史浏览共用）。 */
export function readHistoryMessagesOf(
  deps: PanelDeps,
  id: string,
): Promise<HistoryMessage[]> {
  const sessionQuery = asSessionQuery(deps.services.sessionQuery?.());
  if (sessionQuery === undefined) {
    return Promise.reject(new Error("宿主未挂载 sessionQuery"));
  }
  const sessionStore = asSessionStore(deps.services.sessions?.());
  return readHistoryMessages({
    sessionQuery,
    sessionId: id,
    ...(sessionStore === undefined ? {} : { sessionStore }),
    warn: (text) => deps.notice(text, "warn"),
  });
}
