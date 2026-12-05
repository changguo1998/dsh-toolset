/**
 * 进程内命令目录。
 *
 * 职责：按命令名保存归一后的注册项与宿主注销句柄，提供登记、查、遍历与删除；同名命令
 * 重复登记在此拒绝。目录只在进程内，不落盘。
 * 边界：不做声明校验（spec.ts 已归一）、不做路由（route.ts）、不调宿主（host.ts）。
 */

import { SpecError } from "./spec.ts";
import type { NormalizedCommand } from "./spec.ts";

/** 一条目录项：归一后的声明加宿主侧注销句柄。 */
export interface CatalogEntry {
  /** 命令名。 */
  readonly name: string;
  /** 归一后的声明（含默认 definitionId）。 */
  readonly spec: NormalizedCommand;
  /** 宿主 `ctx.commands.register` 返回的注销函数；回退态下不存在。 */
  readonly disposeHost?: () => void;
}

/** 命令目录；`add` 拒绝同名重复登记，`remove` 幂等。 */
export class Catalog {
  readonly #entries = new Map<string, CatalogEntry>();

  /** 登记一项；同名已在目录中时抛 `SpecError`。 */
  add(entry: CatalogEntry): void {
    if (this.#entries.has(entry.name)) {
      throw new SpecError(`命令已登记：${entry.name}`);
    }
    this.#entries.set(entry.name, entry);
  }

  /** 按命令名取；未登记回 undefined。 */
  get(name: string): CatalogEntry | undefined {
    return this.#entries.get(name);
  }

  /** 判断是否已登记某命令名。 */
  has(name: string): boolean {
    return this.#entries.has(name);
  }

  /** 按登记顺序列出全部目录项。 */
  entries(): readonly CatalogEntry[] {
    return Object.freeze([...this.#entries.values()]);
  }

  /** 删除一项；未登记回 false（幂等注销用）。 */
  remove(name: string): boolean {
    return this.#entries.delete(name);
  }

  /** 目录项数。 */
  get size(): number {
    return this.#entries.size;
  }
}
