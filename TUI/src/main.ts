// TUI/src/main.ts — cordis 插件入口（DSH bundle 条目 `tui`）
//
// 职责：解析自有启动参数 → 拉起/恢复会话 → 建 renderer 与 App → 订阅宿主事件 →
// 挂 `ctx.effect` 卸载。装配失败只告警，不掀翻宿主启动。
// 边界：宿主能力一律经 `ctx.get(名字)` 取（本地结构类型），不 import 任何宿主包；
// 本模块被 import 时不得有顶层副作用（否则 loader 阶段就会抢占 TTY）。

import { App } from "./app/index.ts";
import { registerCLogTool } from "./app/adapter/c-log-tool.ts";
import { LocalNoticeBuffer } from "./app/adapter/local-notices.ts";
import type { QuestionAnswer } from "./app/adapter/types/session-events.ts";
import {
  CommitCutoffTracker,
  isCommitCall,
} from "./app/adapter/title-cutoff.ts";
import {
  buildTitleProvider,
  registerTitleProvider,
} from "./app/adapter/title-provider.ts";
import { asAgentLike } from "./app/adapter/host-session.ts";
import { readAgentSelection } from "./app/adapter/host-model.ts";
import {
  loadTuiConfig,
  mergeTuiConfig,
  normalizeSymbolNormalizerConfig,
  normalizeTuiDisplayConfig,
  type TuiConfig,
  type TuiConfigPatch,
} from "./app/config.ts";
import {
  buildSymbolGuide,
  createSymbolNormalizerRuntime,
  SYMBOL_GUIDE_SECTION_NAME,
  SYMBOL_GUIDE_SECTION_ORDER,
  SymbolReviewer,
} from "./app/symbol-normalizer.ts";
import {
  makeConfigHotUpdateHandler,
  type LiveConfigSink,
} from "./app/config-hot-update.ts";
import {
  asAgentSessionHandle,
  buildInjectedUserMessage,
  followupAfterIdle,
  SYMBOL_FEEDBACK_SOURCE_KIND,
} from "./app/adapter/host-agents.ts";
import { assistantMessageText } from "./app/adapter/host-events.ts";
import { isSideSessionDir } from "./app/adapter/session-paths.ts";
import {
  createHerdrStatusReporter,
  type HerdrStatusReporter,
  type TuiHerdrConfig,
} from "./app/adapter/herdr-status.ts";
import {
  attachEffect,
  createWarner,
  onHostEvent,
  pickWarn,
  readCmdlineArgs,
  readService,
} from "./app/runtime/context.ts";
import { parseStartupArgs } from "./app/runtime/lifecycle.ts";
import {
  planStartupRoute,
  planStartupSelection,
  presetAgentModel,
  type StartupModelRoute,
} from "./app/runtime/startup-model.ts";
import { createRenderer, type Renderer } from "./renderer/index.ts";
import { normalizeThemeId, type ThemeId } from "./renderer/theme.ts";
import { resolveThemes, type ResolvedThemes } from "./renderer/theme-config.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "tui";

/**
 * 依赖声明：会话注册表与启动参数由宿主提供，其余服务按惰读处理。
 *
 * `sessionTitle` 与 `llm` 必须声明：自动会话标题要注册唯一 provider，且宿主标题 helper
 * 内部按属性访问 `ctx.llm`——未注入时 cordis 拒绝该访问（`cannot get property "llm"
 * without ...`），标题生成会每轮静默失败，故与旧代 `session-title-cutoff` 同一注入面。
 */
export const inject = ["agents", "cmdlineArgs", "sessionTitle", "llm"];

/** 插件配置（profile patch 的 `config` 段）：既含本插件运行项，也含 TUI 配置段
 *  （layout / notify / session / approval / colorschema，与旧代同口径并入）。 */
export interface TuiPluginConfig extends TuiConfigPatch {
  /** 启动即恢复的会话 id（等价 `--resume <id>`） */
  resume?: string | undefined;
  /** 启动即加载最近会话（等价 `-c`） */
  continueLatest?: boolean | undefined;
  /** 会话 cwd（缺省 `process.cwd()`） */
  cwd?: string | undefined;
  /** 审批超时（ms；缺省 60_000，兼容旧式顶层键） */
  approvalTimeoutMs?: number | undefined;
  /** 跨帧帧率上限（ms）；0 = 立即出帧，缺省 100（真机 10Hz 合帧） */
  frameIntervalMs?: number | undefined;
  /** 初始主题（旧代顶层 `theme`；`dark` / `light`，非法回落 dark；优先于 colorschema.active） */
  theme?: ThemeId | undefined;
  /** 用户块左缘/回复右缘对称留空（列数 0..20，缺省 4；非法回退默认并告警） */
  messageGutter?: number | undefined;
  /** herdr 面板状态上报配置（旧版 `herdr-integration` 口径；未在 herdr 内时整段空转） */
  herdr?: TuiHerdrConfig | undefined;
}

/** `ctx.agents` 的结构面（只取本包需要的三项：建 / 恢复 / 按会话 id 取 agent）。 */
interface AgentsFace {
  create?(options: {
    sessionId: string;
    meta?: { cwd?: string };
    agentOptions?: Record<string, unknown>;
  }): Promise<unknown>;
  resume?(options: {
    resumeSessionId: string;
    agentOptions?: Record<string, unknown>;
  }): Promise<unknown>;
  /** 回合审查反馈注入用：按会话 id 取 live agent（缺失时注入跳过并告警一次） */
  get?(sessionId: string): unknown;
}

/** 宿主 `systemPrompt` 面的结构视图（符号规范指南段注册用）。 */
interface SystemPromptFace {
  section?(section: {
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
  }): unknown;
}

