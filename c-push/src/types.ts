/**
 * c-push 公共类型面：触发时机、判定结果与服务面签名。
 *
 * 边界: 只描述跨包可见的类型; 状态机在 `c-push/src/state.ts`, 判定链在 `c-push/src/judge.ts`。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.13 与 `c-push/PLAN.md` 第 1、7 节。
 */

/** 触发时机：回合结束（`turn-end`）或心跳（`heartbeat`；按间隔触发）。 */
export type PushTrigger = "turn-end" | "heartbeat";

/** 判定结果：是否注入与注入内容。 */
export interface PushDecision {
  /** 是否需要注入。 */
  inject: boolean;
  /** 注入正文；`inject` 为真时必填且去空白后非空。 */
  text?: string;
}

/**
 * 判定回调：收触发时机与根会话 id，返回是否注入与注入内容。
 *
 * 可返回 Promise; 本包按注册序逐个 `await` 保序（`c-push/PLAN.md` 第 2 节）。
 */
export type PushJudge = (
  trigger: PushTrigger,
  sessionId: string,
) => PushDecision | Promise<PushDecision>;

/**
 * 回合末前置门闸：c-push 在回合末判定注入前按注册序 `await`，用于等待上层（如 c-flow）
 * 本轮推进 / 验收结算，再复查模式决定是否注入；心跳触发不等待门闸。
 */
export type TurnEndGate = () => void | Promise<void>;

/** 推进模式：暂停与自动推进两态；心跳与回合末触发都由它同时开关。 */
export type PushMode = "paused" | "automatic";

/** 服务面只读快照（TUI 靶子与命令回执等只读展示用）。 */
export interface PushStatus {
  /** 当前推进模式；`automatic` 时回合末与心跳触发都开，`paused` 时都关。 */
  mode: PushMode;
  /** 当前生效的心跳间隔（毫秒）；未用 `/heartbeat` 覆盖时为配置缺省。 */
  heartbeatIntervalMs: number;
}

/**
 * 服务面：其他包经 `ctx.get("cPush")` 取用；方法名与 5.0.1 草案一致。
 *
 * 只管理根会话: `advance` / `pause` / `setHeartbeatInterval` 都不收会话 id
 * （`c-push/PLAN.md` 第 7 节 7.2）。
 */
export interface CPush {
  /** 登记判定回调；返回幂等注销函数。 */
  register(judge: PushJudge): () => void;
  /**
   * 登记回合末前置门闸；返回幂等注销函数。
   *
   * 回合末周期在模式闸与重入闸通过后按注册序 `await` 全部门闸，再复查模式决定是否继续；
   * 门闸抛错告警一次并继续。心跳触发不等待门闸。
   */
  registerTurnEndGate(gate: TurnEndGate): () => void;
  /** 开启自动推进（幂等）；回合末与心跳触发同时开启，心跳按当前间隔排期。 */
  advance(): void;
  /** 暂停自动推进并撤销心跳定时句柄（幂等）；回合末与心跳触发同时停止。 */
  pause(): void;
  /**
   * 设置心跳间隔（毫秒）；只改间隔，不改推进模式。
   *
   * 自动推进态下立即按新间隔重排；暂停态只记录，恢复推进时生效；非法值抛 `TypeError`
   * 且不改状态；返回设置后的只读快照。
   */
  setHeartbeatInterval(intervalMs: number): PushStatus;
  /** 只读快照：当前模式与心跳间隔（不改状态）。 */
  status(): PushStatus;
}
