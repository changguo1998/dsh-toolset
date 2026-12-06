/**
 * c-tool 的进程内 catalog: 工具名 → 全文与完整参数 schema。
 *
 * 职责: 收集「经 `cTool.register` 登记的工具」与「宿主面收编工具」的全文, 按名查询,
 *   注销即移除; 存取一律深拷贝 —— 调用方改返回的副本不影响 catalog。
 * 边界: 不落盘、不发事件、不判冻结; 展示用短说明由 `present.ts` 派生后随条目保存。
 * 生命周期: 装配期重建, 随服务实例销毁（PLAN 第 2 节第 12 条）。
 */

import type { CatalogEntry } from "./types.ts";

/** 深拷贝纯 JSON 值（schema 与说明都是 JSON; 结构化克隆失败时退回 JSON 往返）。 */
export function deepCopyJson<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    try {
      return JSON.parse(JSON.stringify(value)) as T;
    } catch {
      return value;
    }
  }
}

/** 复制一条 catalog 条目: JSON 字段深拷贝, `available` 按函数引用原样带走。 */
function copyEntry(entry: CatalogEntry): CatalogEntry {
  return {
    name: entry.name,
    description: entry.description,
    parameters: deepCopyJson(entry.parameters),
    shortDescription: entry.shortDescription,
    initial: entry.initial,
    source: entry.source,
    ...(entry.available === undefined ? {} : { available: entry.available }),
  };
}

/** 工具全文注册表。 */
export class Catalog {
  readonly #entries = new Map<string, CatalogEntry>();

  /** 写入或替换一条条目（同名后者覆盖前者, 与宿主同名登记口径一致）。 */
  put(entry: CatalogEntry): void {
    this.#entries.set(entry.name, copyEntry(entry));
  }

  /** 按名取条目副本; 未登记返回 undefined。 */
  get(name: string): CatalogEntry | undefined {
    const entry = this.#entries.get(name);
    return entry === undefined ? undefined : copyEntry(entry);
  }

  /** 是否已登记该名。 */
  has(name: string): boolean {
    return this.#entries.has(name);
  }

  /** 移除条目; 返回是否存在过。 */
  remove(name: string): boolean {
    return this.#entries.delete(name);
  }

  /** 全部工具名（登记顺序）。 */
  names(): readonly string[] {
    return [...this.#entries.keys()];
  }

  /** 全部条目副本（登记顺序）。 */
  entries(): readonly CatalogEntry[] {
    return [...this.#entries.values()].map((entry) => copyEntry(entry));
  }

  /** 条目数。 */
  get size(): number {
    return this.#entries.size;
  }

  /** 清空（卸载用）。 */
  clear(): void {
    this.#entries.clear();
  }
}
