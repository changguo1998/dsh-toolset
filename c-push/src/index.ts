/**
 * c-push 插件入口（DSH bundle 接入面）：服务面装配与卸载。
 *
 * 职责: 声明 bundle 条目与服务面 `cPush`, 装配唯一一份推进状态、判定登记表、回合末门闸登记表
 *   与判定链, 串联活跃标志（`c-push/src/active.ts`）→ 回合末触发（`c-push/src/turn.ts`）→
 *   心跳定时（`c-push/src/timer.ts`）→ `push` / `heartbeat` 命令（`c-push/src/command.ts`）,
 *   并把卸载挂到 `ctx.effect`。心跳与回合末触发都由推进模式同时开关。
 * 边界: 不 import 依赖包源码（一律 `ctx.get` 加结构类型）; 装配期异常只告警, 不掀翻宿主启动; 卸载幂等。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.13; 功能边界见 `PACKAGES.md` 第 13 节。
 */

import { subscribeActiveFlag } from "./active.ts";
import { registerPushCommands } from "./command.ts";
import type { PushCommandDeps } from "./command.ts";
import { attachEffect, createCtxWarner, readService } from "./ctx.ts";
import { runCycle } from "./cycle.ts";
import type { CycleDeps } from "./cycle.ts";
import { GateRegistry } from "./gate.ts";
import { JudgeRegistry, JUDGE_TIMEOUT_MS } from "./judge.ts";
import type { Warner } from "./log.ts";
import { advanceMode, createState, pauseMode, resetState } from "./state.ts";
import {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  armHeartbeat,
  disarmHeartbeat,
  normalizeHeartbeatInterval,
  resolveTimers,
} from "./timer.ts";
import type { CascadeLike } from "./turn.ts";
import { subscribeTurnEnd } from "./turn.ts";
import type { CPush, PushStatus, PushTrigger } from "./types.ts";

export type {
  CPush,
  PushDecision,
  PushJudge,
  PushMode,
  PushStatus,
  PushTrigger,
  TurnEndGate,
} from "./types.ts";

export { DEFAULT_HEARTBEAT_INTERVAL_MS } from "./timer.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-push";