/**
 * `ctx.sessionQuery` 的结构面（`-c` 会话列举用）。
 *
 * 真实方法名是 `listSessions(): Promise<SessionRecord[]>`（`@deepseek-ai/dsh-session-query`），
 * 每条记录是 `{ header, live, persisted }`，会话 id 在 `header.id`、启动目录在 `header.cwd`；
 * 回执按宿主保证的「newest-first」顺序给（创建时间序，非编辑时间序，见 `lastEventTime`）。
 */
interface SessionQueryFace {
  listSessions?(): Promise<readonly SessionRecordFace[]>;
  /** 轻量逐事件记录（编辑时间取末条 `time`；缺失回退 `createdAt`）。 */
  listEvents?(sessionId: string): Promise<readonly unknown[]>;
}

/** 会话记录（宿主 `SessionRecord` 的结构面：只取本包用到的字段）。 */
interface SessionRecordFace {
  /** 会话头：`origin` 为宿主 `SessionOrigin`（`-c` 排除 `side`；`rewind` 保留）。 */
  header?:
    | {
        id?: unknown;
        cwd?: unknown;
        createdAt?: unknown;
        origin?: unknown;
      }
    | undefined;
  /** 该会话当前是否活在 `ctx.sessions` 里：活着的会话不能 resume（别处正占着）。 */
  live?: unknown;
  /** 该会话是否已被持久化后端登记：未登记的会话重启后无从恢复。 */
  persisted?: unknown;
}

/**
 * `ctx.cPath` 的结构面（`-c` 的回落列举用）。
 *
 * `sessionQuery` 始终未挂载或读不出记录时改读会话目录：`cPath.listSessions({ cwd })`
 * 只读磁盘、按目录 mtime 倒序（2026-12-14 真机复现后的回落路径）。
 */
interface CPathFace {
  listSessions?(options?: {
    readonly cwd?: string | undefined;
  }): Promise<readonly SessionDirEntryFace[]>;
}

/** 一个会话目录条目（`cPath.listSessions` 的回执）。 */
interface SessionDirEntryFace {
  sessionId?: unknown;
  /** 会话目录绝对路径（`cPath` 回执带；用于 `-c` 回落 best-effort 读首行判 side）。 */
  dir?: unknown;
  /** 目录 mtime（ms；`cPath` 按它倒序回执）。 */
  mtimeMs?: unknown;
}

/** 会话句柄（`agents.create` / `agents.resume` 的返回；本文件不再自行释放，交 App 托管）。 */

/** 装配选项（插件入口与测试共用）。 */
export interface AssembleOptions {
  ctx: unknown;
  config?: TuiPluginConfig | undefined;
  /** 测试注入：替代真实终端 renderer */
  renderer?: Renderer | undefined;
  /** 测试注入：herdr 握手环境变量（缺省 `process.env`；用例传空对象隔离环境） */
  env?: NodeJS.ProcessEnv | undefined;
}

/** 装配结果。 */
export interface Assembly {
  app: App;
  /** 收尾（幂等） */
  dispose: (options?: { exit?: boolean }) => void;
}

/**
 * 启动主题解析（纯函数）：`tui.config.json` 的 theme 段 → 调色板注册表 + 启动默认主题。
 * 配置缺失 / theme 段缺省一律回内置兜底快照（逐字段回退在 `renderer/theme-config.ts`）。
 */
export function resolveStartupThemes(
  config: TuiConfig = loadTuiConfig(),
): ResolvedThemes {
  return resolveThemes(config.theme);
}

/** 审批超时缺省值（ms）：1 min，与旧代 `APPROVAL_TIMEOUT_DEFAULT_MS` 同口径。 */
export const APPROVAL_TIMEOUT_DEFAULT_MS = 60_000;

/**
 * 审批超时取用链（旧代 main.ts:682-687 同口径）：`tui.config.json` 的
 * `approval.timeoutMs`（归一化后 ≥ 1000）> 宿主插件 config 的 `approvalTimeoutMs`
 * > 缺省 1 min。结果同时供审批桥的裁定定时器与 App 的倒计时使用，二者同源、不漂移。
 */
export function resolveApprovalTimeoutMs(
  configFileMs: number | undefined,
  pluginConfigMs: number | undefined,
): number {
  return configFileMs ?? pluginConfigMs ?? APPROVAL_TIMEOUT_DEFAULT_MS;
}

/** 跨帧帧率上限默认值（ms）：真实接线压到 10Hz（旧代 main.ts:239-241 同口径）。 */
export const DEFAULT_FRAME_INTERVAL_MS = 100;

/** `ctx.agentDefaultModel` 的结构面（宿主 `@deepseek-ai/dsh-agent-default-model`）。 */
interface AgentDefaultModelFace {
  currentSelection?(): ModelSelectionFace | undefined;
}

/** 模型选择（provider / model 必填，effort 可选）。 */
interface ModelSelectionFace {
  provider?: unknown;
  model?: unknown;
  reasoningEffort?: unknown;
}

/**
 * 会话初始模型路由（`AgentOptions`）：宿主 `agent-default-model` 只是配置持有者
 * （`@deepseek-ai/dsh-agent-default-model` 的 `currentSelection()`），**不会**把选择写进 agent。
 * `agents.create` / `agents.resume` 不带 route 时，agent 的 `model.current()` 为 undefined，
 * 宿主在首个 pre-step 抛 `has no provider/model`，而该错误在 driver 边界被吞掉 —— 表现为
 * 「提交后无回合、无报错」。故建会话前必须显式取一次路由（旧代 `TUI/src/main.ts:790-820` 同口径）。
 *
 * @param ctx 宿主 context（用局部结构类型，不 import 宿主包）
 * @param warnOnce 同一 key 只报一次的告警出口；路由为空时提示一句
 * @returns 可空对象：`{ provider, model, reasoningEffort? }`，缺 provider/model 时回 `{}`
 */
