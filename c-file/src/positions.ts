/**
 * c-file 位置表示法：c-parse 的 1 基行列范围与对外位置对象互转, 并渲染紧凑文本。
 *
 * 职责: 造 `{ path, start: { line, column }, end: { line, column } }` 结构对象, 给出
 *   `path:起行-止行`（同一行时 `path:行号`）的紧凑文本, 以及去重用的位置键。
 * 边界: 不做文件读取、不判定语言; 不给偏移量换算（一律用 c-parse 的行列）。
 * 口径: 行号与列号都 1 基; 终点列取 c-parse 原值（指向末字符之后）, 只用于展示与排序。
 */

import type { Location, SourceRange } from "./types.ts";

/** 范围缺失时的兜底（1 基第 1 行第 1 列起止）。 */
const FALLBACK_RANGE: SourceRange = Object.freeze({
  startLine: 1,
  startCol: 1,
  endLine: 1,
  endCol: 1,
});

/** 把 c-parse 范围换成本包的位置对象; 范围缺失时回落到第 1 行。 */
export function toLocation(
  path: string,
  range: SourceRange | undefined,
): Location {
  const source = range ?? FALLBACK_RANGE;
  return {
    path,
    start: { line: source.startLine, column: source.startCol },
    end: { line: source.endLine, column: source.endCol },
  };
}

/** 渲染位置紧凑文本: 同一行给 `path:行号`, 跨行给 `path:起行-止行`。 */
export function renderLocation(location: Location): string {
  const { path, start, end } = location;
  if (start.line === end.line) return `${path}:${start.line}`;
  return `${path}:${start.line}-${end.line}`;
}

/** 位置键（文件 + 起行 + 起列）, 供传递闭包去重用。 */
export function locationKey(location: Location): string {
  return `${location.path}:${location.start.line}:${location.start.column}`;
}

/** 两个位置是否同一处（只比起点, 与 `locationKey` 同口径）。 */
export function isSameLocation(left: Location, right: Location): boolean {
  return locationKey(left) === locationKey(right);
}
