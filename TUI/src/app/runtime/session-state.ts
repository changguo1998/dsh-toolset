// TUI/src/app/runtime/session-state.ts — 会话状态快照的读写口径与落盘调度（`tui-state.json`）
//
// 快照本体（结构 / 路径 / 损坏丢弃）在 `adapter/session-ui-state.ts`；本文件只做两件事：
//   1. `snapshotOfState`：把当前 `AppState` 里 TUI 本地开关（主题/状态列/下半区/符号统一）
//      与当前会话的模型 / 模式 / 策略兜底折成快照载荷；
//   2. `createSessionStateSaver`：400ms 合并多次变更（旧代 `SESSION_STATE_SAVE_MS` 同口径），
//      切换会话与 dispose 前 `flush()` 立即落盘。
// 落盘写的是「标记时的活跃会话」；App 在本地开关变化或当前会话模型 / 模式 / 策略变化时
// 标记落盘（前者是 TUI 独有状态，后者作宿主日志缺失时的兜底，不替代宿主日志）。

import type { SessionUiState } from "../adapter/session-ui-state.ts";
import type { ThemeId } from "../../renderer/theme.ts";
import type { AppState } from "../state.ts";

/** 合并写延迟（ms）：连续 Ctrl+S / 切主题只落一次盘。 */
export const SESSION_STATE_SAVE_MS = 400;

/** 快照读写出口（App 注入；默认是 adapter 的文件读写，测试注入内存替身）。 */
export interface SessionStateIO {
  read(sessionId: string): SessionUiState | undefined;
  write(sessionId: string, state: SessionUiState): void;
}

/** 快照载荷（版本号与 adapter 常量一致；调用方保证 `version` 由 adapter 侧写入口校验）。
 *  模型与模式作宿主日志缺失时的兜底（旧代 `sessionUiState` 同口径），含「已选但尚未
 *  发起请求」的模型选择；本地开关（主题/状态列/下半区/符号统一）为 TUI 仅存状态。 */
export function snapshotOfState(state: AppState): SessionUiState {
  const sid = state.activeSessionId ?? "";
  const model = sid === "" ? undefined : state.modelBySession[sid];
  const mode = sid === "" ? undefined : state.modeBySession[sid];
  const policy = sid === "" ? undefined : state.policyBySession[sid];
  return {
    version: 1,
    ...(model?.provider !== undefined && model.model !== undefined
      ? {
          model: {
            provider: model.provider,
            model: model.model,
            ...(typeof model.reasoningEffort === "string"
              ? { reasoningEffort: model.reasoningEffort }
              : {}),
          },
        }
      : {}),
    theme: state.themeId,
    statusColumn: state.statusColumnVisible,
    lowerPanes: state.lowerPanesVisible,
    symbolUnify: state.symbolUnify,
    ...(mode === undefined &&
    (policy === undefined || (policy !== "ask" && policy !== "never"))
      ? {}
      : {
          modes: {
            ...(mode?.plan === "on" || mode?.plan === "off"
              ? { plan: mode.plan }
              : {}),
            ...(mode?.sandbox === undefined ? {} : { sandbox: mode.sandbox }),
            ...(mode?.permission === undefined
              ? {}
              : { permission: mode.permission }),
            ...(policy === "ask" || policy === "never" ? { policy } : {}),
          },
        }),
  };
}

/** 恢复计划：快照里**可识别**的字段（主题只认 dark/light，其余值当无快照）。 */
export interface SessionStateRestore {
  themeId?: ThemeId;
  statusColumn?: boolean;
  lowerPanes?: boolean;
  symbolUnify?: boolean;
}

export function restoreOfSnapshot(
  snapshot: SessionUiState | undefined,
): SessionStateRestore {
  if (snapshot === undefined) return {};
  return {
    ...(snapshot.theme === "dark" || snapshot.theme === "light"
      ? { themeId: snapshot.theme }
      : {}),
    ...(snapshot.statusColumn === undefined
      ? {}
      : { statusColumn: snapshot.statusColumn }),
    ...(snapshot.lowerPanes === undefined
      ? {}
      : { lowerPanes: snapshot.lowerPanes }),
    ...(snapshot.symbolUnify === undefined
      ? {}
      : { symbolUnify: snapshot.symbolUnify }),
  };
}

/** 快照调度依赖（计时器可注入替身）。 */
export interface SessionStateSaverOptions {
  io: SessionStateIO;
  /** 合并窗口（ms，缺省 400） */
  delayMs?: number | undefined;
  schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  cancelSchedule?: ((handle: unknown) => void) | undefined;
}

export interface SessionStateSaver {
  /** 读某会话快照（不存在 / 损坏 → undefined） */
  read(sessionId: string): SessionUiState | undefined;
  /** 标记某会话待落盘（400ms 合并；重复标记只保留最后一次的会话与状态） */
  schedule(sessionId: string | null | undefined, state: AppState): void;
  /** 立即落盘待写项（切换会话 / dispose 前调用；无待写则 no-op） */
  flush(): void;
  /** 停定时器并落盘（dispose 用） */
  dispose(): void;
}

export function createSessionStateSaver(
  options: SessionStateSaverOptions,
): SessionStateSaver {
  const delayMs = options.delayMs ?? SESSION_STATE_SAVE_MS;
  const schedule =
    options.schedule ??
    ((fn: () => void, ms: number): unknown => {
      const handle = setTimeout(fn, ms);
      handle.unref?.();
      return handle;
    });
  const cancelSchedule =
    options.cancelSchedule ??
    ((handle: unknown): void => clearTimeout(handle as NodeJS.Timeout));
  let handle: unknown;
  let pending: { sessionId: string; state: AppState } | undefined;
  const flush = (): void => {
    if (handle !== undefined) {
      cancelSchedule(handle);
      handle = undefined;
    }
    const task = pending;
    pending = undefined;
    if (task === undefined) return;
    try {
      options.io.write(task.sessionId, snapshotOfState(task.state));
    } catch {
      // 快照落盘失败不影响渲染与退出（与会话目录缺失同口径：静默降级）
    }
  };
  return {
    read(sessionId: string): SessionUiState | undefined {
      try {
        return options.io.read(sessionId);
      } catch {
        return undefined;
      }
    },
    schedule(sessionId: string | null | undefined, state: AppState): void {
      if (sessionId === undefined || sessionId === null || sessionId === "")
        return;
      pending = { sessionId, state };
      if (handle !== undefined) cancelSchedule(handle);
      handle = schedule(() => {
        handle = undefined;
        flush();
      }, delayMs);
    },
    flush,
    dispose(): void {
      flush();
    },
  };
}
