// TUI/src/app/config-hot-update.ts — profile 配置热更新分类与 cordis `internal/update` 钩子
//
// 旧代 main.ts:335-471 的纯函数移植：`planConfigUpdate` 逐键比较（键序无关），
// `theme` 可热应用（就地切主题），其余键只提示需重启、绝不重建 fiber（重建会连带退出会话）。
// 比较基准在 handler 内自持 accepted，支持连续切换回启动值；钩子按宿主 rc.4 两参 waterfall
// `(resolvedConfig, next)` 监听，不调 `next` 即否决重启。

import { normalizeThemeId, type ThemeId } from "../renderer/theme.ts";

/** 可热应用的配置键（改动时就地生效，不必重建 fiber）。 */
export const LIVE_CONFIG_KEYS: readonly string[] = ["theme"];

/** 配置热更新的落地动作（只含真的变了的可热应用键）。 */
export interface LiveConfigPatch {
  theme?: ThemeId;
}

/** 配置热更新分类结果。 */
export interface ConfigUpdatePlan {
  /** 就地应用的动作（无 = 没有可热应用的变更）。 */
  patch: LiveConfigPatch;
  /** 需重启 dsh 才生效的键（已保留会话，仅提示；无 = 全部可热应用）。 */
  restartKeys: string[];
}

/** 键序无关的 JSON 序列化（配置对象只含标量/数组/纯对象；不可序列化 → 原样字符串）。 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + stableJson(obj[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value) ?? "undefined";
}

/**
 * 配置热更新分类（纯函数）：`next` 相对 `current` 有哪些键变了、各归哪一类。
 * 键集合逐个比较（含新增 / 删除键），值用键序无关序列化比较。
 */
export function planConfigUpdate(
  current: unknown,
  next: unknown,
): ConfigUpdatePlan {
  const patch: LiveConfigPatch = {};
  const restartKeys: string[] = [];
  if (next === undefined) return { patch, restartKeys: ["(配置被清空)"] };
  const cur =
    current !== null && typeof current === "object"
      ? (current as Record<string, unknown>)
      : {};
  const nxt = next as Record<string, unknown>;
  const keys = new Set([...Object.keys(cur), ...Object.keys(nxt)]);
  for (const key of keys) {
    if (stableJson(cur[key]) === stableJson(nxt[key])) continue;
    if (LIVE_CONFIG_KEYS.includes(key)) {
      if (key === "theme") patch.theme = normalizeThemeId(nxt[key]);
      continue;
    }
    restartKeys.push(key);
  }
  return { patch, restartKeys };
}

/** 配置热更新出口（`apply()` 内创建，`assemble()` 就绪后挂上实现）。 */
export interface LiveConfigSink {
  apply?: (patch: LiveConfigPatch) => void;
  notice?: (text: string) => void;
}

/**
 * cordis 每条 fiber 专属的 `internal/update` 钩子（构造纯函数，便于单测）。
 *
 * rc.4 契约为两参 waterfall `(resolvedConfig, next)`：`resolvedConfig` 是校验后的候选配置，
 * `next()` 重启本 fiber 并等待其生命周期工作。语义：**一律不调 `next`**（否决重启）——
 * 正在跑的 UI 没有理由为「下次启动才需要的配置值」重建；重建的代价是整个会话。可热应用的
 * 键（`theme`）就地生效；其余键保留会话并提示需重启。
 *
 * 比较基准自持 `accepted`：钩子否决了重启，cordis 不会把 `resolvedConfig` 回写进 fiber
 * config，若始终拿启动值比较，第二次切回启动值时会被误判为「无变化」而漏应用。
 */
export type ConfigUpdateHandler = (
  resolvedConfig: unknown,
  next: () => unknown,
) => undefined;

export function makeConfigHotUpdateHandler(
  current: unknown,
  sink: LiveConfigSink,
): ConfigUpdateHandler {
  let accepted = current;
  return (resolvedConfig, _next) => {
    const { patch, restartKeys } = planConfigUpdate(accepted, resolvedConfig);
    if (patch.theme !== undefined) sink.apply?.(patch);
    if (restartKeys.length > 0) {
      sink.notice?.(
        `profile 配置变更需重启 dsh 才生效: ${restartKeys.join(", ")}（会话保留）`,
      );
    }
    accepted = resolvedConfig;
    return undefined;
  };
}
