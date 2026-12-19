/**
 * c-spawn 配置归一（纯函数, 不建连接、不调 herdr）。
 *
 * 职责: 把 profile 传入的 `CSpawnConfig` 按「配置 → 环境变量 → 固定缺省」三级补齐为
 * `ResolvedCSpawnConfig`; 某一级给了非法值时跳过该级、回退下一级, 同一字段只告警一次。
 * 边界: 不读 socket、不探 herdr 版本、不做命令拼装（归 `launch.ts`）; 寻址与缺省口径见
 * `PLAN.md` 第 2 节第 2 条。
 */

import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** 启动命令缺省值（在 tab 内运行 `dsh` 拉起会话）。 */
export const DEFAULT_LAUNCH_COMMAND = "dsh";

/** `tab create` 超时（毫秒）。 */
export const DEFAULT_CREATE_TIMEOUT_MS = 5_000;

/** `tab close` 超时（毫秒）。 */
export const DEFAULT_CLOSE_TIMEOUT_MS = 3_000;

/** socket 单请求连接超时（毫秒）。 */
export const DEFAULT_SOCKET_TIMEOUT_MS = 500;

/** 就绪确认总时长（毫秒）; 超时转 `unclaimed`。 */
export const DEFAULT_READY_TIMEOUT_MS = 120_000;

/** 就绪确认轮询间隔（毫秒）。 */
export const DEFAULT_POLL_INTERVAL_MS = 500;

/** 投递首条指令前等的屏上字面量: 本仓 TUI 输入区占位文案。 */
export const DEFAULT_PROMPT_READY_PATTERN = "Type a message";

/** 等上面那段字面量的超时（毫秒）: 超时也照投, 只是不保证回车生效。 */
export const DEFAULT_PROMPT_READY_TIMEOUT_MS = 20_000;

/** 同时存活的会话上限。 */
export const DEFAULT_MAX_LIVE = 4;

/** socket 相对配置目录的路径: 先挂 `$XDG_CONFIG_HOME`, 再挂 `~/.config`。 */
export const HERDR_SOCKET_RELATIVE_PATH = "herdr/herdr.sock";

/** 环境变量名（与 herdr 握手期注入的变量一致）。 */
export const ENV_HERDR_BIN_PATH = "HERDR_BIN_PATH";
export const ENV_HERDR_SOCKET_PATH = "HERDR_SOCKET_PATH";
export const ENV_XDG_CONFIG_HOME = "XDG_CONFIG_HOME";
export const ENV_HOME = "HOME";
export const ENV_PATH = "PATH";

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CSpawnConfig {
  /** herdr CLI 路径; 缺省取 `HERDR_BIN_PATH`, 再缺省在 `PATH` 里找 `herdr`。 */
  herdrBinPath?: string;
  /** herdr unix socket 路径; 缺省取 `HERDR_SOCKET_PATH`, 再缺省 `$XDG_CONFIG_HOME/herdr/herdr.sock`, 再缺省 `~/.config/herdr/herdr.sock`。 */
  herdrSocketPath?: string;
  /** tab 内启动命令; 缺省 `dsh`。 */
  launchCommand?: string;
  /** `tab create` 超时（毫秒）; 缺省 5000。 */
  createTimeoutMs?: number;
  /** `tab close` 超时（毫秒）; 缺省 3000。 */
  closeTimeoutMs?: number;
  /** socket 单请求超时（毫秒）; 缺省 500。 */
  socketTimeoutMs?: number;
  /** 就绪确认总时长（毫秒）; 缺省 120000。 */
  readyTimeoutMs?: number;
  /** 就绪确认轮询间隔（毫秒）; 缺省 500。 */
  pollIntervalMs?: number;
  /** 投递首条指令前等 pane 屏上出现这段字面量; 缺省 `Type a message`（本仓 TUI 输入区占位）。 */
  promptReadyPattern?: string;
  /** 等上面那段字面量的超时（毫秒）; 缺省 20000。 */
  promptReadyTimeoutMs?: number;
  /** 同时存活会话上限; 缺省 4。 */
  maxLive?: number;
}

