// TUI/src/app/adapter/herdr-client.ts — herdr 面板协议客户端
//
// 对齐旧版 herdr-integration/src/herdr.ts（仿 pi 原生扩展 herdr-agent-state.ts）：
//   - 握手：HERDR_ENV=1 且 HERDR_SOCKET_PATH、HERDR_PANE_ID 非空才启用；
//   - 传输：unix socket（win32 为命名管道 `\\.\pipe\<path>`），换行分隔 JSON 行；
//   - 三个 method：pane.report_agent_session / pane.report_agent / pane.release_agent；
//   - seq 取 max(上一条 + 1, now() * 1000)：herdr 按 (pane, source) 只接受更高 seq，
//     不高于它的上报静默忽略，故不能只按进程启动时间 + 条数递增；
//   - 发送：每次请求独立短连接；首档 attemptTimeoutMs 失败后立即补发一次（上限固定 1500ms）；
//   - 状态队列：串行 drain，发送期间到达的新状态覆盖待发项（合并去抖）。
// 边界：只依赖 node:net / node:child_process；时钟与定时器可注入（单测用），缺省走进程内实现。

import net from "node:net";
import { spawnSync } from "node:child_process";

/**
 * 同步发送的内联子进程脚本（process 退出回调里已无异步事件循环，需 fork 子进程
 * 完成 unix socket connect+write；argv[1]=socket 路径，argv[2]=报文）。
 */
const SYNC_SEND_SCRIPT = `const net=require("net");
const s=net.createConnection(process.argv[1],()=>{s.write(process.argv[2],()=>setTimeout(()=>process.exit(0),300))});
s.on("error",()=>process.exit(0));
setTimeout(()=>process.exit(0),3000);`;

/** herdr 面板认识的 agent 状态。 */
export type AgentState = "working" | "blocked" | "idle";

/** 会话引用：id 与 path 至少其一；上报时 id 优先。 */
export interface SessionRef {
  /** 会话 id（DSH Session.id，如 tui-<uuid>） */
  id?: string | undefined;
  /** 会话文件绝对路径 */
  path?: string | undefined;
}

/** 环境变量握手结果（source / agent 缺省 "dsh"）。 */
export interface HerdrHandshake {
  /** 当前 pane id（HERDR_PANE_ID） */
  paneId: string;
  /** socket 路径（HERDR_SOCKET_PATH；Windows 下为管道名） */
  socketPath: string;
  /** 面板来源标识（默认 "dsh"；不得以 `herdr:` 开头，该前缀为 Herdr 自有集成保留） */
  source: string;
  /** agent 标识（默认 "dsh"） */
  agent: string;
}

/** 可注入的发送面（上报器只依赖此接口，便于单测注入记录器）。 */
export interface HerdrSender {
  /** 记录当前会话引用（后续状态消息随附） */
  setSessionRef(ref: SessionRef | undefined): void;
  /** 上报当前会话 */
  reportSession(ref: SessionRef, sessionStartSource?: string): Promise<void>;
  /** 上报 agent 状态（并入串行队列，同刻多条只发最新） */
  reportState(state: AgentState, message?: string): Promise<void>;
  /** 释放本源在本 pane 的 agent authority（退出/卸载时调用，清掉面板残留显示） */
  release(): Promise<void>;
  /** 同步尽力发送 release（进程退出回调内使用；异步 net 在 exit 后无法送达） */
  releaseSync?(): void;
}

/** 首档发送尝试的等待响应超时缺省值（ms，与 pi 原生一致）。 */
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 500;

/** 首档失败后补发一次的等待响应上限（ms；固定值，不随配置变化）。 */
export const RETRY_TIMEOUT_MS = 1500;

