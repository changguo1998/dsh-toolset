// TUI/src/app/runtime/local-shell.ts — `$`（shell）模式的本地执行面
//
// 语义（按旧代 `app/local-shell.ts` 移植，用户裁定落点见下）：
//   - **本地子进程**执行（`sh -c`），**不经模型**、不占审批链、不进模型上下文；
//   - 非交互（stdin 直接关闭，交互式命令挂死不了）——只收 stdout / stderr；
//   - 有界超时（缺省 30s）：到点先 SIGTERM，宽限 1s 再 SIGKILL；单流输出上限 2 万字符，超出截断；
//   - 不做危险命令黑名单：护栏职责归 security-guard。执行前**复查一次**
//     （惰性 `ctx.get("guard").inspectCommand(command, "tui:$")`）：命中即不执行、回执上屏；
//     guard 未挂载 / 抛错 → 告警一次 + 照常执行（fail-open），并在输出区留一行痕迹；
//   - **用户裁定的落点**：命令与输出写入当前会话目录下的文件（`adapter/shell-log.ts`），
//     同时把命令回显与输出摘要以 kind="shell" 行上屏，并在 notice 里给出文件路径与行区间。
//
// 本模块只做 IO 边界与折叠（spawn 封装、复查器、回执折叠均为纯函数）；状态写入与上屏
// 由调用方（App）经 `LocalShellHost` 注入。

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { NoticeTone } from "../adapter/types.ts";
import type {
  ShellLogRecord,
  ShellLogWriteResult,
} from "../adapter/shell-log.ts";

/** 一次本地命令的结果（与渲染无关的原始事实）。 */
export interface ShellRunResult {
  /** 退出码（被信号终止时为 null） */
  code: number | null;
  /** 终止信号（如 SIGTERM / SIGKILL） */
  signal: string | null;
  stdout: string;
  stderr: string;
  /** 超时被终止 */
  timedOut: boolean;
  /** 输出是否被上限截断 */
  truncated: boolean;
}

export interface ShellRunOptions {
  /** 工作目录（缺省进程 cwd） */
  cwd?: string;
  /** 超时（ms），缺省 SHELL_TIMEOUT_MS */
  timeoutMs?: number;
  /** 单流输出上限（字符），缺省 SHELL_MAX_OUTPUT_CHARS */
  maxOutputChars?: number;
}

/** 执行器类型（App 依赖注入用，测试可换假实现）。 */
export type ShellRunner = (
  command: string,
  options?: ShellRunOptions,
) => Promise<ShellRunResult>;

/** 缺省超时：30s。 */
export const SHELL_TIMEOUT_MS = 30_000;
/** 缺省单流输出上限（字符）：约 2 万，超出截断并标注。 */
export const SHELL_MAX_OUTPUT_CHARS = 20_000;

/** 展开 `~`：状态行 cwd 是**显示用缩写**（`~/Projects/x`），不能直接当文件系统路径用。 */
function expandTilde(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

/** 归一可用的工作目录：`~` 展开 → 必须是存在的目录 → 否则回落 `process.cwd()`。 */
export function resolveShellCwd(cwd?: string): string | undefined {
  const candidates = [
    cwd === undefined || cwd === "" || cwd === "—"
      ? undefined
      : expandTilde(cwd),
    process.cwd(),
  ];
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    try {
      if (statSync(candidate).isDirectory()) return candidate;
    } catch {
      // 不存在 / 不可访问 → 试下一个候选
    }
  }
  return undefined;
}

/** 截断到上限（超出时保留头部 + 标注；返回是否截断）。 */
function capText(
  text: string,
  max: number,
): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}

/** 真实执行器：spawn(命令, { shell: true })；stdout/stderr 全量收集后聚合。
 *  超时：SIGTERM → 宽限 1s → SIGKILL；`close` 时结算（code/signal/timedOut）。 */
