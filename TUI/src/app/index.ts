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

import {
  aliasPrefixOfAgent,
  asAliasReportFace,
  reportSessionAlias,
} from "./adapter/host-alias.ts";
import { canExitOnCtrlD, CTRL_C_DOUBLE_MS } from "./adapter/exit-guards.ts";
import { formatNoticeLine } from "./adapter/notice-format.ts";
import type {
  LocalNoticeRecorder,
  LocalNoticeSource,
} from "./adapter/local-notices.ts";
import { workSummary } from "./adapter/history-normalize.ts";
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
import { ToolCallCache } from "./adapter/approval-tool-calls.ts";
import { maxApprovalScroll } from "./components/ApprovalPrompt.ts";
import {
  applyJobDescriptions,
  asJobsFace,
  jobDescriptionOf,
  readJobs,
} from "./adapter/host-jobs.ts";
import { asFileReferences } from "./adapter/host-files.ts";
import { asCacheHitMonitor, readCacheJudge } from "./adapter/host-cache.ts";
import {
  createContextWindowCache,
  readAgentSelection,
  type ContextWindowCache,
} from "./adapter/host-model.ts";
import {
  readSessionUiState,
  writeSessionUiState,
} from "./adapter/session-ui-state.ts";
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
  disposeHandle,
  type AgentSessionHandle,
} from "./adapter/host-agents.ts";
import type {
  ApprovalOutcome,
  QuestionAnswer,
} from "./adapter/types/session-events.ts";
import type { CommandPanelKind, HistoryMessage } from "./adapter/types.ts";
import type { TuiLayoutConfig } from "./config.ts";
import {
  createCommandActions,
  type CommandActions,
  type CommandDeps,
} from "./controller/command-actions.ts";
import type { StartupModelApplyArgs } from "./runtime/startup-model.ts";
import {
  historyPanelHost,
  listPanelHost,
  localCommandHost,
  modelPanelHost,
  pageStatus,
  questionPanelHost,
  readHistoryMessagesOf,
  statusPanelHost,
  type PanelDeps,
} from "./controller/panels.ts";
import {
  answerApproval,
  answerExitConfirm,
  cleanEmptySessions,
  closeApproval,
  finishExit,
  quitRestart,
  requestExit,
  requestExitConfirm,
  syncCommandCatalog,
  virtTick,
  type LifecycleDeps,
} from "./controller/lifecycle.ts";
import {
  applyModelDisplay,
  mergeModelSelection,
  replayResumedSessionOf,
  resetSessionDisplayFacts,
  resolveUsageWindow,
  restoreSessionModel,
  restoreSessionState,
  restoreSessionTitle as restoreSessionTitleOf,
  type RestoreDeps,
} from "./controller/restore.ts";
import {
  adoptForkHostSession,
  createHostSession,
  resumeHostSession,
  type SessionSwitchDeps,
} from "./controller/session-switch.ts";
import { appendShellRecord } from "./adapter/shell-log.ts";
import { frameGeometry } from "./layout/geometry.ts";
import { lastHostTurn, sectionsFromBuffer } from "./layout/pipeline/replay.ts";
import {
  allSections,
  applyDelivery,
  createSections,
  lastTextOfSources,
} from "./layout/pipeline/sections.ts";
import {
  mergeWidthSymbols,
  readWidthSymbols,
  writeWidthSymbols,
} from "./layout/width-symbols.ts";
import { dumpWidthProbe } from "./adapter/width-dump.ts";
import type { ProbeReject, ProbeVoid } from "../renderer/index.ts";
import {
  requeueUnmeasuredProbes,
  setWidthOverrides,
  setWidthProbeEnabled,
  takePendingWidthProbes,
} from "./layout/markdown.ts";
import type { SectionsState } from "./layout/pipeline/sections.ts";
import type { BlockDelivery } from "./layout/pipeline/types.ts";
import {
  createMentionScheduler,
  type MentionScheduler,
} from "./runtime/completion.ts";
import { createWarner } from "./runtime/context.ts";
import {
  isSymbolNormalizerService,
  type SymbolNormalizerService,
} from "./symbol-normalizer.ts";
import {
  createEventBridge,
  type EventBridge,
  type QueuedClaim,
} from "./runtime/events.ts";
import { createFrameLoop, type FrameLoop } from "./runtime/frame.ts";
import {
  handleHistoryPanelKey,
  type HistoryPanelHost,
} from "./runtime/history-panel.ts";
import {
  handleListPanelKey,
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
  type DisposeOptions,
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
import {
  createProcessStatusQueries,
  type StatusQueries,
} from "./runtime/status-queries.ts";
import {
  createSessionStateSaver,
  type SessionStateIO,
  type SessionStateSaver,
} from "./runtime/session-state.ts";
import {
  createStatusColumnProbe,
  type StatusColumnProbe,
} from "./runtime/status-column.ts";
import { handlePickerKey, type ModelPanelHost } from "./runtime/model-panel.ts";
import {
  handleQuestionKey,
  type QuestionPanelHost,
} from "./runtime/question-panel.ts";
import {
  handleStatusPanelKey,
  type StatusPanelHost,
} from "./runtime/status-panel.ts";
import { dispatchSlashLine, isSlashLine } from "./runtime/slash.ts";
import {
  initialState,
  inputLineBounds,
  inputLineMove,
  isCompacting,
  reduceState,
} from "./state.ts";
import type { AppState, HistoryRow, NoticeLine, StateAction } from "./state.ts";

/** 运行指示闪烁的时间驱动节拍（ms；旧代 `VIRT_TICK_MS`） */
const VIRT_TICK_MS = 250;

/** 连按两次 Ctrl+C 的判定窗口（ms；常量迁到 `adapter/exit-guards.ts`，此处保留导出兼容） */
export const EXIT_CONFIRM_WINDOW_MS = CTRL_C_DOUBLE_MS;

/**
 * 落快照的四项本地开关是否变化（主题 / 状态列显隐 / 下半区显隐 / 符号统一）。
 * 这四项只在 TUI 侧存在；模型 / 模式 / 策略另由 `sessionFactsChanged` 判。
 */
function localSwitchesChanged(prev: AppState, next: AppState): boolean {
  return (
    prev.themeId !== next.themeId ||
    prev.statusColumnVisible !== next.statusColumnVisible ||
    prev.lowerPanesVisible !== next.lowerPanesVisible ||
    prev.symbolUnify !== next.symbolUnify
  );
}

/**
 * 落快照的当前会话事实是否变化（模型 / 模式 / 策略）。
 * 三项在宿主日志缺失时作兜底；旧代在 `model-selection` / `mode` / `approval-policy`
 * 事件时调度落盘（`wiring.ts:700-706`），新代统一按状态变化判定。
 */
function sessionFactsChanged(prev: AppState, next: AppState): boolean {
  const sid = next.activeSessionId;
  if (sid === null || sid === "") return false;
  return (
    prev.modelBySession[sid] !== next.modelBySession[sid] ||
    prev.modeBySession[sid] !== next.modeBySession[sid] ||
    prev.policyBySession[sid] !== next.policyBySession[sid]
  );
}

/** App 依赖：宿主侧只给「agent 句柄 + 服务惰读函数 + 渲染器」。 */
export interface AppDependencies {
  renderer: Renderer;
  /** 宿主 agent 句柄（结构面；缺失时提交返回 none 并提示） */
  agent?: unknown;
  /** 初始会话句柄（装配入口创建/恢复后交给 App 托管：首次切换与退出时统一释放） */
  initialHandle?: AgentSessionHandle | undefined;
  /** 会话/命令工作目录（缺省 `process.cwd()`；`/new`、`/init`、状态行首帧共用） */
  cwd?: string | undefined;
  /** 展示配置 `messageGutter`（0..20，缺省 4；由 main 归一化后传入） */
  messageGutter?: number | undefined;
  /** 退出空会话清理超时上限（ms，缺省 5000；测试注入更短值） */
  cleanTimeoutMs?: number | undefined;
  /** 会话 id（装配完成后不会再变，7a 单会话） */
  sessionId?: string | undefined;
  /** 本地提示与外部日志行的共享缓冲（main.ts 创建并传给 App 与 c_log；缺省不记录） */
  localNotices?: LocalNoticeRecorder | undefined;
  /** 活跃会话变化回调（herdr 面板状态上报等旁路观察者；切换 / 新建成功后触发） */
  onSessionChange?: ((sessionId: string | null) => void) | undefined;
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
  /** 宿主 settings 服务惰读（/settings 只读展示） */
  settings?: (() => unknown) | undefined;
  /** 宿主 config-editor 服务惰读（/config 条目配置编辑） */
  configEditor?: (() => unknown) | undefined;
  /** symbolNormalizer 服务惰读（TUI 自提供；/symbol-unify 归一与审查提示，缺失时原文透传） */
  symbolNormalizer?: (() => unknown) | undefined;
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
  /** `agents` 服务惰读（/session 切换、`/new` 新建与 `/fork` 子 Agent 创建的宿主入口） */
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
  /** `session.autoCleanEmpty`：启动、会话切换与优雅退出时清理空会话（缺省关闭） */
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
  /** tool/call 参数短期登记（审批草稿命令全文；裁定后清理） */
  readonly #toolCalls: ToolCallCache;
  readonly #frameLoop: FrameLoop;
  readonly #lifecycle: Lifecycle;
  readonly #ticker: StatusTicker;
  readonly #planProbe: PlanStageProbe;
  readonly #columnProbe: StatusColumnProbe;
  readonly #mention: MentionScheduler;
  readonly #exit: (code: number) => void;
  /** 当前宿主 agent 句柄（初始句柄随装配移交；切换会话后换新） */
  #agent: unknown;
  #handle: AgentSessionHandle | undefined;
  /** `/fork` 产出的 live 子 Agent 句柄（按子会话 id 登记；切换 / 退出 / 卸载时释放） */
  readonly #forkHandles = new Map<string, AgentSessionHandle>();
  /** 会话/命令工作目录（`config.cwd ?? process.cwd()`；`/new` 与 `/init` 使用） */
  readonly #cwd: string;
  /** 退出空会话清理超时上限（ms） */
  readonly #cleanTimeoutMs: number;
  readonly #cCommand: (() => unknown) | undefined;
  readonly #commands: (() => unknown) | undefined;
  readonly #settings: (() => unknown) | undefined;
  readonly #configEditor: (() => unknown) | undefined;
  readonly #symbolNormalizer: (() => unknown) | undefined;
  /** 符号规范服务缓存（首次可用时绑定 onReview 订阅） */
  #symbolService: SymbolNormalizerService | undefined;
  /** onReview 是否已绑定（绑定抛错时置回 false 以便下次重试） */
  #symbolReviewBound = false;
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
  #aliasReported: string | undefined;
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
  /** 本地提示与外部日志行的共享缓冲（缺省不记录） */
  readonly #localNotices: LocalNoticeRecorder | undefined;
  /** jobs 事件订阅注销（旧代 jobs.events.subscribe 同口径；切换会话时重订） */
  #jobsUnsub: (() => void) | undefined;
  /** 命令动作面（`controller/command-actions.ts`；控制器只做装配与派发） */
  readonly #actions: CommandActions;
  /** 当前列表面板的命令与过滤词（面板内 `r` 手动重拉用；面板关闭即清空） */
  #panelQuery:
    | { command: ListPanelCommand; query: string; kind: CommandPanelKind }
    | undefined;
  /** 列表面板保鲜间隔（ms；0 = 关闭） */
  readonly #panelRefreshMs: number;
  /** `session.autoCleanEmpty`：启动、会话切换与优雅退出时清理空会话 */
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
  /** 活跃会话变化回调（可选；异常不影响界面与切换） */
  readonly #onSessionChange: ((sessionId: string | null) => void) | undefined;
  /** 启动恢复重放期间挂起的块交付（旧代 bootLogPending 同口径：重放会替换节缓存，
   *  期间到达的 notice / 提示先缓存，重放落定后按序补发，避免被清掉）。 */
  #bootLogPending: BlockDelivery[] | null = null;
  /** `$` 模式执行面（复查 → 本地子进程 → 上屏 → 落文件） */
  readonly #shell: LocalShell;

  constructor(deps: AppDependencies) {
    this.#renderer = deps.renderer;
    this.#now = deps.now ?? ((): number => Date.now());
    this.#exit = deps.exit ?? ((code: number): void => void process.exit(code));
    this.#onSessionChange = deps.onSessionChange;
    this.#agent = deps.agent;
    this.#handle = deps.initialHandle;
    this.#localNotices = deps.localNotices;
    this.#cwd = deps.cwd ?? process.cwd();
    this.#cleanTimeoutMs = deps.cleanTimeoutMs ?? 5000;
    this.#cCommand = deps.cCommand;
    this.#commands = deps.commands;
    this.#settings = deps.settings;
    this.#configEditor = deps.configEditor;
    this.#symbolNormalizer = deps.symbolNormalizer;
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
    this.#actions = createCommandActions(this.#commandDeps());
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
        ...(deps.messageGutter === undefined
          ? {}
          : { messageGutter: deps.messageGutter }),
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
      // 非活跃会话（子代理）的活动样本先于活跃过滤记录：状态列 Agents 行 work / tps
      onAnyToolCall: (sessionId, summary) => {
        this.#columnProbe.noteToolCall(sessionId, summary);
      },
      onAnyUsage: (sessionId, tokens, time) => {
        this.#columnProbe.noteUsage(sessionId, tokens, time);
      },
    });
    const history = createApprovalHistoryCache();
    const boundary = deps.boundary;
    if (boundary !== undefined) {
      const off = registerApprovalObserver(boundary(), history);
      this.#unsubscribe.push(off);
    }
    this.#toolCalls = new ToolCallCache();
    this.#approval = createApprovalBridge({
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { timeoutMs: deps.approvalTimeoutMs }),
      history,
      now: this.#now,
      emit: (event) => this.applyEvent(event),
      detailOf: (callId) =>
        callId === undefined ? undefined : this.#toolCalls.get(callId),
      forgetCall: (callId) => {
        if (callId !== undefined) this.#toolCalls.delete(callId);
      },
    });
    this.#questionBridge = createQuestionBridge({
      emit: (event) => this.applyEvent(event),
    });
    this.#bell = createBell({
      ring: () => this.#renderer.bell?.(),
      // 旧代缺省 = 开启（`notify.enabled` 未配置即 true）；仅显式 false 关闭
      enabled: deps.notifyEnabled !== false,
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
      // 问答面板「上文」：最近一段非思考正文（模型说明 / 用户块；旧代 3.2.10）
      questionSource: () =>
        lastTextOfSources(this.#sections, ["assistant", "user"]),
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { approvalTimeoutMs: deps.approvalTimeoutMs }),
    });
    this.#frameLoop = createFrameLoop({
      renderer: deps.renderer,
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      normalize: () => this.#normalizeText(),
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
      readMemory: deps.cMemory,
      // 状态列隐藏时不探测（省掉每拍的服务读与重绘）
      enabled: () => this.#state.statusColumnVisible,
      sessionId: () => this.#state.activeSessionId,
      currentExtras: () => this.#state.statusExtras,
      currentJobs: () => this.#state.jobs,
      currentAgents: (sessionId) =>
        this.#state.agentsBySession[sessionId] ?? [],
      applyExtras: (extras) => this.dispatch({ type: "status-extras", extras }),
      applyJobs: (jobs) => {
        const sessionId = this.#state.activeSessionId;
        if (sessionId === null) return;
        // bash 作业的 label 是命令原文；有 `description` 时按命令原文映射过去（见 applyEvent）
        const labelled = applyJobDescriptions(jobs, this.#jobDescriptions);
        this.dispatch({ type: "jobs-changed", sessionId, jobs: labelled });
      },
      applyAgents: (sessionId, agents) =>
        this.dispatch({ type: "agents-changed", sessionId, agents }),
      // 标题栏 flow-track 符号：cFlow.status().mode 是否 pipeline8（八段固定模式）
      applyFlowTrack: (enabled) => {
        if (this.#state.flowTrackEnabled === enabled) return;
        this.dispatch({ type: "flow-track", enabled });
      },
      // 标题栏靶子符号：有任务树时按 c-push 推进模式落态（自动推进绿 / 暂停黄 / 无目标灰）
      readPush: () => this.#cPush?.(),
      applyTaskTarget: (state) => {
        if (this.#state.taskTarget === state) return;
        this.dispatch({ type: "task-target", state });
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
        // 模型段周期刷新（接管外部切换/宿主默认模型晚到；值变化才落态）
        this.#refreshModelStatus();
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
      isDisposed: () => this.#lifecycle.disposed,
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
    // 符号规范服务若已可用即先绑定 onReview（开关 off 时监听器自会忽略；首帧前不丢审查提示）
    this.#symbols();
    this.#lifecycle.start();
  }

  /** 启动参数模型落地（`--provider` / `--model` / `--effort` 的目录校验与回显）。 */
  applyStartupModel(args: StartupModelApplyArgs): Promise<void> {
    return this.#actions.applyStartupModel(args);
  }

  /** 幂等收尾：`exit: false` = 只恢复终端（宿主卸载 / 插件重载） */
  dispose(options?: DisposeOptions): void {
    this.#lifecycle.dispose(options);
  }

  /** 配置热更新：就地切主题（不重建 fiber；`planConfigUpdate` 判定 theme 变化时调用）。 */
  applyLiveTheme(theme: ThemeId): void {
    this.#actions.applyTheme(theme);
  }

  /** 配置热更新：需重启的键提示（写回合区 notice，保留会话）。 */
  configNotice(text: string): void {
    this.#notice(text, "warn");
  }

  /**
   * 符号规范服务惰读：首次可用时缓存并绑定 `onReview` 订阅（审查提示写本地 notice）。
   * 容忍服务尚未提供（装配后 / 测试替身）；未挂载返回 undefined（原文透传）。
   */
  #symbols(): SymbolNormalizerService | undefined {
    if (this.#symbolService !== undefined) return this.#symbolService;
    let raw: unknown;
    try {
      raw = this.#symbolNormalizer?.();
    } catch {
      raw = undefined;
    }
    if (!isSymbolNormalizerService(raw)) return undefined;
    this.#symbolService = raw;
    this.#bindSymbolReview(raw);
    return raw;
  }

  /** 绑定审查事件：`/symbol-unify` off 时不提示；只提示当前活跃会话（旧代 TUI 口径）。 */
  #bindSymbolReview(service: SymbolNormalizerService): void {
    if (this.#symbolReviewBound || typeof service.onReview !== "function")
      return;
    this.#symbolReviewBound = true;
    try {
      const off = service.onReview((event) => {
        if (!this.#state.symbolUnify) return;
        const active = this.#state.activeSessionId;
        if (active !== null && active !== "" && event.sessionId !== active)
          return;
        if (typeof event.notice !== "string" || event.notice === "") return;
        this.#notice(event.notice, "warn");
      });
      if (typeof off === "function") this.#unsubscribe.push(off);
    } catch {
      this.#symbolReviewBound = false;
    }
  }

  /** 展示层归一卷帘：`/symbol-unify` on 且服务可用时返回归一函数；否则 undefined（原文透传）。 */
  #normalizeText(): ((text: string) => string) | undefined {
    if (!this.#state.symbolUnify) return undefined;
    const service = this.#symbols();
    if (service === undefined) return undefined;
    return (text: string): string => service.normalize(text).text;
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
    let next = this.#state;
    if (prev.activeSessionId !== next.activeSessionId) {
      // 会话换了：内容真源（App 侧节缓存）必须与状态一起复位。只清 `state.pipeline`
      // 不够——`#sections` 仍是上一会话的，下一次交付（如 /new 成功后的提示经
      // `#applyDelivery`）会把它原样写回 `state.pipeline`，旧正文留在会话区。
      // 恢复路径（`history-resume-ok` / `history-restore`）随后按历史行重放覆盖。
      this.#sections = createSections();
      // 会话换了：事件桥的本地回合预测起点复位（恢复路径随后按重放历史对齐宿主末回合号）
      this.#bridge.syncTurn(0);
      this.#state = reduceState(this.#state, {
        type: "pipeline-state",
        pipeline: this.#sections,
      });
      next = this.#state;
      // 会话切换（resume / /new / 启动识别）：先落上一会话的本地开关，再按新会话快照回填
      this.#sessionState.flush();
      this.#restoreSessionState();
      this.restoreSessionTitle();
      // 宿主日志末态回填（model / 模式 / 策略 / todo / goal）：切换后立即重读，
      // 否则新会话要等第一条事件才更正标题栏与状态列
      this.#resetSessionDisplayFacts();
      this.#restoreSessionModel();
      // 会话换了：命令原文 → description 的映射属于上一会话的 job，一并清掉
      this.#jobDescriptions.clear();
      // jobs 事件订阅按 owner（活跃会话）过滤：换会话后重订并拉一次快照
      this.#subscribeJobs();
      // 切换后按配置清一次空会话（启动与退出之外的第三个时机；启动识别那一次不算切换）
      if (this.#autoCleanEmpty && prev.activeSessionId !== null) {
        this.#cleanAfterSwitch();
      }
      // 活跃会话变化通知（旁路观察者如 herdr 面板桥）：切换 / 新建成功后触发
      try {
        this.#onSessionChange?.(next.activeSessionId);
      } catch {
        // 旁路回调失败不影响界面与切换
      }
    } else if (
      !this.#restoring &&
      (localSwitchesChanged(prev, next) || sessionFactsChanged(prev, next))
    ) {
      this.#sessionState.schedule(next.activeSessionId, next);
    }
    // 需交互面板关闭（提交 / 取消 / 超时）→ 停止催促响铃；统一在此判定覆盖按键与事件路径
    if (
      (prev.approval !== null || prev.question !== null) &&
      next.approval === null &&
      next.question === null
    ) {
      this.#bell.stopInteractive();
    }
    // `@` 提及候选来自宿主（异步）：token 变化才排一次去抖查询
    this.#mention.sync(prev);
    this.#frameLoop.paint();
  }

  /** 按快照回填本地开关（`controller/restore.ts`）。 */
  #restoreSessionState(): void {
    restoreSessionState(this.#restoreDeps());
  }

  /**
   * 归一化事件入口（宿主 `session/event` 展开后逐条进）。
   * `usage` 到达时顺手解析上下文窗口（分母迟到不影响本轮显示：先显绝对量，读到再补）。
   */
  applyEvent(event: DshEvent): void {
    // 审批失效事件只关对应面板（多审批/迟到事件不误关新面板；旧代 wiring 同口径）
    if (
      event.type === "approval-closed" &&
      event.id !== this.#state.approval?.id
    ) {
      return;
    }
    if (event.type === "tool-call") {
      // 会话级活动样本：Agents 行的 `work` 段（工具名 + 摘要，旧代 workSummary 同口径）
      this.#columnProbe.noteToolCall(
        event.sessionId,
        workSummary(event.name, event.args ?? event.summary),
      );
      // 审批草稿明细（命令全文 / 摘要）：按 callId 登记，裁定/超时后清理（旧代 3.3.3）
      this.#toolCalls.remember(
        event.callId,
        event.name,
        event.args ?? "",
        event.summary,
      );
      if (event.name === "bash") {
        const mapped = jobDescriptionOf(event.args);
        if (mapped !== undefined) this.#rememberJobDescription(mapped);
      }
    } else if (event.type === "usage") {
      // 会话级活动样本：Agents 行的 `tps` 闪烁分档（输出 tokens 速率）
      this.#columnProbe.noteUsage(event.sessionId, event.output, this.#now());
    }
    if (event.type === "model-selection") {
      const merged = this.#mergeModelSelection(event);
      this.#bridge.onEvent(merged);
      this.#applyModelDisplay(merged);
      return;
    }
    this.#bridge.onEvent(event);
    if (event.type === "usage") this.#resolveUsageWindow();
    // turn 结束后警告：本回合剔除的非打印控制字符（渲染保护兜底；旧代 warnStrippedChars）
    if (event.type === "turn-end") this.#warnStrippedChars();
  }

  /** turn 结束后警告本回合剔除的非打印控制字符并清零计数。 */
  #warnStrippedChars(): void {
    const n = this.#state.strippedChars;
    if (n <= 0) return;
    this.#notice(`已过滤 ${n} 个非打印控制字符（渲染保护）`, "warn");
    this.dispatch({ type: "clear-stripped" });
  }

  /** 模型选择合并（`controller/restore.ts`）。 */
  #mergeModelSelection(
    event: Extract<DshEvent, { type: "model-selection" }>,
  ): Extract<DshEvent, { type: "model-selection" }> {
    return mergeModelSelection(this.#state, event);
  }

  /** 状态行模型段刷新（`controller/restore.ts`）。 */
  #applyModelDisplay(
    event: Extract<DshEvent, { type: "model-selection" }>,
  ): void {
    applyModelDisplay(this.#restoreDeps(), event);
  }

  /** 会话切换时清掉不属于新会话的显示事实（`controller/restore.ts`）。 */
  #resetSessionDisplayFacts(): void {
    resetSessionDisplayFacts(this.#restoreDeps());
  }

  /** 启动时会话状态回填（`controller/restore.ts`）。 */
  #restoreSessionModel(): void {
    restoreSessionModel(this.#restoreDeps());
  }

  /** 启动即恢复的历史重放（`controller/restore.ts`）；重放期间挂起的交付在落定后补发。 */
  #replayResumedSession(): void {
    if (!this.#resumedAtLaunch) return;
    this.#bootLogPending = [];
    void this.#replayResumedSessionNow().finally(() => {
      const pending = this.#bootLogPending;
      this.#bootLogPending = null;
      if (pending === null || this.#lifecycle.disposed) return;
      for (const delivery of pending) this.#applyDelivery(delivery);
    });
  }

  #replayResumedSessionNow(): Promise<void> {
    return replayResumedSessionOf(this.#restoreDeps());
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

  /** 启动 / 切换恢复时补读会话标题（`controller/restore.ts`）。 */
  restoreSessionTitle(): void {
    restoreSessionTitleOf(this.#restoreDeps());
  }

  /** 上下文窗口解析（`controller/restore.ts`）。 */
  #resolveUsageWindow(): void {
    resolveUsageWindow(this.#restoreDeps());
  }

  /** 宿主 `session/event`（`(session, event)` 两参）。 */
  onSessionEvent(session: unknown, event: unknown): void {
    for (const normalized of this.#normalizer.onSessionEvent(session, event)) {
      this.applyEvent(normalized);
    }
  }

  /** 子代理生命周期变化（宿主 `subagent/start` / `subagent/end` 总线事件）：立刻补一拍状态列。 */
  onSubagentActivity(): void {
    this.#columnProbe.tick();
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
    let raw = this.#state.inputText;
    // `!` 打断：先把已排队内容按提交顺序并入本次提交（核心打断会清空 next-turn 队列，
    // 本机登记先留底避免静默丢输入；旧代 restoreQueued 口径），再打断并直发。
    const mergedQueued = mode === "interrupt" && this.#state.queued.length > 0;
    if (mergedQueued) {
      const queuedText = this.#state.queued.map((q) => q.text).join("\n");
      raw = raw === "" ? queuedText : queuedText + "\n" + raw;
    }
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
        runHost: (candidate) => this.#actions.runHostCommand(candidate),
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
      if (mergedQueued) this.dispatch({ type: "queued-clear" });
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

  /** 直发一条用户消息：本地开一轮并回显用户块，再走宿主 `followup`。
   *  `echoText` 为本地回显文本（缺省同发送文本；`/init` 回显 `/init` 而发送初始化指令）。 */
  #submitDirect(text: string, echoText?: string): SubmitChannel {
    this.#bridge.onUserSubmit(text, echoText);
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
      stopApprovalTimeout: (id) => this.#approval.stopTimeout(id),
      approvalScrollMax: () => {
        const approval = this.#state.approval;
        if (approval === null) return 0;
        const geom = frameGeometry(this.#state, this.#renderer.getSize());
        return maxApprovalScroll(approval, geom.activityH, geom.activityTextW);
      },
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
      acceptCompletion: () => this.#actions.acceptCompletion(),
      moveCompletion: (delta) => this.#actions.moveCompletion(delta),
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
   * 模型段周期刷新（旧代 `refreshModelStatus` 同口径）：读当前 agent 的
   * `model.current()`，与状态里本会话记录的选择不同才派发 `model-selection` 并刷新显示。
   * 覆盖宿主默认模型晚到、外部切换等 agent 侧变化；值未变不重复派发。
   */
  #refreshModelStatus(): void {
    const sessionId = this.#state.activeSessionId ?? "";
    if (sessionId === "") return;
    const sel = readAgentSelection(this.#agent);
    if (sel === undefined) return;
    const cur = this.#state.modelBySession[sessionId];
    if (
      cur !== undefined &&
      cur.provider === sel.provider &&
      cur.model === sel.model &&
      (cur.reasoningEffort ?? "") === (sel.reasoningEffort ?? "")
    ) {
      return;
    }
    this.applyEvent({
      type: "model-selection",
      sessionId,
      provider: sel.provider,
      model: sel.model,
      ...(sel.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: sel.reasoningEffort }),
    });
  }

  /**
   * 会话别名上报（`cSync.report`）：会话建立 / 切换后上报自身 id，由 c-sync 分配别名。
   *
   * 口径来源 `docs/new-generation/IMPLEMENTATION.md:534`：分配归 c-sync，上报归会话侧。
   * 同一会话只上报一次；缺面 / 抛错静默跳过（增强项，不影响主流程）。
   */
  #reportSessionAlias(sessionId: string | undefined): void {
    if (sessionId === undefined || sessionId === "") return;
    if (sessionId === this.#aliasReported) return;
    const face = asAliasReportFace(this.#cSync?.());
    if (face === undefined) return;
    // c-sync 侧按会话 id 命中已有别名，重复上报幂等，故不必去抖并发
    const prefix = aliasPrefixOfAgent(this.#agent);
    void reportSessionAlias(face, sessionId, prefix).then((ok) => {
      if (ok) this.#aliasReported = sessionId;
    });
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
      // 无别名时显式写 `undefined`：dispatch `{}` 是空合并，会把上一个会话的别名留在状态里
      this.dispatch({ type: "status", status: { alias } });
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
    // 启动恢复重放期间先挂起，重放落定后按序补发（防止被 #replayRows 替换节缓存清掉）
    if (this.#bootLogPending !== null) {
      this.#bootLogPending.push(delivery);
      return;
    }
    // P5：宿主每 step 末尾会补发「只有换行」的文本分片（常见 "\n\n"），落进节会在思考 /
    // 工具行后留成片空行。判据（旧代同口径）：整段仅空白且末项来源与本分片不同（或尚无
    // 内容）→ 丢；同来源内部空白分片保留（软换行 / 段落空行语义不变）。
    if (delivery.kind === "text" && delivery.text.trim() === "") {
      const items = allSections(this.#sections).flatMap(
        (section) => section.items,
      );
      const last = items[items.length - 1];
      if (last === undefined || last.source !== delivery.source) return;
    }
    this.#sections = applyDelivery(this.#sections, delivery);
    this.#state = reduceState(this.#state, {
      type: "pipeline-state",
      pipeline: this.#sections,
    });
  }

  /**
   * 一条提示：状态层（输入区上方）+ 会话区 notice 双写（与旧代 shortNotice 同口径）。
   * `source` 只决定本地提示缓冲的归属：TUI 自造提示记 `tui`，stderr 桥接行传 `runtime`。
   */
  #notice(
    text: string,
    tone?: NoticeTone,
    source: LocalNoticeSource = "tui",
  ): void {
    const ts = this.#now();
    this.#localNotices?.record({
      source,
      text,
      ts,
      ...(tone === undefined ? {} : { tone }),
    });
    // 统一时间与来源前缀（旧代口径）：多行 / 已带前缀 / 空白行原样保留
    const line = formatNoticeLine(text, ts);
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
    this.#localNotices?.record({
      source: "tui",
      text: lines.map((line) => line.text).join("\n"),
      ts: this.#now(),
      ...(tone === undefined ? {} : { tone }),
    });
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
  /** 恢复层结构面（实现在 `controller/restore.ts`）。 */
  #restoreDeps(): RestoreDeps {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      applyEvent: (event) => this.applyEvent(event),
      notice: (text, tone) => this.#notice(text, tone),
      setTheme: (id) => this.#renderer.setTheme(id),
      sessionState: this.#sessionState,
      setRestoring: (value) => {
        this.#restoring = value;
      },
      disposed: () => this.#lifecycle.disposed,
      sessionQuery: this.#sessionQuery,
      permissionPresets: this.#permissionPresets,
      llm: this.#llm,
      agent: () => this.#agent,
      windowCache: this.#windowCache,
      windowInflight: () => this.#windowInflight,
      setWindowInflight: (value) => {
        this.#windowInflight = value;
      },
      readHistoryMessages: (id) => this.#readHistoryMessages(id),
      replayRows: (rows) => this.#replayRows(rows),
    };
  }

  /** 生命周期结构面（实现在 `controller/lifecycle.ts`）。 */
  #lifecycleDeps(): LifecycleDeps {
    return {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      paint: () => this.#frameLoop.paint(),
      now: () => this.#now(),
      warnOnce: this.#warnOnce,
      sessionQuery: this.#sessionQuery,
      sessions: this.#sessions,
      cCommand: this.#cCommand,
      commands: this.#commands,
      approval: {
        approve: (id, allow) => this.#approval.approve(id, allow),
        cancel: (id) => this.#approval.cancel(id),
      },
      autoCleanEmpty: this.#autoCleanEmpty,
      cleanTimeoutMs: this.#cleanTimeoutMs,
      disposed: () => this.#lifecycle.disposed,
      dispose: (options) => this.dispose(options),
      exit: (code) => this.#exit(code),
      interruptAt: () => this.#lastInterruptAt,
      setInterruptAt: (value) => {
        this.#lastInterruptAt = value;
      },
    };
  }

  /** 会话切换结构面（实现在 `controller/session-switch.ts`）。 */
  #sessionSwitchDeps(): SessionSwitchDeps {
    return {
      agents: this.#agents,
      agentOptions: this.#agentOptions,
      cwd: this.#cwd,
      busy: () => this.#busy(),
      now: () => this.#now(),
      handle: () => this.#handle,
      setHandle: (handle) => {
        this.#handle = handle;
      },
      takeForkHandle: (id) => {
        const handle = this.#forkHandles.get(id);
        if (handle === undefined) return undefined;
        this.#forkHandles.delete(id);
        return handle;
      },
      putForkHandle: (id, handle) => {
        this.#forkHandles.set(id, handle);
      },
      releaseForkHandles: () => this.#releaseForkHandles(),
      adopt: (handle) => {
        this.#handle = handle;
        this.#agent = handle.agent;
        this.#submitter = createSubmitter(handle.agent);
        this.#normalizer.setActiveSession();
        const id = asAgentLike(handle.agent)?.session.id;
        // 会话侧上报（IMPLEMENTATION.md:534）：切换 / 新建后立即上报以取得别名
        this.#reportSessionAlias(id);
        return id;
      },
      setSubmitter: (submitter) => {
        this.#submitter = submitter;
      },
      normalizer: this.#normalizer,
      setAgent: (agent) => {
        this.#agent = agent;
      },
    };
  }

  /** 面板宿主出口（实现在 `controller/panels.ts`；本类只提供结构面）。 */
  #panelDeps(): PanelDeps {
    return {
      services: {
        agent: () => this.#agent,
        agents: this.#agents,
        approval: this.#approvalService,
        llm: this.#llm,
        agentDefaultModel: this.#agentDefaultModel,
        jobs: this.#jobs,
        skills: this.#skills,
        tools: this.#tools,
        web: this.#web,
        cFlow: this.#cFlow,
        boundary: this.#boundary,
        cConstrain: this.#cConstrain,
        cGuide: this.#cGuide,
        sessions: this.#sessions,
        cSync: this.#cSync,
        cMemory: this.#cMemory,
        fileReferences: this.#fileReferences,
        sessionQuery: this.#sessionQuery,
        symbolNormalizer: this.#symbolNormalizer,
      },
      agentOptions: this.#agentOptions,
      registerForkHandle: (handle, sessionId) => {
        this.#forkHandles.set(sessionId, handle);
      },
      hasForkHandle: (id) => this.#forkHandles.has(id),
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      noticeLines: (lines, tone) => this.#noticeLines(lines, tone),
      size: () => this.#renderer.getSize(),
      questionBridge: {
        answer: (id, answer) => this.#questionBridge.answer(id, answer),
        cancel: (id) => this.#questionBridge.cancel(id),
      },
      answerExitConfirm: (answer) => this.#answerExitConfirm(answer),
      setTheme: (id) => this.#actions.applyTheme(id),
      clearTranscript: () => this.#actions.clearTranscript(),
      openPermissionPanel: () => this.#actions.openPermissionPanel(),
      applyPolicy: (policy) => void this.#actions.applyPolicy(policy),
      forwardHostCommand: (line) => this.#actions.forwardHostCommand(line),
      renameSession: (title) => this.#actions.renameSession(title),
      runSettings: () => this.#actions.runSettings(),
      runConfig: (line) => this.#actions.runConfig(line),
      copyLastReply: () => this.#actions.copyLastReply(),
      sendInitPrompt: () => this.#actions.sendInitPrompt(),
      reprobeCharWidth: () => this.#actions.reprobeCharWidth(),
      selectModelSpec: (spec) => this.#actions.selectModelSpec(spec),
      selectProvider: (provider) => this.#actions.selectProvider(provider),
      selectEffort: (level) => this.#actions.selectEffort(level),
      quitRestart: () => this.#quitRestart(),
      // `/quit` 与 `/cleanquit` 走统一收尾清理链（clean empty → 释放 → [删本会话] → exit 0）
      quit: (options) => {
        void finishExit(this.#lifecycleDeps(), {
          cleanCurrent: options?.cleanCurrent === true,
        });
      },
      exit: (code) => this.#exit(code),
      stopPanelKeepalive: () => this.#actions.stopPanelKeepalive(),
      startKeepalive: (command, query, host) => {
        const dispose = startPanelKeepalive(command, query, host, {
          intervalMs: this.#panelRefreshMs,
        });
        return this.#actions.trackPanelKeepalive(dispose);
      },
      panelRefreshMs: () => this.#panelRefreshMs,
      panelQuery: () => this.#panelQuery,
      setPanelQuery: (value) => {
        this.#panelQuery = value;
      },
      inflight: this.#inflight,
      replayRows: (rows) => this.#replayRows(rows),
      resumeHostSession: async (id) => this.#resumeHostSession(id),
      createHostSession: () => this.#createHostSession(),
      warnOnce: this.#warnOnce,
    };
  }

  /** 本地命令面宿主出口（`controller/panels.ts`）。 */
  #localCommandHost(): LocalCommandHost {
    return localCommandHost(this.#panelDeps());
  }

  /** 命令动作面的结构面（`controller/command-actions.ts`）。 */
  #commandDeps(): CommandDeps {
    return {
      services: {
        agent: () => this.#agent,
        llm: this.#llm,
        agentDefaultModel: this.#agentDefaultModel,
        approval: this.#approvalService,
        permissionPresets: this.#permissionPresets,
        sessionTitle: this.#sessionTitle,
        commands: this.#commands,
        settings: this.#settings,
        configEditor: this.#configEditor,
      },
      getState: () => this.#state,
      getSections: () => this.#sections,
      setSections: (next) => {
        this.#sections = next;
      },
      dispatch: (action) => this.dispatch(action),
      notice: (text, tone) => this.#notice(text, tone),
      warnOnce: this.#warnOnce,
      refresh: () => this.refresh(),
      submit: () => this.submit(),
      sendUserText: (text, echoText) => {
        void this.#submitDirect(text, echoText);
      },
      cwd: () => this.#cwd,
      size: () => this.#renderer.getSize(),
      setTheme: (id) => this.#renderer.setTheme(id),
      probeSymbolWidths: this.#renderer.probeSymbolWidths?.bind(this.#renderer),
      inflight: this.#inflight,
    };
  }
  /** 问答面板宿主出口（`controller/panels.ts`）。 */
  #questionPanelHost(): QuestionPanelHost {
    return questionPanelHost(this.#panelDeps());
  }

  /** 模型选择面板宿主出口（`controller/panels.ts`）。 */
  #modelPanelHost(): ModelPanelHost {
    return modelPanelHost(this.#panelDeps());
  }

  /** 状态选项面板宿主出口（`controller/panels.ts`）。 */
  #statusPanelHost(): StatusPanelHost {
    return statusPanelHost(this.#panelDeps());
  }

  /** 状态列整页滚动（`controller/panels.ts`）。 */
  #pageStatus(dir: 1 | -1): void {
    pageStatus(this.#panelDeps(), dir);
  }

  /** 列表面板宿主出口（`controller/panels.ts`）。 */
  #listPanelHost(): ListPanelHost {
    return listPanelHost(this.#panelDeps());
  }

  /** 历史会话面板宿主出口（`controller/panels.ts`）。 */
  #historyPanelHost(): HistoryPanelHost {
    return historyPanelHost(this.#panelDeps());
  }

  /** 一个会话的归一化消息（`controller/panels.ts`）。 */
  #readHistoryMessages(id: string): Promise<HistoryMessage[]> {
    return readHistoryMessagesOf(this.#panelDeps(), id);
  }

  /** 历史行重放：把历史行写成节缓存（内容真源）。
   *  一律标 `history`：路由层据该标记把正文与工具批归会话区（不标会被当成实时回合内容）。 */
  #replayRows(rows: readonly HistoryRow[]): void {
    const pipeline = sectionsFromBuffer(rows, { history: true });
    this.#sections = pipeline;
    this.dispatch({ type: "pipeline-state", pipeline });
    // 恢复历史的宿主末回合号同步给事件桥：否则恢复后的下一次输入按 1 预测回合号，
    // 与宿主真实回合号错位，回放路径的回合分隔线会排到用户块之后（会话区错序）
    const lastTurn = lastHostTurn(pipeline);
    // 取单调上界：重放期间若有宿主事件抢先到达并推进了作用域，不回退它
    if (lastTurn !== undefined)
      this.#bridge.syncTurn(Math.max(lastTurn, this.#bridge.scope.turn));
  }

  /**
   * bash 作业的「命令原文 → description」映射。
   *
   * 宿主 `JobView` 不含 description（bash 作业的 label 就是命令原文），只能从
   * `tool/call` 的参数里记下来；状态列 Jobs 块与 `/jobs` 面板按命令原文换成 description。
   */
  readonly #jobDescriptions = new Map<string, string>();

  /** 记一条映射（`jobDescriptionOf` 解出的 `[command, description]`）；上限 200 条。 */
  #rememberJobDescription(entry: readonly [string, string]): void {
    const [command, description] = entry;
    this.#jobDescriptions.delete(command);
    this.#jobDescriptions.set(command, description);
    if (this.#jobDescriptions.size > 200) {
      const oldest = this.#jobDescriptions.keys().next().value;
      if (oldest !== undefined) this.#jobDescriptions.delete(oldest);
    }
  }

  /** 切到持久化会话（`/session` 切换 / `/continue`；在册 fork 子会话走句柄采纳）。 */
  async #resumeHostSession(id: string): Promise<void> {
    if (this.#forkHandles.has(id)) {
      await adoptForkHostSession(this.#sessionSwitchDeps(), id);
    } else {
      await resumeHostSession(this.#sessionSwitchDeps(), id);
    }
    this.#cleanAfterSwitch();
  }

  /** 新建会话（`controller/session-switch.ts`）。 */
  async #createHostSession(): Promise<{ id: string }> {
    const created = await createHostSession(this.#sessionSwitchDeps());
    this.#cleanAfterSwitch();
    return created;
  }

  /** 释放全部在册的 `/fork` 子 Agent 句柄（切换 / 新建成功后调用；幂等）。 */
  async #releaseForkHandles(): Promise<void> {
    if (this.#forkHandles.size === 0) return;
    const handles = [...this.#forkHandles.values()];
    this.#forkHandles.clear();
    await Promise.all(handles.map((handle) => disposeHandle(handle)));
  }

  /**
   * 切换完成后清一次空会话（等旧句柄释放完再清：此前旧会话仍算 live 会被跳过）。
   *
   * 与 `dispatch` 里那次是同一入口的两次调用：dispatch 那次在切换中途触发，
   * 刚被丢掉的那个会话此刻可能还在 live 列表里；这里再清一次把它带走。
   */
  #cleanAfterSwitch(): void {
    if (!this.#autoCleanEmpty) return;
    void this.#cleanEmptySessions("switch");
  }

  #start(): void {
    // 主题：配置解析结果可能不是渲染器初值（dark），首帧前同步一次
    this.#renderer.setTheme(this.#state.themeId);
    // 宽度按需实测总开关：TUI_WIDTH_PROBE=0 → 只用静态表（对照排查「静态表基线」）
    if (process.env["TUI_WIDTH_PROBE"] === "0") setWidthProbeEnabled(false);
    this.#renderer.onKey((key: KeyEvent) => this.handleKey(key));
    this.#renderer.onResize(() => this.#frameLoop.paint());
    const cwd = this.#cwd;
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
    // 会话侧上报别名（启动即恢复的会话；缺面静默跳过）
    this.#reportSessionAlias(this.#state.activeSessionId ?? undefined);
    this.restoreSessionTitle();
    // 状态行模型段初值（宿主会话日志末条 model/selection；读不到回落 Agent.model.current()）
    this.#restoreSessionModel();
    // jobs 增量订阅（旧代 jobs.events.subscribe；不可用/抛错 → 轮询兜底，不崩）
    this.#subscribeJobs();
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
      // 外部日志行进 runtime 来源；不记 tui，避免同一条重复记两份
      this.#notice(line, tone, "runtime");
    });
  }

  /** 运行中闪烁一拍：相位或旋转相位变化才出帧（画面无变化不重绘） */
  #virtTick(): void {
    virtTick(this.#lifecycleDeps());
  }

  /** 空会话清理（`controller/lifecycle.ts`）。 */
  async #cleanEmptySessions(
    phase: "startup" | "switch" | "exit",
  ): Promise<void> {
    await cleanEmptySessions(this.#lifecycleDeps(), phase);
  }

  #stop(): void {
    // 收尾前把本地开关落盘（会话目录已存在才写；写失败静默）
    this.#sessionState.dispose();
    // 还原 stderr（缓冲残行透传），否则后续裸写继续被吞进已销毁的回合区
    this.#stderrBridge?.restore();
    this.#stderrBridge = undefined;
    this.#actions.stopPanelKeepalive();
    this.#jobsUnsub?.();
    this.#jobsUnsub = undefined;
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
    // 释放当前句柄（含装配入口移交的初始句柄；切换/新建后由 session-switch 释放旧句柄）
    void disposeHandle(this.#handle);
    this.#handle = undefined;
    // 在册的 `/fork` 子 Agent 句柄（退出 / 卸载路径；释放失败不阻断收尾）
    for (const child of this.#forkHandles.values()) void disposeHandle(child);
    this.#forkHandles.clear();
  }

  /** 宿主命令目录 → `state.registryCommands`（`controller/lifecycle.ts`）。 */
  #syncCommandCatalog(): void {
    syncCommandCatalog(this.#lifecycleDeps());
  }

  /**
   * jobs 增量订阅（旧代 `jobs.events.subscribe({owner})` 同口径）：任务变化 → 推全量快照到
   * `state.jobs`（/jobs 面板与状态列即时刷新）；订阅不可用/抛错保持 1s 轮询兜底。
   * 切会话时按新 owner 重订。
   */
  #subscribeJobs(): void {
    this.#jobsUnsub?.();
    this.#jobsUnsub = undefined;
    const svc = this.#jobs?.() as
      | {
          list?: (caller?: string) => unknown;
          events?: {
            subscribe?: (filter: { owner?: string }, cb: () => void) => unknown;
          };
        }
      | undefined;
    const subscribe = svc?.events?.subscribe;
    if (typeof subscribe !== "function") return;
    const owner = this.#state.activeSessionId ?? "";
    const push = (): void => {
      const sid = this.#state.activeSessionId ?? "";
      if (sid === "" || this.#lifecycle.disposed) return;
      const jobs = readJobs(asJobsFace(this.#jobs?.()), sid);
      if (jobs === undefined) return;
      const labelled = applyJobDescriptions(jobs, this.#jobDescriptions);
      this.dispatch({ type: "jobs-changed", sessionId: sid, jobs: labelled });
    };
    try {
      const off = subscribe.call(svc?.events, { owner }, push);
      if (typeof off === "function") {
        this.#jobsUnsub = off as () => void;
      }
    } catch {
      // 订阅异常：保持轮询兜底，不影响主流程
    }
  }

  #answerApproval(allow: boolean): void {
    answerApproval(this.#lifecycleDeps(), allow);
  }

  #closeApproval(): void {
    closeApproval(this.#lifecycleDeps());
  }

  /** Ctrl+C 连按两次 → 退出确认面板（旧代口径）。 */
  #requestExit(): void {
    requestExit(this.#lifecycleDeps());
  }

  /** 退出确认面板（Ctrl+C 双击 / Ctrl+D 触发）：取消 / 退出 / 清理并退出 / [重启]（旧代同序同文案） */
  #requestExitConfirm(): void {
    requestExitConfirm(this.#lifecycleDeps());
  }

  /** 退出确认面板的答案 → 动作（取消 / 退出 / 清理并退出 / 重启） */
  #answerExitConfirm(answer: QuestionAnswer): void {
    answerExitConfirm(this.#lifecycleDeps(), answer);
  }

  /** 「重启 dsh」：写交接文件 → 退出码 75 → 跳过清理（`controller/lifecycle.ts`） */
  #quitRestart(): void {
    quitRestart(this.#lifecycleDeps());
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
