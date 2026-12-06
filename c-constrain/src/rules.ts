/**
 * c-constrain 的规则表: 分桶（一次登记一桶）加扁平索引（工具名 → 拼接后的提示）。
 *
 * 职责: 收登记内容、按登记序维护扁平索引、整桶注销、只读投影 `list()` 视图。
 * 边界: 只做存储与索引, 不做入参校验（在 `c-constrain/src/normalize.ts`）与判定
 *   （在 `c-constrain/src/judge.ts`）; 全部进程内, 不落盘。
 * 口径: 多个包登记同一工具时都拦, 提示按登记顺序拼接（先登记者在前）, 不加来源字段
 *   （用户 2026-12-05 裁定）; 扁平索引让执行前判定只需一次查表。
 */

import type { ConstrainRule } from "./types.ts";

/** 同一工具多处登记时提示的拼接分隔符（按登记顺序, 先登记者在前）。 */
export const MESSAGE_SEPARATOR = "\n";

/** 一次登记写进规则表的内容（内部形态; 对外只经 `list()` 与查表投影）。 */
export interface RuleEntry {
  /** 登记序（全局单调递增, 决定提示拼接顺序）。 */
  readonly seq: number;
  /** 去首尾空白并去重后的工具名。 */
  readonly tools: readonly string[];
  /** 固定提示原文。 */
  readonly message: string;
}

/** 规则表: 桶数组加扁平索引, 每次变更后重算索引。 */
export class RuleTable {
  /** 全部桶（按登记序追加）。 */
  readonly #entries: RuleEntry[] = [];
  /** 扁平索引: 工具名 → 按登记序拼接后的提示。 */
  readonly #index = new Map<string, string>();
  /** 登记序号来源。 */
  #seq = 0;

  /**
   * 登记一次（写桶并重算索引）, 返回幂等注销函数: 只摘除本次登记的桶。
   */
  add(tools: readonly string[], message: string): () => void {
    this.#seq += 1;
    const entry: RuleEntry = { seq: this.#seq, tools: [...tools], message };
    this.#entries.push(entry);
    this.#rebuild();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = this.#entries.indexOf(entry);
      if (index < 0) return;
      this.#entries.splice(index, 1);
      this.#rebuild();
    };
  }

  /** 查某工具命中的提示（未命中回 `undefined`）; 判定回调每次查表, 不缓存。 */
  lookup(tool: string): string | undefined {
    return this.#index.get(tool);
  }

  /** `list()` 视图: 按登记顺序投影, 每项拿一份副本（改动返回值不影响规则表）。 */
  list(): readonly ConstrainRule[] {
    return this.#entries.map((entry) => ({
      tools: [...entry.tools],
      message: entry.message,
    }));
  }

  /** 清空全部桶与索引（本包卸载时用）。 */
  clear(): void {
    this.#entries.length = 0;
    this.#index.clear();
  }

  /** 当前桶数（用例与自证用）。 */
  get size(): number {
    return this.#entries.length;
  }

  /** 按登记序重算扁平索引: 同一工具的多条提示用分隔符拼接。 */
  #rebuild(): void {
    this.#index.clear();
    for (const entry of this.#entries) {
      for (const tool of entry.tools) {
        const previous = this.#index.get(tool);
        this.#index.set(
          tool,
          previous === undefined
            ? entry.message
            : `${previous}${MESSAGE_SEPARATOR}${entry.message}`,
        );
      }
    }
  }
}
