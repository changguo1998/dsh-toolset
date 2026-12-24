/**
 * auto-approve 插件入口（DSH bundle 接入面）。
 *
 * 职责：审批链上的自动裁定者 —— 在 `approval/request` 上按优先级自动放行 / 拒绝，未命中交下一位
 *   （TUI 人工面板）；在 `tools/pre-execute` 上记录 `callId → 参数` 并执行不需要参数的拒绝名单，
 *   不提前放行；在 `session/event` 上观测会话 cwd / 请求头 / 工具调用，并供学习层观测人工放行与
 *   执行结果（二期学习层：形态表、审阅与首用回填）。
 * 边界：不调用 guard、不做命令 / 敏感路径硬拒（归 `docs/BACKLOG.md` #2）；自动放行不等于沙箱放行；
 *   不改宿主审批策略 / 沙箱 / TUI 面板。
 * 可选面：`cPath` / `cMemory` / `cCommand` / `llm` / `sessions` / `agents` / `sessionQuery`
 *   均为经 `readService` 受保护读取；会话路由优先观测，其次会话对象的 `requestHeader()`，
 *   最后回退 `events` 数组（不为路由调用 `readEvents()`）。
 */

import { join } from "node:path";

import { createAnswerer } from "./answerer.ts";
import {
  AUDIT_FILE_NAME,
  createAudit,
  type CPathLike,
  type CMemoryLike,
} from "./audit.ts";
import { CallTable } from "./calls.ts";
import { registerAutoApproveCommand } from "./command.ts";
import {
  resolveConfig,
  reviewActive,
  type Config,
  type ResolvedConfig,
} from "./config.ts";
import { FingerprintStore } from "./fingerprint.ts";
import { createGate, identityOf } from "./gate.ts";
import {
  createLearner,
  readAuditCallIds,
  type Learner,
  type LearnHistory,
} from "./learn-observe.ts";
import { FormStore } from "./learn-rules.ts";
import {
  createReviewer,
  runLearnReview,
  type LearnReviewer,
  type LlmLike,
} from "./review.ts";
import { createRuntime, type Runtime } from "./runtime.ts";
import {
  createInstructionReader,
  routeOfSession,
  SessionObserver,
  type SessionEventLike,
  type SessionLike,
} from "./sessions.ts";
import {
  readService,
  type ApprovalOutcome,
  type ApprovalRequestLike,
  type AuditHealth,
  type AutoApproveMode,
  type AutoApproveService,
  type AutoApproveStatus,
  type PreExecuteExecution,
  type PreToolDecision,
} from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "auto-approve";

/**
 * 硬依赖：审批服务（应答者挂载点）与工具运行时（`tools/pre-execute` 水位线）。
 * `llm` / `cPath` / `cMemory` / `cCommand` / `sessions` / `agents` / `sessionQuery`
 * 均为可选面，经 `readService` 受保护读取。
 */
export const inject = ["approval", "tools"];

/** 服务面挂载声明：只读查询与运行态模式切换经 `ctx.get("autoApprove")` 取用。 */
export const provide = ["autoApprove"];

/** 配置契约别名（DSH bundle §0 的 `Config`；无运行时 schema，宿主原样透传）。 */
export type { Config };

/** 会话事件订阅名。 */
const SESSION_EVENT = "session/event";
const PRE_EXECUTE_EVENT = "tools/pre-execute";
const APPROVAL_EVENT = "approval/request";

/** 插件返回的句柄（宿主在卸载时调用 dispose）。 */
export interface AutoApproveBundle {
  dispose(): void;
  /** 只读查询面（与 `provide("autoApprove")` 同一份）。 */
  service: AutoApproveService;
  /** 运行态（测试与诊断用）。 */
  runtime: Runtime;
  /** 学习器（测试、诊断与 `/autoapprove learn` 的写操作句柄）。 */
  learn: Learner;
}

/** 跨包公共类型经包入口 re-export（服务面消费方与旧代口径一致）。 */
export type {
  ApprovalAnswerer,
  AutoApproveMode,
  AutoApproveService,
  AutoApproveStatus,
} from "./types.ts";

/** bundle 入口。 */
export function apply(ctx: unknown, config?: Config): () => void {
  const resolved = resolveConfig(config);
  const warn = createWarner(ctx);
  for (const message of resolved.diagnostics) warn(message);
  const bundle = createBundle(ctx, resolved, warn);
  // 防御式服务面挂载（宿主不消费 `provide` 导出时仍可经 ctx.get 取到）
  const provide = provideOf(ctx);
  if (provide !== undefined) {
    try {
      provide("autoApprove", bundle.service);
    } catch (error) {
      warn(`挂载 autoApprove 服务面失败：${String(error)}`);
    }
  }
  recordApply(ctx, resolved, bundle.service);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    bundle.dispose();
  };
}

