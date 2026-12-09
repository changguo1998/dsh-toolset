// TUI/src/app/adapter/host-cache.ts — 缓存命中率判定读面（旧代 wiring.ts 的 cacheJudgeOf 移植）
//
// 宿主 `cacheHitMonitor.summary(sessionId)` → `CacheHitJudge`；插件未挂载 / 回执形状不符 →
// `undefined`（调用方保持原状态、状态行 cache 段不着色）。

import type { CacheHitJudge } from "../state.ts";

function finiteOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** 回执形状守卫：只收已知 state 与有限数值；`tolerance` 缺失视为形状不符 */
export function cacheJudgeOf(raw: unknown): CacheHitJudge | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const src = raw as {
    state?: unknown;
    lastHitRate?: unknown;
    runMinHitRate?: unknown;
    tolerance?: unknown;
  };
  const tolerance = finiteOrUndefined(src.tolerance);
  if (tolerance === undefined) return undefined;
  const state =
    src.state === "normal" || src.state === "stale" || src.state === "first"
      ? src.state
      : undefined;
  return {
    state,
    lastHitRate: finiteOrUndefined(src.lastHitRate),
    runMinHitRate: finiteOrUndefined(src.runMinHitRate),
    tolerance,
  };
}

/** 宿主缓存监控服务（只写本包用到的面） */
export interface CacheHitMonitorLike {
  summary?(sessionId: string): unknown;
}

export function asCacheHitMonitor(
  value: unknown,
): CacheHitMonitorLike | undefined {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>)["summary"] === "function"
    ? (value as CacheHitMonitorLike)
    : undefined;
}

/** 读一次判定快照（服务缺失 / 抛错 / 形状不符 → undefined） */
export function readCacheJudge(
  monitor: CacheHitMonitorLike | undefined,
  sessionId: string,
): CacheHitJudge | undefined {
  if (monitor === undefined || typeof monitor.summary !== "function") {
    return undefined;
  }
  if (sessionId === "") return undefined;
  try {
    return cacheJudgeOf(monitor.summary(sessionId));
  } catch {
    return undefined;
  }
}
