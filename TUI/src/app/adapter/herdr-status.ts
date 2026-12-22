// TUI/src/app/adapter/herdr-status.ts — herdr 面板状态上报器（旧版 herdr-integration 语义收进 TUI）
//
// 职责：
//   1. 环境变量握手（HERDR_ENV / HERDR_SOCKET_PATH / HERDR_PANE_ID），未启用即整段空转；
//   2. 订阅面由调用方接线：agent/status → 根 agent idle/running 投影为 herdr idle/working；
//      根 agent 按宿主 rc.4 契约判定（排除 origin === "subagent" 或 delegationDepth > 0）；
//   3. 阻塞桥：审批 / 提问由调用方以 trackBlocked 包住应答链，turn/end{reason:blocked}
//      作为第三阻塞源（下一次 turn/start 解除）；
//   4. 压缩期 working（compaction/start 到配对 compaction/end）、根会话上报与切换
//      （onActiveSession 即时同步活跃会话并清陈旧阻塞 / 压缩）、周期补发当前状态、
//      退出释放（进程 exit 同步 releaseSync；卸载 / HMR 的 dispose 异步 release，单次不重复）。
//
// 边界：只依赖标准库与 ./herdr-client.ts、./herdr-state.ts、../runtime/context.ts；
// 不认领请求、不改调用方结果或异常；发送器与时钟 / 定时器可注入，单测不连真实 socket。

import { readService } from "../runtime/context.ts";
import { HerdrClient, readHerdrEnv } from "./herdr-client.ts";
import type {
  HerdrHandshake,
  HerdrSender,
  SessionRef,
} from "./herdr-client.ts";
import { BlockTracker, desiredState } from "./herdr-state.ts";
import type { AgentState } from "./herdr-state.ts";

/** herdr 面板状态上报配置（旧版 herdr-integration 四项，均可选）。 */
export interface TuiHerdrConfig {
  /** 面板来源标识（默认握手值 dsh；不得以 `herdr:` 开头，该前缀为 herdr 保留） */
  source?: string | undefined;
  /** agent 标识（默认握手值 dsh） */
  agent?: string | undefined;
  /** 首档发送尝试的等待响应超时 ms（默认 500） */
  attemptTimeoutMs?: number | undefined;
  /** 周期补发当前状态的间隔 ms（默认 20000；0 关闭） */
  refreshIntervalMs?: number | undefined;
}

/** 根 agent 结构面（只消费 session.id / header 与 status；header 用于 rc.4 根判定）。 */
export interface RootAgentLike {
  session?:
    | {
        id?: string;
        header?: {
          /** 父会话 id（side / rewind / 分支会话也带；不用于判子代理） */
          parentSession?: string | undefined;
          /** 会话来源（宿主 rc.4 `SessionOrigin`：`subagent` / `side` / `rewind`） */
          origin?: string | undefined;
          /** 委托深度（> 0 表示子代理会话） */
          delegationDepth?: number | undefined;
        };
      }
    | undefined;
  status?: string | undefined;
}

/** 上报器装配选项（生产路径只需 ctx + 可选 config；其余为单测注入面）。 */
export interface HerdrStatusOptions {
  /** 宿主 context（默认 readRoots 经 ctx.get("agents") 读根 agent） */
  ctx: unknown;
  /** herdr 配置段（profile patch 的 `config.herdr`） */
  config?: TuiHerdrConfig | undefined;
  /** 握手环境变量（缺省 process.env；单测传空对象或显式握手） */
  env?: NodeJS.ProcessEnv | undefined;
  /** 告警出口（缺省写 stderr 的 `[tui] warn: ` 行） */
  warn?: ((message: string) => void) | undefined;
  /** 替代真实发送器（单测用记录器） */
  sender?: HerdrSender | undefined;
  /** 替代环境变量握手读取（单测用） */
  readHerdrEnv?:
    ((env: NodeJS.ProcessEnv) => HerdrHandshake | undefined) | undefined;
  /** 替代 agents 注册表读取（单测用） */
  readRoots?: (() => RootAgentLike[]) | undefined;
  /** 当前活跃会话 id 的实时读取面（App state；缺省时仅靠 payload 与启动根列表推断） */
  activeSessionId?: (() => string | null | undefined) | undefined;
  /** 替代墙钟（仅透传给真实 HerdrClient 的 seq / 消息 id） */
  now?: (() => number) | undefined;
  /** 替代周期补发排期（单测用；缺省 setInterval + unref） */
  scheduleInterval?: ((fn: () => void, ms: number) => () => void) | undefined;
}

