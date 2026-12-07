// TUI/src/app/runtime/lifecycle.ts — 启动参数、状态行节拍与生命周期（幂等 dispose）
//
// 生命周期只有两态：`start()` 装配订阅与首帧；`dispose()` 停订阅、停定时器、恢复终端。
// dispose 幂等——宿主卸载与用户退出可能先后各调一次，重复调用只生效第一次。

import type { Renderer } from "../../renderer/index.ts";

/** TUI 自有启动参数（只读不消费；未知参数一律忽略）。 */
export interface StartupArgs {
  /** `--resume <id>` / `--resume=<id>`：启动即恢复指定会话 */
  resume?: string | undefined;
  /** `-c` / `--continue`：启动即加载最近退出的会话 */
  continueLatest: boolean;
}

/**
 * 解析 TUI 自有启动参数（纯函数）：多插件共享同一内层参数列表，本函数只读取不消费。
 * `--resume` 与 `-c` 同时给出时 `--resume` 优先（更具体）。
 */
export function parseStartupArgs(args: readonly string[]): StartupArgs {
  let resume: string | undefined;
  let continueLatest = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    const eq = arg.indexOf("=");
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    switch (flag) {
      case "--resume": {
        const value = inline ?? args[i + 1];
        if (value !== undefined && value !== "" && !value.startsWith("-")) {
          resume = value;
          if (inline === undefined) i++;
        }
        break;
      }
      case "-c":
      case "--continue":
        continueLatest = true;
        break;
      default:
        break;
    }
  }
  return {
    ...(resume === undefined ? {} : { resume }),
    continueLatest,
  };
}

/** 时钟文本（状态行时间槽位；`HH:MM:SS`）。 */
export function formatClock(now: number): string {
  const d = new Date(now);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 状态行节拍依赖（时间槽位每秒刷新；测试注入替身）。 */
export interface StatusTickerOptions {
  /** 每 tick 回调（毫秒时间戳） */
  tick: (now: number) => void;
  intervalMs?: number | undefined;
  now?: (() => number) | undefined;
  schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  cancelSchedule?: ((handle: unknown) => void) | undefined;
}

/** 状态行节拍：1 秒一次（不阻塞进程退出）。 */
export interface StatusTicker {
  start(): void;
  stop(): void;
}

export function createStatusTicker(options: StatusTickerOptions): StatusTicker {
  const intervalMs = options.intervalMs ?? 1000;
  const now = options.now ?? ((): number => Date.now());
  const schedule =
    options.schedule ??
    ((fn: () => void, ms: number): unknown => {
      const handle = setInterval(fn, ms);
      handle.unref?.();
      return handle;
    });
  const cancelSchedule =
    options.cancelSchedule ??
    ((handle: unknown): void => clearInterval(handle as NodeJS.Timeout));
  let handle: unknown;
  return {
    start(): void {
      if (handle !== undefined) return;
      handle = schedule(() => options.tick(now()), intervalMs);
    },
    stop(): void {
      if (handle === undefined) return;
      cancelSchedule(handle);
      handle = undefined;
    },
  };
}

/** 生命周期依赖：装配与清理各交给调用方（渲染器只在收尾时用）。 */
export interface LifecycleOptions {
  renderer: Renderer;
  /** 启动装配（订阅、首帧）；start() 只调一次 */
  onStart: () => void;
  /** 停订阅与定时器（dispose 前调用一次） */
  onStop: () => void;
}

/** 生命周期。 */
export interface Lifecycle {
  start(): void;
  /** 幂等：重复调用只生效第一次；`exit: false` = 只恢复终端，不结束进程 */
  dispose(options?: { exit?: boolean }): void;
  readonly started: boolean;
  readonly disposed: boolean;
}

export function createLifecycle(deps: LifecycleOptions): Lifecycle {
  let started = false;
  let disposed = false;
  return {
    get started(): boolean {
      return started;
    },
    get disposed(): boolean {
      return disposed;
    },
    start(): void {
      if (started || disposed) return;
      started = true;
      deps.onStart();
    },
    dispose(options?: { exit?: boolean }): void {
      if (disposed) return;
      disposed = true;
      try {
        deps.onStop();
      } finally {
        deps.renderer.close(
          options?.exit === false ? { exit: false } : undefined,
        );
      }
    },
  };
}
