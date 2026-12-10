// TUI/src/app/index.ts — App 控制器（7a 最小闭环 + 7b-1 主题/提示行 + 7b-2 命令面与补全 + 7b-3 面板族）
//
// 持显示状态（`AppState` + 节缓存）与 renderer，并把运行时各段拼起来：
//   runtime/events.ts    事件桥：宿主事件 → 状态 action + 块交付
//   runtime/frame.ts     绘制节律：标脏 + 一 tick 一帧、滚动定位
//   runtime/keys.ts      按键分派：编辑、提交、滚动、审批应答、补全键位、退出
//   runtime/lifecycle.ts 启动、状态行节拍、幂等 dispose
//   runtime/probes.ts    服务面惰读（plan 段位；随状态行节拍轮询）
//   runtime/status-column.ts 状态列九块的数据保鲜（Task / Flow / Jobs / Agents；同一节拍）
//   runtime/local-commands.ts  TUI 自有界面命令（执行 + 登记进 cCommand）
//   runtime/slash.ts     slash 行路由（本地 → 宿主命令表 → fail-close）
//   runtime/completion.ts 补全接受/移动与 `@` 提及的 60ms 去抖调度
//   runtime/question-panel.ts 问答面板键位与整批答案聚合
//   runtime/model-panel.ts    模型选择面板（三列）打开、键位、提交
//   runtime/status-panel.ts   状态选项面板（/policy /permission）键位与提交
//
// slash 行绝不发给模型：本地目录命中即本地执行，未命中交宿主命令表，两侧都未命中给未知命令提示。
// 插件入口（`TUI/src/main.ts`）只做「取宿主服务 → 建 App → 接事件 → 挂卸载」。

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  canExitOnCtrlD,
  CTRL_C_DOUBLE_MS,
  EXIT_CONFIRM_CANCEL_LABEL,
  EXIT_CONFIRM_CLEAN_LABEL,
  EXIT_CONFIRM_EXIT_LABEL,
  EXIT_CONFIRM_PANEL_ID,
  EXIT_CONFIRM_RESTART_LABEL,
  restartHandoffPath,
  writeRestartHandoff,
} from "./adapter/exit-guards.ts";
import { deleteSessionDir } from "./adapter/session-records.ts";
import { formatNoticeLine } from "./adapter/notice-format.ts";
import {
  installStderrBridge,
  type StderrBridge,
} from "./adapter/stderr-bridge.ts";
import { DEFAULT_THEME, type ThemeId } from "../renderer/theme.ts";
import type { KeyEvent, Renderer } from "../renderer/index.ts";
import type { DshEvent } from "./adapter/types/events.ts";
import type { NoticeTone } from "./adapter/types.ts";
import {
  createApprovalBridge,
  createApprovalHistoryCache,
  registerApprovalObserver,
  type ApprovalBridge,
} from "./adapter/host-approval.ts";
import {
  asHostCommands,
  executeHostCommand,
  type HostCommandResult,
} from "./adapter/host-command.ts";
import { asFileReferences } from "./adapter/host-files.ts";
import { asCacheHitMonitor, readCacheJudge } from "./adapter/host-cache.ts";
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
} from "./adapter/host-panels.ts";
import {
  readModelCatalog,
  readModelReasoning,
  readAgentSelection,
  createContextWindowCache,
  selectAgentModel,
  thinkingSuffix,
  type ContextWindowCache,
} from "./adapter/host-model.ts";
import { renameSessionTitle } from "./adapter/host-title.ts";
import {
  readSessionUiState,
  writeSessionUiState,
} from "./adapter/session-ui-state.ts";
import {
  readPermissionCatalog,
  setApprovalPolicy as writeApprovalPolicy,
} from "./adapter/host-policy.ts";
import {
  createQuestionBridge,
  type QuestionBridge,
} from "./adapter/host-question.ts";
import {
  HostEventNormalizer,
  goalActivationEvent,
} from "./adapter/host-events.ts";
import {
  asAgentLike,
  createSubmitter,
  type SubmitChannel,
  type Submitter,
} from "./adapter/host-session.ts";
import {
  asAgentsFace,
  createAgentSession,
  disposeHandle,
  newSessionId,
  resumeAgentSession,
  type AgentSessionHandle,
} from "./adapter/host-agents.ts";
import {
  asSessionQuery,
  asSessionStore,
  deleteHistorySession,
  readHistoryMessages,
  readHistoryRecords,
  readHistoryTitle,
  readSessionBootState,
} from "./adapter/host-history.ts";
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
} from "./adapter/host-lists.ts";
import type {
  ApprovalOutcome,
  QuestionAnswer,
} from "./adapter/types/session-events.ts";
import type {
  CommandPanelKind,
  CommandPanelRow,
  HistoryMessage,
  SessionInfo,
} from "./adapter/types.ts";
import type { CommandCandidate } from "./commands.ts";
import { buildOsc52, INIT_PROMPT, resolveModelSpec } from "./commands.ts";
import type { TuiLayoutConfig } from "./config.ts";
import { appendShellRecord } from "./adapter/shell-log.ts";
import { maxDescScrollFor } from "./components/QuestionPrompt.ts";
import { frameGeometry } from "./layout/geometry.ts";
import { modelLabel } from "./layout/status-line.ts";
import { sectionsFromBuffer } from "./layout/pipeline/replay.ts";
import { applyDelivery, createSections } from "./layout/pipeline/sections.ts";
import { joinedLastTextBySource } from "./layout/pipeline/sections.ts";
import {
  mergeWidthSymbols,
  readWidthSymbols,
  writeWidthSymbols,
} from "./layout/width-symbols.ts";
import { dumpWidthProbe } from "./adapter/width-dump.ts";
import type { ProbeReject, ProbeVoid } from "../renderer/index.ts";
import {
  resetWidthProbeTries,
  requeueUnmeasuredProbes,
  setWidthOverrides,
  setWidthProbeEnabled,
  takePendingWidthProbes,
  widthOverrideCodePoints,
} from "./layout/markdown.ts";
import type { SectionsState } from "./layout/pipeline/sections.ts";
import type { BlockDelivery } from "./layout/pipeline/types.ts";
import {
  acceptCompletion,
  createMentionScheduler,
  moveCompletionFocus,
  type MentionScheduler,
} from "./runtime/completion.ts";
import { createWarner } from "./runtime/context.ts";
import {
  createEventBridge,
  type EventBridge,
  type QueuedClaim,
} from "./runtime/events.ts";
import { createFrameLoop, type FrameLoop } from "./runtime/frame.ts";
import {
  continueRecentSession,
  handleHistoryPanelKey,
  openHistoryClean,
  openHistoryPanel,
  startNewSession,
  type HistoryPanelHost,
} from "./runtime/history-panel.ts";
import {
  handleListPanelKey,
  LIST_PANEL_KIND,
  openListPanel,
  startPanelKeepalive,
  type ListPanelCommand,
  type ListPanelHost,
} from "./runtime/list-panels.ts";
import { handleKey } from "./runtime/keys.ts";
import {
  createBell,
  createLifecycle,
  createStatusTicker,
  formatClock,
  smallTerminal,
  SMALL_TERMINAL_NOTICE,
  type Bell,
  type Lifecycle,
  type StatusTicker,
} from "./runtime/lifecycle.ts";
import {
  runLocalCommand,
  type LocalCommandHost,
} from "./runtime/local-commands.ts";
import { createPlanStageProbe, type PlanStageProbe } from "./runtime/probes.ts";
import {
  createLocalShell,
  type LocalShell,
  type ShellOutputLine,
  type ShellRunner,
} from "./runtime/local-shell.ts";
import { replayResumedSession } from "./runtime/session-replay.ts";
import {
  createProcessStatusQueries,
  type StatusQueries,
} from "./runtime/status-queries.ts";
import {
  createSessionStateSaver,
  restoreOfSnapshot,
  type SessionStateIO,
  type SessionStateSaver,
} from "./runtime/session-state.ts";
import {
  createStatusColumnProbe,
  type StatusColumnProbe,
} from "./runtime/status-column.ts";
import {
  handlePickerKey,
  openModelPicker,
  type ModelPanelHost,
} from "./runtime/model-panel.ts";
import {
  handleQuestionKey,
  type QuestionPanelHost,
} from "./runtime/question-panel.ts";
import {
  handleStatusPanelKey,
  permissionStatusPanel,
  policyStatusPanel,
  type StatusPanelHost,
} from "./runtime/status-panel.ts";
import { dispatchSlashLine, isSlashLine } from "./runtime/slash.ts";
import {
  initialState,
  inputLineBounds,
  inputLineMove,
  isCompacting,
  reduceState,
  startupCleanableIds,
} from "./state.ts";
import type { AppState, HistoryRow, NoticeLine, StateAction } from "./state.ts";

/** 运行指示闪烁的时间驱动节拍（ms；旧代 `VIRT_TICK_MS`） */
const VIRT_TICK_MS = 250;

/** `cMemory` 三级库（G 全局 / P 项目 / S 会话）：`/memory` 面板一次性列三级。 */
const MEMORY_LEVELS = ["G", "P", "S"] as const;

/** 连按两次 Ctrl+C 的判定窗口（ms；常量迁到 `adapter/exit-guards.ts`，此处保留导出兼容） */
export const EXIT_CONFIRM_WINDOW_MS = CTRL_C_DOUBLE_MS;

/**
 * 落快照的四项本地开关是否变化（主题 / 状态列显隐 / 下半区显隐 / 符号统一）。
 * 只有这四项随会话持久化——其余状态属宿主日志或进程本地，不进 `tui-state.json`。
 */
function localSwitchesChanged(prev: AppState, next: AppState): boolean {
  return (
    prev.themeId !== next.themeId ||
    prev.statusColumnVisible !== next.statusColumnVisible ||
    prev.lowerPanesVisible !== next.lowerPanesVisible ||
    prev.symbolUnify !== next.symbolUnify
  );
}