/** 上报器句柄（main.ts 接线面）。 */
export interface HerdrStatusReporter {
  /** 是否完成握手并启用（未启用时除 trackBlocked 透传外全部 no-op） */
  readonly enabled: boolean;
  /** 包住一次应答调用：阻塞期间上报 blocked，沉降（含异常）后解除 */
  trackBlocked<T>(
    key: string,
    message: string,
    run: () => Promise<T>,
  ): Promise<T>;
  /** 宿主 agent/status 载荷转发 */
  onAgentStatus(payload: unknown): void;
  /** 宿主 session/event 载荷转发（turn 阻塞 / turn 开始 / 压缩起止） */
  onSessionEvent(session: unknown, event: unknown): void;
  /** 活跃会话变化（切换 / 新建 / resume）：即时同步会话引用并清理陈旧阻塞与压缩 */
  onActiveSession(sessionId: string | null | undefined): void;
  /** 卸载收尾（幂等）：移除 exit 监听、停周期补发、未退出时异步 release */
  dispose(): void;
}

/** 四项配置的缺省值（与旧版 herdr-integration 一致）。 */
const DEFAULT_SOURCE = "dsh";
const DEFAULT_AGENT = "dsh";
const DEFAULT_ATTEMPT_TIMEOUT_MS = 500;
const DEFAULT_REFRESH_INTERVAL_MS = 20_000;

/** 默认告警出口：与 TUI 其他装配告警同口径写 stderr。 */
function defaultWarn(message: string): void {
  process.stderr.write(`[tui] warn: ${message}\n`);
}

/** 是否有限数值（排除 NaN、正负 Infinity 与非 number）。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** `source` 归一：配置优先；非空字符串且不以 `herdr:` 开头才有效，否则告警回退握手值。 */
function resolveSource(
  raw: unknown,
  fallback: string,
  warn: (message: string) => void,
): string {
  if (raw === undefined) return fallback;
  if (typeof raw === "string" && raw !== "" && !raw.startsWith("herdr:")) {
    return raw;
  }
  warn(
    `herdr.source 非法（须为非空字符串且不以 "herdr:" 开头），回退为 ${fallback}`,
  );
  return fallback;
}

/** `agent` 归一：配置优先；非空字符串才有效，否则告警回退握手值。 */
function resolveAgent(
  raw: unknown,
  fallback: string,
  warn: (message: string) => void,
): string {
  if (raw === undefined) return fallback;
  if (typeof raw === "string" && raw !== "") return raw;
  warn(`herdr.agent 非法（须为非空字符串），回退为 ${fallback}`);
  return fallback;
}

/** `attemptTimeoutMs` 归一：有限正数，缺省 500；非法告警回退缺省。 */
function resolveAttemptTimeoutMs(
  raw: unknown,
  warn: (message: string) => void,
): number {
  if (raw === undefined) return DEFAULT_ATTEMPT_TIMEOUT_MS;
  if (isFiniteNumber(raw) && raw > 0) return raw;
  warn(
    `herdr.attemptTimeoutMs 非法（须为有限正数），回退缺省 ${DEFAULT_ATTEMPT_TIMEOUT_MS}`,
  );
  return DEFAULT_ATTEMPT_TIMEOUT_MS;
}