/** 服务面挂载声明：其他包经 `ctx.get("cPush")` 取用。 */
export const provide = ["cPush"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 读钟与心跳定时资源取 `cSync`,
 * 回合边界取 `cCascade`, `push` 命令经 `cCommand` 登记。三者都就绪后装配期一次性接好,
 * 不必再靠宿主 `ready` 事件补登记。
 */
export const inject = ["cSync", "cCascade", "cCommand"];

/** 本包配置：判定超时与心跳缺省间隔。 */
export interface PushConfig {
  /** 单次判定回调超时（毫秒）, 缺省 5000（5.13 落地要点 6）。 */
  judgeTimeoutMs?: number;
  /** 心跳缺省间隔（毫秒）, 缺省 10000（10 秒）；`/heartbeat <秒>` 可临时覆盖。 */
  heartbeatIntervalMs?: number;
}

/** 校验超时配置：非正值或非有限数时告警并回缺省。 */
function resolveTimeout(value: unknown, warner: Warner): number {
  if (value === undefined) return JUDGE_TIMEOUT_MS;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  warner.warnOnce(
    "bad-timeout-config",
    `judgeTimeoutMs 配置不合法（收到 ${String(value)}），已按缺省 ${JUDGE_TIMEOUT_MS} 毫秒处理`,
  );
  return JUDGE_TIMEOUT_MS;
}

/** 校验心跳间隔配置：非法值告警一次并回缺省。 */
function resolveHeartbeatInterval(value: unknown, warner: Warner): number {
  if (value === undefined) return DEFAULT_HEARTBEAT_INTERVAL_MS;
  try {
    return normalizeHeartbeatInterval(value);
  } catch {
    warner.warnOnce(
      "bad-heartbeat-config",
      `heartbeatIntervalMs 配置不合法（收到 ${String(value)}），已按缺省 ${DEFAULT_HEARTBEAT_INTERVAL_MS} 毫秒处理`,
    );
    return DEFAULT_HEARTBEAT_INTERVAL_MS;
  }
}

/** 读钟：优先 cSync 的 `now`, 缺面退回系统时间（`c-push/PLAN.md` 第 2 节「两个触发时机」）。 */
function readNow(ctx: unknown): number {
  const sync = readService<{ now?: () => number }>(ctx, "cSync");
  if (sync !== undefined && typeof sync.now === "function") {
    try {
      return sync.now();
    } catch {
      // 读钟失败按系统时间, 不影响推进
    }
  }
  return Date.now();
}

/** 挂载：装配服务面、两个触发时机与命令面；返回幂等卸载函数。 */
export function apply(ctx: unknown, config?: PushConfig): () => void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[c-push] warn: ctx 不可用, 服务面 cPush 未注册\n");
    return (): void => {};
  }
  const c = ctx as Record<string, unknown>;
  const warner = createCtxWarner(ctx, name);
  const heartbeatIntervalMs = resolveHeartbeatInterval(
    config?.heartbeatIntervalMs,
    warner,
  );
  const state = createState(heartbeatIntervalMs);
  const judges = new JudgeRegistry();
  const gates = new GateRegistry();
  const timeoutMs = resolveTimeout(config?.judgeTimeoutMs, warner);
  const cycleDeps: CycleDeps = {
    state,
    judges,
    gates,
    inject: { ctx, warner },
    now: () => readNow(ctx),
    timeoutMs,
    warner,
  };
  /** 跑一次周期并按触发时机决定是否检查活跃标志；异常就地消化不冒泡。 */
  const cycle = (trigger: PushTrigger): void => {
    const options = trigger === "heartbeat" ? { skipWhenActive: true } : {};
    void runCycle(cycleDeps, trigger, options).catch((error: unknown) => {
      warner.warnOnce(
        "cycle-failed",
        `跑判定周期时抛错（已忽略, 不改宿主事件）：${String(error)}`,
      );
    });
  };

  /** 按当前心跳间隔排期（模式为自动时由 advance / setHeartbeatInterval 调）。 */
  const arm = (): void => {
    armHeartbeat(state, () => cycle("heartbeat"), resolveTimers(ctx, warner));
  };

  const service: CPush = {
    register: (judge) => judges.add(judge),
    registerTurnEndGate: (gate) => gates.add(gate),
    advance: (): void => {
      advanceMode(state);
      arm();
    },
    pause: (): void => {
      pauseMode(state);
      disarmHeartbeat(state);
    },
    setHeartbeatInterval: (intervalMs): PushStatus => {
      // 入参不合法直接抛, 不改间隔与已排期
      const normalized = normalizeHeartbeatInterval(intervalMs);
      state.heartbeatIntervalMs = normalized;
      if (state.mode === "automatic") {
        disarmHeartbeat(state);
        arm();
      }
      return service.status();
    },
    status: () => ({
      mode: state.mode,
      heartbeatIntervalMs: state.heartbeatIntervalMs,
    }),
  };

  const disposers: Array<() => void> = [];
  let disposed = false;
  const commandDeps: PushCommandDeps = {
    advance: () => service.advance(),
    pause: () => service.pause(),
    setHeartbeatInterval: (intervalMs): PushStatus =>
      service.setHeartbeatInterval(intervalMs),
  };

  // 服务面挂载：cordis provide 优先, 极简 ctx 退回直接属性挂载
  const provideFn = c["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cPush",
        service,
      );
    } catch (error) {
      warner.warn(`服务面 cPush 注册失败：${String(error)}`);
    }
  } else {
    try {
      c["cPush"] = service;
    } catch (error) {
      warner.warn(`服务面 cPush 注册失败：${String(error)}`);
    }
  }

  // 回合边界：活跃标志与回合末触发各订阅自己的事件
  const cascade = readService<CascadeLike>(ctx, "cCascade");
  if (cascade === undefined) {
    warner.warnOnce(
      "cCascade-missing",
      "cCascade 不可用，回合末触发与活跃标志都不可用（心跳触发仍可用）",
    );
  } else {
    try {
      disposers.push(subscribeActiveFlag(cascade, { state, warner, ctx }));
      disposers.push(
        subscribeTurnEnd(cascade, {
          state,
          warner,
          ctx,
          runCycle: (trigger) => Promise.resolve(cycle(trigger)),
        }),
      );
    } catch (error) {
      warner.warnOnce(
        "cascade-subscribe-failed",
        `订阅回合事件失败，回合末触发与活跃标志不可用：${String(error)}`,
      );
    }
  }

  // 命令面：cCommand 缺面时告警一次, 等宿主 ready 再重试一次
  const registerCommand = (): void => {
    const outcome = registerPushCommands(ctx, commandDeps, warner.warn);
    if (outcome.registered) {
      disposers.push(outcome.dispose);
      return;
    }
    if (outcome.reason !== "missing") return;
    const on = c["on"];
    if (typeof on !== "function") return;
    try {
      (on as (event: string, handler: () => void) => unknown).call(
        ctx,
        "ready",
        () => {
          if (disposed) return;
          const retry = registerPushCommands(ctx, commandDeps, warner.warn);
          if (retry.registered) disposers.push(retry.dispose);
        },
      );
    } catch {
      // 无 ready 钩子: 上面的告警就是全部降级路径
    }
  };
  registerCommand();

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const undo of disposers.splice(0).reverse()) {
      try {
        undo();
      } catch {
        // 单项撤销失败不影响其余项与状态复位
      }
    }
    disarmHeartbeat(state);
    judges.clear();
    gates.clear();
    resetState(state);
  };

  if (!attachEffect(ctx, dispose)) {
    warner.warnOnce(
      "effect-missing",
      "ctx.effect 不可用，卸载不会随插件自动发生（请调用 apply 返回的退出函数）",
    );
  }
  return dispose;
}
