/**
 * c-cascade 插件入口（DSH bundle 接入面）：服务面装配与宿主监听注册。
 *
 * 边界：只转交事件 —— 不改载荷、不改判定、不做定时调度 / 频率控制 / 去重 / 合并。
 * 通道映射在 channels.ts，订阅表在 registry.ts，分派在 dispatch.ts。
 * 契约：`docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.5。
 */
import { CHANNEL_SPECS, lookupChannel } from "./channels.ts";
import type { ChannelSpec } from "./channels.ts";
import { dispatchHook, dispatchNotify, sessionEventType } from "./dispatch.ts";
import type { HostNext } from "./dispatch.ts";
import { SubscriptionRegistry } from "./registry.ts";
import type {
  CascadeCallback,
  CascadeEventName,
  CascadeKind,
  CCascade,
  SubscribeOptions,
} from "./types.ts";

export type {
  CascadeCallback,
  CascadeEventName,
  CascadeHookCallback,
  CascadeKind,
  CascadeNext,
  CascadeNotifyCallback,
  CCascade,
  SubscribeOptions,
} from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-cascade";

/**
 * 把注销函数挂到调用方 ctx 上（`ctx.effect` 语义：`effect(() => disposer)`）。
 *
 * 调用方没给 ctx、或 ctx 没有 `effect` 时不做；`effect` 抛错只告警一次，
 * 注销函数仍照常返回给调用方（双路径幂等）。
 */
function bindToCallerCtx(
  caller: unknown,
  dispose: () => void,
  warnOnce: (message: string) => void,
): void {
  if (caller === null || caller === undefined) return;
  if (typeof caller !== "object" && typeof caller !== "function") return;
  const effect = (caller as { effect?: unknown }).effect;
  if (typeof effect !== "function") return;
  try {
    (effect as (execute: () => () => void) => unknown).call(
      caller,
      () => dispose,
    );
  } catch (error) {
    warnOnce(
      `调用方 ctx.effect 挂载失败（${String(error)}）：注销函数仍需调用方自行调用`,
    );
  }
}

/** 服务面挂载声明：其他包经 `ctx.get("cCascade")` 取用。 */
export const provide = ["cCascade"];

/** 宿主事件面最小契约（duck type）：选项布尔是 `prepend` 的简写。 */
type HostOn = (
  name: string,
  listener: (...args: unknown[]) => unknown,
  options?: boolean | { prepend?: boolean },
) => unknown;

/** 已注册的宿主监听：按组计数，组空即摘除。 */
interface Attached {
  count: number;
  disposer: () => void;
}

/** 订阅面实现：订阅表 + 宿主监听装配。 */
class CascadeService implements CCascade {
  private readonly registry = new SubscriptionRegistry();
  private readonly attached = new Map<string, Attached>();
  private readonly warned = new Set<string>();
  /** `session/event` 的 `event.type` → 规格（12 个会话事件）。 */
  private readonly sessionSpecs = new Map<string, ChannelSpec>();
  private readonly hostOn: HostOn | undefined;

  constructor(host: { on?: HostOn }) {
    this.hostOn = host.on;
    for (const spec of CHANNEL_SPECS) {
      if (spec.source === "session-event" && spec.matchType !== undefined) {
        this.sessionSpecs.set(spec.matchType, spec);
      }
    }
  }

  subscribe(
    event: CascadeEventName,
    kind: CascadeKind,
    callback: CascadeCallback,
    options?: SubscribeOptions,
  ): () => void {
    const spec = this.resolve(event, kind);
    let prepend = options?.prepend === true;
    if (prepend && spec.kind === "notify") {
      this.warnOnce(
        `prepend:${spec.event}`,
        `事件 ${spec.event} 是 notify 类，置前只对 hook 生效，本次已忽略`,
      );
      prepend = false;
    }
    const registration = this.registry.add(spec.event, prepend, callback);
    this.ensureListener(spec, prepend);
    const dispose = (): void => {
      if (!this.registry.remove(registration)) return;
      this.releaseListener(spec, prepend);
    };
    // 可选：把注销挂到调用方 ctx（「订阅随调用方 ctx 释放」；不给 ctx 时行为不变）
    bindToCallerCtx(options?.ctx, dispose, (message) =>
      this.warnOnce("effect:ctx", message),
    );
    return dispose;
  }

  /** 服务实例销毁：摘除全部宿主监听并清空订阅表。 */
  dispose(): void {
    const entries = [...this.attached.values()];
    this.attached.clear();
    for (const entry of entries) entry.disposer();
    this.registry.clear();
  }