export function resolveModelRoute(
  ctx: unknown,
  warnOnce?: (key: string, message: string) => void,
): StartupModelRoute {
  const service = readService<AgentDefaultModelFace>(ctx, "agentDefaultModel");
  let selection: ModelSelectionFace | undefined;
  try {
    selection = service?.currentSelection?.();
  } catch {
    selection = undefined;
  }
  const provider =
    typeof selection?.provider === "string" ? selection.provider : "";
  const model = typeof selection?.model === "string" ? selection.model : "";
  if (provider === "" || model === "") {
    warnOnce?.(
      "model-route-empty",
      "agentDefaultModel 未给出 provider/model：agent 将无法发起请求（宿主 pre-step 会报 has no provider/model）",
    );
    return {};
  }
  const reasoningEffort =
    typeof selection?.reasoningEffort === "string" &&
    selection.reasoningEffort !== ""
      ? selection.reasoningEffort
      : undefined;
  return {
    provider,
    model,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  };
}

/**
 * 纯装配：解析参数、建会话、建 renderer 与 App、订阅宿主事件。
 * 任何宿主面缺失都降级（告警一次），不抛错给宿主。
 */
export async function assemble(options: AssembleOptions): Promise<Assembly> {
  const { ctx } = options;
  const config = options.config ?? {};
  const warn = pickWarn(ctx, name);
  const warnOnce = createWarner(warn);

  const agents = readService<AgentsFace>(ctx, "agents");
  const createAgent = agents?.create;
  if (agents === undefined || typeof createAgent !== "function") {
    throw new Error("ctx.agents.create 不可用（缺 dsh-agent-loop）");
  }

  // 配置来源（与旧代同口径）：**profile patch > 包内 `tui.config.json` > 内置默认**。
  // patch 是 `cordis.patch.yml` 里 `- id: tui` 的 config（layout / notify / session /
  // approval 逐段浅合并，主题段叫 `colorschema`）；文件只作开发期兜底。
  // 旧 `localLog` 段已按 c_log / shell.log 替代方案移除，不再解析。
  const fileConfig = loadTuiConfig();
  const mergedConfig = mergeTuiConfig(fileConfig, config);
  const themeConfig = resolveStartupThemes(mergedConfig);
  for (const message of themeConfig.warnings) {
    warnOnce(`theme:${message}`, message);
  }
  // 顶层 `theme`（旧代 DshTuiConfig.theme）：优先于 colorschema.active；非法值回落 dark
  const startupTheme =
    config.theme === undefined
      ? themeConfig.active
      : normalizeThemeId(config.theme);
  // 展示段（messageGutter）：非法值回退默认 4 并告警一次
  const display = normalizeTuiDisplayConfig(config, (message) =>
    warnOnce("display-config", message),
  );
  // 符号规范（旧代 symbol-normalizer 并入 TUI）：配置归一（非法值回退缺省并告警），
  // 造服务面运行体并提供给宿主（外部消费者可 `ctx.get("symbolNormalizer")`）。
  const symbolRules = normalizeSymbolNormalizerConfig(
    mergedConfig.symbolNormalizer,
    (message) => warnOnce("symbol-config", message),
  );
  const symbolReviewer = new SymbolReviewer({ rules: symbolRules });
  const symbolRuntime = createSymbolNormalizerRuntime(symbolRules, {
    sessions: () => symbolReviewer.sessionCount(),
    warn: (message) => warnOnce("symbol", message),
  });
  provideService(ctx, "symbolNormalizer", symbolRuntime.service, (message) =>
    warnOnce("symbol-provide", message),
  );

  // 启动参数：命令行（宿主内层参数）优先于插件 config
  const startup = parseStartupArgs(readCmdlineArgs(ctx));
  const resumeId = startup.resume ?? config.resume;
  const wantContinue = startup.continueLatest || config.continueLatest === true;
  // 初始模型路由：基线取宿主 `agentDefaultModel`；启动参数（`--provider` / `--model` /
  // `--effort`）在基线之上覆盖（命令行 > 基线），见 `planStartupRoute`。
  // 显式给了模型参数时，缺路由告警按合并后的路由判定（避免「--model 已给全」仍报空路由）。
  const hasStartupModel =
    startup.provider !== undefined ||
    startup.model !== undefined ||
    startup.effort !== undefined;
  const baseRoute = resolveModelRoute(
    ctx,
    hasStartupModel ? undefined : warnOnce,
  );
  const startupPlan = planStartupRoute(baseRoute, startup);
  const agentOptions: Record<string, unknown> = { ...startupPlan.route };
  if (
    hasStartupModel &&
    (startupPlan.route.provider === undefined ||
      startupPlan.route.model === undefined)
  ) {
    warnOnce(
      "model-route-empty",
      "启动参数未构成完整模型路由（缺 provider / model）：agent 将无法发起请求（宿主 pre-step 会报 has no provider/model）",
    );
  }
  const cwd = config.cwd ?? process.cwd();

  let handle: unknown;
  // 启动即恢复（`--resume` / `-c`）：App 据此在首帧后补一次历史重放
  let resumedAtLaunch = false;
  if (resumeId !== undefined && resumeId !== "") {
    handle = await resumeSession(agents, resumeId, agentOptions, warnOnce);
    resumedAtLaunch = handle !== undefined;
  }
  if (handle === undefined && wantContinue) {
    const target = await recentSessionId(ctx, cwd);
    if (target !== undefined) {
      handle = await resumeSession(agents, target, agentOptions, warnOnce);
      resumedAtLaunch = handle !== undefined;
    } else {
      warnOnce(
        "continue-unavailable",
        "-c / --continue：拿不到最近会话（sessionQuery 与 cPath 会话目录都不可用或无记录），改为新建会话",
      );
    }
  }
  if (handle === undefined) {
    handle = await withAgentFactory(() =>
      createAgent.call(agents, {
        sessionId: `tui-${randomSessionSuffix()}`,
        meta: { cwd },
        agentOptions,
      }),
    );
  }

  const agent = (handle as { agent?: unknown } | undefined)?.agent;
  const sessionId = asAgentLike(agent)?.session.id;
  // 启动模型预置（同步，早于 App 启动与任何后续 await）：会话开局 / 恢复的 `session-start`
  // steer 注入会立刻起回合并发请求，等 App 启动后再切只对第二个请求生效；恢复会话的记录
  // 选择会压过 agentOptions，必须显式 select。缺字段按宿主当前选择补齐。
  const startupPinned = planStartupSelection(
    readAgentSelection(agent),
    startupPlan.override,
  );
  presetAgentModel(agent, startupPinned, warnOnce);
  const renderer =
    options.renderer ?? createRenderer({ themes: themeConfig.themes });
  // 初始句柄交给 App 托管：首次 /new、/session 切换与退出/卸载统一释放（避免旧句柄常驻 live）
  const initialHandle = asAgentSessionHandle(handle);
  const approvalTimeoutMs = resolveApprovalTimeoutMs(
    mergedConfig.approval?.timeoutMs,
    config.approvalTimeoutMs,
  );
  // herdr 上报器在 App 建成后创建；App 的会话切换回调经此闭包转交（切换 / 新建成功即同步）
  let herdr: HerdrStatusReporter | undefined;
  // 本地提示与外部日志行的共享缓冲：App 写入 tui / runtime，c_log 读同一实例（仅当前进程）
  const localNotices = new LocalNoticeBuffer();
  const app = new App({
    renderer,
    agent,
    localNotices,
    ...(initialHandle === undefined ? {} : { initialHandle }),
    themeId: startupTheme,
    ...(mergedConfig.notify?.enabled === undefined
      ? {}
      : { notifyEnabled: mergedConfig.notify.enabled }),
    ...(mergedConfig.notify?.idleThresholdMs === undefined
      ? {}
      : { notifyIdleThresholdMs: mergedConfig.notify.idleThresholdMs }),
    // 合并后的 layout 段（patch 优先于包内文件）：状态列宽分母 / 回合区高与排列 / 底部两行高
    ...(mergedConfig.layout === undefined
      ? {}
      : { layout: mergedConfig.layout }),
    cwd,
    messageGutter: display.messageGutter,
    // 空会话自动清理（旧代缺省开启：未配置即 true）
    autoCleanEmpty: mergedConfig.session?.autoCleanEmpty ?? true,
    ...(sessionId === undefined ? {} : { sessionId }),
    onSessionChange: (id) => herdr?.onActiveSession(id),
    // /new 与 /session 切换也走 agents.create / agents.resume：沿用同一模型路由
    ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
    boundary: () => readService<unknown>(ctx, "cBoundary"),
    // 标题栏 plan 段位来源（本仓 cFlow 服务面；缺失时按灰）
    cFlow: () => readService<unknown>(ctx, "cFlow"),
    // 命令面：目录与补全候选来自 cCommand；slash 行派发走宿主命令表
    cCommand: () => readService<unknown>(ctx, "cCommand"),
    commands: () => readService<unknown>(ctx, "commands"),
    // 配置/设置面：/settings 只读展示、/config 经 configEditor.edit 写 profile patch
    settings: () => readService<unknown>(ctx, "settings"),
    configEditor: () => readService<unknown>(ctx, "configEditor"),
    // 符号规范服务（TUI 自提供：/symbol-unify 归一与审查提示；对外经 ctx.get 可读）
    symbolNormalizer: () => symbolRuntime.service,
    // `@` 文件提及候选（宿主 fileReferences，本 profile 由 file-reference-local 提供；缺失则整特性关闭）
    fileReferences: () => readService<unknown>(ctx, "fileReferences"),
    // 模型选择面板：目录与推理元数据来自宿主 llm；会话无记录时回落 agentDefaultModel
    llm: () => readService<unknown>(ctx, "llm"),
    agentDefaultModel: () => readService<unknown>(ctx, "agentDefaultModel"),
    // 状态选项面板：/policy 写宿主审批服务；/permission 读宿主预设目录
    approval: () => readService<unknown>(ctx, "approval"),
    permissionPresets: () => readService<unknown>(ctx, "permissionPresets"),
    // 历史会话面板：切换 / 新建走 agents，列表与内容走 sessionQuery，live 判定走 sessions
    agents: () => readService<unknown>(ctx, "agents"),
    sessionQuery: () => readService<unknown>(ctx, "sessionQuery"),
    sessions: () => readService<unknown>(ctx, "sessions"),
    // 会话标题写面（/rename → sessionTitle.rename；缺失时命令只提示不可用）
    sessionTitle: () => readService<unknown>(ctx, "sessionTitle"),
    // 共享列表面板族的数据面（缺面时对应命令只 warn，不开空面板）
    cMemory: () => readService<unknown>(ctx, "cMemory"),
    cGuide: () => readService<unknown>(ctx, "cGuide"),
    cConstrain: () => readService<unknown>(ctx, "cConstrain"),
    cSync: () => readService<unknown>(ctx, "cSync"),
    // 状态列 Jobs / Agents 两块的数据面（缺面时该块整块省略）
    jobs: () => readService<unknown>(ctx, "jobs"),
    subagents: () => readService<unknown>(ctx, "subagents"),
    // 面板族新增数据面：/skills、/tools、/search（缺面时对应命令只 warn，不开空面板）
    skills: () => readService<unknown>(ctx, "skills"),
    tools: () => readService<unknown>(ctx, "tools"),
    web: () => readService<unknown>(ctx, "web"),
    // 状态行 cache 段判定着色（宿主缓存命中监控；缺面不着色）
    cacheHitMonitor: () => readService<unknown>(ctx, "cacheHitMonitor"),
    // Agent Teams 生效开关（标题栏 team 符号）：服务面 `agentTeams`，调用时绑定本会话 agent
    agentTeams: () => readAgentTeams(ctx),
    // c-push 推进模式（仅供标题栏靶子探针经 readPush 读 `status().mode`；
    // 时钟符号已与 c-push 解绑，不再读取该服务）
    cPush: () => readService<unknown>(ctx, "cPush"),
    // profile 目录（宽度符号列表落盘位置）：宿主 `profileContext.dir`；独立启动时无此服务 → 不落盘
    profileDir: readProfileDir(ctx),
    // `$` 模式执行前复查面（security-guard；缺失时 fail-open 放行并告警一次）
    guard: () => readService<unknown>(ctx, "guard"),
    resumedAtLaunch,
    warn,
    // 审批超时：合并后的 approval.timeoutMs > 旧式顶层 approvalTimeoutMs > 缺省 60s；
    // 始终传入，使倒计时与审批桥的自动裁定定时器同源（旧代 main.ts:995-998 同口径）
    approvalTimeoutMs,
    // 跨帧帧率上限：真机默认 10Hz（旧代 main.ts:239-241）；显式 0 才立即出帧
    frameIntervalMs: config.frameIntervalMs ?? DEFAULT_FRAME_INTERVAL_MS,
  });

  const unbinds: (() => void)[] = [];
  // 符号规范指南段（旧代 symbol-normalizer/guide）：静态保持经宿主 systemPrompt.section 注册
  // （order 4000、interpolate: false）；injectGuide=false 不注册，缺面 / 抛错只告警一次。
  if (symbolRules.injectGuide) {
    const systemPrompt = readService<SystemPromptFace>(ctx, "systemPrompt");
    if (
      systemPrompt === undefined ||
      typeof systemPrompt.section !== "function"
    ) {
      warnOnce(
        "symbol-guide",
        "systemPrompt 不可用，符号规范指南段未注册（审查与归一仍生效）",
      );
    } else {
      try {
        const stopSection = systemPrompt.section({
          name: SYMBOL_GUIDE_SECTION_NAME,
          order: SYMBOL_GUIDE_SECTION_ORDER,
          text: buildSymbolGuide(symbolRules),
          interpolate: false,
        });
        if (typeof stopSection === "function") {
          unbinds.push(stopSection as () => void);
        }
      } catch (error) {
        warnOnce("symbol-guide", `符号规范指南段注册失败：${String(error)}`);
      }
    }
  }
  // herdr 面板状态上报（旧版 `herdr-integration` 语义）：握手变量齐全才启用，否则空转；
  // 审批 / 问答应答处包住 `trackBlocked`，不认领请求、不影响面板与真实裁定。
  const reporter = createHerdrStatusReporter({
    ctx,
    config: config.herdr,
    env: options.env,
    activeSessionId: () => app.state.activeSessionId,
    warn: (message: string): void => warnOnce(`herdr:${message}`, message),
  });
  herdr = reporter;
  if (sessionId !== undefined) reporter.onActiveSession(sessionId);
  unbinds.push(
    onHostEvent(ctx, "session/event", (session, event) => {
      reporter.onSessionEvent(session, event);
      app.onSessionEvent(session, event);
    }),
  );
  unbinds.push(
    onHostEvent(ctx, "agent/assistant-stream", (payload) => {
      app.onAssistantFrame(payload);
    }),
  );
  unbinds.push(
    onHostEvent(ctx, "agent/status", (payload) => {
      reporter.onAgentStatus(payload);
      app.onAgentStatus(payload);
    }),
  );
  // 子代理生命周期（`subagent/start` / `subagent/end` 是 cordis 总线事件，不在 session/event 里）：
  // 立刻补一拍状态列 Agents 块与 /agents 面板，1 秒节拍只作兜底
  for (const name of ["subagent/start", "subagent/end"] as const) {
    unbinds.push(
      onHostEvent(ctx, name, () => {
        app.onSubagentActivity();
      }),
    );
  }
  // goal 自动续轮开关（`goal/activation-changed` 总线事件，进程本地）：状态列 Goal 块的 ⟳
  unbinds.push(
    onHostEvent(ctx, "goal/activation-changed", (payload) => {
      app.onGoalActivation(payload);
    }),
  );
  // 审批应答链：waterfall 应答者（返回裁定词即裁定；无人应答由宿主 fail-closed）
  unbinds.push(
    onHostEvent(ctx, "approval/request", (request, next) =>
      reporter.trackBlocked("approval", "waiting for approval", () =>
        app.approvalAnswerer(
          request,
          next as () => Promise<
            "allowed-once" | "rejected" | "cancelled" | "unavailable"
          >,
        ),
      ),
    ),
  );
  // 问答应答链：waterfall 应答者（返回整批答案即占用请求；无人应答由宿主报 NO_PROVIDER）
  unbinds.push(
    onHostEvent(ctx, "user-questions/request", (request, next) =>
      reporter.trackBlocked("ask-user", "waiting for user", () =>
        app.questionAnswerer(request, next as () => Promise<QuestionAnswer>),
      ),
    ),
  );

  app.start();
  // 启动参数模型落地：目录校验、effort 回退与状态行 / notice 回显（异步，不阻塞首帧）
  if (hasStartupModel) {
    void app.applyStartupModel({
      ...(startup.provider === undefined ? {} : { provider: startup.provider }),
      ...(startup.model === undefined ? {} : { model: startup.model }),
      ...(startup.effort === undefined ? {} : { effort: startup.effort }),
      ...(startupPinned === undefined ? {} : { pinned: startupPinned }),
    });
  }
  // 模型面工具 `c_log`（$ 命令记录 / 宿主 notice 历史 / 本地提示缓冲）：经 cTool 登记，缺面只告警一次
  const disposeCLogTool = registerCLogTool({
    ctx,
    ...(sessionId === undefined ? {} : { sessionId }),
    warn: warnOnce,
    localNotices,
  });
  let disposed = false;
  // TUI 本地旁路（不经 App 的单活跃会话过滤）：自动会话标题的提交记账（旧代
  // `session-title-cutoff` 语义收进 TUI）与符号规范回合审查（旧代 symbol-normalizer 并入）
  // 共用一条 `session/event` 订阅——上面那条会转给 App 且按活跃会话过滤，不能共用。
  // 标题记账只认 `tool/call` 的命令文本（seq 取事件信封）；符号审查按会话累积
  // `assistant/message` 正文并在 `turn/end` 结算（代码段豁免 / 逐符号冷却 / 合并反馈 /
  // warnModel）；`/symbol-unify` off 时不审查不注入；命中推 onReview（App 写提示），反馈经
  // `agents.get(sessionId).followup` 延后一拍注入（等宿主 agent 空闲，避开 turn/end 收尾竞态）。
  const cutoffTracker = new CommitCutoffTracker();
  const symbolTurns = new Map<string, string[]>();
  unbinds.push(
    onHostEvent(ctx, "session/event", (session, event) => {
      const payload = event as
        { type?: unknown; seq?: unknown; data?: unknown } | null | undefined;
      if (payload === null || typeof payload !== "object") return;
      const eventSessionId = (session as { id?: unknown } | null | undefined)
        ?.id;
      if (typeof eventSessionId !== "string" || eventSessionId === "") return;
      if (payload.type === "tool/call") {
        const data = payload.data as { arguments?: unknown } | undefined;
        if (isCommitCall(data?.arguments)) {
          cutoffTracker.note(eventSessionId, Number(payload.seq));
        }
        return;
      }
      if (payload.type === "turn/start") {
        symbolTurns.delete(eventSessionId);
        return;
      }
      if (payload.type === "assistant/message") {
        const data = payload.data;
        const text = assistantMessageText(
          data !== null && typeof data === "object"
            ? (data as Record<string, unknown>)
            : {},
        );
        if (text === "") return;
        const parts = symbolTurns.get(eventSessionId);
        if (parts === undefined) symbolTurns.set(eventSessionId, [text]);
        else parts.push(text);
        return;
      }
      if (payload.type !== "turn/end") return;
      const parts = symbolTurns.get(eventSessionId);
      symbolTurns.delete(eventSessionId);
      if (parts === undefined || parts.length === 0) return;
      // 开关 off：原样、不替换不提醒（与 /symbol-unify 文案一致）
      if (!app.state.symbolUnify) return;
      const result = symbolReviewer.review(eventSessionId, parts.join("\n"));
      if (result === null) return;
      symbolRuntime.emitReview({ sessionId: eventSessionId, ...result });
      if (result.feedback === null) return;
      void followupAfterIdle({
        agents,
        sessionId: eventSessionId,
        message: buildInjectedUserMessage(
          result.feedback,
          SYMBOL_FEEDBACK_SOURCE_KIND,
        ),
        shouldInject: () => app.state.symbolUnify,
        warn: warnOnce,
      });
    }),
  );
  // 唯一标题 provider（base 层 `session-title-llm` 已由 cordis.patch.yml 禁用）：缺服务 /
  // 已有 provider 只告警一次；注销句柄随 unbinds 在卸载处执行。
  unbinds.push(
    registerTitleProvider(ctx, {
      provider: buildTitleProvider({
        ctx,
        tracker: cutoffTracker,
        warn: (message: string): void => warnOnce("title-provider", message),
      }),
      warn: (message: string): void => warnOnce("title-provider", message),
    }),
  );
  // 配置热更新（旧代 main.ts:1302-1309 同口径）：按宿主 rc.4 两参 waterfall
  // `(resolvedConfig, next)` 监听 `internal/update`，不调 `next` 即否决重建；`theme` 就地
  // 应用、其余键提示需重启，比较基准由 handler 自持。钩子注册到本 fiber。
  const configSink: LiveConfigSink = {
    apply: (patch) => {
      if (patch.theme !== undefined) app.applyLiveTheme(patch.theme);
    },
    notice: (text) => app.configNotice(text),
  };
  const offUpdate = (
    ctx as {
      on?: (name: string, cb: unknown) => unknown;
    }
  ).on?.("internal/update", makeConfigHotUpdateHandler(config, configSink));
  if (typeof offUpdate === "function") {
    unbinds.push(offUpdate as () => void);
  }
  const dispose = (teardown?: { exit?: boolean }): void => {
    if (disposed) return;
    disposed = true;
    disposeCLogTool();
    for (const unbind of unbinds) unbind();
    // 上报器收尾：移除 process exit 监听并异步 release（退出路径的同步 release 在 exit 监听里）
    reporter.dispose();
    // 句柄（含初始句柄）由 App 托管释放；不再在此重复释放
    app.dispose(teardown);
  };
  return { app, dispose };
}