export const runShellCommand: ShellRunner = (command, options = {}) => {
  const timeoutMs = options.timeoutMs ?? SHELL_TIMEOUT_MS;
  const maxOutputChars = options.maxOutputChars ?? SHELL_MAX_OUTPUT_CHARS;
  const cwd = resolveShellCwd(options.cwd);
  // 无可用目录（传入目录已消失且进程 cwd 也不可用）→ 明确失败，不进 spawn
  if (cwd === undefined) {
    return Promise.resolve({
      code: null,
      signal: null,
      stdout: "",
      stderr: "无可用工作目录（传入目录与进程 cwd 均不可访问）",
      timedOut: false,
      truncated: false,
    });
  }
  return new Promise<ShellRunResult>((resolveRun) => {
    let timedOut = false;
    const child = spawn(command, {
      shell: true,
      cwd,
      // 交互式命令（如 vim）不支持：stdin 直接关闭，避免挂死
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdout.length <= maxOutputChars) stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length <= maxOutputChars) stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      // 宽限 1s：仍不退出则强杀
      setTimeout(() => child.kill("SIGKILL"), 1000).unref?.();
    }, timeoutMs);
    timer.unref?.();
    // spawn 失败（如 shell 不在 PATH / cwd 不可用）：保守返回失败结果，不抛
    child.on("error", (err: Error) => {
      clearTimeout(timer);
      const msg = `spawn 失败：${err.message}（cwd=${cwd}）`;
      const out = capText(stdout, maxOutputChars);
      resolveRun({
        code: null,
        signal: null,
        stdout: out.text,
        stderr: capText(stderr + msg, maxOutputChars).text,
        timedOut,
        truncated: out.truncated,
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const out = capText(stdout, maxOutputChars);
      const err = capText(stderr, maxOutputChars);
      resolveRun({
        code,
        signal: signal ?? null,
        stdout: out.text,
        stderr: err.text,
        timedOut,
        truncated: out.truncated || err.truncated,
      });
    });
  });
};

/** 一行 shell 输出（上屏与落盘共用；tone 走既有 notice 语义色——
 *  `log` 灰用于「非结果」的运行留痕，如未复查提示）。 */
export interface ShellOutputLine {
  text: string;
  tone?: NoticeTone;
}