  private resolve(event: CascadeEventName, kind: CascadeKind): ChannelSpec {
    try {
      return lookupChannel(event, kind);
    } catch (error) {
      this.warnOnce(
        `reject:${kind}:${String(event)}`,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  /** notify 通道一个监听；hook 通道按「置前组 / 常规组」各一个监听。 */
  private listenerKey(spec: ChannelSpec, prepend: boolean): string {
    if (spec.kind !== "hook") return spec.channel;
    return `${spec.channel}#${prepend ? "prepend" : "normal"}`;
  }

  private ensureListener(spec: ChannelSpec, prepend: boolean): void {
    const key = this.listenerKey(spec, prepend);
    const existing = this.attached.get(key);
    if (existing !== undefined) {
      existing.count += 1;
      return;
    }
    this.attached.set(key, { count: 1, disposer: this.attach(spec, prepend) });
  }

  private releaseListener(spec: ChannelSpec, prepend: boolean): void {
    const key = this.listenerKey(spec, prepend);
    const existing = this.attached.get(key);
    if (existing === undefined) return;
    existing.count -= 1;
    if (existing.count > 0) return;
    this.attached.delete(key);
    existing.disposer();
  }

  private attach(spec: ChannelSpec, prepend: boolean): () => void {
    const on = this.hostOn;
    const key = this.listenerKey(spec, prepend);
    if (on === undefined) {
      this.warnOnce(
        `attach:${key}`,
        `ctx.on 不可用，通道 ${spec.channel} 未注册，事件 ${spec.event} 不会回调`,
      );
      return () => {};
    }
    const listener = this.listenerOf(spec, prepend);
    try {
      const returned =
        prepend && spec.kind === "hook"
          ? on(spec.channel, listener, { prepend: true })
          : on(spec.channel, listener);
      return asDisposer(returned);
    } catch (error) {
      // 某通道订阅失败只告警一次，其余通道照常服务（PLAN.md 第 5 节第 2 条）
      this.warnOnce(
        `attach:${key}`,
        `通道 ${spec.channel} 订阅失败：${error instanceof Error ? error.message : String(error)}`,
      );
      return () => {};
    }
  }

  /** 生成对应来源的宿主监听：context 原样、`session/event` 按 type 过滤、hook 透传 `next`。 */
  private listenerOf(
    spec: ChannelSpec,
    prepend: boolean,
  ): (...args: unknown[]) => unknown {
    if (spec.source === "context") {
      return (...args: unknown[]) => {
        dispatchNotify(
          spec,
          this.registry.callbacks(spec.event, false),
          args,
          this.warn,
        );
        return undefined;
      };
    }
    if (spec.source === "session-event") {
      const specs = this.sessionSpecs;
      return (...args: unknown[]) => {
        const type = sessionEventType(args[1]);
        if (type === undefined) return undefined;
        const hit = specs.get(type);
        if (hit === undefined) return undefined;
        dispatchNotify(
          hit,
          this.registry.callbacks(hit.event, false),
          args,
          this.warn,
        );
        return undefined;
      };
    }
    // waterfall：末位是宿主 `next`，其余实参原样转给订阅者
    return (...args: unknown[]) => {
      const next = args.at(-1);
      if (typeof next !== "function") {
        this.warnOnce(
          `next:${spec.channel}`,
          `通道 ${spec.channel} 的宿主实参末位不是 next，本次不转发`,
        );
        return undefined;
      }
      return dispatchHook(
        spec,
        this.registry.callbacks(spec.event, prepend),
        args.slice(0, Math.max(0, args.length - 1)),
        next as HostNext,
        this.warn,
      );
    };
  }

  private readonly warn = (message: string): void => {
    process.stderr.write(`[c-cascade] warn: ${message}\n`);
  };

  /** 同一原因只告警一次，避免订阅进出刷屏。 */
  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warn(message);
  }
}

/** 宿主注销函数（可能是布尔返回的 cordis disposer，也可能是空值）包成幂等 `() => void`。 */
function asDisposer(returned: unknown): () => void {
  if (typeof returned !== "function") return () => {};
  return () => {
    try {
      (returned as () => unknown)();
    } catch {
      // 宿主已摘除（重复摘除）或 fiber 失效：不影响本包收尾
    }
  };
}

/** 挂载：把服务面挂到 ctx（cordis `provide`）；极简 ctx 无 `provide` 时退回直接属性挂载。 */
export function apply(ctx: unknown, _config?: unknown): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-cascade] warn: ctx 无 provide，服务面 cCascade 未注册\n",
    );
    return;
  }
  const c = ctx as Record<string, unknown>;
  const rawOn = c["on"];
  const hostOn =
    typeof rawOn === "function" ? (rawOn as HostOn).bind(ctx) : undefined;
  const service = new CascadeService(
    hostOn === undefined ? {} : { on: hostOn },
  );

  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      provideFn.call(ctx, "cCascade", service);
    } catch (error) {
      process.stderr.write(
        `[c-cascade] warn: 服务面注册失败：${String(error)}\n`,
      );
    }
  } else {
    try {
      c["cCascade"] = service;
    } catch (error) {
      process.stderr.write(
        `[c-cascade] warn: 服务面注册失败：${String(error)}\n`,
      );
    }
  }

  // 服务实例销毁时摘除全部宿主监听（cordis fiber 卸载时回调；无 effect 时退化为靠宿主 on 的 fiber 作用域）
  const effectFn = c["effect"];
  if (typeof effectFn === "function") {
    try {
      (effectFn as (execute: () => () => void) => unknown).call(
        ctx,
        () => () => service.dispose(),
      );
    } catch (error) {
      process.stderr.write(
        `[c-cascade] warn: 卸载钩子登记失败，订阅表不会随插件卸载清理：${String(error)}\n`,
      );
    }
  } else {
    process.stderr.write(
      "[c-cascade] warn: ctx.effect 不可用，订阅表不会随插件卸载清理\n",
    );
  }
}
