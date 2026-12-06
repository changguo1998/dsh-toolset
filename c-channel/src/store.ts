/**
 * 收件箱存取：键拼装与消息落盘 / 读取 / 删除（全走 cSync 的队列资源）。
 *
 * 职责: 一条消息登记一个 cSync 队列资源（键 `c-channel/inbox/<接收方会话 id>/<序号>`,
 *   不传存活时长故不过期）, 正文存进该资源的 `wake` 信号位; 读取按「队列资源」快照
 *   全量枚举再按前缀归到某个收件箱; 删除即 `unregister` 本进程登记的句柄。
 *   会话启动清空另写一个「启动位」资源（键 `c-channel/inbox/<会话 id>`, 信号 `{ epoch }`）,
 *   接收端丢弃 `at` 早于启动位的消息 —— 跨进程投递来的历史消息在别的进程里登记,
 *   本进程 unregister 不到, 只能靠启动位挡掉。
 * 边界: 不做寻址与序号分配（归 `lookup.ts` / `service.ts`）, 不碰 cMemory、不写文件。
 */

import type {
  CSync,
  SyncHandle,
  SyncResourceSnapshot,
} from "@dsh-toolset/c-sync";

import type { ResolvedCChannelConfig } from "./config.ts";
import { ChannelError, type WarnSink } from "./types.ts";
import {
  decodeRecord,
  seqValue,
  type ChannelMessageRecord,
} from "./message.ts";

/** 一次拉取的收件箱内容：按序号升序的记录, 加上本会话启动位时刻。 */
export interface InboxPull {
  readonly records: readonly ChannelMessageRecord[];
  /** 启动位时刻（毫秒）; 0 表示没有启动位（不去挡历史消息）。 */
  readonly epoch: number;
}

/** 存取所需的读取面（每调用一次取一次, 装配期缺面不报错）。 */
export interface ChannelStoreDeps {
  readonly config: ResolvedCChannelConfig;
  readonly getSync: () => CSync | undefined;
  readonly warn: WarnSink;
}

/** 本进程登记的一条消息句柄（删除时用）。 */
interface TrackedMessage {
  readonly handle: SyncHandle;
  readonly target: string;
}

/** 收件箱存取实现。 */
export class ChannelStore {
  readonly #config: ResolvedCChannelConfig;
  readonly #getSync: () => CSync | undefined;
  readonly #warn: WarnSink;
  /** 本进程登记的消息句柄（按消息 id）。 */
  readonly #messages = new Map<string, TrackedMessage>();
  /** 本进程登记的启动位句柄（按会话 id）。 */
  readonly #markers = new Map<string, SyncHandle>();
  #disposed = false;

  constructor(deps: ChannelStoreDeps) {
    this.#config = deps.config;
    this.#getSync = deps.getSync;
    this.#warn = deps.warn;
  }

  /** 消息键：`<前缀><接收方会话 id>/<序号>`。 */
  messageKey(sessionId: string, seq: string): string {
    return `${this.#config.keyPrefix}${sessionId}/${seq}`;
  }

  /** 启动位键：`<前缀><会话 id>`（不带序号, 与消息键区分）。 */
  markerKey(sessionId: string): string {
    return `${this.#config.keyPrefix}${sessionId}`;
  }

  /** 本进程登记过的目标会话 id（退出清理的巡查名单）。 */
  trackedTargets(): readonly string[] {
    const targets = new Set<string>();
    for (const tracked of this.#messages.values()) targets.add(tracked.target);
    return [...targets];
  }

  /** 本进程登记的消息条数（诊断与用例用）。 */
  trackedMessageCount(): number {
    return this.#messages.size;
  }

  /** 写一条消息：登记队列资源后把记录投进信号位; 投信号失败即释放登记并回明确失败。 */
  async write(record: ChannelMessageRecord): Promise<void> {
    const sync = this.#requireSync("send");
    const key = this.messageKey(record.to, record.seq);
    const handle = await sync.register({
      kind: "queue",
      key,
      owner: record.from,
    });
    if (this.#disposed) {
      // 登记与卸载撞车: 收尾时不把句柄留在键空间里。
      await sync.unregister(handle).catch(() => undefined);
      return;
    }
    // 先入表再投信号: 这样卸载流程无论何时进来都能摘到这个句柄。
    this.#messages.set(record.id, { handle, target: record.to });
    try {
      await sync.wake(handle, record);
    } catch (error) {
      this.#messages.delete(record.id);
      try {
        await sync.unregister(handle);
      } catch {
        this.#warn(
          `[c-channel] warn: 消息登记释放失败（键 ${key}）：${String(error)}`,
        );
      }
      throw error;
    }
  }

