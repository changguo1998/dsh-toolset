/**
 * c-memory 的 C 级保持位：进程内表，写空即撤销，不落盘。
 *
 * 职责：按所有者（每个包一个位置）登记一段注入正文，取快照供 `recall` 与注入渲染；
 * 排序按所有者字典序（code unit 比较，跨机器稳定）。
 * 边界：不渲染（`c-memory/src/inject.ts`）、不投递（`c-memory/src/context.ts`）；
 * 本表只在内存，进程重启即空（PLAN 第 2 节第 5 与第 11 条）。
 */

import type { RetainedMemory } from "./types.ts";

/** 一条保持位。 */
interface RetainedEntry {
  readonly text: string;
  readonly updatedAt: number;
}

/** 所有者比较：code unit 序，与宿主的 `compareNames` 同口径。 */
function compareOwners(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** 保持位表：登记、撤销、快照。 */
export class RetainTable {
  readonly #items = new Map<string, RetainedEntry>();

  /** 登记或撤销：正文写空（含纯空白）即删除该保持位。 */
  hold(owner: string, text: string): RetainedMemory | undefined {
    const key = this.#assertOwner(owner);
    if (typeof text !== "string") {
      throw new Error("c-memory: 保持位正文必须是字符串（写空即撤销）");
    }
    if (text.trim().length === 0) {
      this.#items.delete(key);
      return undefined;
    }
    const entry: RetainedEntry = { text: text.trim(), updatedAt: Date.now() };
    this.#items.set(key, entry);
    return { owner: key, text: entry.text, updatedAt: entry.updatedAt };
  }

  /** 撤销某个所有者的保持位；返回是否真的删掉。 */
  release(owner: string): boolean {
    return this.#items.delete(this.#assertOwner(owner));
  }

  /** 取单个保持位。 */
  get(owner: string): RetainedMemory | undefined {
    const entry = this.#items.get(owner);
    return entry === undefined
      ? undefined
      : { owner, text: entry.text, updatedAt: entry.updatedAt };
  }

  /** 快照：按所有者字典序。 */
  recall(): readonly RetainedMemory[] {
    return [...this.#items.entries()]
      .map(([owner, entry]) => ({
        owner,
        text: entry.text,
        updatedAt: entry.updatedAt,
      }))
      .sort((left, right) => compareOwners(left.owner, right.owner));
  }

  /** 保持位条数。 */
  get size(): number {
    return this.#items.size;
  }

  /** 清空（释放路径）。 */
  clear(): void {
    this.#items.clear();
  }

  /** 所有者校验：非空非空白。 */
  #assertOwner(owner: string): string {
    if (typeof owner !== "string" || owner.trim().length === 0) {
      throw new Error("c-memory: 保持位归属（owner）不能为空");
    }
    return owner.trim();
  }
}
