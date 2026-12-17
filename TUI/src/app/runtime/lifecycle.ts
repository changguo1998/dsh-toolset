// TUI/src/app/runtime/lifecycle.ts — 启动参数、状态行节拍与生命周期（幂等 dispose）
//
// 生命周期只有两态：`start()` 装配订阅与首帧；`dispose()` 停订阅、停定时器、恢复终端。
// dispose 幂等——宿主卸载与用户退出可能先后各调一次，重复调用只生效第一次。

import type { Renderer } from "../../renderer/index.ts";
import type { StartupModelFlags } from "./startup-model.ts";

/** TUI 自有启动参数（只读不消费；未知参数一律忽略）。 */
export interface StartupArgs extends StartupModelFlags {
  /** `--resume <id>` / `--resume=<id>`：启动即恢复指定会话 */
  resume?: string | undefined;
  /** `-c` / `--continue`：启动即加载最近退出的会话 */
  continueLatest: boolean;
}

/**
 * 解析 TUI 自有启动参数（纯函数）：多插件共享同一内层参数列表，本函数只读取不消费。
 *  - `--resume <id>` / `--resume=<id>`（缺值 / 空值视为未提供）；
 *  - `-c` / `--continue`；
 *  - `--provider <name>` / `--model <spec>` / `--effort <level>`（两种写法，空值忽略）；
 *  - `--resume` 与 `-c` 同时给出时 `--resume` 优先（更具体）；
 *  - 未知参数一律忽略。
 */
export function parseStartupArgs(args: readonly string[]): StartupArgs {
  let resume: string | undefined;
  let continueLatest = false;
  let provider: string | undefined;
  let model: string | undefined;
  let effort: string | undefined;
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
      case "--provider":
      case "--model":
      case "--effort": {
        const value = inline ?? args[i + 1];
        if (value !== undefined && value !== "" && !value.startsWith("-")) {
          const trimmed = value.trim();
          if (trimmed !== "") {
            if (flag === "--provider") provider = trimmed;
            else if (flag === "--model") model = trimmed;
            else effort = trimmed;
          }
          if (inline === undefined) i++;
        }
        break;
      }
      default:
        break;
    }
  }
  return {
    ...(resume === undefined ? {} : { resume }),
    continueLatest,
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
  };
}

/** 时钟文本（状态行时间槽位；与旧代一致只到分钟，`HH:MM`）。 */
export function formatClock(now: number): string {
  const d = new Date(now);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
      // 首拍立即执行（旧代 StatusTicker.start 同口径）：首秒即刷新 time/cwd/git/模型等，
      // 不等第一个 1s 节拍；之后按间隔排期。
      options.tick(now());
      handle = schedule(() => options.tick(now()), intervalMs);
    },
    stop(): void {
      if (handle === undefined) return;
      cancelSchedule(handle);
      handle = undefined;
    },
  };
}

/** 终端过小判据阈值：宽 ≤ 该值或高 ≤ 该值视为过小（旧代同口径） */
export const SMALL_TERMINAL_COLS = 16;
export const SMALL_TERMINAL_ROWS = 9;
/** 终端过小警告文案 */
export const SMALL_TERMINAL_NOTICE =
  "终端尺寸过小（宽 ≤ 16 或高 ≤ 9），显示可能不可用，请调大窗口";

/** 终端尺寸是否过小（启动与 resize 共用判据；纯函数便于测试） */
export function smallTerminal(size: { cols: number; rows: number }): boolean {
  // 尺寸未知（0）按正常处理、不误报：渲染器侧另有 80×24 回落
  if (size.cols <= 0 || size.rows <= 0) return false;
  return size.cols <= SMALL_TERMINAL_COLS || size.rows <= SMALL_TERMINAL_ROWS;
}

/** 声音提醒依赖（旧代 P2#33 三档：任务结束一声 / 需交互一声 / 超阈值每秒催） */
export interface BellOptions {
  /** 响铃一次（`renderer.bell`） */
  ring: () => void;
  /** 是否启用（notify.enabled；缺省关闭） */
  enabled?: boolean | undefined;
  /** 需交互后多久开始催（ms；缺省 8000） */
  idleThresholdMs?: number | undefined;
  schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  cancelSchedule?: ((handle: unknown) => void) | undefined;
}

/** 声音提醒控制器。 */
export interface Bell {
  /** 任务运行结束：只响一声 */
  turnEnded(): void;
  /** 需交互开始（审批 / 问答面板弹出）：立刻一声，超阈值后每秒催一次 */
  beginInteractive(): void;
  /** 停止催促（任意按键 / 面板关闭 / 收尾）；同一交互内不再重启 */
  stopInteractive(): void;
  dispose(): void;
}

export function createBell(options: BellOptions): Bell {
  const enabled = options.enabled === true;
  const idleMs = options.idleThresholdMs ?? 8000;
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
  let repeat: unknown;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const ring = (): void => {
    if (!enabled) return;
    options.ring();
  };
  const stopInteractive = (): void => {
    if (pending !== undefined) {
      clearTimeout(pending);
      pending = undefined;
    }
    if (repeat !== undefined) {
      cancelSchedule(repeat);
      repeat = undefined;
    }
  };
  return {
    turnEnded: ring,
    beginInteractive(): void {
      if (!enabled) return;
      ring();
      stopInteractive();
      pending = setTimeout(() => {
        pending = undefined;
        if (!enabled) return;
        repeat = schedule(() => ring(), 1000);
      }, idleMs);
      pending.unref?.();
    },
    stopInteractive,
    dispose: stopInteractive,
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

/** 生命周期收尾选项：`exit:false` 只恢复终端；`beforeClose` 在句柄释放后、渲染器关闭前执行。 */
export interface DisposeOptions {
  exit?: boolean;
  beforeClose?: () => void;
}

/** 生命周期。 */
export interface Lifecycle {
  start(): void;
  /** 幂等：重复调用只生效第一次；`exit: false` = 只恢复终端，不结束进程 */
  dispose(options?: DisposeOptions): void;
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
    dispose(options?: DisposeOptions): void {
      if (disposed) return;
      disposed = true;
      try {
        deps.onStop();
        options?.beforeClose?.();
      } finally {
        deps.renderer.close(
          options?.exit === false ? { exit: false } : undefined,
        );
      }
    },
  };
}