/** 归一后的配置（各字段已定值; 寻址解析不到时 `herdrBinPath` 为 `undefined`, 由调用方 fail-closed）。 */
export interface ResolvedCSpawnConfig {
  herdrBinPath: string | undefined;
  herdrSocketPath: string;
  launchCommand: string;
  createTimeoutMs: number;
  closeTimeoutMs: number;
  socketTimeoutMs: number;
  readyTimeoutMs: number;
  pollIntervalMs: number;
  promptReadyPattern: string;
  promptReadyTimeoutMs: number;
  maxLive: number;
}

/** 告警出口: 每条消息已由本模块定好内容, 出口只负责落 stderr 或收集。 */
export type WarnSink = (message: string) => void;

/** 归一的注入面: 用例借此固定环境变量、告警与可执行判定, 不依赖真 herdr 与真 `PATH`。 */
export interface ResolveConfigDeps {
  /** 环境变量表; 缺省 `process.env`。 */
  env?: Readonly<Record<string, string | undefined>>;
  /** 告警出口; 缺省写 stderr。 */
  warn?: WarnSink;
  /** 可执行文件判定; 缺省查真实文件系统。 */
  isExecutable?: (path: string) => boolean;
}

/** 一级取值: 来源名用于告警文案, 值可能是任意类型（配置来自 yml, 不可信）。 */
interface Level {
  readonly source: string;
  readonly value: unknown;
}

function level(source: string, value: unknown): Level {
  return { source, value };
}