/** `refreshIntervalMs` 归一：有限非负数，缺省 20000（0 关闭）；非法告警回退缺省。 */
function resolveRefreshIntervalMs(
  raw: unknown,
  warn: (message: string) => void,
): number {
  if (raw === undefined) return DEFAULT_REFRESH_INTERVAL_MS;
  if (isFiniteNumber(raw) && raw >= 0) return raw;
  warn(
    `herdr.refreshIntervalMs 非法（须为有限非负数），回退缺省 ${DEFAULT_REFRESH_INTERVAL_MS}`,
  );
  return DEFAULT_REFRESH_INTERVAL_MS;
}

/** 宿主 `agents` 服务面的窄化结构（rc.1 的 roots() 与 rc.3 起的 list()）。 */
interface AgentsFace {
  roots?: () => unknown;
  list?: () => unknown;
}

/**
 * 默认根 agent 读取：经 `ctx.get("agents")` 取服务；优先 `roots()`（rc.1），
 * 否则用 `list()` 并按 rc.4 契约过滤根 agent：排除 `header.origin === "subagent"` 或
 * `header.delegationDepth > 0` 的子代理会话，其余（含 side / rewind / 普通会话）均算根。
 * 注意 `parentSession` 也用于 side / rewind 子会话，不能据此判子代理。
 * 缺服务、返回非数组或抛错一律回 `[]`（读取失败不掀翻上报器）。
 */
function readRootsFromCtx(ctx: unknown): RootAgentLike[] {
  try {
    const agents = readService<AgentsFace>(ctx, "agents");
    if (agents === undefined) return [];
    const roots = agents.roots?.();
    if (Array.isArray(roots)) return roots as RootAgentLike[];
    const all = agents.list?.();
    if (!Array.isArray(all)) return [];
    // rc.3 起 agents 服务只剩 list()（全量活跃 agent）；rc.4 的 origin / delegationDepth
    // 才是子代理判据：rewind / side 等分支会话同样带 parentSession，不能按它过滤。
    return (all as unknown[]).filter((agent): agent is RootAgentLike => {
      if (agent === null || typeof agent !== "object") return false;
      const header = (agent as RootAgentLike).session?.header as
        { origin?: unknown; delegationDepth?: unknown } | null | undefined;
      if (header === null || header === undefined) return true;
      if (header.origin === "subagent") return false;
      return !(
        typeof header.delegationDepth === "number" && header.delegationDepth > 0
      );
    });
  } catch {
    return [];
  }
}