/** herdr 客户端选项（握手配置 + 可注入时钟与定时器）。 */
export interface HerdrClientOptions {
  /** 当前 pane id（HERDR_PANE_ID） */
  paneId: string;
  /** socket 路径（HERDR_SOCKET_PATH；Windows 下为管道名） */
  socketPath: string;
  /** 面板来源标识（默认 "dsh"；不得以 `herdr:` 开头，该前缀为 Herdr 自有集成保留） */
  source: string;
  /** agent 标识（默认 "dsh"） */
  agent: string;
  /** 首档发送尝试的等待响应超时 ms（默认 500） */
  attemptTimeoutMs?: number | undefined;
  /** 当前时刻（ms；缺省 `Date.now`；seq 下界与消息 id 用） */
  now?: (() => number) | undefined;
  /** 超时排期（缺省带 `unref()` 的 `setTimeout`） */
  scheduleTimeout?: ((fn: () => void, ms: number) => unknown) | undefined;
  /** 取消超时排期（缺省 `clearTimeout`） */
  cancelTimeout?: ((handle: unknown) => void) | undefined;
}

interface QueuedState {
  state: AgentState;
  message?: string | undefined;
  seq: number;
}

/**
 * 从环境变量读取 herdr 握手配置；未启用（约定不全）返回 undefined。
 * 判定：HERDR_ENV === "1" 且 socketPath 与 paneId 非空（pi 原生同口径）。
 */
export function readHerdrEnv(
  env: NodeJS.ProcessEnv,
): HerdrHandshake | undefined {
  if (env.HERDR_ENV !== "1") return undefined;
  const socketPath = env.HERDR_SOCKET_PATH;
  const paneId = env.HERDR_PANE_ID;
  if (!socketPath || !paneId) return undefined;
  return { paneId, socketPath, source: "dsh", agent: "dsh" };
}

/** 消息 id 的随机尾部（不依赖非标准库）。 */
function randomToken(): string {
  return Math.random().toString(36).slice(2);
}

/** 缺省超时排期：进程内 `setTimeout`，`unref()` 不拖住退出。 */
function defaultScheduleTimeout(fn: () => void, ms: number): unknown {
  const timer = setTimeout(fn, ms);
  timer.unref?.();
  return timer;
}

/** 缺省超时取消：进程内 `clearTimeout`。 */
function defaultCancelTimeout(handle: unknown): void {
  clearTimeout(handle as NodeJS.Timeout);
}

/** herdr 面板协议的 unix socket 客户端（仿 pi 原生扩展，代码重写）。 */
export class HerdrClient implements HerdrSender {
  private reportSeq: number;
  private sendInFlight = false;
  private queuedState: QueuedState | undefined;
  private currentSessionRef: SessionRef | undefined;
  private readonly paneId: string;
  private readonly socketEndpoint: string;
  private readonly source: string;
  private readonly agent: string;
  private readonly attemptTimeoutMs: number;
  private readonly now: () => number;
  private readonly scheduleTimeout: (fn: () => void, ms: number) => unknown;
  private readonly cancelTimeout: (handle: unknown) => void;