/** 创建完整运行时（含服务面）；`apply` 与测试共用。 */
export function createBundle(
  ctx: unknown,
  resolved: ResolvedConfig = resolveConfig(undefined),
  warn: (message: string) => void = createWarner(ctx),
): AutoApproveBundle {
  const calls = new CallTable(resolved.callTableCapacity);
  const sessions = new SessionObserver();
  const fingerprints = new FingerprintStore(resolved.fingerprintCapacity);
  const forms = new FormStore(resolved.formCapacity);
  const cPath = readService<CPathLike>(ctx, "cPath");
  // 真实 cordis 里 c-memory 带 inject（cTool / cCommand / cPath），既晚于本包 apply，
  // 其服务对未声明 inject 的插件上下文也经 ctx.get 不可见；用 ctx.inject 晚绑定，
  // c-memory 就绪后再取。极简 ctx / 单测无 inject 时回落 readService 现取。
  let injectedMemory: CMemoryLike | undefined;
  const cMemory = (): CMemoryLike | undefined =>
    injectedMemory ?? readService<CMemoryLike>(ctx, "cMemory");
  const injectFace = (
    ctx as {
      inject?: (deps: string[], callback: (scope: unknown) => void) => unknown;
    }
  ).inject;
  if (typeof injectFace === "function") {
    try {
      injectFace.call(ctx, ["cMemory"], (scope) => {
        injectedMemory = readService<CMemoryLike>(scope, "cMemory");
      });
    } catch {
      // 晚绑定注册失败时保持回落读取；项目份降级为跳过，不影响会话审计与裁定
    }
  }
  const audit = createAudit({
    cPath,
    cMemory,
    projectEnabled: resolved.audit.project,
    maxBytes: resolved.audit.maxBytes,
    warn,
  });
  const reviewer = createReviewer({
    llm: readService<LlmLike>(ctx, "llm"),
    config: resolved,
    route: (sessionId) => lastRoute(ctx, sessions, sessionId),
  });
  const runtime = createRuntime({
    config: resolved,
    context: { config: resolved, fingerprints, audit, reviewer, warn },
    calls,
    sessions,
    audit,
    warn,
  });
  const learnReviewer = learnReviewerOf(ctx, sessions, reviewer, resolved);
  const learnHistory = historyOf(ctx, resolved);
  const learner = createLearner({
    config: resolved,
    calls,
    sessions,
    forms,
    fingerprints,
    isActive: () => resolved.enabled && runtime.mode !== "off",
    ...(learnReviewer === undefined ? {} : { reviewer: learnReviewer }),
    warn,
    log: createLogger(ctx),
    ...(learnHistory === undefined ? {} : { history: learnHistory }),
  });
  // 判定上下文与学习层互指：判定要查形态表 / 触发回填，学习器要读运行态模式
  runtime.context.forms = forms;
  runtime.context.learn = learner;
  const instructions = createInstructionReader();
  const answerer = createAnswerer(runtime, {
    instructionsFor: instructions,
    sessionOf: (sessionId) => sessionOf(ctx, sessionId),
  });
  // gate 实例创建一次复用（记录 callId → 参数表与不需要参数的拒绝名单）
  const gate = createGate(runtime);

  const detach: Array<() => void> = [];
  const on = onOf(ctx);
  if (on !== undefined) {
    bind(
      detach,
      on(SESSION_EVENT, (...args: unknown[]) => {
        const session = recordOf(args[0]);
        const sessionId =
          typeof session?.["id"] === "string" ? session["id"] : undefined;
        const event = args[1];
        if (sessionId === undefined || event === undefined || event === null) {
          return;
        }
        const cwd = recordOf(session?.["header"])?.["cwd"];
        sessions.setCwd(sessionId, typeof cwd === "string" ? cwd : undefined);
        sessions.observe(sessionId, event as SessionEventLike);
        learner.observe(sessionId, event as SessionEventLike);
      }),
    );
    bind(
      detach,
      on(PRE_EXECUTE_EVENT, (...args: unknown[]) => {
        const exec = args[0] as PreExecuteExecution;
        const next = args[1] as () =>
          PreToolDecision | Promise<PreToolDecision>;
        return gate(exec, next);
      }),
    );
    // 普通注册（非 prepend）：未命中 `await next()` 落 TUI 人工面板
    bind(
      detach,
      on(APPROVAL_EVENT, (...args: unknown[]) => {
        const req = args[0] as ApprovalRequestLike;
        const next = args[1] as () => Promise<ApprovalOutcome>;
        return answerer(req, next);
      }),
    );
  }

  const service: AutoApproveService = {
    status(): AutoApproveStatus {
      return statusOf(
        resolved,
        runtime,
        audit.health(),
        fingerprints,
        forms,
        learner,
      );
    },
    recent(n = 10) {
      return audit.recent(n);
    },
    fingerprints() {
      return fingerprints.list();
    },
    forms(sessionId?: string) {
      return forms.list(sessionId);
    },
    setMode(mode: AutoApproveMode) {
      runtime.mode = mode;
    },
  };

  const commandOff = registerAutoApproveCommand({
    ctx,
    service,
    clearFingerprints: () => {
      const before = fingerprints.size();
      fingerprints.clear();
      return before;
    },
    warn,
    defaultLogLines: 10,
    learn: {
      isEnabled: () => learner.isEnabled(),
      setEnabled: (on) => learner.setEnabled(on),
      undo: (hash) => forms.remove(hash, activeSessionId(ctx)),
      clear: () => forms.clear(activeSessionId(ctx)),
    },
    sessionId: () => activeSessionId(ctx),
  });
  detach.push(commandOff);

  let disposed = false;
  return {
    service,
    runtime,
    learn: learner,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const off of detach.splice(0)) {
        try {
          off();
        } catch (error) {
          warn(`撤销监听器失败：${String(error)}`);
        }
      }
      learner.dispose();
      runtime.dispose();
    },
  };
}