/** 创建 herdr 面板状态上报器；未握手时返回 enabled:false 的空转句柄。 */
export function createHerdrStatusReporter(
  options: HerdrStatusOptions,
): HerdrStatusReporter {
  const env = options.env ?? process.env;
  const readEnv = options.readHerdrEnv ?? readHerdrEnv;
  const hs = readEnv(env);
  if (!hs) {
    return {
      enabled: false,
      async trackBlocked<T>(
        _key: string,
        _message: string,
        run: () => Promise<T>,
      ): Promise<T> {
        return run();
      },
      onAgentStatus: (): void => {},
      onSessionEvent: (): void => {},
      onActiveSession: (): void => {},
      dispose: (): void => {},
    };
  }

  const warn = options.warn ?? defaultWarn;
  const config = options.config ?? {};
  // 握手值作缺省（source / agent 缺省 "dsh"）；配置只有是合法值时覆盖。
  const handshakeSource =
    typeof hs.source === "string" && hs.source !== ""
      ? hs.source
      : DEFAULT_SOURCE;
  const handshakeAgent =
    typeof hs.agent === "string" && hs.agent !== "" ? hs.agent : DEFAULT_AGENT;
  const source = resolveSource(config.source, handshakeSource, warn);
  const agent = resolveAgent(config.agent, handshakeAgent, warn);
  const attemptTimeoutMs = resolveAttemptTimeoutMs(
    config.attemptTimeoutMs,
    warn,
  );
  const refreshIntervalMs = resolveRefreshIntervalMs(
    config.refreshIntervalMs,
    warn,
  );

  const sender: HerdrSender =
    options.sender ??
    new HerdrClient({
      paneId: hs.paneId,
      socketPath: hs.socketPath,
      source,
      agent,
      attemptTimeoutMs,
      ...(options.now === undefined ? {} : { now: options.now }),
    });

  const readRoots: () => RootAgentLike[] =
    options.readRoots ?? (() => readRootsFromCtx(options.ctx));

  /** 根 agent 读取的异常安全包装：读到非数组或抛错一律按空列表处理。 */
  const readRootsSafe = (): RootAgentLike[] => {
    try {
      const roots = readRoots() as unknown;
      return Array.isArray(roots) ? (roots as RootAgentLike[]) : [];
    } catch {
      return [];
    }
  };

  // ---- 状态跟踪（内存态） ----
  const blocks = new BlockTracker();
  let agentActive = false;
  let lastState: AgentState | undefined;
  let lastMessage: string | undefined;
  let currentSessionRef: SessionRef | undefined;
  // 压缩在 turn 循环之外执行、不翻转 agent/status，故单独按 compactionId 跟踪在途压缩
  // （用集合而非计数：未配对的 end 不会误减，重复事件也不会重复计数）。
  const compactionById = new Set<string>();
  let disposed = false;
  let exiting = false;

  /** 变化检测后上报（force 跳过同态判断，用于启动期与周期补发）；dispose 后不再发送。 */
  const publish = (force: boolean): void => {
    if (disposed) return;
    const next = desiredState(
      agentActive,
      blocks.blocked,
      blocks.message,
      compactionById.size > 0,
    );
    if (!force && next.state === lastState && next.message === lastMessage) {
      return;
    }
    lastState = next.state;
    lastMessage = next.message;
    void sender.reportState(next.state, next.message);
  };

  /** 首次见到的根 agent 会话即上报；会话 id 变化（如 resume / 会话切换）再次上报。 */
  const adoptSession = (ref: SessionRef | undefined): void => {
    if (!ref?.id) return;
    if (currentSessionRef?.id === ref.id) return;
    const first = currentSessionRef === undefined;
    currentSessionRef = ref;
    sender.setSessionRef(ref);
    void sender.reportSession(ref, first ? "startup" : undefined);
  };

  const refFromAgent = (agentLike: unknown): SessionRef | undefined => {
    const session = (agentLike as { session?: { id?: unknown } } | undefined)
      ?.session;
    return typeof session?.id === "string" && session.id !== ""
      ? { id: session.id }
      : undefined;
  };

  /** 从 session/event 首参（Session 实例）取会话 id；取不到按未知处理。 */
  const sessionIdFrom = (session: unknown): string | undefined => {
    const id = (session as { id?: unknown } | undefined)?.id;
    return typeof id === "string" && id !== "" ? id : undefined;
  };

  /** 读实时活跃会话 id（getter 缺省 / 抛错 / 空值一律回 undefined）。 */
  const readActiveSessionId = (): string | undefined => {
    const getActive = options.activeSessionId;
    if (getActive === undefined) return undefined;
    try {
      const active = getActive();
      return typeof active === "string" && active !== "" ? active : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * 活跃会话切换：即时同步会话引用并清掉上一会话的陈旧状态。
   *   - 清 `turn-blocked`（best-effort；approval / ask-user 等仍在途来源保留计数）；
   *   - 清在途压缩集合（旧会话的配对 compaction/end 不会再来，避免新会话卡在 working）；
   *   - `adoptSession` 即时发 `pane.report_agent_session`（非首次不带 startup）；
   *   - 按当前根列表重算 agentActive 并推导上报（旧会话 running 可能仍在根列表里）。
   */
  const handleActiveSession = (sessionId: string | null | undefined): void => {
    if (disposed) return;
    if (typeof sessionId !== "string" || sessionId === "") return;
    if (currentSessionRef?.id === sessionId) return;
    blocks.end("turn-blocked");
    compactionById.clear();
    adoptSession({ id: sessionId });
    agentActive = readRootsSafe().some((root) => root?.status === "running");
    publish(false);
  };

  /** 读实时活跃会话 id；与当前会话不同则先即时切换（无 getter / 空值 / 同 id 时 no-op）。 */
  const syncActiveSession = (): string | undefined => {
    const active = readActiveSessionId();
    if (active !== undefined && active !== currentSessionRef?.id) {
      handleActiveSession(active);
    }
    return active;
  };

  // ---- 事件处理（由 main.ts 的宿主订阅转发） ----

  /**
   * agent/status：活跃会话同步 → 根 agent 转移 → 会话上报 + 活跃度刷新。
   * 只跟踪根 agent（与 pi 原生 rootSession 语义一致；子 agent 不翻转面板状态、不换会话）。
   * 提供 activeSessionId 时只认活跃会话：payload 会话与 active 一致才采纳（防旧 agent 迟到
   * 事件把会话切回）；payload 不在当前根列表但 active 在根列表时采纳 active。
   */
  const handleStatus = (payload: unknown): void => {
    if (disposed) return;
    const active = syncActiveSession();
    if (payload === null || typeof payload !== "object") return;
    const roots = readRootsSafe();
    const payloadRef = refFromAgent((payload as { agent?: unknown }).agent);
    const inRoots = (id: string): boolean =>
      roots.some((root) => root?.session?.id === id);
    if (active === undefined) {
      // 未提供实时活跃会话（或读不到 / 空值）：保持旧口径，payload 会话在根列表里才采纳
      if (payloadRef?.id !== undefined && inRoots(payloadRef.id)) {
        adoptSession(payloadRef);
      }
    } else if (payloadRef?.id === active && inRoots(active)) {
      // 活跃会话已知：payload 会话仅在与 active 一致且在当前根列表时采纳
      adoptSession(payloadRef);
    } else if (inRoots(active)) {
      // payload 不是当前根（或与 active 不一致）：活跃会话在根列表里则采纳 active
      adoptSession({ id: active });
    }
    // 活跃度取根 agent 全集实时状态（顺带覆盖上一条转移可能丢失的边界）
    const running = roots.some((root) => root?.status === "running");
    if (running !== agentActive) {
      agentActive = running;
      publish(false);
    }
  };

  /** turn/end.reason 取值（字符串或 {kind} 结构化联合，向后兼容）。 */
  const reasonKind = (reason: unknown): string | undefined => {
    if (typeof reason === "string") return reason;
    if (typeof reason === "object" && reason !== null) {
      const kind = (reason as { kind?: unknown }).kind;
      return typeof kind === "string" ? kind : undefined;
    }
    return undefined;
  };

  /**
   * session/event：开头先同步活跃会话（activeSessionId getter 有变化时清陈旧状态并采纳新
   * 会话），随后处理三类信号——
   *   - turn/end.data.reason === 'blocked'（字符串或 {kind:'blocked'}）：进入阻塞（第三阻塞源，
   *     与 approval / ask-user 共用 BlockTracker，任一来源 pending 都上报 blocked）；
   *   - turn/start：解除 turn-blocked（turn 生命周期闭环；无前置 begin 不产生上报）；
   *   - compaction/start 与配对 compaction/end：在途压缩计入 working（压缩在 turn 之外执行、
   *     不翻转 agent/status；end 带 error 也照常解除；只认当前根会话的压缩）。
   * 生命周期假设（turn-blocked）：被阻塞的 turn 必随一个后续 turn/start 重新开始；会话切换
   * 时由 onActiveSession 清掉；会话中途放弃不主动解除（与 pi 原生 approval 长时间 pending
   * 不解除的语义一致）。
   */
  const handleSessionEvent = (session: unknown, event: unknown): void => {
    if (disposed) return;
    // 活跃会话变化时先同步：清旧阻塞 / 压缩并采纳新会话，再按当前会话处理本事件
    syncActiveSession();
    if (event === null || typeof event !== "object") return;
    const e = event as {
      type?: unknown;
      data?: { reason?: unknown; compactionId?: unknown } | null;
    };
    if (typeof e.type !== "string") return;
    if (e.type === "compaction/start" || e.type === "compaction/end") {
      // 子会话压缩不翻转面板状态；会话 id 取不到时按未知放行，不丢根会话的压缩
      const sessionId = sessionIdFrom(session);
      if (
        sessionId !== undefined &&
        currentSessionRef?.id !== undefined &&
        sessionId !== currentSessionRef.id
      ) {
        return;
      }
      const data = e.data;
      const compactionId =
        data !== null && typeof data === "object"
          ? data.compactionId
          : undefined;
      if (typeof compactionId !== "string") return;
      let changed: boolean;
      if (e.type === "compaction/start") {
        changed = !compactionById.has(compactionId);
        compactionById.add(compactionId);
      } else {
        changed = compactionById.delete(compactionId);
      }
      // 重复 start 幂等、未配对 end 不误减：只有集合变化才推导上报
      if (changed) publish(false);
      return;
    }
    if (e.type === "turn/end") {
      const data = e.data;
      const reason =
        data !== null && typeof data === "object" ? data.reason : undefined;
      if (reasonKind(reason) === "blocked") {
        blocks.begin("turn-blocked", "waiting for input");
        publish(false);
      }
      return;
    }
    if (e.type === "turn/start") {
      blocks.end("turn-blocked");
      publish(false);
    }
  };

  /**
   * 观察型阻塞桥：begin → await run → finally end。
   * 不认领请求、不改 run 的结果或异常；dispose 后直接透传 run。
   */
  const trackBlocked = async <T>(
    key: string,
    message: string,
    run: () => Promise<T>,
  ): Promise<T> => {
    if (disposed) return run();
    blocks.begin(key, message);
    publish(false);
    try {
      return await run();
    } finally {
      blocks.end(key);
      publish(false);
    }
  };

  // ---- 启动期同步：已存在的根 agent（可能先于本上报器创建） ----
  const startupRoots = readRootsSafe();
  for (const root of startupRoots) {
    adoptSession(refFromAgent(root));
  }
  agentActive = startupRoots.some((root) => root?.status === "running");
  publish(true);

  // 进程退出兜底：TUI 的退出钩子同样会调用 assembly.dispose，但 exit 回调内异步 socket 无法
  // 送达，故由 exit 监听先做同步 releaseSync（`/quit` 经 process.exit 触发）；随后 dispose
  // 因 exiting 已置位跳过异步 release，保证单次释放不重复。
  const onExit = (): void => {
    if (exiting) return;
    exiting = true;
    sender.releaseSync?.();
  };
  process.once("exit", onExit);

  // 周期补发当前推导状态：herdr 侧会在不通知上报方的情况下丢掉 pane 归属，只靠「变化才发」
  // 一旦丢失就永不恢复，故按固定周期原样重发（force 跳过同态判断）；refreshIntervalMs: 0 关闭。
  // 定时器带 unref()，不拖住进程退出。
  const scheduleInterval =
    options.scheduleInterval ??
    ((fn: () => void, ms: number): (() => void) => {
      const timer = setInterval(fn, ms);
      timer.unref?.();
      return (): void => {
        clearInterval(timer);
      };
    });
  const stopRefresh =
    refreshIntervalMs > 0
      ? scheduleInterval((): void => {
          publish(true);
        }, refreshIntervalMs)
      : undefined;

  return {
    enabled: true,
    trackBlocked,
    onAgentStatus: handleStatus,
    onSessionEvent: handleSessionEvent,
    onActiveSession: handleActiveSession,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      process.removeListener("exit", onExit);
      stopRefresh?.();
      // 退出路径已由 exit 监听同步 releaseSync（exiting 置位）；卸载 / HMR 路径在此异步 release
      if (!exiting) {
        void sender.release();
      }
    },
  };
}