  constructor(options: HerdrClientOptions) {
    this.paneId = options.paneId;
    this.source = options.source;
    this.agent = options.agent;
    this.attemptTimeoutMs =
      options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.scheduleTimeout = options.scheduleTimeout ?? defaultScheduleTimeout;
    this.cancelTimeout = options.cancelTimeout ?? defaultCancelTimeout;
    this.socketEndpoint =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${options.socketPath}`
        : options.socketPath;
    this.reportSeq = this.now() * 1000;
  }

  setSessionRef(ref: SessionRef | undefined): void {
    this.currentSessionRef = ref;
  }

  /** 上报当前会话引用（agent_session_id / agent_session_path）。 */
  reportSession(ref: SessionRef, sessionStartSource?: string): Promise<void> {
    return this.sendRequest({
      id: this.messageId(`${this.source}:session`),
      method: "pane.report_agent_session",
      params: {
        pane_id: this.paneId,
        source: this.source,
        agent: this.agent,
        seq: this.nextSeq(),
        ...(sessionStartSource !== undefined
          ? { session_start_source: sessionStartSource }
          : {}),
        ...this.sessionRefParams(ref),
      },
    });
  }

  /** 上报 agent 状态（并入串行队列；同刻多条只发最新一条）。 */
  reportState(state: AgentState, message?: string): Promise<void> {
    this.queuedState = { state, message, seq: this.nextSeq() };
    if (!this.sendInFlight) {
      void this.drainStateQueue();
    }
    return Promise.resolve();
  }

  /** 释放本源在本 pane 的 agent authority（dsh 退出时清除 herdr 面板的 agent 归属）。 */
  release(): Promise<void> {
    return this.sendRequest(this.releaseRequest());
  }

  /** 同步尽力发送 release（process exit 回调里用；异步 net 在退出后无法送达）。 */
  releaseSync(): void {
    try {
      // 退出路径的同步发送本就是尽力而为：失败不影响进程退出
      spawnSync(
        process.execPath,
        [
          "-e",
          SYNC_SEND_SCRIPT,
          this.socketEndpoint,
          JSON.stringify(this.releaseRequest()) + "\n",
        ],
        { stdio: "ignore", timeout: 3000 },
      );
    } catch (err) {
      void err;
    }
  }

  /** 单调递增的协议序号：取下界「上一条 + 1」与当前墙钟量级，保证晚于此前任何墙钟量级的上报。 */
  private nextSeq(): number {
    this.reportSeq = Math.max(this.reportSeq + 1, this.now() * 1000);
    return this.reportSeq;
  }

  /** 当前时刻毫秒下的消息 id。 */
  private messageId(prefix: string): string {
    return `${prefix}:${this.now()}:${randomToken()}`;
  }

  /** release_agent 请求（异步 release 与同步 releaseSync 共用报文与 seq）。 */
  private releaseRequest(): Record<string, unknown> {
    return {
      id: this.messageId(`${this.source}:release`),
      method: "pane.release_agent",
      params: {
        pane_id: this.paneId,
        source: this.source,
        agent: this.agent,
        seq: this.nextSeq(),
      },
    };
  }

  /** 当前会话引用参数（id 优先、path 兜底，与 pi withSessionRef 语义一致）。 */
  private sessionRefParams(ref: SessionRef): Record<string, unknown> {
    if (ref.id) return { agent_session_id: ref.id };
    if (ref.path) return { agent_session_path: ref.path };
    return {};
  }

  /** 串行 drain 状态队列：发完再取下一条；发送期间新状态覆盖待发项。 */
  private async drainStateQueue(): Promise<void> {
    if (this.sendInFlight) return;
    this.sendInFlight = true;
    try {
      while (this.queuedState) {
        const next = this.queuedState;
        this.queuedState = undefined;
        await this.sendState(next.state, next.message, next.seq);
      }
    } finally {
      this.sendInFlight = false;
      if (this.queuedState) {
        void this.drainStateQueue();
      }
    }
  }

  private sendState(
    state: AgentState,
    message: string | undefined,
    seq: number,
  ): Promise<void> {
    return this.sendRequest({
      id: this.messageId(this.source),
      method: "pane.report_agent",
      params: {
        pane_id: this.paneId,
        source: this.source,
        agent: this.agent,
        state,
        ...(message !== undefined ? { message } : {}),
        seq,
        ...(this.currentSessionRef
          ? this.sessionRefParams(this.currentSessionRef)
          : {}),
      },
    });
  }

  /** 先按 attemptTimeoutMs 等一次响应，失败立即补一次（该次等待上限固定 1500ms；pi 原生活语）。 */
  private async sendRequest(request: unknown): Promise<void> {
    if (await this.sendRequestAttempt(request, this.attemptTimeoutMs)) {
      return;
    }
    await this.sendRequestAttempt(request, RETRY_TIMEOUT_MS);
  }

  /** 单次发送尝试：连接 → 写一行 JSON → 等响应；错误/超时/对端关闭视为失败。 */
  private sendRequestAttempt(
    request: unknown,
    timeoutMs: number,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let done = false;
      let cancel: (() => void) | undefined;
      const finish = (delivered: boolean): void => {
        if (done) return;
        done = true;
        cancel?.();
        socket.destroy();
        resolve(delivered);
      };

      const socket = net.createConnection(this.socketEndpoint);
      socket.on("error", () => finish(false));
      socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
      socket.on("data", () => finish(true));
      socket.on("end", () => finish(false));
      // 超时走可注入排期（缺省带 unref 的 setTimeout）；结束时取消
      const timer = this.scheduleTimeout(() => finish(false), timeoutMs);
      if (done) {
        this.cancelTimeout(timer);
      } else {
        cancel = () => this.cancelTimeout(timer);
      }
    });
  }
}