/** 监听器返回值归一为 disposer。 */
function bind(target: Array<() => void>, handle: unknown): void {
  if (typeof handle === "function") target.push(handle as () => void);
}

/** 取宿主 `on` 绑定（`ctx.on` 缺失或非函数时返回 undefined，跳过绑定）。 */
function onOf(
  ctx: unknown,
):
  | ((event: string, listener: (...args: unknown[]) => unknown) => unknown)
  | undefined {
  const record = recordOf(ctx);
  if (record === undefined) return undefined;
  let on: unknown;
  try {
    on = record["on"];
  } catch {
    return undefined;
  }
  if (typeof on !== "function") return undefined;
  return (event, listener) =>
    (on as (...args: unknown[]) => unknown).call(ctx, event, listener);
}

/** 取宿主 `provide` 绑定（缺失或非函数时返回 undefined）。 */
function provideOf(
  ctx: unknown,
): ((key: string, value: unknown) => unknown) | undefined {
  const record = recordOf(ctx);
  if (record === undefined) return undefined;
  let provide: unknown;
  try {
    provide = record["provide"];
  } catch {
    return undefined;
  }
  if (typeof provide !== "function") return undefined;
  return (key, value) =>
    (provide as (...args: unknown[]) => unknown).call(ctx, key, value);
}

/** 取宿主 logger 的信息出口（缺面、形状不符或取具名 logger 抛错时返回 undefined）。 */
function loggerOf(ctx: unknown): { info(message: string): void } | undefined {
  const record = recordOf(ctx);
  if (record === undefined) return undefined;
  try {
    const logger = record["logger"];
    if (typeof logger !== "function") return undefined;
    const scoped = (logger as (namespace: string) => unknown).call(ctx, name);
    const info =
      scoped !== null &&
      (typeof scoped === "object" || typeof scoped === "function")
        ? (scoped as { info?: unknown }).info
        : undefined;
    if (typeof info !== "function") return undefined;
    return {
      info(message: string): void {
        (info as (text: string) => void).call(scoped, message);
      },
    };
  } catch {
    return undefined;
  }
}

/** 告警出口：宿主 logger 优先，缺面或抛错时回落 stderr（`[auto-approve] warn: ...`）。 */
export function createWarner(ctx: unknown): (message: string) => void {
  const logger = loggerOf(ctx);
  return (message: string) => {
    const text = `[${name}] warn: ${message}`;
    try {
      if (logger !== undefined) logger.info(text);
      else process.stderr.write(`${text}\n`);
    } catch {
      process.stderr.write(`${text}\n`);
    }
  };
}

/** 信息日志出口（启动日志等一次性提示；与告警同出口，缺 logger 时回落 stderr）。 */
function createLogger(ctx: unknown): (message: string) => void {
  const logger = loggerOf(ctx);
  return (message: string) => {
    try {
      if (logger !== undefined) logger.info(message);
      else process.stderr.write(`[${name}] ${message}\n`);
    } catch {
      process.stderr.write(`[${name}] ${message}\n`);
    }
  };
}