/** App 依赖：宿主侧只给「agent 句柄 + 服务惰读函数 + 渲染器」。 */
export interface AppDependencies {
  renderer: Renderer;
  /** 宿主 agent 句柄（结构面；缺失时提交返回 none 并提示） */
  agent?: unknown;
  /** 会话 id（装配完成后不会再变，7a 单会话） */
  sessionId?: string | undefined;
  /** `cBoundary` 服务惰读（缺失时审批面板照常，只是无历史上下文缓存） */
  boundary?: (() => unknown) | undefined;
  /** 审批超时时长（ms，缺省 60s） */
  approvalTimeoutMs?: number | undefined;
  /** 启动默认主题（`tui.config.json` theme 段解析结果；缺省 dark） */
  themeId?: ThemeId | undefined;
  /** 声音提醒总开关（配置 `notify.enabled`；缺省 true，只决定标题栏 bell 符号取值） */
  notifyEnabled?: boolean | undefined;
  /** `cFlow` 服务惰读（标题栏 plan 段位；缺失 = 服务未挂载 → plan 符号按灰） */
  cFlow?: (() => unknown) | undefined;
  /** `cCommand` 服务惰读（命令目录与补全候选来源；缺失时只留本地路由） */
  cCommand?: (() => unknown) | undefined;
  /** 宿主命令表 `commands` 惰读（slash 行派发出口；缺失时未命中一律 fail-close） */
  commands?: (() => unknown) | undefined;
  /** `fileReferences` 服务惰读（`@` 文件提及；缺失时整特性关闭） */
  fileReferences?: (() => unknown) | undefined;
  /** `llm` 服务惰读（模型目录与推理元数据；缺失时 /model 面板不可用） */
  llm?: (() => unknown) | undefined;
  /** `agentDefaultModel` 服务惰读（会话无模型记录时的回落选择） */
  agentDefaultModel?: (() => unknown) | undefined;
  /** `approval` 服务惰读（/policy 两态写路径 `setPolicy`） */
  approval?: (() => unknown) | undefined;
  /** `permissionPresets` 服务惰读（/permission 预设目录） */
  permissionPresets?: (() => unknown) | undefined;
  /** `agents` 服务惰读（/session 切换与 /new 新建的宿主入口） */
  agents?: (() => unknown) | undefined;
  /** 建/恢复会话时透传的 `agentOptions`（模型路由 provider/model/effort；缺省不传） */
  agentOptions?: Record<string, unknown> | undefined;
  /** `sessionQuery` 服务惰读（历史会话列表 / 内容 / 标题；缺失时 /session 不可用） */
  sessionQuery?: (() => unknown) | undefined;
  /** `sessions` 服务惰读（live 会话判定与删除守卫） */
  sessions?: (() => unknown) | undefined;
  /** `sessionTitle` 服务惰读（`/rename` 写宿主会话标题；缺失时命令提示不可用） */
  sessionTitle?: (() => unknown) | undefined;
  /** 会话状态快照读写（`tui-state.json`；缺省用 adapter 的文件读写，测试注入内存替身） */
  sessionState?: SessionStateIO | undefined;
  /** 快照合并写延迟（ms，缺省 400；测试注入更短值） */
  sessionStateSaveMs?: number | undefined;
  /** 列表面板保鲜间隔（ms，缺省 2000；0 = 关闭） */
  panelRefreshMs?: number | undefined;
  /** `cMemory` 服务惰读（/memory 列表） */
  cMemory?: (() => unknown) | undefined;
  /** `cGuide` 服务惰读（/guard 的注入规则段） */
  cGuide?: (() => unknown) | undefined;
  /** `cConstrain` 服务惰读（/guard 的静态约束段） */
  cConstrain?: (() => unknown) | undefined;
  /** `cSync` 服务惰读（/agents 的会话别名段；缺失时只列在线会话） */
  cSync?: (() => unknown) | undefined;
  /** 宿主 `jobs` 服务惰读（状态列 Jobs 块；缺失时该块整块省略） */
  jobs?: (() => unknown) | undefined;
  /** 宿主 `subagents` 服务惰读（状态列 Agents 块；缺失时该块整块省略） */
  subagents?: (() => unknown) | undefined;
  /** 告警出口（装配期降级用；缺省写 stderr，同一 key 只报一次） */
  warn?: ((message: string) => void) | undefined;
  /** `@` 提及候选的去抖窗口（ms，缺省 60；测试注入更短值） */
  mentionDebounceMs?: number | undefined;
  /** 跨帧帧率上限（ms）；0/缺省 = 立即出帧 */
  frameIntervalMs?: number | undefined;
  now?: (() => number) | undefined;
  /** 状态行节拍间隔（ms，缺省 1000） */
  tickerIntervalMs?: number | undefined;
  /** 进程退出出口（测试注入；缺省 `process.exit`） */
  exit?: ((code: number) => void) | undefined;
  /** 初始状态覆盖（测试用，缺省 `initialState()`） */
  initialState?: AppState | undefined;
  /** `tui.config.json` 的 layout 段（状态列宽分母 / 回合区高与排列 / 底部两行高） */
  layout?: TuiLayoutConfig | undefined;
  /** 需交互后开始催促的阈值（ms；缺省 8000） */
  notifyIdleThresholdMs?: number | undefined;
  /** profile 目录（宽度符号列表落盘位置；缺省空串 = 不落盘，仅进程内实测） */
  profileDir?: string | undefined;
  /** `session.autoCleanEmpty`：启动与优雅退出时清理空会话（缺省关闭） */
  autoCleanEmpty?: boolean | undefined;
  /** 启动即恢复（`-c` / `--resume`）：首帧后补一次历史重放（既有消息与工具记录逐条上屏） */
  resumedAtLaunch?: boolean | undefined;
  /** `guard` 服务惰读（`$` 模式执行前复查；缺失时 fail-open 放行并告警一次） */
  guard?: (() => unknown) | undefined;
  /** 面板族新增数据面惰读：`/skills`、`/tools`、`/search`（`/jobs` 复用上面的状态列数据面） */
  skills?: (() => unknown) | undefined;
  tools?: (() => unknown) | undefined;
  web?: (() => unknown) | undefined;
  /** 宿主 `cacheHitMonitor` 惰读（状态行 cache 段判定着色；缺面不着色） */
  cacheHitMonitor?: (() => unknown) | undefined;
  /** 宿主 `agentTeams` 惰读（标题栏 team 符号：生效绿 / 未生效灰；缺面保持灰） */
  agentTeams?: (() => unknown) | undefined;
  /** `cPush` 惰读（标题栏定时符号：已设置定时绿 / 否则灰；缺面保持灰） */
  cPush?: (() => unknown) | undefined;
  /** `$` 模式本地执行器替身（测试注入；缺省真实 spawn） */
  shellRunner?: ShellRunner | undefined;
  /** `$` 模式落文件替身（测试注入；缺省写会话目录下的 `shell.log`） */
  shellLog?:
    | ((
        sessionId: string,
        record: Parameters<typeof appendShellRecord>[1],
      ) => ReturnType<typeof appendShellRecord>)
    | undefined;
}

/** App 控制器。 */
export class App {
  readonly #renderer: Renderer;
  readonly #now: () => number;
  readonly #normalizer: HostEventNormalizer;
  readonly #bridge: EventBridge;
  /** 提交通道（/session 切换与 /new 采纳新 agent 后重建） */
  #submitter: Submitter;
  readonly #approval: ApprovalBridge;
  readonly #frameLoop: FrameLoop;
  readonly #lifecycle: Lifecycle;
  readonly #ticker: StatusTicker;
  readonly #planProbe: PlanStageProbe;
  readonly #columnProbe: StatusColumnProbe;
  readonly #mention: MentionScheduler;
  readonly #exit: (code: number) => void;
  /** 当前宿主 agent 句柄（切换会话后换新；`null` = 初始句柄不归本类释放） */
  #agent: unknown;
  #handle: AgentSessionHandle | undefined;
  readonly #cCommand: (() => unknown) | undefined;
  readonly #commands: (() => unknown) | undefined;
  readonly #fileReferences: (() => unknown) | undefined;
  readonly #llm: (() => unknown) | undefined;
  readonly #agentDefaultModel: (() => unknown) | undefined;
  readonly #approvalService: (() => unknown) | undefined;
  readonly #permissionPresets: (() => unknown) | undefined;
  readonly #agents: (() => unknown) | undefined;
  /** 建/恢复会话时透传的模型路由（`/new` 与 `/session` 切换共用） */
  readonly #agentOptions: Record<string, unknown> | undefined;
  readonly #sessionQuery: (() => unknown) | undefined;
  readonly #sessions: (() => unknown) | undefined;
  readonly #sessionTitle: (() => unknown) | undefined;
  /** 上下文窗口缓存（`/stats` 与状态行 ctx 段的分母） */
  readonly #windowCache: ContextWindowCache;
  /** 会话本地开关快照（400ms 合并落盘；切换会话 / dispose 前 flush） */
  readonly #sessionState: SessionStateSaver;
  /** 状态行数据源（时间 / cwd / git 摘要；与旧代同口径） */
  readonly #statusQueries: StatusQueries = createProcessStatusQueries();
  /** git 摘要单飞（上一拍未回不叠发） */
  #gitBusy = false;
  /** 本会话别名缓存（值变化才落状态） */
  #aliasCache: string | undefined;
  /** 别名读取单飞 */
  #aliasBusy = false;
  /** 宽度实测在途（同一时刻只发一批） */
  #widthProbeBusy = false;
  /** 宽度符号列表（下次启动的预探测先验；`profileDir` 为空时只在内存里） */
  widthSymbols: number[];
  /** 运行指示闪烁定时器（250ms；`#start` 起、`#stop` 停） */
  #virtTimer: ReturnType<typeof setInterval> | undefined;
  /** 声音提醒（任务结束一声 / 需交互催促；`notify.enabled` 控制） */
  readonly #bell: Bell;
  /** 运行期 stderr 桥（启动时装、收尾时还原） */
  #stderrBridge: StderrBridge | undefined;
  /** 列表面板保鲜定时停止函数（开新面板 / 收尾时停） */
  #panelKeepalive: (() => void) | undefined;
  /** 当前列表面板的命令与过滤词（面板内 `r` 手动重拉用；面板关闭即清空） */
  #panelQuery:
    | { command: ListPanelCommand; query: string; kind: CommandPanelKind }
    | undefined;
  /** 列表面板保鲜间隔（ms；0 = 关闭） */
  readonly #panelRefreshMs: number;
  /** `session.autoCleanEmpty`：启动与优雅退出时清理空会话 */
  readonly #autoCleanEmpty: boolean;
  /** profile 目录（宽度符号列表落盘位置；空串 = 不落盘） */
  readonly #profileDir: string;
  readonly #cFlow: (() => unknown) | undefined;
  readonly #cMemory: (() => unknown) | undefined;
  readonly #cGuide: (() => unknown) | undefined;
  readonly #cConstrain: (() => unknown) | undefined;
  readonly #cSync: (() => unknown) | undefined;
  readonly #boundary: (() => unknown) | undefined;
  /** 面板族新增数据面（jobs / skills / tools / web 搜索） */
  readonly #jobs: (() => unknown) | undefined;
  readonly #skills: (() => unknown) | undefined;
  readonly #tools: (() => unknown) | undefined;
  readonly #web: (() => unknown) | undefined;
  /** 宿主缓存命中监控（状态行 cache 段着色；缺面不着色） */
  readonly #cacheHitMonitor: (() => unknown) | undefined;
  /** 宿主 Agent Teams 服务（标题栏 team 符号；缺面保持灰） */
  readonly #agentTeams: (() => unknown) | undefined;
  /** `cPush` 服务（标题栏定时符号；缺面保持灰） */
  readonly #cPush: (() => unknown) | undefined;
  readonly #questionBridge: QuestionBridge;
  readonly #warnOnce: (key: string, message: string) => void;
  #state: AppState;
  #sections: SectionsState;
  /** 在途的 slash 行派发（收尾时取消） */
  readonly #inflight: Set<AbortController> = new Set();
  #lastInterruptAt = Number.NEGATIVE_INFINITY;
  #unsubscribe: (() => void)[] = [];
  /** 正在按快照回填（此时不反过来触发落盘） */
  #restoring = false;
  /** 上下文窗口解析在途（同一时刻只发一次） */
  #windowInflight = false;
  /** 已提示过「宿主无 steer」降级（每次运行只提示一次） */
  #steerFallbackNoticed = false;
  /** 启动即恢复（`-c` / `--resume`）：`#start` 后补一次历史重放 */
  readonly #resumedAtLaunch: boolean;
  /** `$` 模式执行面（复查 → 本地子进程 → 上屏 → 落文件） */
  readonly #shell: LocalShell;

