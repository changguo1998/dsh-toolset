/**
 * cache.ts — 文件级解析树缓存。
 *
 * 职责：按「路径 + mtimeMs + size」缓存解析结果，命中复用、失配重解析；上限按最近最少用
 * 淘汰（缺省 200 条，由 `apply` 的 `cacheLimit` 覆盖）。文本入参不入缓存。
 *
 * 边界：只到文件级失效判据（同尺寸同时间戳的原地改写可能命中旧树，见 PLAN 第 5 节第 5 条）；
 * 不落盘、不跨进程，随服务实例释放。
 */

import { statSync } from "node:fs";

/** 文件级失效判据。 */
export interface FileStamp {
  mtimeMs: number;
  size: number;
}

/** 一条缓存记录。 */
interface CacheEntry<T> {
  stamp: FileStamp;
  value: T;
}

/** 读文件的 mtimeMs 与 size（文件不存在时抛错，由调用方决定是否降级）。 */
export function fileStamp(path: string): FileStamp {
  const stat = statSync(path);
  return { mtimeMs: stat.mtimeMs, size: stat.size };
}

/** 两个判据是否相同。 */
function sameStamp(left: FileStamp, right: FileStamp): boolean {
  return left.mtimeMs === right.mtimeMs && left.size === right.size;
}

/** 按最近最少用淘汰的解析树缓存。 */
export class ParseCache<T> {
  /** 上限（0 表示不缓存）。 */
  readonly limit: number;
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(limit = 200) {
    this.limit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  }

  /** 当前条数。 */
  get size(): number {
    return this.entries.size;
  }

  /** 命中（判据一致）时返回值并刷新使用次序；失配时丢弃旧记录并回 undefined。 */
  lookup(path: string, stamp: FileStamp): T | undefined {
    const entry = this.entries.get(path);
    if (entry === undefined) return undefined;
    if (!sameStamp(entry.stamp, stamp)) {
      this.entries.delete(path);
      return undefined;
    }
    // 命中即移到队尾（Map 保持插入序，队首是最久未用）
    this.entries.delete(path);
    this.entries.set(path, entry);
    return entry.value;
  }

  /** 写入并刷新使用次序，超限丢队首。 */
  store(path: string, stamp: FileStamp, value: T): void {
    if (this.limit === 0) return;
    this.entries.delete(path);
    this.entries.set(path, { stamp, value });
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) return;
      this.entries.delete(oldest.value);
    }
  }

  /** 当前键（按使用次序，最久未用在前；供用例与排查用）。 */
  keys(): string[] {
    return [...this.entries.keys()];
  }

  /** 清空。 */
  clear(): void {
    this.entries.clear();
  }
}
