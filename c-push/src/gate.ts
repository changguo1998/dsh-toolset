/**
 * c-push 回合末门闸：登记表与按注册序等待。
 *
 * 职责: 收集上层登记的前置等待函数（如 c-flow 等待本轮验收结算）, 在回合末周期判定注入前逐个
 *   `await`; 单个抛错告警一次后继续, 不阻断其余门闸。
 * 边界: 不做模式复查（在 `c-push/src/cycle.ts`）, 不参与定时触发, 不碰注入通道。
 */

import type { Warner } from "./log.ts";
import type { TurnEndGate } from "./types.ts";

/** 门闸登记表：注册序 + 幂等注销。 */
export class GateRegistry {
  readonly #entries: TurnEndGate[] = [];

  /** 登记一条门闸；返回幂等注销函数。 */
  add(gate: TurnEndGate): () => void {
    const entry = gate;
    this.#entries.push(entry);
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      const index = this.#entries.indexOf(entry);
      if (index >= 0) this.#entries.splice(index, 1);
    };
  }

  /** 按注册序取当前登记项。 */
  entries(): readonly TurnEndGate[] {
    return this.#entries;
  }

  /** 已登记条数。 */
  get size(): number {
    return this.#entries.length;
  }

  /** 全部注销（卸载用）。 */
  clear(): void {
    this.#entries.length = 0;
  }
}

/** 按注册序等待全部门闸；单个抛错只告警一次并继续下一道。 */
export async function runTurnEndGates(
  gates: readonly TurnEndGate[],
  warner: Warner,
): Promise<void> {
  for (const [index, gate] of gates.entries()) {
    try {
      await gate();
    } catch (error) {
      warner.warnOnce(
        `turn-end-gate-error:${index}`,
        `第 ${index + 1} 个回合末门闸抛错，已忽略并继续：${String(error)}`,
      );
    }
  }
}
