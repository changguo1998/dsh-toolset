/**
 * 两进程联调的父进程侧：起 worker 子进程并按步读回 JSON 行。
 *
 * 职责: 提供 `spawnWorker` / `waitFor` / `send` / `stop`, 把子进程的 stdout 行解析成事件。
 * 边界: 不做断言（断言在用例里）; 子进程一律用 `process.execPath` 起, 不依赖外部终端。
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface WorkerEvent {
  step: string;
  data: Record<string, unknown>;
}

export interface WorkerHandle {
  /** 下发一行命令（`wake` / `release` / `clear` / `exit`）。 */
  send(command: string): void;
  /** 等某个步骤的事件（超时抛错）。 */
  waitFor(step: string, timeoutMs?: number): Promise<WorkerEvent>;
  /** 等进程退出, 回退出码。 */
  waitExit(timeoutMs?: number): Promise<number | null>;
  /** 强制结束（用例收尾）。 */
  kill(): void;
  /** 已收到的全部事件（诊断用）。 */
  readonly events: readonly WorkerEvent[];
  /** 子进程 stderr 累积（诊断用）。 */
  readonly stderr: readonly string[];
  readonly pid: number | undefined;
}

const WORKER_PATH = fileURLToPath(new URL("./worker.ts", import.meta.url));

export interface SpawnOptions {
  redisUrl: string;
  keyPrefix: string;
  /** 透传给 worker 的环境变量。 */
  env?: Record<string, string>;
}

/** 起一个 worker 子进程（TS 直跑, 与用例同一 Node 运行时）。 */
export function spawnWorker(
  scenario: string,
  options: SpawnOptions,
): WorkerHandle {
  const child = spawn(
    process.execPath,
    ["--experimental-transform-types", "--no-warnings", WORKER_PATH, scenario],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        CSYNC_TEST_URL: options.redisUrl,
        CSYNC_TEST_PREFIX: options.keyPrefix,
        ...options.env,
      },
    },
  );
  const events: WorkerEvent[] = [];
  const stderr: string[] = [];
  const waiters: Array<{
    step: string;
    resolve: (event: WorkerEvent) => void;
  }> = [];
  let buffer = "";
  let exitCode: number | null = null;
  const exitWaiters: Array<(code: number | null) => void> = [];

  const flush = (line: string): void => {
    if (line.trim() === "") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (parsed === null || typeof parsed !== "object") return;
    const event = parsed as WorkerEvent;
    if (typeof event.step !== "string") return;
    events.push({ step: event.step, data: event.data ?? {} });
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (waiter !== undefined && waiter.step === event.step) {
        waiters.splice(index, 1);
        waiter.resolve(event);
      }
    }
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    for (;;) {
      const index = buffer.indexOf("\n");
      if (index < 0) break;
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      flush(line);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => stderr.push(chunk));
  child.on("exit", (code) => {
    exitCode = code;
    for (const resolve of exitWaiters.splice(0)) resolve(code);
  });

  return {
    send(command) {
      child.stdin.write(`${command}\n`);
    },
    waitFor(step, timeoutMs = 10_000) {
      const found = events.find((event) => event.step === step);
      if (found !== undefined) return Promise.resolve(found);
      return new Promise<WorkerEvent>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `worker 等待 ${step} 超时；已收到 ${events.map((event) => event.step).join(",")}`,
            ),
          );
        }, timeoutMs);
        timer.unref?.();
        waiters.push({
          step,
          resolve: (event) => {
            clearTimeout(timer);
            resolve(event);
          },
        });
      });
    },
    waitExit(timeoutMs = 10_000) {
      if (exitCode !== null) return Promise.resolve(exitCode);
      return new Promise<number | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        timer.unref?.();
        exitWaiters.push((code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
    },
    kill() {
      if (exitCode === null) child.kill("SIGKILL");
    },
    get events() {
      return events;
    },
    get stderr() {
      return stderr;
    },
    get pid() {
      return child.pid;
    },
  };
}