/** agent 工厂由宿主 `dsh-agent-loop` 激活时注册；TUI 激活可能早于它，故按 50ms 轮询等一小段。 */
const AGENT_FACTORY_WAIT_MS = 3000;
const AGENT_FACTORY_POLL_MS = 50;

/**
 * `-c` 决策前等待宿主服务的上限（ms）与轮询步进。
 *
 * 服务随插件树**并发装载**：本包 `inject` 只含 `agents` 等四项，`sessionQuery` / `cPath`
 * 可能在 apply 入口尚未挂载。早读拿不到 provider 会把「本可恢复」误判成「无记录」并静默
 * 新建会话（旧代 TUI#19 同款缺陷，根因与修法见 `docs/archived/2026-12-14-tui-continue-dir-fallback.md`）。
 */
const CONTINUE_SERVICE_WAIT_MS = 3000;
const CONTINUE_SERVICE_POLL_MS = 50;
/** 编辑时间探测的并发上限（只对同目录候选做，数量通常个位数）。 */
const CONTINUE_PROBE_CONCURRENCY = 8;

/**
 * 有界等待宿主服务挂载：`read()` 读到即返回；超时仍读不到 → undefined。
 *
 * 只跨过「并发装载窗口」，不阻断启动：始终未挂载时调用方按缺面降级。
 */
