/**
 * 子进程执行、超时与进程组终止(第 3 节第 5、6 步、第 7 节第 5 项)。
 *
 * 职责: 起一个 `detached` 子进程(自成进程组), 脚本正文经 stdin 投递, 收齐两条流(尾部窗口与
 *   溢写由 `output.ts` 负责); 超时时先对整个进程组 SIGTERM, 宽限后对整组 SIGKILL, 回
 *   `code: 124` 并置 `timedOut`, stderr 附一行说明; 被信号杀死回 `128 + 信号号`。
 * 边界: 不解析语言、不选解释器、不做语法检查(归调用方); 只跑一次, 不复用子进程、不保状态。
 */

import { spawn } from "node:child_process";
import * as os from "node:os";

import { StreamCollector, type SpillSession } from "./output.ts";

/** 信号名 → 信号号(取本平台常量表; 取不到按 15 计)。 */
const SIGNAL_NUMBERS: Readonly<Record<string, number>> = os.constants.signals;

/** 执行请求。 */
export interface RunRequest {
  readonly interpreter: string;
  readonly args: readonly string[];
  readonly script: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly timeoutGraceMs: number;
  readonly maxOutputChars: number;
  readonly spill: SpillSession | undefined;
}

/** 执行结果(回执内核, 由服务面裁剪成公共回执)。 */
export interface RunOutcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
  readonly truncated: boolean;
  readonly overflowPath: string | undefined;
  readonly timedOut: boolean;
}

/** 对整组发信号; 组已不存在时退化为对单个进程发。 */
function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // 进程已退出: 忽略。
    }
  }
}

/** 由退出码 / 信号号算回执里的 `code`。 */
function exitCodeOf(
  code: number | null,
  signal: NodeJS.Signals | null,
): number {
  if (code !== null) return code;
  if (signal === null) return 124;
  return 128 + (SIGNAL_NUMBERS[signal] ?? 15);
}

/** 超时说明行(写进 stderr)。 */
function timeoutNote(timeoutMs: number): string {
  return `[c-run] 超时: 超过 ${timeoutMs} ms, 已终止进程组\n`;
}

/**
 * 执行一次脚本。
 *
 * 失败(起不了子进程)抛 `c-run: 执行失败(...)`; 子进程非零退出不算失败, 原样回退出码。
 */
export async function runScript(request: RunRequest): Promise<RunOutcome> {
  const stdout = new StreamCollector({
    maxChars: request.maxOutputChars,
    spillPath: request.spill?.fileFor("stdout"),
  });
  const stderr = new StreamCollector({
    maxChars: request.maxOutputChars,
    spillPath: request.spill?.fileFor("stderr"),
  });

  return await new Promise<RunOutcome>((resolve, reject) => {
    let child;
    try {
      child = spawn(request.interpreter, [...request.args], {
        cwd: request.cwd,
        env: { ...request.env },
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      reject(new Error(`c-run: 执行失败(${String(error)})`));
      return;
    }

    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      signalGroup(child.pid, "SIGTERM");
      killTimer = setTimeout(() => {
        signalGroup(child.pid, "SIGKILL");
      }, request.timeoutGraceMs);
    }, request.timeoutMs);

    const finish = async (): Promise<void> => {
      clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      await stdout.close();
      await stderr.close();
      const out = stdout.snapshot();
      const err = stderr.snapshot();
      const truncated = out.truncated || err.truncated;
      resolve({
        stdout: out.text,
        stderr: timedOut ? err.text + timeoutNote(request.timeoutMs) : err.text,
        code: timedOut
          ? 124
          : exitCodeOf(
              child.exitCode,
              (child.signalCode as NodeJS.Signals | null) ?? null,
            ),
        truncated,
        overflowPath: truncated ? request.spill?.dir : undefined,
        timedOut,
      });
    };

    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin?.on("error", () => {
      // 子进程提前退出时写 stdin 会 EPIPE: 不作为执行失败。
    });
    child.on("error", (error) => {
      clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      void stdout.close();
      void stderr.close();
      reject(new Error(`c-run: 执行失败(${String(error)})`));
    });
    child.on("close", () => {
      void finish();
    });

    child.stdin?.end(request.script);
  });
}