/**
 * 学习审阅器：路由沿用运行时审查的同一条解析（显式 `review.provider/model` 覆盖，否则跟随会话），
 * 提示与解析换成学习专用口径；只做准入，不参与运行时裁定。
 */
function learnReviewerOf(
  ctx: unknown,
  sessions: SessionObserver,
  reviewer: ReturnType<typeof createReviewer>,
  config: ResolvedConfig,
): LearnReviewer | undefined {
  const llm = readService<LlmLike>(ctx, "llm");
  if (llm === undefined) return undefined;
  return async (request) => {
    const route =
      reviewer.route(request.sessionId) ??
      lastRoute(ctx, sessions, request.sessionId);
    return await runLearnReview(
      llm,
      route,
      request.candidates,
      config.review.timeoutMs,
      undefined,
      request.sessionId,
    );
  };
}

/** 回填数据源：会话事件经 `sessionQuery.readSession`，本包裁定经本会话审计文件。 */
function historyOf(
  ctx: unknown,
  config: ResolvedConfig,
): LearnHistory | undefined {
  if (!config.learnRehydrate) return undefined;
  return {
    async readEvents(sessionId: string) {
      const query = readService<{
        readSession?(id: string): Promise<{ events?: unknown }>;
      }>(ctx, "sessionQuery");
      const snapshot = await query?.readSession?.(sessionId);
      const events = snapshot?.events;
      return Array.isArray(events) ? (events as SessionEventLike[]) : [];
    },
    async readAuditCallIds(sessionId: string) {
      try {
        const cPath = readService<CPathLike>(ctx, "cPath");
        if (cPath === undefined) return [];
        const dir = await cPath.ensure(sessionId);
        return readAuditCallIds(join(dir, AUDIT_FILE_NAME));
      } catch {
        return [];
      }
    },
  };
}

/** 启动日志（一次）。 */
function recordApply(
  ctx: unknown,
  resolved: ResolvedConfig,
  service: AutoApproveService,
): void {
  const status = service.status();
  const message =
    `auto-approve mounted: mode=${resolved.mode}` +
    ` readonly=${status.readonlyTools} allow=${status.allowRules}` +
    ` deny=${status.denyRules} upgrade=${status.upgradeRules}` +
    ` llm=${status.llmEnabled ? status.llmRoute : "off"}` +
    ` learn=${status.learnEnabled ? "on" : "off"} forms=${status.forms}` +
    ` audit.session=${status.audit.sessionWritable ? "ok" : "degraded"}` +
    ` audit.project=${status.audit.projectWritable ? "ok" : "skipped"}`;
  createLogger(ctx)(message);
}

/**
 * 最近一次请求的模型路由（同步）：先查事件观测器（观测到的 `request/header` 优先），
 * 再取会话对象的 `requestHeader()`，最后回退旧式 `events` 数组；都不命中返回 undefined。
 */
export function lastRoute(
  ctx: unknown,
  sessions: SessionObserver,
  sessionId?: string,
): { provider: string; model: string } | undefined {
  const target = sessionId ?? activeSessionId(ctx);
  if (target === undefined) return undefined;
  const observed = sessions.routeOf(target);
  if (observed !== undefined) return observed;
  const session = sessionOf(ctx, target);
  if (session === undefined) return undefined;
  const header = routeOfSession(session);
  if (header !== undefined) return header;
  return routeFromEvents(session);
}

/** 旧式回退：逆序扫会话对象上的 `events` 数组找 `request/header`（不调用 `readEvents()`）。 */
function routeFromEvents(
  session: SessionLike,
): { provider: string; model: string } | undefined {
  const events = session.events;
  if (!Array.isArray(events)) return undefined;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type !== "request/header") continue;
    const config = recordOf(
      recordOf(recordOf(event.data)?.["header"])?.["config"],
    );
    const provider = config?.["provider"];
    const model = config?.["model"];
    if (typeof provider === "string" && typeof model === "string") {
      return { provider, model };
    }
  }
  return undefined;
}

/** 当前会话 id：`agents.list()` 里第一个带会话的 agent（结构面；无 list / 非数组 / 抛错返回 undefined）。 */
export function activeSessionId(ctx: unknown): string | undefined {
  const list = agentList(ctx);
  if (list === undefined) return undefined;
  for (const agent of list) {
    const identity = identityOf(agent);
    if (identity.sessionId !== undefined) return identity.sessionId;
  }
  return undefined;
}

