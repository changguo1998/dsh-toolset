/**
 * c-boundary 注册表与 `list` 投影。
 *
 * 职责: 收判别者与观察者的注册, 记注册序与注销函数; 按预留位次表加注册序给判别者排序,
 *   并把注册表投影成 `list()` 需要的单列表。
 * 边界: 只做登记与排序, 不调用回调（调用在 `c-boundary/src/chain.ts`）, 不定义规则。
 */

import type {
  BoundaryCallback,
  BoundaryEntry,
  BoundaryRegistration,
  BoundaryStage,
  BoundaryUse,
} from "./types.ts";

/**
 * 判别注册顺序的预留位次表（`docs/new-generation/IMPLEMENTATION.md` 5.3 第 6 条）:
 * c-tool（未揭示） → c-constrain（静态名单） → c-run（解释器直调） → c-flow（阶段门禁）。
 * 表外判别者排末位, 表内按表序, 同一位次按注册序。
 */
export const PRIORITY_OWNERS: readonly string[] = [
  "c-tool",
  "c-constrain",
  "c-run",
  "c-flow",
];

/** 三个时机的固定枚举顺序（`list()` 按此时机顺序分段）。 */
export const STAGES: readonly BoundaryStage[] = [
  "pre-execute",
  "approval",
  "post-execute",
];

/** 一项已登记的注册（内部形态; 对外只经 `list()` 投影）。 */
export interface RegistryEntry {
  /** 判别 id。 */
  readonly id: string;
  /** 注册者（id 中 `:` 之前部分）。 */
  readonly owner: string;
  /** 用途。 */
  readonly use: BoundaryUse;
  /** 时机。 */
  readonly stage: BoundaryStage;
  /** 回调。 */
  readonly callback: BoundaryCallback;
  /** 注册序（全局单调递增, 只用于同优先级内的先后）。 */
  readonly seq: number;
}

/** 判别 id → 注册者（`:` 之前部分; 无冒号时与 id 同值）。 */
export function ownerOf(id: string): string {
  const index = id.indexOf(":");
  const owner = index > 0 ? id.slice(0, index) : id;
  return owner.length > 0 ? owner : id;
}

/** 位次（预留表内为下标, 表外统一排在表后）。 */
function priorityOf(owner: string): number {
  const index = PRIORITY_OWNERS.indexOf(owner);
  return index < 0 ? PRIORITY_OWNERS.length : index;
}

/** 同一时机判别链的比较器: 先按预留位次, 再按注册序。 */
function compareJudges(left: RegistryEntry, right: RegistryEntry): number {
  const byPriority = priorityOf(left.owner) - priorityOf(right.owner);
  return byPriority !== 0 ? byPriority : left.seq - right.seq;
}

/** 注册表: 判别者与观察者同表存放, 按用途与时机取用。 */
export class BoundaryRegistry {
  /** 全部注册（按注册序追加; 投影时再排序）。 */
  readonly #entries: RegistryEntry[] = [];
  /** 注册序号来源。 */
  #seq = 0;

  /**
   * 登记一项注册, 返回注销函数（注销后不再出现在链上, 也不进 `list()`）。
   * 入参非法属于调用方编程错误, 直接抛 `TypeError`, 不静默吞掉。
   */
  register(registration: BoundaryRegistration): () => void {
    const { id, callback, stage } = registration;
    const use = registration.use ?? "judge";
    if (typeof id !== "string" || id.length === 0) {
      throw new TypeError("c-boundary: register 需要非空判别 id");
    }
    if (typeof callback !== "function") {
      throw new TypeError(`c-boundary: ${id} 的 callback 不是函数`);
    }
    if (!STAGES.includes(stage)) {
      throw new TypeError(`c-boundary: ${id} 的时机非法：${String(stage)}`);
    }
    if (use !== "judge" && use !== "observe") {
      throw new TypeError(`c-boundary: ${id} 的用途非法：${String(use)}`);
    }
    this.#seq += 1;
    const entry: RegistryEntry = {
      id,
      owner: ownerOf(id),
      use,
      stage,
      callback,
      seq: this.#seq,
    };
    this.#entries.push(entry);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = this.#entries.indexOf(entry);
      if (index >= 0) this.#entries.splice(index, 1);
    };
  }

  /** 某时机的判别链（已按预留位次表加注册序排序）。 */
  judges(stage: BoundaryStage): readonly RegistryEntry[] {
    return this.#entries
      .filter((entry) => entry.use === "judge" && entry.stage === stage)
      .sort(compareJudges);
  }

  /** 某时机的观察者（只按注册序）。 */
  observers(stage: BoundaryStage): readonly RegistryEntry[] {
    return this.#entries
      .filter((entry) => entry.use === "observe" && entry.stage === stage)
      .sort((left, right) => left.seq - right.seq);
  }

  /** `list()` 的注册部分: 按时机分段, 判别者给 1 基位次, 观察者位次为空。 */
  listEntries(): readonly BoundaryEntry[] {
    const out: BoundaryEntry[] = [];
    for (const stage of STAGES) {
      let order = 0;
      for (const entry of this.judges(stage)) {
        order += 1;
        out.push({
          kind: "registration",
          id: entry.id,
          owner: entry.owner,
          use: entry.use,
          stage,
          order,
        });
      }
      for (const entry of this.observers(stage)) {
        out.push({
          kind: "registration",
          id: entry.id,
          owner: entry.owner,
          use: entry.use,
          stage,
          order: null,
        });
      }
    }
    return out;
  }

  /** 清空全部注册（ctx 释放时用）。 */
  clear(): void {
    this.#entries.length = 0;
  }

  /** 当前注册条数（自证日志与用例用）。 */
  get size(): number {
    return this.#entries.length;
  }
}
