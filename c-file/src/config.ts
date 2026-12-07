/**
 * c-file 配置归一（纯函数, 无宿主依赖）。
 *
 * 职责: 把宿主透传的 `config` 收敛成全字段版本 —— `ignoreDirs` / `maxFiles` / `maxHits`;
 *   非法值回退缺省并把原因记进 `notices`, 接线层（`c-file/src/index.ts`）据此各告警一次。
 * 边界: 不认识文件系统与解析面, 不做遍历与查询; 永不抛错。
 * 口径: 三个键都有缺省 —— `ignoreDirs` 为 `node_modules` / `.git` / `dist` / `tmp`,
 *   `maxFiles` 为 2000, `maxHits` 为 200; 非正整数的数、非字符串数组的名单一律回退缺省。
 */

import type { CFileConfig, ResolvedConfig } from "./types.ts";

/** 缺省忽略目录名（按名字精确匹配, 不看层级）。 */
export const DEFAULT_IGNORE_DIRS: readonly string[] = Object.freeze([
  "node_modules",
  ".git",
  "dist",
  "tmp",
]);

/** 单次遍历的缺省文件数上限。 */
export const DEFAULT_MAX_FILES = 2000;

/** 单次查询的缺省命中数上限。 */
export const DEFAULT_MAX_HITS = 200;

/** 正整数校验: 非有限数、非整数、小于 1 都算非法。 */
function positiveInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (!Number.isInteger(value) || value < 1) return undefined;
  return value;
}

/** 目录名列表归一: 非数组或含非法项回退缺省并记 notice。 */
function dirNames(value: unknown, notices: string[]): readonly string[] {
  if (value === undefined) return [...DEFAULT_IGNORE_DIRS];
  if (!Array.isArray(value)) {
    notices.push("ignoreDirs 不是字符串数组, 已回退缺省");
    return [...DEFAULT_IGNORE_DIRS];
  }
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0)
      names.push(item.trim());
    else {
      notices.push("ignoreDirs 含非法项（需要非空字符串）, 已回退缺省");
      return [...DEFAULT_IGNORE_DIRS];
    }
  }
  // 空数组是合法的显式选择（不忽略任何目录）, 照原样收下
  return names;
}

/** 把宿主透传的配置归一化为全字段版本。 */
export function resolveConfig(raw?: CFileConfig | unknown): ResolvedConfig {
  const notices: string[] = [];
  const record =
    raw !== null && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  if (raw !== undefined && (raw === null || typeof raw !== "object"))
    notices.push("config 不是对象, 已整体回退缺省");

  const maxFiles = positiveInt(record["maxFiles"]);
  if (record["maxFiles"] !== undefined && maxFiles === undefined)
    notices.push(
      `maxFiles 必须是正整数, 收到 ${JSON.stringify(record["maxFiles"])}, 已回退 ${DEFAULT_MAX_FILES}`,
    );
  const maxHits = positiveInt(record["maxHits"]);
  if (record["maxHits"] !== undefined && maxHits === undefined)
    notices.push(
      `maxHits 必须是正整数, 收到 ${JSON.stringify(record["maxHits"])}, 已回退 ${DEFAULT_MAX_HITS}`,
    );

  return {
    ignoreDirs: dirNames(record["ignoreDirs"], notices),
    maxFiles: maxFiles ?? DEFAULT_MAX_FILES,
    maxHits: maxHits ?? DEFAULT_MAX_HITS,
    notices,
  };
}