export async function waitForHostService<T>(
  read: () => T | undefined,
  timeoutMs: number,
  stepMs = CONTINUE_SERVICE_POLL_MS,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const service = read();
    if (service !== undefined) return service;
    if (Date.now() >= deadline) return undefined;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/**
 * 等宿主 agent 工厂就绪后再建/恢复会话。
 *
 * 宿主 `agents.create` 在工厂未注册时抛 `no agent factory registered`，而插件与
 * `dsh-agent-loop` 的激活顺序不受本包控制；只对该错误做有界重试，其它错误原样抛出。
 */
async function withAgentFactory<T>(run: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + AGENT_FACTORY_WAIT_MS;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      const message = String(error);
      if (!message.includes("no agent factory") || Date.now() >= deadline) {
        throw error;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, AGENT_FACTORY_POLL_MS),
      );
    }
  }
}

/** 尝试恢复会话；失败按告警降级（返回 undefined 交由调用方新建）。 */
async function resumeSession(
  agents: AgentsFace,
  sessionId: string,
  agentOptions: Record<string, unknown>,
  warnOnce: (key: string, message: string) => void,
): Promise<unknown> {
  const resume = agents.resume;
  if (typeof resume !== "function") {
    warnOnce(
      "resume-unavailable",
      "宿主未暴露 agents.resume（无会话持久化），改为新建会话",
    );
    return undefined;
  }
  try {
    return await withAgentFactory(() =>
      resume.call(agents, { resumeSessionId: sessionId, agentOptions }),
    );
  } catch (error) {
    warnOnce(
      `resume-failed:${sessionId}`,
      `恢复会话 ${sessionId} 失败（${String(error)}），改为新建会话`,
    );
    return undefined;
  }
}