  constructor(deps: AppDependencies) {
    this.#renderer = deps.renderer;
    this.#now = deps.now ?? ((): number => Date.now());
    this.#exit = deps.exit ?? ((code: number): void => void process.exit(code));
    this.#agent = deps.agent;
    this.#cCommand = deps.cCommand;
    this.#commands = deps.commands;
    this.#fileReferences = deps.fileReferences;
    this.#llm = deps.llm;
    this.#agentDefaultModel = deps.agentDefaultModel;
    this.#approvalService = deps.approval;
    this.#permissionPresets = deps.permissionPresets;
    this.#agents = deps.agents;
    this.#agentOptions = deps.agentOptions;
    this.#sessionQuery = deps.sessionQuery;
    this.#sessions = deps.sessions;
    this.#sessionTitle = deps.sessionTitle;
    this.#windowCache = createContextWindowCache(() => this.#llm?.());
    this.#sessionState = createSessionStateSaver({
      io: deps.sessionState ?? {
        read: (id) => readSessionUiState(id),
        write: (id, snapshot) => {
          writeSessionUiState(id, snapshot);
        },
      },
      ...(deps.sessionStateSaveMs === undefined
        ? {}
        : { delayMs: deps.sessionStateSaveMs }),
    });
    this.#cFlow = deps.cFlow;
    this.#cMemory = deps.cMemory;
    this.#cGuide = deps.cGuide;
    this.#cConstrain = deps.cConstrain;
    this.#cSync = deps.cSync;
    this.#boundary = deps.boundary;
    this.#jobs = deps.jobs;
    this.#skills = deps.skills;
    this.#tools = deps.tools;
    this.#web = deps.web;
    this.#cacheHitMonitor = deps.cacheHitMonitor;
    this.#agentTeams = deps.agentTeams;
    this.#cPush = deps.cPush;
    const warn =
      deps.warn ??
      ((message: string): void => {
        process.stderr.write(`[tui] warn: ${message}\n`);
      });
    this.#warnOnce = createWarner(warn);
    this.#panelRefreshMs = deps.panelRefreshMs ?? 2000;
    this.#autoCleanEmpty = deps.autoCleanEmpty === true;
    this.#profileDir = deps.profileDir ?? "";
    // 宽度符号列表：上次会话实测过的「呈现不确定」字符（本次仍要重新实测，只借列表定顺序）
    this.widthSymbols =
      this.#profileDir === "" || process.env["TUI_WIDTH_PROBE"] === "0"
        ? []
        : readWidthSymbols(this.#profileDir);
    let state =
      deps.initialState ??
      initialState(deps.themeId ?? DEFAULT_THEME, {
        ...(deps.notifyEnabled === undefined
          ? {}
          : { notifyEnabled: deps.notifyEnabled }),
        // tui.config.json 的 layout 段（与旧代同口径灌进状态：状态列宽分母 / 回合区高与排列 /
        // 底部两行高；缺字段一律走布局层默认公式）
        ...(deps.layout?.footerHeight === undefined
          ? {}
          : { footerHeight: deps.layout.footerHeight }),
        ...(deps.layout?.activityHeightDivisor === undefined
          ? {}
          : { activityDivisor: deps.layout.activityHeightDivisor }),
        ...(deps.layout?.activityTopRow === undefined
          ? {}
          : { activityTopRow: deps.layout.activityTopRow }),
        ...(deps.layout?.activityPlacement === undefined
          ? {}
          : { activityPlacement: deps.layout.activityPlacement }),
        ...(deps.layout?.statusColumnDivisor === undefined
          ? {}
          : { statusDivisor: deps.layout.statusColumnDivisor }),
      });
    const sessionId = deps.sessionId;
    if (sessionId !== undefined && sessionId !== "") {
      state = reduceState(state, {
        type: "session-identify",
        id: sessionId,
        title: "",
      });
    }
    this.#sections = createSections();
    state = reduceState(state, {
      type: "pipeline-state",
      pipeline: this.#sections,
    });
    this.#state = state;

    this.#submitter = createSubmitter(deps.agent);
    this.#normalizer = new HostEventNormalizer({
      activeSessionId: () => this.#state.activeSessionId,
    });
    const history = createApprovalHistoryCache();
    const boundary = deps.boundary;
    if (boundary !== undefined) {
      const off = registerApprovalObserver(boundary(), history);
      this.#unsubscribe.push(off);
    }
    this.#approval = createApprovalBridge({
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { timeoutMs: deps.approvalTimeoutMs }),
      history,
      now: this.#now,
      emit: (event) => this.applyEvent(event),
    });
    this.#questionBridge = createQuestionBridge({
      emit: (event) => this.applyEvent(event),
    });
    this.#bell = createBell({
      ring: () => this.#renderer.bell?.(),
      enabled: deps.notifyEnabled === true,
      ...(deps.notifyIdleThresholdMs === undefined
        ? {}
        : { idleThresholdMs: deps.notifyIdleThresholdMs }),
    });
    this.#bridge = createEventBridge({
      dispatch: (action) => this.dispatch(action),
      applyDelivery: (delivery) => this.#applyDelivery(delivery),
      now: this.#now,
      claimQueued: (target) => this.#claimQueued(target),
      onTurnEnd: () => this.#bell.turnEnded(),
      onInteraction: () => this.#bell.beginInteractive(),
      // 子代理活动：立即刷新状态列 Agents 块（事件面不可靠时轮询兜底）
      onSubagentActivity: () => this.#columnProbe.tick(),
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { approvalTimeoutMs: deps.approvalTimeoutMs }),
    });
    this.#frameLoop = createFrameLoop({
      renderer: deps.renderer,
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      ...(deps.frameIntervalMs === undefined
        ? {}
        : { frameIntervalMs: deps.frameIntervalMs }),
      now: this.#now,
    });
    this.#planProbe = createPlanStageProbe({
      read: deps.cFlow,
      sessionId: () => this.#state.activeSessionId,
      current: () => this.#state.planStage ?? null,
      apply: (stage) => this.dispatch({ type: "plan-stage", stage }),
    });
    this.#columnProbe = createStatusColumnProbe({
      readCFlow: deps.cFlow,
      readJobs: deps.jobs,
      readSubagents: deps.subagents,
      readAliases: deps.cSync,
      sessionId: () => this.#state.activeSessionId,
      currentExtras: () => this.#state.statusExtras,
      currentJobs: () => this.#state.jobs,
      currentAgents: (sessionId) =>
        this.#state.agentsBySession[sessionId] ?? [],
      applyExtras: (extras) => this.dispatch({ type: "status-extras", extras }),
      applyJobs: (jobs) => {
        const sessionId = this.#state.activeSessionId;
        if (sessionId === null) return;
        this.dispatch({ type: "jobs-changed", sessionId, jobs });
      },
      applyAgents: (sessionId, agents) =>
        this.dispatch({ type: "agents-changed", sessionId, agents }),
      // 标题栏 flow-track 符号：cFlow.status().mode 是否 pipeline8（八段固定模式）
      applyFlowTrack: (enabled) => {
        if (this.#state.flowTrackEnabled === enabled) return;
        this.dispatch({ type: "flow-track", enabled });
      },
    });
    this.#mention = createMentionScheduler({
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      read: () => this.#fileReferences?.(),
      agent: () => this.#agent,
      ...(deps.mentionDebounceMs === undefined
        ? {}
        : { debounceMs: deps.mentionDebounceMs }),
    });
    this.#ticker = createStatusTicker({
      tick: (now) => {
        this.dispatch({ type: "status", status: { time: formatClock(now) } });
        // cwd 与 git 摘要：与旧代同口径每拍刷新（git 单飞，未回不叠发）
        void this.#refreshStatusSources();
        // 会话别名（cSync.aliasList，值变化才落状态；缺面静默跳过）
        void this.#refreshSessionAlias();
        // 缓存命中判定（cacheHitMonitor，值变化才落状态；缺面不着色）
        this.#refreshCacheJudge();
        // Agent Teams 生效开关（标题栏 team 符号；缺面保持灰）
        this.#refreshTeamEnabled();
        // c-push 定时状态（标题栏定时符号：已设置定时绿；缺面保持灰）
        this.#refreshPushScheduled();
        // 标题栏 plan 段位：与时间槽位同节拍惰读（异步回执到达才重绘）
        this.#planProbe.tick();
        // 状态列九块：同一 1 秒节拍刷新（单飞、值变化才落状态）
        this.#columnProbe.tick();
        // 排版期登记的宽度不确定字符：补一批终端实测
        void this.#probePendingWidths();
      },
      ...(deps.tickerIntervalMs === undefined
        ? {}
        : { intervalMs: deps.tickerIntervalMs }),
      now: this.#now,
    });
    this.#lifecycle = createLifecycle({
      renderer: deps.renderer,
      onStart: () => this.#start(),
      onStop: () => this.#stop(),
    });
    this.#resumedAtLaunch = deps.resumedAtLaunch === true;
    // `$` 模式：执行器（测试可换替身）与落文件出口（缺省写会话目录内的 shell.log）
    const writeShellLog = deps.shellLog ?? appendShellRecord;
    this.#shell = createLocalShell({
      sessionId: () => this.#state.activeSessionId,
      cwd: () => this.#state.systemStatus.cwd,
      guard: () => deps.guard?.(),
      warn: (key, message) => this.#warnOnce(`shell:${key}`, message),
      now: this.#now,
      deliver: (lines) => this.#deliverShellLines(lines),
      notice: (text, tone) => this.#notice(text, tone),
      writeLog: (sessionId, record) => writeShellLog(sessionId, record),
      ...(deps.shellRunner === undefined ? {} : { runner: deps.shellRunner }),
    });
  }

  /** 当前显示状态（测试与调试只读）。 */
  get state(): AppState {
    return this.#state;
  }

  /** 当前节缓存（内容真源；测试只读）。 */
  get sections(): SectionsState {
    return this.#sections;
  }

  start(): void {
    this.#lifecycle.start();
  }

  /** 幂等收尾：`exit: false` = 只恢复终端（宿主卸载 / 插件重载） */
  dispose(options?: { exit?: boolean }): void {
    this.#lifecycle.dispose(options);
  }

  /** 立即出帧（首帧 / 测试）。 */
  paintNow(): void {
    this.#frameLoop.paintNow();
  }

  /** 全帧重绘（Ctrl+L）。 */
  refresh(): void {
    this.#frameLoop.refresh();
  }

  /** 状态写入的唯一漏斗：reducer + 会话快照调度 + `@` 提及调度 + 标脏。 */
  dispatch(action: StateAction): void {
    const prev = this.#state;
    this.#state = reduceState(this.#state, action);
    const next = this.#state;
    if (prev.activeSessionId !== next.activeSessionId) {
      // 会话切换（resume / /new / 启动识别）：先落上一会话的本地开关，再按新会话快照回填
      this.#sessionState.flush();
      this.#restoreSessionState();
      this.restoreSessionTitle();
      // 宿主日志末态回填（model / 模式 / 策略 / todo / goal）：切换后立即重读，
      // 否则新会话要等第一条事件才更正标题栏与状态列
      this.#resetSessionDisplayFacts();
      this.#restoreSessionModel();
    } else if (!this.#restoring && localSwitchesChanged(prev, next)) {
      this.#sessionState.schedule(next.activeSessionId, next);
    }
    // `@` 提及候选来自宿主（异步）：token 变化才排一次去抖查询
    this.#mention.sync(prev);
    this.#frameLoop.paint();
  }

  /**
   * 按当前会话的快照回填 TUI 本地开关（主题 / 状态列显隐 / 下半区显隐 / 符号统一）。
   * 无快照（新会话、文件缺失、损坏）时不动状态，保持启动配置与缺省值。
   */
  #restoreSessionState(): void {
    const sessionId = this.#state.activeSessionId;
    if (sessionId === null) return;
    const restore = restoreOfSnapshot(this.#sessionState.read(sessionId));
    this.#restoring = true;
    try {
      if (restore.statusColumn !== undefined) {
        this.dispatch({ type: "status-column", visible: restore.statusColumn });
      }
      if (restore.lowerPanes !== undefined) {
        this.dispatch({ type: "lower-panes", visible: restore.lowerPanes });
      }
      if (restore.symbolUnify !== undefined) {
        this.dispatch({ type: "symbol-unify", on: restore.symbolUnify });
      }
      if (restore.themeId !== undefined) {
        this.dispatch({ type: "set-theme", themeId: restore.themeId });
        this.#renderer.setTheme(restore.themeId);
      }
    } finally {
      this.#restoring = false;
    }
  }

  /**
   * 归一化事件入口（宿主 `session/event` 展开后逐条进）。
   * `usage` 到达时顺手解析上下文窗口（分母迟到不影响本轮显示：先显绝对量，读到再补）。
   */
  applyEvent(event: DshEvent): void {
    if (event.type === "model-selection") {
      const merged = this.#mergeModelSelection(event);
      this.#bridge.onEvent(merged);
      this.#applyModelDisplay(merged);
      return;
    }
    this.#bridge.onEvent(event);
    if (event.type === "usage") this.#resolveUsageWindow();
  }

  /**
   * 模型选择合并：宿主 `model/selection` 未带 `reasoningEffort` 时沿用本会话已选等级。
   *
   * 用途是「`/model` 切换后的回显不被冲掉」：面板提交时先落了带 effort 的选择，宿主随后
   * 落的日志事件若省略 effort（= 跟随宿主默认），直接覆盖会把状态行的等级后缀洗掉。
   * 只在 provider/model 同一目标时沿用；换了模型就该按新事件（跟随默认）显示。
   */
  #mergeModelSelection(
    event: Extract<DshEvent, { type: "model-selection" }>,
  ): Extract<DshEvent, { type: "model-selection" }> {
    if (event.reasoningEffort !== undefined) return event;
    const existing = this.#state.modelBySession[event.sessionId];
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
  #applyModelDisplay(
    event: Extract<DshEvent, { type: "model-selection" }>,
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
    this.dispatch({ type: "status", status: { model: label } });
    void readModelReasoning(this.#llm?.(), provider, model).then(
      (reasoning) => {
        if (this.#lifecycle.disposed) return;
        // 迟到的回执不覆盖更新后的模型段（期间用户又切了模型）
        if (this.#state.systemStatus.model !== label) return;
        this.dispatch({
          type: "status",
          status: {
            modelThinking: thinkingSuffix(reasoning, selection.reasoningEffort),
          },
        });
      },
    );
  }

  /**
   * 会话切换时清掉**不属于新会话**的显示事实（模型段与思考后缀是全局字段，
   * 其余 goal/todo/模式/策略/预设都按 sessionId 隔离，无需清）。
   * 清理后由 `#restoreSessionModel` 按新会话日志末态回填。
   */
  #resetSessionDisplayFacts(): void {
    this.dispatch({
      type: "status",
      status: { model: "—", modelThinking: undefined },
    });
  }

  /**
   * 启动时会话状态回填（旧代 `restoreSessionState` 同口径）：**一次日志读取**折叠出
   * model / 模式（plan / sandbox / permission）/ goal / todo / 审批策略的末条值。
   * 读不到日志 → 模型回落宿主 `Agent.model.current()`，其余保持配置默认值。
   */
  #restoreSessionModel(): void {
    const sessionId = this.#state.activeSessionId;
    const sessionQuery = asSessionQuery(this.#sessionQuery?.());
    if (sessionId === null || sessionQuery === undefined) {
      this.#applySessionModel();
      return;
    }
    void readSessionBootState(sessionQuery, sessionId).then(
      (boot) => {
        if (this.#lifecycle.disposed) return;
        if (this.#state.activeSessionId !== sessionId) return;
        if (boot === undefined) {
          this.#applySessionModel();
          return;
        }
        if (boot.model !== undefined) {
          this.applyEvent({
            type: "model-selection",
            sessionId,
            ...boot.model,
          });
        } else {
          this.#applySessionModel();
        }
        // 模式：plan / sandbox / permission 三类各自末条值
        for (const [kind, value] of [
          ["plan", boot.modes?.plan],
          ["sandbox", boot.modes?.sandbox],
          ["permission", boot.modes?.permission],
        ] as const) {
          if (value === undefined) continue;
          this.applyEvent({ type: "mode", sessionId, kind, value });
        }
        if (boot.policy !== undefined) {
          this.applyEvent({
            type: "approval-policy",
            sessionId,
            policy: boot.policy,
          });
        }
        if (boot.todos !== undefined) {
          this.applyEvent({
            type: "todo-write",
            sessionId,
            todos: [...boot.todos] as never,
          });
        }
        if (boot.goal !== undefined) {
          this.#restoreGoal(boot.goal);
        }
      },
      () => this.#applySessionModel(),
    );
  }

  /** 启动回填 goal 快照（`replace` 走常规 goal-change；`clear` 走 clear 变体）。 */
  #restoreGoal(goal: {
    operation: "replace" | "clear";
    raw: Record<string, unknown>;
  }): void {
    if (goal.operation === "clear") return;
    const snapshot = goal.raw["goal"] ?? goal.raw["snapshot"];
    if (snapshot === null || typeof snapshot !== "object") return;
    const sessionId = this.#state.activeSessionId;
    if (sessionId === null) return;
    this.applyEvent({
      type: "goal-change",
      sessionId,
      operation: "replace",
      goal: snapshot as Record<string, unknown>,
    } as never);
  }

  /**
   * 启动时会话模型的显示初值（兜底）：宿主 `Agent.model.current()`（恢复的会话已有记录）。
   * 只补空白占位（`—`），已有取值（日志回读或模型事件先到）不覆盖。
   */
  #applySessionModel(): void {
    if (this.#state.systemStatus.model !== "—") return;
    const selection = readAgentSelection(this.#agent);
    if (selection === undefined) return;
    this.#applyModelDisplay({
      type: "model-selection",
      sessionId: this.#state.activeSessionId ?? "",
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
  #replayResumedSession(): void {
    void replayResumedSession({
      sessionId: () => this.#state.activeSessionId,
      title: () => this.#state.sessionTitle,
      readMessages: (id) => this.#readHistoryMessages(id),
      dispatch: (action) => this.dispatch(action),
      replay: (rows) => this.#replayRows(rows),
      notice: (text, tone) => this.#notice(text, tone),
      isCurrent: (id) =>
        !this.#lifecycle.disposed && this.#state.activeSessionId === id,
    });
  }

  /** `$` 模式上屏：状态缓冲（`shell-lines`，旧路径与 /copy 用）与节缓存（kind="shell" 行）双写。 */
  #deliverShellLines(lines: readonly ShellOutputLine[]): void {
    if (lines.length === 0) return;
    this.dispatch({
      type: "shell-lines",
      lines: lines.map((line) => ({
        text: line.text,
        ...(line.tone === undefined ? {} : { tone: line.tone }),
      })),
    });
    for (const line of lines) {
      this.#applyDelivery({ kind: "shell", text: line.text });
    }
  }

  /**
   * 启动 / 切换恢复时补读会话标题（宿主 `sessionQuery.readTitle` 折叠 `session/title` 日志）。
   *
   * 标题栏真源仍是 `session/title` 事件：读到的值经同一事件链路回填，不另立状态字段；
   * 读不到（无标题事件 / 服务缺失 / 会话已切走）就不动，保持占位。
   */
  restoreSessionTitle(): void {
    const sessionId = this.#state.activeSessionId;
    const sessionQuery = asSessionQuery(this.#sessionQuery?.());
    if (sessionId === null || sessionQuery === undefined) return;
    void readHistoryTitle(sessionQuery, sessionId).then((title) => {
      if (title === undefined) return;
      if (this.#state.activeSessionId !== sessionId) return;
      this.applyEvent({ type: "session-title", sessionId, title });
    });
  }

  /** 上下文窗口解析（`llm.resolveModelInfo`，按 provider/model 缓存；失败静默保持只显绝对量）。 */
  #resolveUsageWindow(): void {
    const usage = this.#state.usage;
    if (usage === undefined || usage.contextWindow !== undefined) return;
    const selection = readAgentSelection(this.#agent);
    if (selection === undefined) return;
    const known = this.#windowCache.known(selection.provider, selection.model);
    if (known !== undefined) {
      this.dispatch({ type: "usage-window", window: known });
      return;
    }
    if (this.#windowInflight) return;
    this.#windowInflight = true;
    void this.#windowCache
      .resolve(selection.provider, selection.model)
      .then((window) => {
        this.#windowInflight = false;
        if (window === undefined || this.#lifecycle.disposed) return;
        const current = this.#state.usage;
        if (current === undefined || current.contextWindow !== undefined)
          return;
        this.dispatch({ type: "usage-window", window });
      });
  }

  /** 宿主 `session/event`（`(session, event)` 两参）。 */
  onSessionEvent(session: unknown, event: unknown): void {
    for (const normalized of this.#normalizer.onSessionEvent(session, event)) {
      this.applyEvent(normalized);
    }
  }

  /** 宿主 `agent/assistant-stream`（流式增量）。 */
  onAssistantFrame(payload: unknown): void {
    for (const normalized of this.#normalizer.onAssistantFrame(payload)) {
      this.applyEvent(normalized);
    }
  }

  /** 宿主 `agent/status`。 */
  onAgentStatus(payload: unknown): void {
    const event = this.#normalizer.onAgentStatus(payload);
    if (event !== undefined) this.applyEvent(event);
  }

  /**
   * 宿主 `goal/activation-changed`（总线事件，进程本地）：状态列 Goal 块的自动续轮开关 ⟳。
   * 不按活跃会话过滤——宿主边可来自非活跃会话，按 sessionId 隔离存；无当前 goal 时清记录。
   */
  onGoalActivation(payload: unknown): void {
    const event = goalActivationEvent(payload, this.#state.activeSessionId);
    if (event !== undefined) this.applyEvent(event);
  }

  /**
   * 提交当前输入（按输入模式分流，旧代口径）。
   *
   * - slash 行（`/` 开头，slash 模式的输入区不含前导 `/`，提交时补上）走命令面：
   *   本地目录 → 宿主命令表 → 未知命令提示（**绝不发给模型**）；
   * - `!` 打断：忙时先 `agent.cancel`，随后按直发送出（打断即放弃当前回合）；
   * - `<` followup：运行中走宿主 `followup`（next-turn 队列）并登记排队块，空闲直发；
   * - `>` steer（默认）：运行中走宿主 `steer`（next-step，排队块右缘竖线黄），
   *   宿主无 steer 时降级 followup 并提示一次；空闲直发（开一轮并回显用户块）。
   */
  submit(): SubmitChannel {
    const mode = this.#state.inputMode;
    const raw = this.#state.inputText;
    const text =
      mode === "slash" && raw.trim() !== "" && !raw.startsWith("/")
        ? "/" + raw
        : raw;
    const line = text.trim();
    if (line === "") {
      // `!` 模式空输入 = 只打断（忙时；空闲无可打断的回合 → no-op）
      if (mode === "interrupt") {
        if (this.#busy()) this.#submitter.cancel();
      }
      // `$` 空输入 = 无动作，但一次性模式仍回落默认（不把 shell 模式留在输入区）
      this.#resetInputMode();
      return "none";
    }
    this.dispatch({ type: "input-history", action: "push" });
    this.dispatch({ type: "input", text: "", cursor: 0 });
    // `$` 本地 shell：本地子进程执行，不经模型、不进模型上下文（命令与输出落会话目录文件）
    if (mode === "shell") {
      void this.#shell.run(text);
      this.#resetInputMode();
      return "none";
    }
    if (isSlashLine(line)) {
      void dispatchSlashLine(line, {
        runLocal: (candidate) =>
          runLocalCommand(candidate, this.#localCommandHost()),
        runHost: (candidate) => this.#runHostCommand(candidate),
        setInputStatus: (status) =>
          this.dispatch({ type: "input-status", status }),
        notice: (message, tone) => this.#notice(message, tone),
      });
      this.#resetInputMode();
      return "none";
    }
    // 忙判定必须在本地开回合之前取：开回合会把 inputStatus 置 running
    const busy = this.#busy();
    // `!` 打断：先打断当前回合再直发（打断后无回合可插队，故不带 next-step）
    if (mode === "interrupt") {
      if (busy) this.#submitter.cancel();
      const channel = this.#submitDirect(text);
      this.#resetInputMode();
      return channel;
    }
    // `<` followup：等下一回合（运行中进排队块并走 next-turn；空闲直发）
    if (mode === "followup") {
      const channel = busy
        ? this.#submitQueued(text, "next-turn", "followup")
        : this.#submitDirect(text);
      this.#resetInputMode();
      return channel;
    }
    // `>` steer（默认）：运行中投递到最近 step 边界；空闲直发
    const channel = busy
      ? this.#submitQueued(text, "next-step", "steer")
      : this.#submitDirect(text);
    this.#resetInputMode();
    return channel;
  }

  /** 直发一条用户消息：本地开一轮并回显用户块，再走宿主 `followup`。 */
  #submitDirect(text: string): SubmitChannel {
    this.#bridge.onUserSubmit(text);
    const channel = this.#submitter.submit(text, "next-turn");
    if (channel === "none") {
      this.dispatch({
        type: "notice",
        text: "消息未发出：宿主 agent 不可用",
        tone: "warn",
      });
    }
    return channel;
  }

  /**
   * 运行中投递：走宿主队列（next-step = steer / next-turn = followup）并登记排队块。
   * 实际通道与请求的目标可能不同（宿主无 steer → followup），排队块类型按**实际通道**记，
   * 这样竖线着色与两条认领路径（turn/start、step/start）都跟宿主真实队列一致。
   */
  #submitQueued(
    text: string,
    target: "next-turn" | "next-step",
    kind: "followup" | "steer",
  ): SubmitChannel {
    const channel = this.#submitter.submit(text, target);
    if (channel === "none") {
      this.dispatch({
        type: "notice",
        text: "消息未发出：宿主 agent 不可用",
        tone: "warn",
      });
      return channel;
    }
    const queuedKind = channel === "steer" ? "steer" : "followup";
    if (kind === "steer" && queuedKind === "followup")
      this.#noticeSteerFallback();
    this.dispatch({ type: "queued-push", text, kind: queuedKind });
    return channel;
  }

  /** 提交后回落到默认 `>`（steer）模式：`<` / `!` / `$` / `/` 都是一次性模式。 */
  #resetInputMode(): void {
    if (this.#state.inputMode !== "steer") {
      this.dispatch({ type: "input-mode", mode: "steer" });
    }
  }

  /** 宿主无 steer 的降级提示（每次运行只提示一次，避免每条消息都刷屏）。 */
  #noticeSteerFallback(): void {
    if (this.#steerFallbackNoticed) return;
    this.#steerFallbackNoticed = true;
    this.dispatch({
      type: "notice",
      text: "宿主不支持 steer，已按 followup 投递",
      tone: "warn",
    });
  }

  /** agent 是否在跑（排队判据）：状态权威 + 本地刚提交的过渡态 + 压缩中算活跃。 */
  #busy(): boolean {
    return (
      this.#state.agentStatus !== "idle" ||
      this.#state.inputStatus === "running" ||
      isCompacting(this.#state)
    );
  }

  /**
   * 排队认领（事件桥在回合开始 / step 开始时回调）：先派发状态 action，再交回被摘走的文本，
   * 由桥交付成用户块（宿主不回显用户消息，本地回显是唯一上屏路径）。
   */
  #claimQueued(target: "next-turn" | "next-step"): QueuedClaim {
    const queued = this.#state.queued;
    if (target === "next-step") {
      // 宿主一次摘走整批 next-step：这批在界面上合成一个用户块（原文换行连接）
      const texts = queued
        .filter((item) => item.kind === "steer")
        .map((item) => item.text);
      if (texts.length > 0) {
        this.dispatch({ type: "queued-claim-steer" });
      }
      return { target, texts };
    }
    const item = queued.find((entry) => entry.kind === "followup");
    if (item === undefined) return { target, texts: [] };
    this.dispatch({ type: "queued-claim" });
    return { target, texts: [item.text] };
  }

  /** 按键入口（renderer 与测试共用）。 */
  handleKey(key: KeyEvent): void {
    // 任意按键即停「需交互催促」响铃（同一交互内不再重启；旧代口径）
    this.#bell.stopInteractive();
    handleKey(key, {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      submit: () => void this.submit(),
      refresh: () => this.refresh(),
      scrollDialogue: (delta) => this.#frameLoop.scrollDialogue(delta),
      scrollActivity: (delta) => this.#frameLoop.scrollActivity(delta),
      pageDialogue: (dir) => this.#frameLoop.pageDialogue(dir),
      pageActivity: (dir) => this.#frameLoop.pageActivity(dir),
      halfPageDialogue: (dir) => this.#frameLoop.scrollDialogueHalfPage(dir),
      scrollActivityHome: () => this.#frameLoop.scrollActivityHome(),
      answerApproval: (allow) => this.#answerApproval(allow),
      closeApproval: () => this.#closeApproval(),
      requestExit: () => this.#requestExit(),
      // Ctrl+D：空闲且输入区为空 → 退出确认面板（判据见 adapter/exit-guards.ts）
      exitOnCtrlD: () => {
        if (
          !canExitOnCtrlD({
            inputText: this.#state.inputText,
            busy: this.#busy(),
          })
        ) {
          this.#notice("Ctrl+D 只在输入区为空且空闲时可退出", "info");
          return;
        }
        this.#requestExitConfirm();
      },
      // Ctrl+J：光标处插入换行（Enter 仍是发送）
      insertNewline: () => {
        const text = this.#state.inputText;
        const at = Math.max(0, Math.min(this.#state.inputCursor, text.length));
        this.dispatch({
          type: "input",
          text: text.slice(0, at) + "\n" + text.slice(at),
          cursor: at + 1,
        });
      },
      // Ctrl+P / Ctrl+N：输入历史回溯
      inputHistory: (dir) =>
        this.dispatch({
          type: "input-history",
          action: dir === "prev" ? "prev" : "next",
        }),
      // 无面板焦点时 ↑/↓：输入区按行上下移光标（尽量落在同一显示列）
      moveInputLine: (dir) => {
        const text = this.#state.inputText;
        this.dispatch({
          type: "input",
          text,
          cursor: inputLineMove(text, this.#state.inputCursor, dir),
        });
      },
      // 无面板焦点时 PgUp / PgDn：光标跳到本行行首 / 行尾
      inputLineEdge: (edge) => {
        const text = this.#state.inputText;
        this.dispatch({
          type: "input",
          text,
          cursor: inputLineBounds(text, this.#state.inputCursor)[edge],
        });
      },
      // 面板有焦点时 Home / End：翻到最旧 / 最新（口径由帧报表给出，不用夹逼近似）
      scrollToOldest: () => this.#frameLoop.scrollDialogueToOldest(),
      scrollToBottom: () => this.dispatch({ type: "scroll-to-bottom" }),
      acceptCompletion: () => this.#acceptCompletion(),
      moveCompletion: (delta) => this.#moveCompletion(delta),
      closeCompletion: () => {
        if (this.#state.completion !== null) {
          this.dispatch({ type: "completion-close" });
        }
      },
      // 面板态按键整键分派给各 runtime 模块（不落入输入区）
      handleQuestionKey: (key) =>
        handleQuestionKey(key, this.#questionPanelHost()),
      handlePickerKey: (key) => handlePickerKey(key, this.#modelPanelHost()),
      handleStatusPanelKey: (key) =>
        handleStatusPanelKey(key, this.#statusPanelHost()),
      handleListPanelKey: (key) =>
        handleListPanelKey(key, this.#listPanelHost()),
      handleHistoryPanelKey: (key) =>
        handleHistoryPanelKey(key, this.#historyPanelHost()),
      // Ctrl+S 状态列两态 + 聚焦时滚状态列（收起后几何归渲染层，这里只落状态字段）
      focusPanel: (panel) => this.dispatch({ type: "focus-panel", panel }),
      scrollStatus: (delta) =>
        this.dispatch({ type: "status-column-scroll", delta }),
      pageStatus: (dir) => this.#pageStatus(dir),
    });
    // 按键后立即出帧：同 tick 的微任务合并仍然生效，视觉上无延迟
    this.#frameLoop.paint();
    // 排版若遇到「呈现不确定」字符，补一批宽度实测（异步，不阻塞按键）
    void this.#probePendingWidths();
  }

  /**
   * 状态行 cwd / git 摘要刷新（旧代 `StatusTicker` 同口径：每拍一次合并查询，git 单飞）。
   *
   * 读取失败按占位 `—`（旧代 `gitStatus` 内部已兜底），不抛错、不提示。
   */
  async #refreshStatusSources(): Promise<void> {
    if (this.#gitBusy) return;
    this.#gitBusy = true;
    try {
      const git = await Promise.resolve(this.#statusQueries.git());
      this.dispatch({
        type: "status",
        status: { git: String(git), cwd: this.#statusQueries.cwd() },
      });
    } finally {
      this.#gitBusy = false;
    }
  }

  /**
   * 会话别名刷新（旧代 TUI#48 同口径）：读 `cSync.aliasList()` 找本会话条目，
   * 值变化才落状态；服务未挂载 / 无别名 / 读取异常一律静默跳过（状态行增强项）。
   */
  async #refreshSessionAlias(): Promise<void> {
    if (this.#aliasBusy) return;
    const sessionId = this.#state.activeSessionId ?? "";
    if (sessionId === "") return;
    const sync = this.#cSync?.() as
      { aliasList?: () => Promise<unknown> | unknown } | undefined;
    if (sync === undefined || typeof sync.aliasList !== "function") return;
    this.#aliasBusy = true;
    try {
      const list = await Promise.resolve(sync.aliasList());
      if (!Array.isArray(list)) return;
      const alias = (
        list as readonly { sessionId?: unknown; alias?: unknown }[]
      ).find(
        (entry) =>
          entry.sessionId === sessionId && typeof entry.alias === "string",
      )?.alias as string | undefined;
      if (alias === this.#aliasCache) return;
      this.#aliasCache = alias;
      this.dispatch({
        type: "status",
        status: alias === undefined ? {} : { alias },
      });
    } catch {
      // 增强项：读取异常静默跳过
    } finally {
      this.#aliasBusy = false;
    }
  }

  /**
   * Agent Teams 生效开关刷新（随状态行节拍，旧代 `maybeRefreshTeam` 同口径）：
   * 懒读 `agentTeams.isEnabled(agent)`，值变化才落状态；服务未挂载 / 抛错 → 不动状态
   * （`teamEnabled` 保持 undefined，标题栏 team 符号按关灰）。只读展示，不提供切换。
   */
  #refreshTeamEnabled(): void {
    const service = this.#agentTeams?.() as
      { isEnabled?: (agent?: unknown) => unknown } | undefined;
    if (typeof service?.isEnabled !== "function") return;
    let enabled: boolean | undefined;
    try {
      const value = service.isEnabled(this.#agent);
      enabled = typeof value === "boolean" ? value : undefined;
    } catch {
      return;
    }
    if (enabled === undefined) return;
    if (this.#state.teamEnabled === enabled) return;
    this.dispatch({ type: "team-enabled", enabled });
  }

  /**
   * c-push 定时状态刷新（随状态行节拍）：`cPush.status().scheduled` 为真 → 标题栏定时符号
   * 亮绿；未设置定时 / 服务未挂载 → 灰。只读展示，不提供切换。
   */
  #refreshPushScheduled(): void {
    const service = this.#cPush?.() as { status?: () => unknown } | undefined;
    if (typeof service?.status !== "function") return;
    let scheduled: boolean | undefined;
    try {
      const raw = service.status();
      const flag =
        raw !== null && typeof raw === "object"
          ? (raw as { scheduled?: unknown }).scheduled
          : undefined;
      scheduled = typeof flag === "boolean" ? flag : undefined;
    } catch {
      return;
    }
    if (scheduled === undefined) return;
    if (this.#state.daemonEnabled === scheduled) return;
    this.dispatch({ type: "daemon", enabled: scheduled });
  }

  /** 缓存命中判定刷新（随状态行节拍）：值变化才落状态，缺面 / 形状不符不动状态 */
  #refreshCacheJudge(): void {
    const sessionId = this.#state.activeSessionId ?? "";
    const next = readCacheJudge(
      asCacheHitMonitor(this.#cacheHitMonitor?.()),
      sessionId,
    );
    if (next === undefined) return;
    if (
      JSON.stringify(this.#state.cacheJudge ?? null) === JSON.stringify(next)
    ) {
      return;
    }
    this.dispatch({ type: "cache-judge", judge: next });
  }

  /**
   * 宽度实测：取走排版期间登记的「呈现不确定」字符，交给终端量宽并写覆盖表。
   * 实测值变化即整帧重绘；`TUI_WIDTH_PROBE=0` 时不登记（`setWidthProbeEnabled(false)`）。
   */
  async #probePendingWidths(): Promise<void> {
    if (this.#widthProbeBusy) return;
    const chars = takePendingWidthProbes();
    if (chars.length === 0) return;
    const probe = this.#renderer.probeSymbolWidths;
    if (probe === undefined) return;
    this.#widthProbeBusy = true;
    try {
      const rejects: ProbeReject[] = [];
      const voids: ProbeVoid[] = [];
      const widths = await probe.call(
        this.#renderer,
        chars,
        500,
        rejects,
        voids,
      );
      // 诊断落盘（`TUI_WIDTH_DUMP=<文件>`；未设开关时零开销）
      dumpWidthProbe(widths, rejects, voids);
      if (setWidthOverrides(widths)) {
        // 实测有变化：新测到的码点并入符号列表并落盘（列表 = 下次启动的先验）
        this.#rememberWidthSymbols(widths.keys());
        this.refresh();
      }
    } catch {
      // 终端未回 CPR / 探测失败：保留静态表宽度，不再重试本次字符
    } finally {
      this.#widthProbeBusy = false;
    }
  }

  /** 实测到的字符并入符号列表并落盘（列表只是下次启动的先验；`TUI_WIDTH_PROBE=0` 不写） */
  #rememberWidthSymbols(chars: Iterable<string>): void {
    if (process.env["TUI_WIDTH_PROBE"] === "0") return;
    const merged = mergeWidthSymbols(this.widthSymbols, chars);
    if (merged.length === this.widthSymbols.length) return;
    this.widthSymbols = merged;
    if (this.#profileDir === "") return;
    writeWidthSymbols(this.#profileDir, merged);
  }

  /** 审批面板文案（调试与测试只读；面板数据来自 `approval/request` 事件） */
  approvalPrompt(): string | undefined {
    return this.#state.approval?.prompt;
  }

  /** 宿主 `approval/request` waterfall 应答者（插件入口注册用）。 */
  approvalAnswerer(
    request: unknown,
    next: () => Promise<ApprovalOutcome>,
  ): Promise<ApprovalOutcome> {
    return this.#approval.answerer(request, next);
  }

  /** 宿主 `user-questions/request` waterfall 应答者（插件入口注册用）。 */
  questionAnswerer(
    request: unknown,
    next: () => Promise<QuestionAnswer>,
  ): Promise<QuestionAnswer> {
    return this.#questionBridge.answerer(request, next);
  }

  #applyDelivery(delivery: BlockDelivery): void {
    this.#sections = applyDelivery(this.#sections, delivery);
    this.#state = reduceState(this.#state, {
      type: "pipeline-state",
      pipeline: this.#sections,
    });
  }

  /** 一条提示：状态层（输入区上方）+ 会话区 notice 双写（与旧代 shortNotice 同口径）。 */
  #notice(text: string, tone?: NoticeTone): void {
    // 统一时间与来源前缀（旧代口径）：多行 / 已带前缀 / 空白行原样保留
    const line = formatNoticeLine(text, this.#now());
    this.dispatch({
      type: "notice",
      text: line,
      ...(tone === undefined ? {} : { tone }),
    });
    this.#applyDelivery({
      kind: "notice",
      text: line,
      ...(tone === undefined ? {} : { tone }),
    });
  }

  /** 多行提示（/help 双列表格）：悬挂缩进随交付进节模型，紧凑模式豁免。 */
  #noticeLines(lines: readonly NoticeLine[], tone?: NoticeTone): void {
    if (lines.length === 0) return;
    this.dispatch({
      type: "notice",
      text: lines.map((line) => line.text).join("\n"),
      lines: [...lines],
      ...(tone === undefined ? {} : { tone }),
    });
    const hanging = lines.find((line) => line.hanging !== undefined)?.hanging;
    this.#applyDelivery({
      kind: "notice",
      text: lines.map((line) => line.text).join("\n"),
      ...(tone === undefined ? {} : { tone }),
      ...(hanging === undefined ? {} : { hanging }),
      noCompact: true,
    });
  }

  /** 本地界面命令的副作用出口（`runtime/local-commands.ts` 用）。 */
  #localCommandHost(): LocalCommandHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      noticeLines: (lines, tone) => this.#noticeLines(lines, tone),
      setTheme: (id) => this.#applyTheme(id),
      clearTranscript: () => this.#clearTranscript(),
      openModelPicker: (phase) => {
        void openModelPicker(this.#modelPanelHost(), phase);
      },
      openPolicyPanel: () => {
        const sessionId = this.#state.activeSessionId;
        const current =
          sessionId === null
            ? undefined
            : this.#state.policyBySession[sessionId];
        this.dispatch({
          type: "status-panel-open",
          panel: policyStatusPanel(current),
        });
      },
      openPermissionPanel: () => this.#openPermissionPanel(),
      setApprovalPolicy: (policy) => {
        void this.#applyPolicy(policy);
      },
      forwardHostCommand: (line) => this.#forwardHostCommand(line),
      openHistoryPanel: (options) => {
        if (options?.clean === true)
          void openHistoryClean(this.#historyPanelHost());
        else void openHistoryPanel(this.#historyPanelHost());
      },
      createNewSession: () => {
        void startNewSession(this.#historyPanelHost());
      },
      continueLatestSession: () => {
        void continueRecentSession(this.#historyPanelHost());
      },
      renameSession: (title) => {
        void this.#renameSession(title);
      },
      openListPanel: (command: ListPanelCommand, query: string) => {
        this.#stopPanelKeepalive();
        openListPanel(command, query, this.#listPanelHost());
        // 保鲜定时只在面板真的开着时起（同 kind 无过滤词的二次调用是「关闭」）
        const panel = this.#state.commandPanel;
        if (panel === null || panel.kind !== LIST_PANEL_KIND[command]) {
          this.#panelQuery = undefined;
          return;
        }
        // 记下当前命令与过滤词：面板内 `r` 手动重拉走同一份
        this.#panelQuery = { command, query, kind: panel.kind };
        if (this.#panelRefreshMs > 0) {
          this.#panelKeepalive = startPanelKeepalive(
            command,
            query,
            this.#listPanelHost(),
            { intervalMs: this.#panelRefreshMs },
          );
        }
      },
      quit: () => {
        this.dispose({ exit: true });
        this.#exit(0);
      },
      copyLastReply: () => this.#copyLastReply(),
      sendInitPrompt: () => this.#sendInitPrompt(),
      reprobeCharWidth: () => this.#reprobeCharWidth(),
      selectModelSpec: (spec) => this.#selectModelSpec(spec),
      requestExitConfirm: () => this.#requestExitConfirm(),
      requestRestart: () => this.#quitRestart(),
    };
  }

  /**
   * 宿主命令表派发（slash 未命中本地目录时）。
   *
   * 服务未挂载 / 形状不符 → 同步回 `undefined`（调用方 fail-close）；每次派发一个 AbortController，
   * 收尾时统一 abort（在途命令不再落界面）。
   */
  #runHostCommand(
    line: string,
  ): Promise<HostCommandResult | undefined> | undefined {
    const read = this.#commands;
    if (read === undefined) return undefined;
    const service = read();
    if (asHostCommands(service) === undefined) {
      this.#warnOnce(
        "commands-unavailable",
        "宿主命令表 commands 不可用：slash 行只走本地目录，其余按未知命令提示",
      );
      return undefined;
    }
    const controller = new AbortController();
    this.#inflight.add(controller);
    return executeHostCommand({
      service,
      agent: this.#agent,
      line,
      signal: controller.signal,
    }).finally(() => {
      this.#inflight.delete(controller);
    });
  }

  /** 问答面板宿主出口：描述窗滚动上界与整页行数按当前几何算（面板高 = 回合区高）。 */
  #questionPanelHost(): QuestionPanelHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      answer: (id, answer) => {
        // 退出确认面板是合成面板（不在宿主应答链里），答案直接驱动退出动作
        if (id === EXIT_CONFIRM_PANEL_ID) {
          this.#answerExitConfirm(answer);
          return;
        }
        this.#questionBridge.answer(id, answer);
      },
      cancel: (id) => {
        // 合成面板的取消 = 留在 TUI
        if (id === EXIT_CONFIRM_PANEL_ID) return;
        this.#questionBridge.cancel(id);
      },
      descScrollMax: () => {
        const panel = this.#state.question;
        if (panel === null) return 0;
        const geom = frameGeometry(this.#state, this.#renderer.getSize());
        return maxDescScrollFor(panel, geom.activityH, geom.activityTextW);
      },
      pageRows: (focus) => {
        const geom = frameGeometry(this.#state, this.#renderer.getSize());
        // 描述窗上限 = 面板体 2/3（与 QuestionPrompt 的行数分配同口径）
        return focus === "desc"
          ? Math.max(1, Math.floor((geom.activityH * 2) / 3))
          : Math.max(1, geom.activityH);
      },
    };
  }

  /** 模型选择面板宿主出口（目录/元数据取宿主 `llm`；切换走 `Agent.model.select`）。 */
  #modelPanelHost(): ModelPanelHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      readCatalog: () =>
        readModelCatalog({
          llm: this.#llm?.(),
          defaultModel: this.#agentDefaultModel?.(),
          agent: this.#agent,
        }),
      readReasoning: (provider, model) =>
        readModelReasoning(this.#llm?.(), provider, model),
      selectModel: (selection) => selectAgentModel(this.#agent, selection),
      sessionId: () => this.#state.activeSessionId ?? "",
      notice: (text, tone) => this.#notice(text, tone),
      warnOnce: this.#warnOnce,
    };
  }

  /** 状态选项面板宿主出口（policy 写审批策略 / permission 转发宿主命令）。 */
  #statusPanelHost(): StatusPanelHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      setApprovalPolicy: (policy) =>
        writeApprovalPolicy(this.#approvalService?.(), this.#agent, policy),
      forwardHostCommand: (line) => this.#forwardHostCommand(line),
      notice: (text, tone) => this.#notice(text, tone),
    };
  }

  /** 面板（占回合区）的整页行数：可视行数减标题行，至少 1 行。 */
  #panelPageRows(): number {
    const geom = frameGeometry(this.#state, this.#renderer.getSize());
    return Math.max(1, geom.activityH - 1);
  }

  /** 状态列聚焦时的整页滚动（一页 = 状态列可视高；`dir` 1 = 上一页 → 偏移为负）。 */
  #pageStatus(dir: 1 | -1): void {
    const geom = frameGeometry(this.#state, this.#renderer.getSize());
    const rows = Math.max(1, geom.contentTopH);
    this.dispatch({ type: "status-column-scroll", delta: -dir * rows });
  }

  /** 共享列表面板宿主出口：数据面全在 `adapter/host-lists.ts`（服务缺失 → 抛错 / 前置 warn）。 */
  #listPanelHost(): ListPanelHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      pageRows: () => this.#panelPageRows(),
      available: (command) => this.#listServiceAvailable(command),
      load: (command, query) => this.#loadPanelRows(command, query),
      refresh: () => {
        const current = this.#panelQuery;
        if (current === undefined) return;
        const { command, query, kind } = current;
        void this.#loadPanelRows(command, query).then(
          (rows) => {
            if (this.#state.commandPanel?.kind !== kind) return;
            this.dispatch({ type: "command-panel-data", kind, rows });
          },
          () => undefined,
        );
      },
      currentCommand: () => this.#panelQuery?.command,
      enter: (command, row) => this.#enterListRow(command, row),
    };
  }

  /** 面板 Enter 主操作：/jobs 取消任务，/skills /tools 取详情，其余展示 payload（旧代三动作） */
  #enterListRow(
    command: ListPanelCommand,
    row: { title: string; payload?: string | undefined },
  ): void {
    // 先关面板：提示被面板遮住就看不到（旧代同序）
    this.dispatch({ type: "command-panel-close" });
    if (command === "jobs") {
      const id = row.payload ?? row.title;
      void killJob(
        asJobs(this.#jobs?.()),
        id,
        this.#state.activeSessionId ?? undefined,
      ).then(
        () => this.#notice(`已请求取消任务：${row.title}`, "info"),
        (error: unknown) =>
          this.#notice(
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
          ? readSkillDetail(asSkills(this.#skills?.()), name)
          : Promise.resolve(readToolDetail(asTools(this.#tools?.()), name));
      void detail.then(
        (text) => {
          this.#notice(text ?? `${name}（无详情）`, "info");
        },
        () => this.#notice(`${name}（详情读取失败）`, "warn"),
      );
      return;
    }
    this.#notice(row.payload ?? row.title, "info");
  }

  /** 列表命令的数据源是否已挂载（同步判断；缺面时命令只 warn，不开空面板）。 */
  #listServiceAvailable(command: ListPanelCommand): boolean {
    switch (command) {
      case "task":
        return asCFlow(this.#cFlow?.()) !== undefined;
      case "guard":
        return (
          asCBoundary(this.#boundary?.()) !== undefined ||
          asCConstrain(this.#cConstrain?.()) !== undefined ||
          asCGuide(this.#cGuide?.()) !== undefined
        );
      case "agents":
        return (
          asSessionsList(this.#sessions?.()) !== undefined ||
          asCSync(this.#cSync?.()) !== undefined
        );
      case "memory":
        return asCMemory(this.#cMemory?.()) !== undefined;
      case "files":
        return asListFileReferences(this.#fileReferences?.()) !== undefined;
      case "jobs":
        return asJobs(this.#jobs?.()) !== undefined;
      case "skills":
        return asSkills(this.#skills?.()) !== undefined;
      case "tools":
        return asTools(this.#tools?.()) !== undefined;
      case "search":
        return asWeb(this.#web?.()) !== undefined;
    }
  }

  /** 拉一个列表命令的行（服务面惰读 + 归一；异常由调用方关面板并提示）。 */
  async #loadPanelRows(
    command: ListPanelCommand,
    query: string,
  ): Promise<CommandPanelRow[]> {
    switch (command) {
      case "task": {
        const flow = asCFlow(this.#cFlow?.());
        if (flow?.status === undefined) throw new Error("cFlow 服务不可用");
        let status: unknown;
        try {
          status = await Promise.resolve(
            flow.status({
              ...(this.#state.activeSessionId === null
                ? {}
                : { sessionId: this.#state.activeSessionId }),
            }),
          );
        } catch (error) {
          // cFlow 对「本会话还没起过任务树」抛错：这是空态而不是服务故障
          const message = String(
            error instanceof Error ? error.message : error,
          );
          if (message.includes("还没有任务树")) return [];
          throw error;
        }
        return normalizeFlowRows(status);
      }
      case "guard": {
        const boundary = asCBoundary(this.#boundary?.());
        const constrain = asCConstrain(this.#cConstrain?.());
        const guide = asCGuide(this.#cGuide?.());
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
        const sessions = asSessionsList(this.#sessions?.());
        const sync = asCSync(this.#cSync?.());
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
        const memory = asCMemory(this.#cMemory?.());
        if (memory?.read === undefined) throw new Error("cMemory 服务不可用");
        const entries = await Promise.resolve(
          memory.read(
            MEMORY_LEVELS,
            undefined,
            this.#state.activeSessionId ?? undefined,
          ),
        );
        return normalizeMemoryRows(entries);
      }
      case "files": {
        const files = asListFileReferences(this.#fileReferences?.());
        if (files?.list === undefined) {
          throw new Error("宿主 fileReferences 服务不可用");
        }
        // 查询词即命令参数（空串 = 列全部候选）；过期请求由 AbortSignal 取消
        const controller = new AbortController();
        this.#inflight.add(controller);
        try {
          const raw = await Promise.resolve(
            files.list(this.#agent, query, controller.signal),
          );
          return normalizeFileRows(raw);
        } finally {
          this.#inflight.delete(controller);
        }
      }
      case "jobs":
        return readJobRows(
          asJobs(this.#jobs?.()),
          this.#state.activeSessionId ?? undefined,
        );
      case "skills":
        return readSkillRows(asSkills(this.#skills?.()), query);
      case "tools":
        return readToolRows(asTools(this.#tools?.()), query);
      case "search":
        return readSearchRows(asWeb(this.#web?.()), query);
    }
  }

  /** 历史会话面板宿主出口（列表 / 内容 / 切换 / 新建 / 删除都在 adapter 层实现）。 */
  #historyPanelHost(): HistoryPanelHost {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      replay: (rows) => this.#replayRows(rows),
      pageRows: () => this.#panelPageRows(),
      listRecords: () => this.#readHistoryRecords(),
      readMessages: (id) => this.#readHistoryMessages(id),
      readTitle: (id) =>
        readHistoryTitle(asSessionQuery(this.#sessionQuery?.()), id),
      resumeTo: (id) => this.#resumeHostSession(id),
      newSession: () => this.#createHostSession(),
      deleteSession: async (id) =>
        deleteHistorySession({
          sessionId: id,
          ...(this.#state.activeSessionId === null
            ? {}
            : { activeSessionId: this.#state.activeSessionId }),
          ...(asSessionStore(this.#sessions?.()) === undefined
            ? {}
            : { sessionStore: asSessionStore(this.#sessions?.()) }),
        }),
    };
  }

  /** 会话列表读取（服务未挂载 → undefined，面板不空开）。 */
  #readHistoryRecords(): Promise<SessionInfo[]> | undefined {
    const sessionQuery = asSessionQuery(this.#sessionQuery?.());
    if (sessionQuery === undefined) return undefined;
    return readHistoryRecords({
      sessionQuery,
      readMessages: (id) => this.#readHistoryMessages(id),
      ...(this.#state.activeSessionId === null
        ? {}
        : { activeSessionId: this.#state.activeSessionId }),
    });
  }

  /** 一个会话的归一化消息（标题兜底、切换后重放与历史浏览共用）。 */
  #readHistoryMessages(id: string): Promise<HistoryMessage[]> {
    const sessionQuery = asSessionQuery(this.#sessionQuery?.());
    if (sessionQuery === undefined) {
      return Promise.reject(new Error("宿主未挂载 sessionQuery"));
    }
    const sessionStore = asSessionStore(this.#sessions?.());
    return readHistoryMessages({
      sessionQuery,
      sessionId: id,
      ...(sessionStore === undefined ? {} : { sessionStore }),
    });
  }

  /** 历史行重放：把历史行写成节缓存（内容真源）。
   *  一律标 `history`：路由层据该标记把正文与工具批归会话区（不标会被当成实时回合内容）。 */
  #replayRows(rows: readonly HistoryRow[]): void {
    const pipeline = sectionsFromBuffer(rows, { history: true });
    this.#sections = pipeline;
    this.dispatch({ type: "pipeline-state", pipeline });
  }

  /** 采纳一个新 agent 句柄（切换 / 新建共用）：换提交通道、丢旧会话的事件作用域。 */
  #adoptHandle(handle: AgentSessionHandle): string | undefined {
    this.#handle = handle;
    this.#agent = handle.agent;
    this.#submitter = createSubmitter(handle.agent);
    this.#normalizer.setActiveSession();
    return asAgentLike(handle.agent)?.session.id;
  }

  /** 切到持久化会话：先释放旧句柄（旧会话不再活跃），再 `agents.resume`。 */
  async #resumeHostSession(id: string): Promise<void> {
    const agents = asAgentsFace(this.#agents?.());
    if (agents === undefined) throw new Error("agents 服务不可用");
    await disposeHandle(this.#handle);
    this.#handle = undefined;
    const handle = await resumeAgentSession({
      agents,
      sessionId: id,
      ...(this.#agentOptions === undefined
        ? {}
        : { agentOptions: this.#agentOptions }),
    });
    this.#adoptHandle(handle);
  }

  /** 新建会话：先释放旧句柄，再 `agents.create`（旧会话已持久化，可经 /session 切回）。 */
  async #createHostSession(): Promise<{ id: string }> {
    const agents = asAgentsFace(this.#agents?.());
    if (agents === undefined) throw new Error("agents 服务不可用");
    await disposeHandle(this.#handle);
    this.#handle = undefined;
    const sessionId = newSessionId(this.#now());
    const handle = await createAgentSession({
      agents,
      sessionId,
      cwd: process.cwd(),
      ...(this.#agentOptions === undefined
        ? {}
        : { agentOptions: this.#agentOptions }),
    });
    const adopted = this.#adoptHandle(handle);
    return { id: adopted ?? sessionId };
  }

  /** `/copy`：最后一条模型回复经 OSC52 写入系统剪贴板（ANSI 已剥离） */
  #copyLastReply(): void {
    const text = (
      joinedLastTextBySource(this.#sections, "assistant") ?? ""
    ).trim();
    if (text === "") {
      this.#notice("没有可复制的模型回复", "warn");
      return;
    }
    process.stdout.write(buildOsc52(text));
    this.#notice("已复制最后一条回复到剪贴板", "success");
  }

  /** `/init`：当前目录已有 AGENTS.md → 提示跳过；否则把初始化指令作为一轮消息发出 */
  #sendInitPrompt(): void {
    if (existsSync(join(process.cwd(), "AGENTS.md"))) {
      this.#notice("当前目录已有 AGENTS.md，跳过初始化指令", "info");
      return;
    }
    // 先回落 steer 模式：调用点在 slash 派发中，模式仍是 slash 会被当成未知命令
    this.dispatch({ type: "input-mode", mode: "steer" });
    this.dispatch({
      type: "input",
      text: INIT_PROMPT,
      cursor: INIT_PROMPT.length,
    });
    void this.submit();
  }

  /** `/detect-char-width`：清尝试次数后重测已知覆盖码点的宽度，命中即整帧重绘 */
  #reprobeCharWidth(): void {
    resetWidthProbeTries();
    const chars = widthOverrideCodePoints().map((cp) =>
      String.fromCodePoint(cp),
    );
    if (chars.length === 0) {
      this.#notice("暂无可重测的符号（排版尚未遇到宽度不确定字符）", "info");
      return;
    }
    const probe = this.#renderer.probeSymbolWidths;
    if (probe === undefined) {
      this.#notice("当前渲染器不支持宽度实测（无 CPR 探针）", "warn");
      return;
    }
    void probe.call(this.#renderer, chars).then(
      (widths) => {
        const changed = setWidthOverrides(widths);
        this.#notice(
          `已重测 ${widths.size} 个符号宽度${changed ? "（已生效）" : "（无变化）"}`,
          widths.size === 0 ? "warn" : "success",
        );
        if (changed) this.refresh();
      },
      () => this.#notice("宽度重测失败：终端未回 CPR 应答", "warn"),
    );
  }

  /** 带参直切模型（`/model`、`/provider`、`/effort`）：目录 → 解析 → `Agent.model.select` */
  #selectModelSpec(spec: string): void {
    void readModelCatalog({
      llm: this.#llm?.(),
      defaultModel: this.#agentDefaultModel?.(),
      agent: this.#agent,
    }).then(
      (catalog) => {
        const result = resolveModelSpec(catalog, spec);
        if ("error" in result) {
          this.#notice(result.error, "warn");
          return;
        }
        if (result.same) {
          this.#notice("已在目标模型上", "info");
          return;
        }
        try {
          selectAgentModel(this.#agent, result.selection);
          this.#notice(
            `已切换模型：${modelLabel(result.selection)}`,
            "success",
          );
        } catch (error) {
          this.#notice(
            error instanceof Error ? error.message : String(error),
            "warn",
          );
        }
      },
      () => this.#notice("模型目录不可用，无法直切", "warn"),
    );
  }

  /** 停列表面板保鲜定时（开新面板 / 收尾时；幂等）。 */
  #stopPanelKeepalive(): void {
    this.#panelKeepalive?.();
    this.#panelKeepalive = undefined;
  }

  /**
   * `/rename <标题>`：写宿主 `sessionTitle.rename(live Session, title)`。
   * 成功后续由宿主 `session/title` 事件刷新标题栏与面板标题，**不手工改 state**；
   * 服务缺失 / 标题非法 / 会话非 live 都落一条 warn 提示（不静默）。
   */
  async #renameSession(title: string): Promise<void> {
    try {
      renameSessionTitle({
        sessionTitle: this.#sessionTitle?.(),
        agent: this.#agent,
        title,
      });
      this.#notice(`已重命名为「${title}」`, "success");
    } catch (error) {
      this.#notice(
        `重命名失败：${error instanceof Error ? error.message : String(error)}`,
        "warn",
      );
    }
  }

  /** `/permission` 无参：读宿主预设目录后开面板；目录不可用只告警不开空面板。 */
  #openPermissionPanel(): void {
    const session = (this.#agent as { session?: unknown } | undefined)?.session;
    const catalog = readPermissionCatalog(this.#permissionPresets?.(), session);
    if (catalog === undefined) {
      this.#warnOnce(
        "permission-presets-unavailable",
        "/permission：宿主 permissionPresets 不可用（预设目录读不到）",
      );
      this.#notice("权限预设服务不可用", "warn");
      return;
    }
    this.dispatch({
      type: "status-panel-open",
      panel: permissionStatusPanel(catalog),
    });
  }

  /** `/policy <ask|never>` 直写：成功/失败都落一条提示（状态行取值由事件回读）。 */
  async #applyPolicy(policy: "ask" | "never"): Promise<void> {
    try {
      await writeApprovalPolicy(this.#approvalService?.(), this.#agent, policy);
      this.#notice(
        policy === "ask"
          ? "审批策略：ask（每次工具调用询问）"
          : "审批策略：never（工具调用自动放行）",
        "success",
      );
    } catch (error) {
      this.#notice(
        `审批策略服务不可用：${String(error instanceof Error ? error.message : error)}`,
        "warn",
      );
    }
  }

  /**
   * 转发一条宿主命令（`/permission <名>` 的写路径）：宿主回执直接进会话区 notice。
   * 命令表不可用 / 未解析 / 抛错都落提示（不静默）。
   */
  #forwardHostCommand(line: string): void {
    const inflight = this.#runHostCommand(line);
    if (inflight === undefined) {
      this.#notice(`宿主命令表不可用：${line} 未执行`, "warn");
      return;
    }
    void inflight
      .then((result) => {
        if (result === undefined) {
          this.#notice(`未知命令：${line}（宿主侧未解析）`, "error");
          return;
        }
        const text = result.text ?? "";
        if (result.kind === "error") {
          if (text !== "") this.#notice(text, "error");
          return;
        }
        if (text !== "") this.#notice(text, "info");
      })
      .catch((error: unknown) => {
        this.#notice(`命令执行失败：${String(error)}`, "error");
      });
  }

  /** 切主题：状态落库 → 渲染器换调色板（其内部使 delta 帧缓存失效）→ 强制全帧重绘。 */
  #applyTheme(id: ThemeId): void {
    this.dispatch({ type: "set-theme", themeId: id });
    this.#renderer.setTheme(id);
    this.refresh();
  }

  /**
   * 清空会话区：缓冲与节缓存同源清空。
   * 只换节缓存不同步 `state.pipeline` 会让下一次交付把旧内容原样带回来，故两处一起清。
   */
  #clearTranscript(): void {
    this.dispatch({ type: "clear-buffer" });
    const pipeline = createSections();
    this.#sections = pipeline;
    this.dispatch({ type: "pipeline-state", pipeline });
  }

  /** 接受补全候选（Tab）：命令名整串替换 / `@` 提及就地替换。 */
  #acceptCompletion(): void {
    acceptCompletion(this.#state, this.#renderer.getSize(), {
      dispatch: (action) => this.dispatch(action),
    });
  }

  /** 候选焦点移动（↑/↓）：夹在回合区可视候选数内。 */
  #moveCompletion(delta: number): void {
    moveCompletionFocus(this.#state, this.#renderer.getSize(), delta, {
      dispatch: (action) => this.dispatch(action),
    });
  }

  #start(): void {
    // 主题：配置解析结果可能不是渲染器初值（dark），首帧前同步一次
    this.#renderer.setTheme(this.#state.themeId);
    // 宽度按需实测总开关：TUI_WIDTH_PROBE=0 → 只用静态表（对照排查「静态表基线」）
    if (process.env["TUI_WIDTH_PROBE"] === "0") setWidthProbeEnabled(false);
    this.#renderer.onKey((key: KeyEvent) => this.handleKey(key));
    this.#renderer.onResize(() => this.#frameLoop.paint());
    const cwd = process.cwd();
    if (cwd !== "") {
      this.#state = reduceState(this.#state, {
        type: "status",
        status: { cwd: shortenHome(cwd) },
      });
    }
    // 命令面：宿主命令表只读——拉目录给补全与 /help 用；TUI 自用命令不登记（旧代口径）
    this.#syncCommandCatalog();
    // `@` 文件提及：宿主 fileReferences 服务挂载才开；未挂载则 `@` 按普通字符输入
    this.dispatch({
      type: "file-mention-available",
      available: asFileReferences(this.#fileReferences?.()) !== undefined,
    });
    // 启动恢复的会话：按快照回填本地开关（无快照则保持配置默认值），首帧前完成
    this.#restoreSessionState();
    this.restoreSessionTitle();
    // 状态行模型段初值（宿主会话日志末条 model/selection；读不到回落 Agent.model.current()）
    this.#restoreSessionModel();
    this.#ticker.start();
    this.#frameLoop.paintNow();
    // 启动即恢复（-c / --resume）：首帧后把既有消息与工具记录重放到会话区（异步，不阻塞启动）
    if (this.#resumedAtLaunch) this.#replayResumedSession();
    // 启动空会话清理（`session.autoCleanEmpty`；后台跑，不阻塞首帧）
    if (this.#autoCleanEmpty) void this.#cleanEmptySessions("startup");
    // 终端过小警告（旧代口径：宽 ≤ 16 或高 ≤ 9）
    if (smallTerminal(this.#renderer.getSize())) {
      this.#notice(SMALL_TERMINAL_NOTICE, "warn");
    }
    // 运行中闪烁时间驱动（250ms tick）：仅「运行中」或「有运行中子代理」时推进虚拟状态
    this.#virtTimer = setInterval(() => this.#virtTick(), VIRT_TICK_MS);
    this.#virtTimer.unref?.();
    // 首帧后补一批宽度实测：先按符号列表（上次会话的先验）排队，再补排版期登记的字符
    if (this.widthSymbols.length > 0) {
      requeueUnmeasuredProbes(this.widthSymbols);
    }
    void this.#probePendingWidths();
    // 运行期 stderr 桥：宿主/插件的裸写按行进回合区（旧代 stderr-bridge 同口径）
    this.#stderrBridge = installStderrBridge((line, tone) => {
      this.#notice(line, tone);
    });
  }

  /** 运行中闪烁一拍：相位或旋转相位变化才出帧（画面无变化不重绘） */
  #virtTick(): void {
    const state = this.#state;
    const sessionId = state.activeSessionId ?? "";
    const agentsRunning =
      state.agentsBySession[sessionId]?.some((a) => a.status === "running") ===
      true;
    if (state.inputStatus !== "running" && !agentsRunning) return;
    const beforeTokens = state.runVirt.tokens;
    const beforeSend = state.runVirt.sendPhase;
    this.dispatch({ type: "virt-tick", time: this.#now() });
    if (
      this.#state.runVirt.tokens !== beforeTokens ||
      this.#state.runVirt.sendPhase !== beforeSend
    ) {
      this.#frameLoop.paint();
    }
  }

  /**
   * 空会话清理（旧代同口径）：判据 `startupCleanableIds`（已持久化 + 非 live + 非当前 +
   * 无用户消息），删除用 `deleteSessionDir`（单段 id + realpath 包含性校验）。
   * 启动阶段结果走 notice；退出阶段先渲染提示再等清理完成。
   */
  async #cleanEmptySessions(phase: "startup" | "exit"): Promise<void> {
    const query = this.#sessionQuery?.() as
      { listSessions?: () => Promise<readonly unknown[]> } | undefined;
    if (query === undefined || typeof query.listSessions !== "function") return;
    let records: readonly SessionInfo[];
    try {
      records = (await query.listSessions()) as readonly SessionInfo[];
    } catch {
      return;
    }
    const live = new Set<string>();
    const sessions = this.#sessions?.() as
      { list?: () => readonly { sessionId?: string }[] } | undefined;
    for (const entry of sessions?.list?.() ?? []) {
      if (typeof entry.sessionId === "string") live.add(entry.sessionId);
    }
    const ids = startupCleanableIds(records).filter(
      (id: string) => id !== this.#state.activeSessionId && !live.has(id),
    );
    if (ids.length === 0) return;
    if (phase === "exit") {
      // 退出阶段：进度上屏（回合区 notice + 立即一帧），绝不裸写 stderr 到输入区
      this.#notice(`正在清理 ${ids.length} 个空会话…`, "info");
      this.#frameLoop.paint();
    }
    let removed = 0;
    for (const id of ids) {
      if (deleteSessionDir(id).ok) removed += 1;
    }
    if (removed === 0) return;
    if (phase === "exit") {
      this.#notice(`已清理 ${removed} 个空会话`, "success");
      this.#frameLoop.paint();
      return;
    }
    this.#notice(`已自动清理 ${removed} 个空会话`, "success");
  }

  #stop(): void {
    // 收尾前把本地开关落盘（会话目录已存在才写；写失败静默）
    this.#sessionState.dispose();
    // 还原 stderr（缓冲残行透传），否则后续裸写继续被吞进已销毁的回合区
    this.#stderrBridge?.restore();
    this.#stderrBridge = undefined;
    this.#stopPanelKeepalive();
    this.#ticker.stop();
    this.#planProbe.dispose();
    this.#columnProbe.dispose();
    this.#mention.dispose();
    for (const controller of this.#inflight) controller.abort();
    this.#inflight.clear();
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
    this.#frameLoop.dispose();
    if (this.#virtTimer !== undefined) {
      clearInterval(this.#virtTimer);
      this.#virtTimer = undefined;
    }
    this.#bell.dispose();
    this.#approval.dispose();
    // 未答的提问一律按取消拒绝：绝不让宿主 ask_user_question 一直等
    this.#questionBridge.dispose();
    this.#normalizer.setActiveSession();
    // 切换 / 新建后由本类持有的句柄一并释放（初始句柄归插件入口释放，不在 #handle 里）
    void disposeHandle(this.#handle);
    this.#handle = undefined;
  }

  /**
   * 宿主命令目录 → `state.registryCommands`（补全候选的宿主侧来源，`/help` 也用）。
   *
   * 取 `cCommand.completions()` 的顶层投影（`name` + `description`）：本代不再自己维护全量命令清单，
   * 各插件登记什么就补什么。服务缺失 / 形状不符时告警一次并留空（本地命令仍可补全）。
   */
  #syncCommandCatalog(): void {
    const service = this.#cCommand?.() as
      { completions?: (prefix?: string) => unknown } | undefined;
    if (service === undefined || typeof service.completions !== "function") {
      return;
    }
    let nodes: unknown;
    try {
      nodes = service.completions("");
    } catch (error) {
      this.#warnOnce(
        "catalog-failed",
        `命令目录读取失败（补全只留本地命令）：${String(error instanceof Error ? error.message : error)}`,
      );
      return;
    }
    if (!Array.isArray(nodes)) {
      this.#warnOnce(
        "catalog-shape",
        "cCommand.completions() 回执不是数组，忽略",
      );
      return;
    }
    const commands: CommandCandidate[] = [];
    for (const node of nodes) {
      if (node === null || typeof node !== "object") continue;
      const record = node as Record<string, unknown>;
      const name = record["name"];
      const description = record["description"];
      if (typeof name !== "string" || name === "") continue;
      commands.push({
        name,
        desc: typeof description === "string" ? description : "",
      });
    }
    this.dispatch({ type: "command-catalog", commands });
  }

  #answerApproval(allow: boolean): void {
    const id = this.#state.approval?.id;
    if (id === undefined) return;
    this.#approval.approve(id, allow);
    this.dispatch({ type: "approval", approval: null });
  }

  #closeApproval(): void {
    const id = this.#state.approval?.id;
    if (id === undefined) return;
    this.#approval.cancel(id);
    this.dispatch({ type: "approval", approval: null });
  }

  /** Ctrl+C 连按两次 → 退出确认面板（旧代口径）。 */
  #requestExit(): void {
    const now = this.#now();
    if (now - this.#lastInterruptAt > CTRL_C_DOUBLE_MS) {
      this.#lastInterruptAt = now;
      // 旧代口径：首按先清空输入区（有内容时），并计入双击窗口；再按才请求退出
      if (this.#state.inputText !== "") {
        this.dispatch({ type: "input", text: "", cursor: 0 });
      }
      this.dispatch({
        type: "notice",
        text: "再按一次 Ctrl+C 退出",
        tone: "warn",
      });
      return;
    }
    this.#requestExitConfirm();
  }

  /** 退出确认面板（合成问答面板）：取消 / 退出 / 清理并退出 / [重启]（旧代同序同文案） */
  #requestExitConfirm(): void {
    if (this.#state.question !== null) return;
    const options = [
      {
        label: EXIT_CONFIRM_CANCEL_LABEL,
        description: "留在 TUI（默认）",
      },
      {
        label: EXIT_CONFIRM_EXIT_LABEL,
        description: "关闭会话并退出",
      },
      {
        label: EXIT_CONFIRM_CLEAN_LABEL,
        description: "删除本会话的记录与历史后退出（不可恢复）",
      },
      ...(restartHandoffPath() === undefined
        ? []
        : [
            {
              label: EXIT_CONFIRM_RESTART_LABEL,
              description: "保留会话，由启动器重启 dsh",
            },
          ]),
    ];
    this.dispatch({
      type: "question-open",
      id: EXIT_CONFIRM_PANEL_ID,
      questions: [
        {
          id: EXIT_CONFIRM_PANEL_ID,
          question: "确认退出 dsh？",
          header: "退出",
          options,
        },
      ],
    });
  }

  /** 退出确认面板的答案 → 动作（取消 / 退出 / 清理并退出 / 重启） */
  #answerExitConfirm(answer: QuestionAnswer): void {
    const label = answer.answers[0]?.selected?.[0];
    if (label === EXIT_CONFIRM_EXIT_LABEL) {
      void this.#finishExit({ cleanCurrent: false });
      return;
    }
    if (label === EXIT_CONFIRM_CLEAN_LABEL) {
      void this.#finishExit({ cleanCurrent: true });
      return;
    }
    if (label === EXIT_CONFIRM_RESTART_LABEL) {
      this.#quitRestart();
      return;
    }
    // 取消 / 未选：留在 TUI
  }

  /**
   * 退出流程（旧代同口径）：先跑退出阶段空会话清理并**把进度渲染到回合区**（不是裸写
   * stderr），清理完成后再释放句柄与渲染器；`cleanCurrent` 时随后删本会话目录。
   */
  async #finishExit(options: { cleanCurrent: boolean }): Promise<void> {
    if (this.#lifecycle.disposed) return;
    if (this.#autoCleanEmpty) await this.#cleanEmptySessions("exit");
    if (this.#lifecycle.disposed) return;
    const sessionId = this.#state.activeSessionId ?? "";
    this.dispose({ exit: true });
    if (options.cleanCurrent && sessionId !== "") {
      const outcome = deleteSessionDir(sessionId);
      if (!outcome.ok) {
        process.stderr.write(`[tui] warn: 清理会话失败：${outcome.reason}\n`);
      }
    }
    this.#exit(0);
  }

  /** 「重启 dsh」：写交接文件（启动器据此恢复会话）→ 退出码 75 → 跳过清理 */
  #quitRestart(): void {
    const path = restartHandoffPath();
    const sessionId = this.#state.activeSessionId ?? "";
    if (path !== undefined) {
      const outcome = writeRestartHandoff(path, sessionId);
      if (!outcome.ok) {
        process.stderr.write(
          `[tui] warn: 重启交接文件写入失败：${outcome.reason}\n`,
        );
      }
    }
    this.dispose({ exit: true });
    this.#exit(75);
  }
}

/** 当前目录的展示值：家目录前缀缩成 `~`（状态行宽度有限）。 */
export function shortenHome(cwd: string, home = process.env["HOME"]): string {
  if (home === undefined || home === "" || !cwd.startsWith(home)) return cwd;
  return "~" + cwd.slice(home.length);
}

/** 帧几何只读快照（调试 / 测试；与布局层同源，不重复算术） */
export function frameMetricsOf(
  state: AppState,
  size: { cols: number; rows: number },
): {
  contentTopH: number;
  footerHeight: number;
  statusHeight: number;
} {
  const geom = frameGeometry(state, size);
  return {
    contentTopH: geom.contentTopH,
    footerHeight: geom.footerHeight,
    statusHeight: geom.statusHeight,
  };
}
