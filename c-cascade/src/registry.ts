/**
 * 订阅表：事件名 → 两个注册序组（置前组 / 常规组）的订阅者数组，以及幂等注销。
 *
 * 边界：只管登记顺序与摘表；宿主监听注册与摘除由 index.ts 的装配层按组计数触发，
 * 分派在 dispatch.ts。不落盘、不缓存事件。
 */
import type { CascadeCallback, CascadeEventName } from "./types.ts";

/** 一次订阅的登记记录。 */
export interface Registration {
  readonly event: CascadeEventName;
  readonly prepend: boolean;
  readonly callback: CascadeCallback;
  /** 是否仍在表内；注销后为 false，重复注销据此保持幂等。 */
  active: boolean;
}

/** 单事件的两个注册序组。 */
interface Group {
  readonly prepend: Registration[];
  readonly normal: Registration[];
}

/** 订阅表。 */
export class SubscriptionRegistry {
  private readonly groups = new Map<CascadeEventName, Group>();
  private total = 0;

  /** 当前登记总数（含置前组与常规组）。 */
  get size(): number {
    return this.total;
  }

  /** 登记一个订阅者，追加到对应组的末尾（注册序）。 */
  add(
    event: CascadeEventName,
    prepend: boolean,
    callback: CascadeCallback,
  ): Registration {
    const group = this.groupOf(event);
    const registration: Registration = {
      event,
      prepend,
      callback,
      active: true,
    };
    (prepend ? group.prepend : group.normal).push(registration);
    this.total += 1;
    return registration;
  }

  /**
   * 幂等注销：真的摘掉时返回 `true`，重复注销返回 `false`（不动表内其他订阅者）。
   * 事件的两个组都空时整组摘除，避免表随订阅进出无限增长。
   */
  remove(registration: Registration): boolean {
    if (!registration.active) return false;
    const group = this.groups.get(registration.event);
    if (group === undefined) return false;
    const list = registration.prepend ? group.prepend : group.normal;
    const index = list.indexOf(registration);
    if (index < 0) return false;
    list.splice(index, 1);
    registration.active = false;
    this.total -= 1;
    if (group.prepend.length === 0 && group.normal.length === 0) {
      this.groups.delete(registration.event);
    }
    return true;
  }

  /** 某事件某组的订阅者快照（按注册序）；分派期间注销不影响本次快照。 */
  callbacks(
    event: CascadeEventName,
    prepend: boolean,
  ): readonly CascadeCallback[] {
    const group = this.groups.get(event);
    if (group === undefined) return [];
    return (prepend ? group.prepend : group.normal).map(
      (registration) => registration.callback,
    );
  }

  /** 某事件某组的订阅者数。 */
  count(event: CascadeEventName, prepend: boolean): number {
    const group = this.groups.get(event);
    if (group === undefined) return 0;
    return (prepend ? group.prepend : group.normal).length;
  }

  /** 清空全部登记（服务实例销毁时用）。 */
  clear(): void {
    for (const group of this.groups.values()) {
      for (const registration of group.prepend) registration.active = false;
      for (const registration of group.normal) registration.active = false;
    }
    this.groups.clear();
    this.total = 0;
  }

  private groupOf(event: CascadeEventName): Group {
    let group = this.groups.get(event);
    if (group === undefined) {
      group = { prepend: [], normal: [] };
      this.groups.set(event, group);
    }
    return group;
  }
}