/**
 * `-c` / `--continue`：取「当前目录下最近退出的会话」id。
 *
 * 口径照旧代 `pickRecentSession`（旧代 TUI#19，根因与修法见本仓追踪文档）：
 * 同 cwd + 已持久化 + 非活跃 + 编辑时间最新；`origin: "side"` 的侧边对话排除
 * （`rewind` 保留普通会话），显式 `--resume <id>` 不走本路径、不受限。
 * 跨项目继续没有意义，故不做全局回落。
 * 两个来源都随插件树并发装载（本包 `inject` 只含 agents 等四项），故先有界等待服务就绪；
 * 都读不到 → undefined（调用方回落新建会话并告警一次）。
 */
async function recentSessionId(
  ctx: unknown,
  cwd: string,
): Promise<string | undefined> {
  const deadline = Date.now() + CONTINUE_SERVICE_WAIT_MS;
  const query = await waitForHostService(
    () => readableSessionQuery(ctx),
    CONTINUE_SERVICE_WAIT_MS,
  );
  if (query !== undefined) {
    const fromQuery = await recentSessionIdFromQuery(query, cwd);
    if (fromQuery !== undefined) return fromQuery;
  }
  // 回落会话目录：sessionQuery 始终未挂载 / 后端读不出记录时的唯一来源
  const paths = await waitForHostService(
    () => readableCPath(ctx),
    Math.max(0, deadline - Date.now()),
  );
  return paths === undefined
    ? undefined
    : await recentSessionIdFromDir(paths, cwd);
}