/** 告警文案里的取值: 字符串带引号, 其余按原样。 */
function describeValue(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

/** 非空（去空白后）字符串。 */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** 非负有限毫秒。 */
function isMillis(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** 正整数（同时存活上限最小为 1）。 */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** 逐级取字符串: 未给跳过, 给了非法则告警一次并转下一级, 全不正则回 `undefined`。 */
function pickString(
  field: string,
  levels: readonly Level[],
  warnOnce: (field: string, message: string) => void,
): string | undefined {
  for (const item of levels) {
    if (item.value === undefined) continue;
    if (isNonEmptyString(item.value)) return item.value.trim();
    warnOnce(
      field,
      `配置 ${field} 非法（${item.source}: ${describeValue(item.value)}）, 回退下一级`,
    );
  }
  return undefined;
}

/** 逐级取数值: 规则同 `pickString`, 合法性由 `valid` 判。 */
function pickNumber(
  field: string,
  levels: readonly Level[],
  valid: (value: unknown) => boolean,
  warnOnce: (field: string, message: string) => void,
): number | undefined {
  for (const item of levels) {
    if (item.value === undefined) continue;
    if (valid(item.value)) return item.value as number;
    warnOnce(
      field,
      `配置 ${field} 非法（${item.source}: ${describeValue(item.value)}）, 回退下一级`,
    );
  }
  return undefined;
}

/** 缺省可执行判定: 存在、是普通文件、带可执行位。 */
function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 在 `PATH` 里找可执行文件; 找不到回 `undefined`（由调用方 fail-closed, 不猜）。 */
function findInPath(
  bin: string,
  env: Readonly<Record<string, string | undefined>>,
  isExecutable: (path: string) => boolean,
): string | undefined {
  const pathValue = env[ENV_PATH];
  if (pathValue === undefined) return undefined;
  for (const dir of pathValue.split(delimiter)) {
    if (dir.length === 0) continue;
    const candidate = join(dir, bin);
    if (isExecutable(candidate)) return candidate;
  }
  return undefined;
}

/** 配置归一: 三级缺省与非法值回退都收在这一处, 其余模块只读归一结果。 */
export function resolveConfig(
  config: CSpawnConfig = {},
  deps: ResolveConfigDeps = {},
): ResolvedCSpawnConfig {
  const env = deps.env ?? process.env;
  const warn =
    deps.warn ??
    ((message: string): void => {
      process.stderr.write(`[c-spawn] warn: ${message}\n`);
    });
  const isExecutable = deps.isExecutable ?? isExecutableFile;

  const warned = new Set<string>();
  const warnOnce = (field: string, message: string): void => {
    if (warned.has(field)) return;
    warned.add(field);
    warn(message);
  };

  // herdr CLI: 配置 → HERDR_BIN_PATH → PATH 里找 herdr
  const herdrBinPath =
    pickString(
      "herdrBinPath",
      [
        level("配置", config.herdrBinPath),
        level(`环境变量 ${ENV_HERDR_BIN_PATH}`, env[ENV_HERDR_BIN_PATH]),
      ],
      warnOnce,
    ) ?? findInPath("herdr", env, isExecutable);

  // 配置目录: $XDG_CONFIG_HOME → $HOME/.config → 进程用户目录的 .config
  const xdgConfigHome = pickString(
    "herdrSocketPath",
    [level(`环境变量 ${ENV_XDG_CONFIG_HOME}`, env[ENV_XDG_CONFIG_HOME])],
    warnOnce,
  );
  const configDir =
    xdgConfigHome ??
    join(
      pickString(
        "herdrSocketPath",
        [level(`环境变量 ${ENV_HOME}`, env[ENV_HOME])],
        warnOnce,
      ) ?? homedir(),
      ".config",
    );

  // herdr socket: 配置 → HERDR_SOCKET_PATH → 配置目录下的固定相对路径
  const herdrSocketPath =
    pickString(
      "herdrSocketPath",
      [
        level("配置", config.herdrSocketPath),
        level(`环境变量 ${ENV_HERDR_SOCKET_PATH}`, env[ENV_HERDR_SOCKET_PATH]),
      ],
      warnOnce,
    ) ?? join(configDir, HERDR_SOCKET_RELATIVE_PATH);

  return {
    herdrBinPath,
    herdrSocketPath,
    launchCommand:
      pickString(
        "launchCommand",
        [level("配置", config.launchCommand)],
        warnOnce,
      ) ?? DEFAULT_LAUNCH_COMMAND,
    createTimeoutMs:
      pickNumber(
        "createTimeoutMs",
        [level("配置", config.createTimeoutMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_CREATE_TIMEOUT_MS,
    closeTimeoutMs:
      pickNumber(
        "closeTimeoutMs",
        [level("配置", config.closeTimeoutMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_CLOSE_TIMEOUT_MS,
    socketTimeoutMs:
      pickNumber(
        "socketTimeoutMs",
        [level("配置", config.socketTimeoutMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_SOCKET_TIMEOUT_MS,
    readyTimeoutMs:
      pickNumber(
        "readyTimeoutMs",
        [level("配置", config.readyTimeoutMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_READY_TIMEOUT_MS,
    pollIntervalMs:
      pickNumber(
        "pollIntervalMs",
        [level("配置", config.pollIntervalMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_POLL_INTERVAL_MS,
    promptReadyPattern:
      pickString(
        "promptReadyPattern",
        [level("配置", config.promptReadyPattern)],
        warnOnce,
      ) ?? DEFAULT_PROMPT_READY_PATTERN,
    promptReadyTimeoutMs:
      pickNumber(
        "promptReadyTimeoutMs",
        [level("配置", config.promptReadyTimeoutMs)],
        isMillis,
        warnOnce,
      ) ?? DEFAULT_PROMPT_READY_TIMEOUT_MS,
    maxLive:
      pickNumber(
        "maxLive",
        [level("配置", config.maxLive)],
        isCount,
        warnOnce,
      ) ?? DEFAULT_MAX_LIVE,
  };
}
