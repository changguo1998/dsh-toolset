/**
 * c-spawn 的 herdr 通道: 写动作走 CLI argv, 读动作走 unix socket 单请求。
 *
 * 职责: 封装 `tab create` / `pane run` / `pane send-text` 加 `send-keys enter` /
 * `pane process-info` / `tab close` 的 argv 与 `{ id, result | error }` 信封解析, 以及
 * `pane.read` 的单请求 socket 收发（写一行 JSON、收一行 JSON 即关）; 通道不可用时交
 * `herdr-unavailable` 的明确失败（fail-closed, 不静默降级）。
 * 边界: 不拼启动命令（归 `launch.ts`）, 不判就绪（归 `ready.ts`）, 不记登记（归
 * `registry.ts`）; 两种形态都以注入面（`HerdrRunner` / `SocketConnector`）实现, 用例用
 * 假实现, 不依赖真 herdr。口径见 `PLAN.md` 第 2 节第 3 条与第 5 节风险 1。
 */

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import net from "node:net";

/** CLI 调用结果（原始观测值）。 */
export interface CliRunResult {
  stdout: string;
  stderr: string;
  /** 退出码; 超时或启动失败为 -1。 */
  exitCode: number;
  /** 超时被终止（此时 `exitCode` 为 -1）。 */
  timedOut: boolean;
}

/** 可注入的 CLI 执行面（用例注入记录器, 不依赖真 herdr）。 */
export interface HerdrRunner {
  run(args: string[], timeoutMs: number): Promise<CliRunResult>;
}

/** 单次 socket 请求的收发面（用例注入假实现）。 */
export interface SocketConnector {
  /** 发一行 JSON 并收一行 JSON; 超时回 `timeout`, 连接错误回 `error`。 */
  request(
    socketPath: string,
    payload: string,
    timeoutMs: number,
  ): Promise<SocketResponse>;
}

/** 连接层原始响应。 */
export type SocketResponse =
  | { kind: "data"; text: string }
  | { kind: "timeout" }
  | { kind: "error"; message: string };

/** 通道失败类别。 */
export type ChannelErrorCode =
  | "herdr-unavailable"
  | "herdr-cli-failed"
  | "herdr-bad-response"
  | "socket-error"
  | "socket-timeout";

/** 通道错误: 消息一律以 `c-spawn:` 起头, `code` 供上层区分结局。 */
export class ChannelError extends Error {
  readonly code: ChannelErrorCode;

  constructor(code: ChannelErrorCode, message: string) {
    super(message);
    this.name = "ChannelError";
    this.code = code;
  }
}

/** 已解析的 herdr 信封。 */
export type ParsedEnvelope =
  | { kind: "ok"; result: Record<string, unknown> }
  | { kind: "error"; error: { code: string; message: string } }
  | { kind: "unparsed" };

/** 读通道结果（成功 / 失败两态; 超时也走失败态, 不抛错）。 */
export type PaneReadOutcome =
  | { ok: true; read: PaneRead }
  | { ok: false; code: ChannelErrorCode; message: string };

/** `pane.read` 的读回执。 */
export interface PaneRead {
  paneId: string;
  text: string;
  /** 屏幕修订号（服务端给才有）。 */
  revision?: number;
  /** 服务端是否截断。 */
  truncated?: boolean;
}

/** `tab create` 入参。 */
export interface CreateTabInput {
  /** 工作目录（绝对路径）。 */
  cwd: string;
  /** tab 标签, 形如 `c-spawn/<序号>`。 */
  label: string;
}