/** `sessionQuery` 可用面（缺服务或方法形状不符 → undefined）。 */
function readableSessionQuery(ctx: unknown): SessionQueryFace | undefined {
  const service = readService<SessionQueryFace>(ctx, "sessionQuery");
  return typeof service?.listSessions === "function" ? service : undefined;
}

/** `cPath` 可用面（缺服务或方法形状不符 → undefined）。 */
function readableCPath(ctx: unknown): CPathFace | undefined {
  const service = readService<CPathFace>(ctx, "cPath");
  return typeof service?.listSessions === "function" ? service : undefined;
}

/**
 * 第一条路：宿主 `sessionQuery.listSessions()` 里挑「最近退出」的一条。
 *
 * 过滤四条：同 cwd（跨项目继续无意义）、已持久化（否则重启后无从恢复）、非活跃
 * （活着的会话被别的窗口占着，resume 会失败）、非 side（侧边对话不续接，`rewind` 保留）；
 * 排序按编辑时间（末条事件 `time`，缺失回退 `createdAt`）从晚到早。
 */
async function recentSessionIdFromQuery(
  query: SessionQueryFace,
  cwd: string,
): Promise<string | undefined> {
  let records: readonly SessionRecordFace[];
  try {
    records = (await query.listSessions?.()) ?? [];
  } catch {
    return undefined;
  }
  if (!Array.isArray(records)) return undefined;
  const candidates: ContinueCandidate[] = [];
  for (const record of records) {
    const id = record?.header?.id;
    if (typeof id !== "string" || id === "") continue;
    if (record.header?.origin === "side") continue;
    if (record.header?.cwd !== cwd) continue;
    if (record.persisted !== true) continue;
    if (record.live === true) continue;
    const createdAt = finiteNumber(record.header?.createdAt);
    candidates.push({ id, createdAt, updatedAt: createdAt });
  }
  if (candidates.length === 0) return undefined;
  const times = await mapLimit(candidates, CONTINUE_PROBE_CONCURRENCY, (item) =>
    lastEventTime(query, item.id),
  );
  for (let index = 0; index < candidates.length; index++) {
    const time = times[index];
    const candidate = candidates[index];
    if (candidate !== undefined && time !== undefined)
      candidate.updatedAt = time;
  }
  candidates.sort(byUpdatedDesc);
  return candidates[0]?.id;
}

