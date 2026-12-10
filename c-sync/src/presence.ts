/**
 * c-sync 的「会话在场登记」发布者。
 *
 * 职责: 本会话一旦出现, 就把它登记成 `kind: "session"` 资源（`owner` = 会话 id, TTL 到期自动下线）,
 * 并按 TTL 的三分之一续期; 会话切换 / 会话释放 / 插件卸载时撤销。
 *
 * 为什么要有这一环: `c-spawn` 的就绪判定与服务发现都以 `cSync.status({ kind: "session" })` 的
 * 新会话差集为准（`c-spawn/src/ready.ts`), `c_channel` 的寻址与 `/agents` 编组列表同样读它; 但
 * `c-sync` 只提供 `register()` 接口, 没有组件在会话起来时登记 —— 于是 `coagent` 永远等不到新会话
 * （真机 2026-12-10：`state: unclaimed`, 原因「120s 内 cSync 的会话登记里没出现新会话」）。
 *
 * 边界: 只登记 / 撤销本会话; 不读消息、不判在线语义（那归消费方）; 失败只告警不抛错。
 */

import { DEFAULT_PRESENCE_TTL_MS } from "./config.ts";
import { createTimers, type Timers } from "./timers.ts";
import type { SyncHandle, SyncRegistration } from "./types.ts";

/** 续期节奏: TTL 的三分之一。 */
const REFRESH_DIVISOR = 3;

/** 会话登记的最小粒度（毫秒）: 极小的 TTL 也不至于把续期打成死循环。 */
const MIN_REFRESH_MS = 50;

/** 在场登记要用的服务面（`cSync` 的两个方法）。 */
export interface PresenceService {
  register(registration: SyncRegistration): Promise<SyncHandle>;
  unregister(handle: SyncHandle): Promise<void>;
}

/** 装在场登记的入参。 */
export interface PresenceOptions {
  /** 宿主 ctx（取 `on` 订阅与 `effect`）。 */
  ctx: unknown;
  /** `cSync` 服务面。 */
  service: PresenceService;
  /** 告警出口（同一 key 只报一次由调用方保证）。 */
  warn: (message: string) => void;
  /** 存活时长（毫秒）; 缺省 `DEFAULT_PRESENCE_TTL_MS`。 */
  ttlMs?: number;
  /** 定时器面（用例注入 `ManualClock`）。 */
  timers?: Timers;
}

/** 从宿主会话对象取会话 id（`{ id }` 或裸字符串都认）。 */
export function sessionIdOf(session: unknown): string | undefined {
  if (typeof session === "string")
    return session.length > 0 ? session : undefined;
  if (session === null || typeof session !== "object") return undefined;
  const id = (session as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** 订阅宿主事件, 回幂等注销函数（缺 `on` / 抛错都回空操作）。 */
function subscribe(
  ctx: unknown,
  event: string,
  listener: (...args: unknown[]) => void,
): () => void {
  if (ctx === null || typeof ctx !== "object") return () => {};
  const on = (ctx as Record<string, unknown>)["on"];
  if (typeof on !== "function") return () => {};
  let returned: unknown;
  try {
    returned = (on as (name: string, cb: unknown) => unknown).call(
      ctx,
      event,
      listener,
    );
  } catch {
    return () => {};
  }
  const off =
    typeof returned === "function"
      ? (returned as () => unknown)
      : typeof (returned as { dispose?: unknown } | undefined)?.dispose ===
          "function"
        ? (): unknown => (returned as { dispose: () => unknown }).dispose()
        : undefined;
  if (off === undefined) return () => {};
  return (): void => {
    try {
      off();
    } catch {
      // 重复注销 / fiber 已失效: 不影响收尾
    }
  };
}

/**
 * 装会话在场登记。
 *
 * @param options 见 `PresenceOptions`
 * @returns 幂等卸载函数（停续期、退订阅、撤销登记）
 */
export function installPresence(options: PresenceOptions): () => void {
  const { ctx, service, warn } = options;
  const ttlMs = options.ttlMs ?? DEFAULT_PRESENCE_TTL_MS;
  const timers = options.timers ?? createTimers({ ctx });
  let sessionId: string | undefined;
  let handle: SyncHandle | undefined;
  let stopped = false;
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    warn(message);
  };

  /** 撤销当前登记（失败只告警: 到期也会自动下线）。 */
  const unregister = async (): Promise<void> => {
    const known = handle;
    handle = undefined;
    if (known === undefined) return;
    try {
      await service.unregister(known);
    } catch (error) {
      warnOnce(
        "presence-unregister",
        `[c-sync] warn: 在场登记撤销失败（到期会自动下线）：${String(error)}`,
      );
    }
  };

  /** 重新登记一次（续期 = 换一个新 TTL 的登记）。 */
  const publish = async (): Promise<void> => {
    if (stopped || sessionId === undefined) return;
    await unregister();
    if (stopped || sessionId === undefined) return;
    try {
      handle = await service.register({
        kind: "session",
        key: sessionId,
        owner: sessionId,
        ttlMs,
      });
    } catch (error) {
      warnOnce(
        "presence-register",
        `[c-sync] warn: 在场登记失败（跨会话就绪与 /agents 列表会缺本会话）：${String(error)}`,
      );
    }
  };

  const offs: (() => void)[] = [
    subscribe(ctx, "session/event", (session: unknown) => {
      const id = sessionIdOf(session);
      if (id === undefined || id === sessionId) return;
      sessionId = id;
      void publish();
    }),
    subscribe(ctx, "session/disposed", (session: unknown) => {
      const id = sessionIdOf(session);
      if (id === undefined || id !== sessionId) return;
      sessionId = undefined;
      void unregister();
    }),
  ];
  const stopTimer = timers.interval(
    Math.max(MIN_REFRESH_MS, Math.floor(ttlMs / REFRESH_DIVISOR)),
    () => {
      void publish();
    },
  );

  return (): void => {
    if (stopped) return;
    stopped = true;
    stopTimer();
    for (const off of offs.splice(0)) off();
    void unregister();
  };
}