/** 通道面: 写动作（CLI）与读动作（socket）合在一处。 */
export interface HerdrChannel {
  /** herdr CLI 路径; 解析不到为 `undefined`（`assertAvailable` 据此 fail-closed）。 */
  readonly binPath: string | undefined;
  /** herdr unix socket 路径。 */
  readonly socketPath: string;
  /** 通道可用性: 不可用时抛 `herdr-unavailable`。 */
  assertAvailable(): void;
  /** 开一个新 tab, 回 tab id 与自带 root pane 的 pane id。 */
  createTab(input: CreateTabInput): Promise<{ tabId: string; paneId: string }>;
  /** 在 pane 内运行命令（一条 argv 元素, 不经 shell 二次解释）。 */
  runPane(paneId: string, command: string): Promise<void>;
  /** 投递首条指令: 先等 pane 出现就绪标记, 再 `send-text` 写字面量 + `send-keys enter` 提交。 */
  sendPrompt(paneId: string, text: string): Promise<void>;
  /**
   * 等 pane 屏上出现某段字面量（`pane wait-output`）。
   * 超时回 `false`（不抛错）: 调用方自行决定继续投递还是记原因。
   */
  waitPaneText(
    paneId: string,
    text: string,
    timeoutMs: number,
  ): Promise<boolean>;
  /** 读 pane 屏幕（socket 单请求）; 失败回结构化结果, 不抛错。 */
  readPane(
    paneId: string,
    options?: { lines?: number },
  ): Promise<PaneReadOutcome>;
  /** 取 pane 的前台进程 id; 取不到回 `undefined`（回执里省略）。 */
  processInfo(paneId: string): Promise<number | undefined>;
  /** 关整个 tab。 */
  closeTab(tabId: string): Promise<void>;
}

/** 通道构造入参。 */
export interface HerdrChannelOptions {
  /** herdr CLI 路径; `undefined` 即不可用。 */
  binPath: string | undefined;
  /** herdr unix socket 路径。 */
  socketPath: string;
  /** 目标 workspace id; 不给则省略 `--workspace`（由 herdr 取当前 workspace）。 */
  workspaceId?: string | undefined;
  /** CLI 执行面; 缺省按 `binPath` 造真子进程执行面。 */
  runner?: HerdrRunner;
  /** socket 收发面; 缺省真连 socket。 */
  connector?: SocketConnector;
  /** `tab create` 超时。 */
  createTimeoutMs: number;
  /** `tab close` 超时。 */
  closeTimeoutMs: number;
  /** socket 单请求超时。 */
  socketTimeoutMs: number;
  /** socket 文件存在判定; 缺省查真实文件系统。 */
  isSocketPresent?: (path: string) => boolean;
}

/** 报文里保留的原始响应长度（定位协议漂移用）。 */
export const RAW_RESPONSE_CLIP = 200;

/** socket 取屏来源（报文写法是下划线）。 */
export const SOCKET_READ_SOURCE = "recent_unwrapped";

/** 取文本片段（坏报文附原文用）。 */
function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= RAW_RESPONSE_CLIP
    ? trimmed
    : `${trimmed.slice(0, RAW_RESPONSE_CLIP)}…`;
}

/** 对象取值（非对象回 `undefined`）。 */
function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 从任意文本里取第一个 JSON 对象（容忍前后噪声; 找不到回 `null`）。 */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed !== null && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 解析 herdr 响应信封: 成功取 `result`, 失败取 `error`, 两者都认不出回 `unparsed`。
 *
 * 错误信封优先于成功信封（宁可报错）。`exitCode` 可选（socket 读通道没有退出码）;
 * exit 0 且两侧都没有任何输出时归一为「成功 + 空 result」——`pane run` / `pane send-text`
 * 成功时不写回执。
 */
export function parseEnvelope(
  stdout: string,
  stderr: string,
  exitCode?: number,
): ParsedEnvelope {
  const texts = [stdout, stderr];
  for (const text of texts) {
    const root = asObject(extractJsonObject(text));
    if (root === undefined) continue;
    const error = asObject(root["error"]);
    if (error !== undefined && typeof error["code"] === "string") {
      return {
        kind: "error",
        error: {
          code: error["code"],
          message:
            typeof error["message"] === "string"
              ? error["message"]
              : error["code"],
        },
      };
    }
  }
  for (const text of texts) {
    const root = asObject(extractJsonObject(text));
    if (root === undefined) continue;
    const result = asObject(root["result"]);
    if (result !== undefined) return { kind: "ok", result };
  }
  if (exitCode === 0 && texts.every((text) => text.trim() === "")) {
    return { kind: "ok", result: {} };
  }
  return { kind: "unparsed" };
}