/**
 * 第二条路：`cPath.listSessions({ cwd })` 读会话目录（按目录 mtime 倒序）。
 *
 * 目录面判不出「活跃 / 已持久化」，故按 mtime 顺序取第一条非 side 候选：条目带 `dir` 时
 * best-effort 读会话日志首行判 `origin === "side"` 并跳过，缺 `dir` / 不可读 / 解析失败
 * 保守保留（回退旧行为）。`cPath` 读不出内容时回 `undefined`。
 */
async function recentSessionIdFromDir(
  paths: CPathFace,
  cwd: string,
): Promise<string | undefined> {
  let entries: readonly SessionDirEntryFace[];
  try {
    entries = (await paths.listSessions?.({ cwd })) ?? [];
  } catch {
    return undefined;
  }
  if (!Array.isArray(entries)) return undefined;
  for (const entry of entries) {
    const id = entry?.sessionId;
    if (typeof id !== "string" || id === "") continue;
    const dir = entry.dir;
    if (typeof dir === "string" && dir !== "" && isSideSessionDir(dir)) {
      continue;
    }
    return id;
  }
  return undefined;
}

/** 续接候选（编辑时间用于排序；`createdAt` 兜底）。 */
interface ContinueCandidate {
  id: string;
  createdAt: number;
  updatedAt: number;
}

/** 编辑时间降序、并列创建时间降序、id 兜底（同旧代 `byUpdatedDesc`）。 */
function byUpdatedDesc(a: ContinueCandidate, b: ContinueCandidate): number {
  return (
    b.updatedAt - a.updatedAt ||
    b.createdAt - a.createdAt ||
    a.id.localeCompare(b.id)
  );
}

/** 会话编辑时间：`listEvents` 末条事件 `time`；无事件 / 读取失败 / 缺面 → undefined。 */
async function lastEventTime(
  query: SessionQueryFace,
  id: string,
): Promise<number | undefined> {
  if (typeof query.listEvents !== "function") return undefined;
  try {
    const events = await query.listEvents(id);
    if (!Array.isArray(events)) return undefined;
    let last: number | undefined;
    for (const event of events) {
      const time = (event as { time?: unknown } | null | undefined)?.time;
      if (typeof time === "number" && Number.isFinite(time)) last = time;
    }
    return last;
  } catch {
    return undefined;
  }
}

/** 有界并发映射：上百份会话日志顺序读会拖慢启动，探测编辑时间按 8 路并发。 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++;
      const item = items[index];
      if (item === undefined) return;
      out[index] = await fn(item);
    }
  };
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

/** 有限数取值：非法 / 缺失一律 0（排序兜底，不影响判据）。 */
function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 新会话 id 后缀（不引入额外依赖：时间戳 + 随机串足够唯一）。 */
function randomSessionSuffix(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 宿主 Agent Teams 服务（`ctx.get("agentTeams")`，dsh-agent-team provide）：标题栏 team 符号的
 * 只读来源。判定时绑定本会话 agent；`isEnabled` 缺失 → undefined（App 侧保持灰）。
 */
function readAgentTeams(ctx: unknown): unknown {
  const service = readService<{ isEnabled?: (agent?: unknown) => unknown }>(
    ctx,
    "agentTeams",
  );
  return typeof service?.isEnabled === "function" ? service : undefined;
}

/**
 * 宿主 profile 目录（`ctx.get("profileContext").dir`）：宽度符号列表的落盘位置。
 * 服务缺失 / 取值异常 → undefined（App 侧不落盘，仍按需实测）。
 */
function readProfileDir(ctx: unknown): string | undefined {
  const service = readService<{ dir?: unknown }>(ctx, "profileContext");
  const dir = service?.dir;
  return typeof dir === "string" && dir !== "" ? dir : undefined;
}

/**
 * 向宿主提供服务面：cordis `ctx.provide` 优先，极简 ctx 退回直接属性挂载；
 * 失败只告警（不阻塞 TUI 启动）。
 */
function provideService(
  ctx: unknown,
  name: string,
  value: unknown,
  warn: (message: string) => void,
): void {
  if (ctx === null || typeof ctx !== "object") {
    warn(`ctx 不可用，服务面 ${name} 未提供`);
    return;
  }
  const record = ctx as Record<string, unknown>;
  const provide = record["provide"];
  try {
    if (typeof provide === "function") {
      (provide as (key: string, val: unknown) => unknown).call(
        ctx,
        name,
        value,
      );
    } else {
      record[name] = value;
    }
  } catch (error) {
    warn(`服务面 ${name} 提供失败：${String(error)}`);
  }
}

/**
 * 宿主加载 bundle 时调用：装配 TUI；失败只告警（不 throw，避免掀翻宿主启动）。
 */
export async function apply(
  ctx: unknown,
  config?: TuiPluginConfig,
): Promise<void> {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[tui] warn: ctx 不可用，TUI 未启动\n");
    return;
  }
  const warn = pickWarn(ctx, name);
  try {
    const assembly = await assemble({ ctx, config });
    // 信号/异常退出兜底（旧代 main.ts:1310-1315 同口径）：进程退出时只恢复终端、不重入
    // process.exit，并释放句柄/写回本地开关快照；正常卸载路径会先移除该监听。
    const exitHook = (): void => {
      assembly.dispose({ exit: false });
    };
    process.once("exit", exitHook);
    const cleanup = (): void => {
      process.removeListener("exit", exitHook);
      assembly.dispose({ exit: false });
    };
    // 卸载不结束进程（exit:false）：HMR / 插件重载会先停掉本行再重建
    if (!attachEffect(ctx, cleanup)) {
      warn("ctx 无 effect：TUI 卸载钩子未登记（宿主停用时需自行调用 dispose）");
    }
  } catch (error) {
    // 宿主 boot 期把 logger 的 warn 收进 startupLogs，成功启动时不输出，故这里直写 stderr
    process.stderr.write(
      `[tui] warn: 装配失败，TUI 未启动：${String(error)}\n`,
    );
    warn(`装配失败，TUI 未启动：${String(error)}`);
  }
}