/** 取 agents 注册表列表（缺失 / 非数组 / 抛错 → undefined）。 */
function agentList(ctx: unknown): readonly unknown[] | undefined {
  const agents = readService<{ list?: () => unknown }>(ctx, "agents");
  if (agents === undefined || typeof agents.list !== "function") {
    return undefined;
  }
  try {
    const list = agents.list();
    return Array.isArray(list) ? list : undefined;
  } catch {
    return undefined;
  }
}

/** 取会话对象：优先 `sessions.get(id)`，否则回落 `agents.list()` 里匹配的 `agent.session`。 */
function sessionOf(ctx: unknown, sessionId: string): SessionLike | undefined {
  const sessions = readService<{ get?: (id: string) => unknown }>(
    ctx,
    "sessions",
  );
  if (sessions !== undefined && typeof sessions.get === "function") {
    try {
      const value = sessions.get(sessionId);
      if (isSessionObject(value)) return value;
    } catch {
      // get 抛错按取不到处理，继续回落 agents
    }
  }
  return agentSessionOf(ctx, sessionId);
}

/** 从 agents 注册表找目标会话的会话对象（`agent.session`，需通过会话形状校验）。 */
function agentSessionOf(
  ctx: unknown,
  sessionId: string,
): SessionLike | undefined {
  const list = agentList(ctx);
  if (list === undefined) return undefined;
  for (const agent of list) {
    const identity = identityOf(agent);
    if (identity.sessionId !== sessionId) continue;
    if (isSessionObject(identity.session)) return identity.session;
  }
  return undefined;
}

/** 会话对象形状校验：对象且带任一读面（`requestHeader` / `readEvents` / `events`）。 */
function isSessionObject(value: unknown): value is SessionLike {
  const record = recordOf(value);
  if (record === undefined) return false;
  return (
    typeof record["requestHeader"] === "function" ||
    typeof record["readEvents"] === "function" ||
    Array.isArray(record["events"])
  );
}

/** 状态快照（二期：`forms` 取形态表总数，`learnEnabled` 随配置 / 运行态 / 学习开关联动）。 */
export function statusOf(
  config: ResolvedConfig,
  runtime: Runtime,
  audit: AuditHealth,
  fingerprints: FingerprintStore,
  forms?: FormStore,
  learner?: Learner,
): AutoApproveStatus {
  return {
    // 配置总开关关闭时同样视为未启用（`/autoapprove status` 不误报已启用）
    enabled: config.enabled && runtime.mode !== "off",
    mode: runtime.mode,
    configuredMode: config.mode,
    llmEnabled: reviewActive({ ...config, mode: runtime.mode }),
    llmRoute: routeLabel(config),
    readonlyTools: config.readonlyTools.length,
    allowRules: config.allowCommands.length + config.allowPaths.length,
    denyRules: config.denyTools.length + config.denyEscalationTo.length,
    upgradeRules: config.escalationRules.length,
    fingerprints: fingerprints.size(),
    forms: forms?.size() ?? 0,
    learnEnabled:
      config.learnFromManual &&
      config.enabled &&
      runtime.mode !== "off" &&
      (learner?.isEnabled() ?? true),
    audit,
  };
}

/** LLM 路由标签（`session` = 跟随当前会话模型）。 */
function routeLabel(config: ResolvedConfig): string {
  if (
    config.review.provider !== undefined &&
    config.review.model !== undefined
  ) {
    return `${config.review.provider}/${config.review.model}`;
  }
  return "session";
}

/** 结构化记录读数（非对象 / 数组 → undefined）。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// 学习层按观测 / 规则 / 判定分层；对外符号统一经包入口 re-export，不新增内部入口。
export {
  createLearner,
  LEARN_REVIEW_WINDOW_MS,
  readAuditCallIds,
  REHYDRATE_LIMIT,
} from "./learn-observe.ts";
export type { Learner, LearnerOptions, LearnHistory } from "./learn-observe.ts";
export { admitLearnOutcome } from "./learn-decide.ts";
export type { LearnHooks } from "./learn-decide.ts";
export {
  commandOfCall,
  FormStore,
  formHash,
  formOfCommand,
  HEX_PLACEHOLDER,
  maskToken,
  matchesForm,
  MAX_VARIABLE_SLOTS,
  mergeForm,
  NUMBER_PLACEHOLDER,
  QUOTED_PLACEHOLDER,
  segmentForm,
  splitCommandSegments,
  tokenizeSegment,
  VALUE_PLACEHOLDER,
} from "./learn-rules.ts";
export type { CommandToken } from "./learn-rules.ts";