/** 缺省 CLI 执行面: `spawn(bin, args)` 参数数组, 两侧输出全收, 超时 SIGKILL。 */
export function createProcessRunner(binPath: string): HerdrRunner {
  return {
    run(args: string[], timeoutMs: number): Promise<CliRunResult> {
      return new Promise<CliRunResult>((resolve) => {
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (exitCode: number, timedOut: boolean): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          // 超时只杀直接子进程; 解开 stdout / stderr 与句柄, 免得宿主事件循环被拖住。
          child.stdout?.destroy();
          child.stderr?.destroy();
          child.unref();
          resolve({ stdout, stderr, exitCode, timedOut });
        };
        const child = spawn(binPath, args, {
          stdio: ["ignore", "pipe", "pipe"],
        });
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          finish(-1, true);
        }, timeoutMs);
        timer.unref?.();
        child.stdout?.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        child.on("error", (error: Error) => {
          stderr += `spawn 失败: ${String(error)}`;
          finish(-1, false);
        });
        child.on("close", (code) => {
          finish(code ?? -1, false);
        });
      });
    },
  };
}

/** 缺省 socket 收发面: 连上 → 写一行 → 收到含换行的完整响应即关。 */
export function createNetConnector(): SocketConnector {
  return {
    request(
      socketPath: string,
      payload: string,
      timeoutMs: number,
    ): Promise<SocketResponse> {
      return new Promise<SocketResponse>((resolve) => {
        let buffer = "";
        let settled = false;
        const socket = net.createConnection(socketPath);
        const finish = (response: SocketResponse): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          socket.destroy();
          resolve(response);
        };
        const timer = setTimeout(() => finish({ kind: "timeout" }), timeoutMs);
        timer.unref?.();
        socket.on("error", (error: Error) =>
          finish({ kind: "error", message: error.message }),
        );
        socket.on("connect", () => socket.write(payload));
        socket.on("data", (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          const newline = buffer.indexOf("\n");
          if (newline !== -1) {
            finish({ kind: "data", text: buffer.slice(0, newline) });
          }
        });
        socket.on("end", () => {
          if (buffer.trim() !== "") {
            finish({ kind: "data", text: buffer.trim() });
            return;
          }
          finish({ kind: "error", message: "socket 对端在响应前关闭" });
        });
      });
    },
  };
}

/** 请求 id 生成（单调 + 随机尾; 不引入 uuid 依赖）。 */
let requestSeq = 0;

export function nextRequestId(now: number = Date.now()): string {
  requestSeq += 1;
  return `c-spawn:${now}:${requestSeq}:${Math.random().toString(36).slice(2, 8)}`;
}

/** 缺省 socket 存在判定: 存在且是 socket 文件。 */
function defaultSocketPresent(path: string): boolean {
  try {
    return statSync(path).isSocket();
  } catch {
    return false;
  }
}

/** CLI 执行面回执: 归一后的 result 与原始 stdout（坏报文附原文用）。 */
interface EnvelopeOutcome {
  result: Record<string, unknown>;
  raw: string;
}

/** 当前 argv（供错误文案与用例核对）。 */
function commandLabel(args: readonly string[]): string {
  return `herdr ${args.join(" ")}`;
}

/**
 * 建 herdr 通道: 写动作经 CLI argv, 读动作经 socket 单请求。
 *
 * 两种形态都可注入; `binPath` 为 `undefined` 时不造真执行面（`assertAvailable` 先失败）。
 */