  /** 拉一次收件箱：枚举队列资源, 归本会话, 按序号排序, 挡掉启动位之前的历史消息。 */
  async pull(sessionId: string): Promise<InboxPull> {
    const sync = this.#requireSync("receive");
    const snapshot = await sync.status({ kind: "queue" });
    const marker = this.markerKey(sessionId);
    const messagePrefix = `${marker}/`;
    let epoch = 0;
    const records: ChannelMessageRecord[] = [];
    for (const resource of snapshot.resources) {
      if (resource.key === marker) {
        const value = this.#epochOf(resource);
        if (value > epoch) epoch = value;
        continue;
      }
      if (!resource.key.startsWith(messagePrefix)) continue;
      const record = decodeRecord(resource.lastSignal);
      if (record === undefined) continue;
      if (record.to !== sessionId) continue;
      records.push(record);
    }
    records.sort((left, right) => seqValue(left.seq) - seqValue(right.seq));
    const visible =
      epoch === 0 ? records : records.filter((record) => record.at >= epoch);
    return { records: visible, epoch };
  }

  /** 取某收件箱现有最大序号（分配新序号用）; 空收件箱回 0。 */
  async highestSeq(sessionId: string): Promise<number> {
    const sync = this.#requireSync("send");
    const snapshot = await sync.status({ kind: "queue" });
    const messagePrefix = `${this.markerKey(sessionId)}/`;
    let highest = 0;
    for (const resource of snapshot.resources) {
      if (!resource.key.startsWith(messagePrefix)) continue;
      const value = seqValue(resource.key.slice(messagePrefix.length));
      if (value > highest) highest = value;
    }
    return highest;
  }

  /**
   * 写启动位：登记（或复用）本会话的启动位资源并投进 `{ epoch }` 信号。
   *
   * 接收端读到的启动位时刻取所有启动位的最大值, 故并发启动也只会挡掉更早的消息。
   */
  async markStart(sessionId: string, epoch: number): Promise<void> {
    const sync = this.#requireSync("receive");
    const previous = this.#markers.get(sessionId);
    if (previous !== undefined) {
      try {
        await sync.unregister(previous);
      } catch {
        // 旧的启动位释放失败不影响新启动位写入。
      }
      this.#markers.delete(sessionId);
    }
    const handle = await sync.register({
      kind: "queue",
      key: this.markerKey(sessionId),
      owner: sessionId,
    });
    if (this.#disposed) {
      // 登记与卸载撞车: 收尾时不把句柄留在键空间里。
      await sync.unregister(handle).catch(() => undefined);
      return;
    }
    // 先入表再投信号: 卸载撞车时句柄仍在表里, 由卸载流程摘掉。
    this.#markers.set(sessionId, handle);
    try {
      await sync.wake(handle, { epoch });
    } catch (error) {
      this.#markers.delete(sessionId);
      try {
        await sync.unregister(handle);
      } catch {
        this.#warn(`[c-channel] warn: 启动位句柄释放失败（会话 ${sessionId}）`);
      }
      this.#warn(`[c-channel] warn: 启动位写入失败：${String(error)}`);
      return;
    }
  }

  /**
   * 释放某目标会话的消息登记（会话启动清空与退出清理用）; 不给会话 id 即释放全部消息。
   *
   * 只动消息句柄, 不动启动位 —— 启动位是「本会话启动过」的标记, 清空时刚写完就要留着。
   */
  async removeLocal(target?: string): Promise<number> {
    const sync = this.#getSync();
    const entries = [...this.#messages.entries()].filter(
      ([, tracked]) => target === undefined || tracked.target === target,
    );
    for (const [id] of entries) this.#messages.delete(id);
    if (sync === undefined) return entries.length;
    for (const [, tracked] of entries) {
      try {
        await sync.unregister(tracked.handle);
      } catch (error) {
        this.#warn(
          `[c-channel] warn: 释放消息登记失败（键 ${tracked.handle.key}）：${String(error)}`,
        );
      }
    }
    return entries.length;
  }

  /** 卸载：释放本进程登记的全部消息与启动位; 幂等。 */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    const sync = this.#getSync();
    const handles = [
      ...[...this.#messages.values()].map((tracked) => tracked.handle),
      ...this.#markers.values(),
    ];
    this.#messages.clear();
    this.#markers.clear();
    if (sync === undefined) return;
    for (const handle of handles) {
      try {
        await sync.unregister(handle);
      } catch {
        // 卸载期释放失败按尽力而为处理（cSync 卸载时也会清自己的句柄表）。
      }
    }
  }

  /** 取 cSync 面; 缺面即抛明示例外（失败语义见 PLAN 第 5 节）。 */
  #requireSync(action: string): CSync {
    if (this.#disposed) {
      throw new ChannelError("closed", `服务面已卸载, ${action} 不可用`);
    }
    const sync = this.#getSync();
    if (sync === undefined) {
      throw new ChannelError(
        "unavailable",
        `cSync 未就绪, ${action} 不可用（消息存 cSync 的 Redis, 缺面即不可投、不可读）`,
      );
    }
    return sync;
  }

  /** 读启动位时刻（信号 `{ epoch }`; 读不到回 0）。 */
  #epochOf(resource: SyncResourceSnapshot): number {
    const signal = resource.lastSignal;
    if (signal === null || typeof signal !== "object") return 0;
    const value = (signal as Record<string, unknown>)["epoch"];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