/** 把「命令 + 结果」折成回合区行：命令回显 → stdout → stderr → 截断标注 → 退出摘要。 */
export function shellResultLines(
  command: string,
  result: ShellRunResult,
  elapsedMs: number,
  timeoutMs: number = SHELL_TIMEOUT_MS,
): ShellOutputLine[] {
  const lines: ShellOutputLine[] = [{ text: `$ ${command}`, tone: "info" }];
  for (const line of result.stdout.replace(/\r\n/g, "\n").split("\n")) {
    if (line !== "") lines.push({ text: line });
  }
  for (const line of result.stderr.replace(/\r\n/g, "\n").split("\n")) {
    if (line !== "") lines.push({ text: line, tone: "error" });
  }
  if (result.truncated) {
    lines.push({ text: "（输出过长，已截断）", tone: "warn" });
  }
  // 退出摘要：超时 → 黄；退出码非 0 / 被信号杀 → 红；成功 → 绿
  const ms = Math.max(0, Math.round(elapsedMs));
  if (result.timedOut) {
    lines.push({
      text: `→ 超时（${Math.round(timeoutMs / 1000)}s）已终止 · ${ms}ms`,
      tone: "warn",
    });
  } else if (result.code === 0) {
    lines.push({ text: `→ 退出码 0 · ${ms}ms`, tone: "success" });
  } else if (result.code === null && result.signal === null) {
    // 进程没起来（spawn 失败）→ 不报「被信号 ? 终止」（误导），直接报启动失败
    lines.push({ text: `→ 启动失败（未执行） · ${ms}ms`, tone: "error" });
  } else {
    const how =
      result.code !== null
        ? `退出码 ${result.code}`
        : `被信号 ${result.signal ?? "?"} 终止`;
    lines.push({ text: `→ ${how} · ${ms}ms`, tone: "error" });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 执行前 security-guard 复查（惰性读服务面，fail-open）
// ---------------------------------------------------------------------------

/** 复查来源标注：进 `inspectCommand(command, source)`，与模型侧工具名区分开。 */
export const SHELL_GUARD_SOURCE = "tui:$";

/** security-guard 服务面的结构子集（不 import 对方代码、不进 inject）。 */
export interface ShellGuardServiceLike {
  /** 命令复查 API：null = 放行，字符串 = deny 回执。 */
  inspectCommand?: (command: string, source?: string) => string | null;
}

/** 一次复查的结论：`receipt` 非空 = 拦截（不得执行）；`skipped` = 复查被跳过（fail-open）。 */
export interface ShellGuardCheckResult {
  receipt: string | null;
  skipped: boolean;
}

export type ShellGuardChecker = (command: string) => ShellGuardCheckResult;

/** 构造执行前复查器：服务缺失 / 抛错 → fail-open 放行，每类失效模式各告警一次。 */
export function makeShellGuardChecker(
  getGuard: () => unknown,
  warn: (message: string) => void,
): ShellGuardChecker {
  let warnedMissing = false;
  let warnedThrow = false;
  return (command) => {
    let svc: ShellGuardServiceLike | undefined;
    try {
      svc = getGuard() as ShellGuardServiceLike | undefined;
    } catch {
      // cordis 代理读取本身抛错 → 与「未挂载」同路（fail-open）
      svc = undefined;
    }
    const inspect = svc?.inspectCommand;
    if (typeof inspect !== "function") {
      if (!warnedMissing) {
        warnedMissing = true;
        warn(
          "security-guard 服务不可用（guard 无 inspectCommand）：`$` 模式命令不做执行前复查（fail-open 照常执行）",
        );
      }
      return { receipt: null, skipped: true };
    }
    try {
      const receipt = inspect.call(svc, command, SHELL_GUARD_SOURCE);
      return {
        receipt:
          typeof receipt === "string" && receipt.length > 0 ? receipt : null,
        skipped: false,
      };
    } catch (err) {
      if (!warnedThrow) {
        warnedThrow = true;
        warn(
          "security-guard 复查异常（`$` 模式命令按放行处理，同类异常不再重复告警）：" +
            String(err),
        );
      }
      return { receipt: null, skipped: true };
    }
  };
}

/** 复查被跳过时输出区的留痕行：fail-open 照常执行，但不静默。 */
export const SHELL_GUARD_SKIPPED_LINE: ShellOutputLine = {
  text: "→ 未复查（security-guard 不可用，按放行执行）",
  tone: "log",
};

/** 命中回执的落法：命令回显 → 回执原文逐行 → 尾部拦截摘要（明确「本条没执行」）。 */
export function shellGuardBlockedLines(
  command: string,
  receipt: string,
): ShellOutputLine[] {
  const lines: ShellOutputLine[] = [{ text: `$ ${command}`, tone: "info" }];
  for (const line of receipt.replace(/\r\n/g, "\n").split("\n")) {
    if (line !== "") lines.push({ text: line, tone: "error" });
  }
  lines.push({ text: "→ 已拦截（未执行） · security-guard", tone: "error" });
  return lines;
}

// ---------------------------------------------------------------------------
// 编排：复查 → 执行 → 上屏 → 落文件 → notice
// ---------------------------------------------------------------------------

/** `$` 模式的副作用出口（App 注入；本模块不直接摸状态层 / 渲染层 / 文件系统）。 */
export interface LocalShellHost {
  /** 当前活跃会话 id（落文件按它定位会话目录；null = 不可用） */
  sessionId(): string | null;
  /** 会话工作目录（状态行显示值；`~` 展开与存在性归一由本模块做） */
  cwd(): string | undefined;
  /** `ctx.get("guard")` 惰读 */
  guard(): unknown;
  /** 告警出口（同 key 只报一次） */
  warn(key: string, message: string): void;
  now(): number;
  /** 已进入收尾（迟到的执行结果丢弃，不再上屏/落文件） */
  isDisposed?: (() => boolean) | undefined;
  /** 上屏：kind="shell" 行（回合区），由 App 双写状态缓冲与节缓存 */
  deliver(lines: readonly ShellOutputLine[]): void;
  /** 一条提示（notice 行） */
  notice(text: string, tone?: NoticeTone): void;
  /** 落文件（App 注入 `adapter/shell-log.ts` 的写入口） */
  writeLog(sessionId: string, record: ShellLogRecord): ShellLogWriteResult;
  /** 执行器替身（测试注入；缺省真实 spawn） */
  runner?: ShellRunner | undefined;
  timeoutMs?: number | undefined;
  maxOutputChars?: number | undefined;
}

export interface LocalShell {
  /** 执行一条命令（异步；调用方不等待、不阻塞输入） */
  run(command: string): Promise<void>;
}

/** 落文件后的一条 notice：路径 + 本次行区间（模型可据此按需读取）。 */
function logNotice(
  host: LocalShellHost,
  sessionId: string | null,
  record: ShellLogRecord,
): void {
  if (sessionId === null) {
    host.notice("$ 输出未落文件：当前无活跃会话", "warn");
    return;
  }
  const written = host.writeLog(sessionId, record);
  if (!written.ok) {
    host.notice(`$ 输出未落文件（${written.reason}）：仅屏幕上可见`, "warn");
    return;
  }
  const range =
    written.startLine === written.endLine
      ? `第 ${written.startLine} 行`
      : `第 ${written.startLine}–${written.endLine} 行`;
  host.notice(`$ 输出已写入 ${written.path}（${range}）`, "info");
}

/** 建 `$` 模式执行器（复查器与「告警一次」状态随实例存活）。 */
export function createLocalShell(host: LocalShellHost): LocalShell {
  const runner = host.runner ?? runShellCommand;
  const timeoutMs = host.timeoutMs ?? SHELL_TIMEOUT_MS;
  const maxOutputChars = host.maxOutputChars ?? SHELL_MAX_OUTPUT_CHARS;
  const checkGuard = makeShellGuardChecker(
    () => host.guard(),
    (message) => host.warn("shell-guard", message),
  );
  return {
    async run(command: string): Promise<void> {
      const text = command.trim();
      if (text === "") return;
      const cwd = resolveShellCwd(host.cwd());
      const cwdLabel = cwd ?? process.cwd();
      // 命令回显先行入回合区（用户即时看到已提交了什么；旧代 TUI#37 口径）
      host.deliver([{ text: `$ ${text}`, tone: "info" }]);
      if (host.isDisposed?.() === true) return;
      const checked = checkGuard(text);
      const startedAt = host.now();
      // 命中拦截：不执行，只上屏回执 + 落一条「未执行」记录（回显行已先行交付）
      if (checked.receipt !== null) {
        host.deliver(shellGuardBlockedLines(text, checked.receipt).slice(1));
        logNotice(host, host.sessionId(), {
          command: text,
          cwd: cwdLabel,
          startedAt,
          elapsedMs: 0,
          blocked: checked.receipt,
        });
        return;
      }
      // 复查被跳过（fail-open）：紧跟命令回显留一行痕迹，不静默
      if (checked.skipped) host.deliver([SHELL_GUARD_SKIPPED_LINE]);
      const result = await runner(text, {
        ...(cwd === undefined ? {} : { cwd }),
        timeoutMs,
        maxOutputChars,
      });
      if (host.isDisposed?.() === true) return;
      const elapsedMs = Math.max(0, host.now() - startedAt);
      // 跳过 shellResultLines 的命令回显行（首行已在提交时交付）
      const lines = shellResultLines(text, result, elapsedMs, timeoutMs).slice(
        1,
      );
      host.deliver(lines);
      logNotice(host, host.sessionId(), {
        command: text,
        cwd: cwdLabel,
        startedAt,
        elapsedMs,
        result,
        ...(checked.skipped ? { guardSkipped: true } : {}),
        timeoutMs,
      });
    },
  };
}