export function createHerdrChannel(options: HerdrChannelOptions): HerdrChannel {
  const binPath = options.binPath;
  const socketPath = options.socketPath;
  const workspaceId = options.workspaceId;
  const createTimeoutMs = options.createTimeoutMs;
  const closeTimeoutMs = options.closeTimeoutMs;
  const socketTimeoutMs = options.socketTimeoutMs;
  const isSocketPresent = options.isSocketPresent ?? defaultSocketPresent;
  const runner =
    options.runner ??
    (binPath === undefined ? undefined : createProcessRunner(binPath));
  const connector = options.connector ?? createNetConnector();

  /** 执行一条 CLI 动作并归一到信封; 失败一律转 `ChannelError`。 */
  async function runCli(
    action: string,
    args: string[],
    timeoutMs: number,
  ): Promise<EnvelopeOutcome> {
    if (runner === undefined) {
      throw new ChannelError(
        "herdr-unavailable",
        "c-spawn: herdr CLI 不可解析（无 herdrBinPath、无 HERDR_BIN_PATH、PATH 里也没有 herdr）; 拉起与退出都不可用（fail-closed）",
      );
    }
    const result = await runner.run(args, timeoutMs);
    const envelope = parseEnvelope(
      result.stdout,
      result.stderr,
      result.exitCode,
    );
    if (result.timedOut) {
      throw new ChannelError(
        "herdr-cli-failed",
        `c-spawn: herdr ${action} 超时（${String(timeoutMs)}ms 无结果）: ${commandLabel(args)}`,
      );
    }
    if (envelope.kind === "error") {
      throw new ChannelError(
        "herdr-cli-failed",
        `c-spawn: herdr ${action} 报错（${envelope.error.code}）: ${envelope.error.message}`,
      );
    }
    if (envelope.kind !== "ok") {
      throw new ChannelError(
        "herdr-bad-response",
        `c-spawn: herdr ${action} 响应无法解析（herdr-bad-response）: 原始响应 ${clip(result.stdout || result.stderr)}`,
      );
    }
    return { result: envelope.result, raw: result.stdout || result.stderr };
  }

  /** 取 `result.<key>` 里的字符串字段（缺失即坏报文）。 */
  function requireString(
    outcome: EnvelopeOutcome,
    action: string,
    path: string,
    field: string,
  ): string {
    const parts = path.split(".");
    let cursor: Record<string, unknown> | undefined = outcome.result;
    for (const part of parts) {
      cursor = cursor === undefined ? undefined : asObject(cursor[part]);
    }
    const value = cursor?.[field];
    if (typeof value !== "string" || value === "") {
      throw new ChannelError(
        "herdr-bad-response",
        `c-spawn: herdr ${action} 回执缺 ${path}.${field}（herdr-bad-response）: 原始响应 ${clip(outcome.raw)}`,
      );
    }
    return value;
  }

  return {
    binPath,
    socketPath,

    assertAvailable(): void {
      if (binPath === undefined) {
        throw new ChannelError(
          "herdr-unavailable",
          "c-spawn: herdr CLI 不可解析（无 herdrBinPath、无 HERDR_BIN_PATH、PATH 里也没有 herdr）; 拉起与退出都不可用（fail-closed, 不退回进程内 subagent）",
        );
      }
      if (!isSocketPresent(socketPath)) {
        throw new ChannelError(
          "herdr-unavailable",
          `c-spawn: herdr socket 不在（${socketPath}）; 先启动 herdr 服务再拉起会话（fail-closed）`,
        );
      }
    },

    async createTab(input: CreateTabInput): Promise<{
      tabId: string;
      paneId: string;
    }> {
      const args = ["tab", "create"];
      if (workspaceId !== undefined) args.push("--workspace", workspaceId);
      args.push("--cwd", input.cwd, "--label", input.label, "--no-focus");
      const outcome = await runCli("tab create", args, createTimeoutMs);
      const tabId = requireString(outcome, "tab create", "tab", "tab_id");
      const paneId = requireString(
        outcome,
        "tab create",
        "root_pane",
        "pane_id",
      );
      return { tabId, paneId };
    },

    async runPane(paneId: string, command: string): Promise<void> {
      await runCli(
        "pane run",
        ["pane", "run", paneId, command],
        createTimeoutMs,
      );
    },

    async waitPaneText(
      paneId: string,
      text: string,
      timeoutMs: number,
    ): Promise<boolean> {
      try {
        await runCli(
          "pane wait-output",
          [
            "pane",
            "wait-output",
            paneId,
            "--match",
            text,
            "--timeout",
            String(timeoutMs),
          ],
          timeoutMs + createTimeoutMs,
        );
        return true;
      } catch {
        // 超时 / herdr 侧报错都当「没等到」: 就绪判定另有 cSync 差集, 这里只决定何时投递。
        return false;
      }
    },

    async sendPrompt(paneId: string, text: string): Promise<void> {
      await runCli(
        "pane send-text",
        ["pane", "send-text", paneId, text],
        createTimeoutMs,
      );
      await runCli(
        "pane send-keys",
        ["pane", "send-keys", paneId, "enter"],
        createTimeoutMs,
      );
    },

    async processInfo(paneId: string): Promise<number | undefined> {
      const outcome = await runCli(
        "pane process-info",
        ["pane", "process-info", "--pane", paneId],
        createTimeoutMs,
      );
      const info = asObject(outcome.result["process_info"]);
      if (info === undefined) return undefined;
      const foreground = info["foreground_processes"];
      if (Array.isArray(foreground)) {
        for (const entry of foreground) {
          const pid = asObject(entry)?.["pid"];
          if (typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
            return pid;
          }
        }
      }
      const shellPid = info["shell_pid"];
      if (
        typeof shellPid === "number" &&
        Number.isInteger(shellPid) &&
        shellPid > 0
      ) {
        return shellPid;
      }
      return undefined;
    },

    async readPane(
      paneId: string,
      readOptions?: { lines?: number },
    ): Promise<PaneReadOutcome> {
      const params: Record<string, unknown> = {
        pane_id: paneId,
        source: SOCKET_READ_SOURCE,
        format: "text",
        strip_ansi: true,
      };
      if (readOptions?.lines !== undefined) params["lines"] = readOptions.lines;
      const payload = `${JSON.stringify({ id: nextRequestId(), method: "pane.read", params })}\n`;
      const response = await connector.request(
        socketPath,
        payload,
        socketTimeoutMs,
      );
      if (response.kind === "timeout") {
        return {
          ok: false,
          code: "socket-timeout",
          message: `c-spawn: pane.read 超时（${String(socketTimeoutMs)}ms 内无响应, socket ${socketPath}）`,
        };
      }
      if (response.kind === "error") {
        return {
          ok: false,
          code: "socket-error",
          message: `c-spawn: pane.read 连接失败（socket-error）: ${response.message}`,
        };
      }
      return interpretReadResponse(response.text);
    },

    async closeTab(tabId: string): Promise<void> {
      await runCli("tab close", ["tab", "close", tabId], closeTimeoutMs);
    },
  };
}

