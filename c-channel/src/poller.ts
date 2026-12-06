/**
 * 后台拉取：每 5 秒拉一次本会话收件箱并做会话退出巡查。
 *
 * 职责: 定时器只负责节律与防重入 —— 走 cSync 的进程内底座（`interval`）, 单飞
 *   （in-flight promise）防并发重入, 卸载后不再发起拉取; 一轮的动作（拉取并入缓冲、
 *   巡查已退出目标）由 `service.ts` 的 `tick` 提供。
 * 边界: 不做推送、不唤醒对端会话循环; 不重复实现业务语义。
 */

import type { CSync } from "@dsh-toolset/c-sync";

import type { WarnSink } from "./types.ts";

/** 拉取轮依赖。 */
export interface ChannelPollerDeps {
  /** 拉取间隔（毫秒, 缺省 5000, 见配置归一）。 */
  readonly intervalMs: number;
  /** 每轮动作（拉取 + 巡查）; 抛错只告警, 不打断下一轮。 */
  readonly tick: () => Promise<void>;
  /** 取 cSync 面（定时器走它的进程内底座）。 */
  readonly getSync: () => CSync | undefined;
  readonly warn: WarnSink;
}

/** 后台拉取实现。 */
export class ChannelPoller {
  readonly #deps: ChannelPollerDeps;
  #stop: (() => void) | undefined;
  #inflight: Promise<void> | undefined;
  #active = false;
  #started = false;

  constructor(deps: ChannelPollerDeps) {
    this.#deps = deps;
  }

  /** 是否在转（用例断言用）。 */
  get active(): boolean {
    return this.#active;
  }

  /** 是否有进行中的一轮（单飞判据, 用例断言用）。 */
  get running(): boolean {
    return this.#inflight !== undefined;
  }

  /** 起定时器; 重复调用无副作用。缺 cSync 面时告警一次并只留按需拉取。 */
  start(): void {
    if (this.#active || this.#started) return;
    this.#started = true;
    const sync = this.#deps.getSync();
    if (sync === undefined) {
      this.#deps.warn(
        "[c-channel] warn: cSync 未就绪, 后台拉取定时器未起（拉取退化为按需: 调用 receive 时才读收件箱）",
      );
      return;
    }
    try {
      this.#active = true;
      this.#stop = sync.interval(this.#deps.intervalMs, () => {
        this.#run();
      });
    } catch (error) {
      this.#active = false;
      this.#deps.warn(
        `[c-channel] warn: 后台拉取定时器起不来：${String(error)}`,
      );
    }
  }

  /** 停定时器并等在飞的一轮收尾; 幂等。 */
  async stop(): Promise<void> {
    if (!this.#active && this.#stop === undefined) {
      this.#started = true;
      return;
    }
    this.#active = false;
    const stop = this.#stop;
    this.#stop = undefined;
    if (stop !== undefined) {
      try {
        stop();
      } catch {
        // 撤销失败按尽力而为处理。
      }
    }
    const pending = this.#inflight;
    if (pending !== undefined) {
      try {
        await pending;
      } catch {
        // 在飞的一轮已在自己的出口告警。
      }
    }
  }

  /** 直接跑一轮（用例不依赖定时器, 手动推进）。 */
  async runOnce(): Promise<void> {
    await this.#tickOnce();
  }

  /** 跑一轮: 卸载后不发起, 上一轮未完则跳过（单飞）。 */
  #run(): void {
    if (!this.#active || this.#inflight !== undefined) return;
    const round = this.#tickOnce();
    this.#inflight = round;
    void round.finally(() => {
      if (this.#inflight === round) this.#inflight = undefined;
    });
  }

  /** 一轮的实际动作: 抛错只告警, 不打断下一轮。 */
  async #tickOnce(): Promise<void> {
    try {
      await this.#deps.tick();
    } catch (error) {
      this.#deps.warn(`[c-channel] warn: 拉取轮失败：${String(error)}`);
    }
  }
}