/**
 * 解析 `pane.read` 的响应行: 成功取 `result.read`, 错误信封取 `error`, 都认不出回
 * `herdr-bad-response`（附响应前 200 字符）。
 */
export function interpretReadResponse(text: string): PaneReadOutcome {
  const envelope = parseEnvelope(text, "");
  if (envelope.kind === "error") {
    return {
      ok: false,
      code: "socket-error",
      message: `c-spawn: pane.read 服务端报错（socket-error）: ${envelope.error.code}: ${envelope.error.message}`,
    };
  }
  if (envelope.kind !== "ok") {
    return {
      ok: false,
      code: "herdr-bad-response",
      message: `c-spawn: pane.read 响应无法解析（herdr-bad-response）: 原始响应 ${clip(text)}`,
    };
  }
  const read = asObject(envelope.result["read"]);
  if (read === undefined) {
    return {
      ok: false,
      code: "herdr-bad-response",
      message: `c-spawn: pane.read 响应缺 result.read（herdr-bad-response）: 原始响应 ${clip(text)}`,
    };
  }
  const content = read["text"];
  if (typeof content !== "string") {
    return {
      ok: false,
      code: "herdr-bad-response",
      message: `c-spawn: pane.read 响应的 read.text 不是字符串（herdr-bad-response）: 原始响应 ${clip(text)}`,
    };
  }
  const paneId = read["pane_id"];
  const revision = read["revision"];
  const truncated = read["truncated"];
  return {
    ok: true,
    read: {
      paneId: typeof paneId === "string" ? paneId : "",
      text: content,
      ...(typeof revision === "number" ? { revision } : {}),
      ...(typeof truncated === "boolean" ? { truncated } : {}),
    },
  };
}

/** 判定路径是否为可执行文件（寻址末级共用; 与 `config.ts` 同口径）。 */
export function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
