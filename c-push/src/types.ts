/**
 * c-push 公共类型面：触发时机、判定结果、定时参数与服务面签名。
 *
 * 边界: 只描述跨包可见的类型; 状态机在 `c-push/src/state.ts`, 判定链在 `c-push/src/judge.ts`。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 / 5.0.3 / 5.13 与 `c-push/PLAN.md` 第 1、7 节。
 */

/** 触发时机：回合结束（`turn-end`）或定时到期（`timer`）。 */
export type PushTrigger = "turn-end" | "timer";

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
 * 本轮推进 / 验收结算，再复查模式决定是否注入；定时触发不等待门闸。
 */
export type TurnEndGate = () => void | Promise<void>;

/** `schedule` 的入参：首次延时与重复间隔；两者至少给一个（`c-push/PLAN.md` 第 7 节 7.1）。 */
export interface PushScheduleInput {
  /** 首次触发延时（毫秒，可为 0）；给出即先触发一次。 */
  delayMs?: number;
  /** 重复间隔（毫秒，须为正数）；给出即重复触发。 */
  intervalMs?: number;
}

/** 推进模式：暂停与自动推进两态（`c-push/PLAN.md` 第 2 节）。 */
export type PushMode = "paused" | "automatic";

/** 服务面只读快照（TUI 标题栏定时符号等只读展示用）。 */
export interface PushStatus {
  /** 是否设置过定时（最近一次 `schedule` 入参仍在，撤销后回 false）。 */
  scheduled: boolean;
  /** 定时是否已按当前参数实际排期（暂停态下为 false）。 */
  armed: boolean;
  /** 当前推进模式。 */
  mode: PushMode;
}

/**
 * 服务面：其他包经 `ctx.get("cPush")` 取用；方法名与 5.0.1 草案一致。
 *
 * 只管理根会话: `advance` / `pause` / `schedule` 都不收会话 id（`c-push/PLAN.md` 第 7 节 7.2）。
 */
export interface CPush {
  /** 登记判定回调；返回幂等注销函数。 */
  register(judge: PushJudge): () => void;
  /**
   * 登记回合末前置门闸；返回幂等注销函数。
   *
   * 回合末周期在模式闸与重入闸通过后按注册序 `await` 全部门闸，再复查模式决定是否继续；
   * 门闸抛错告警一次并继续。定时触发不等待门闸。
   */
  registerTurnEndGate(gate: TurnEndGate): () => void;
  /** 开启自动推进（幂等）。 */
  advance(): void;
  /** 暂停自动推进并撤销定时句柄（幂等）。 */
  pause(): void;
  /**
   * 设定推进定时。
   *
   * 延时与间隔都不给时抛 `TypeError` 并给出可用入参示例；返回只撤本次排期的注销函数。
   */
  schedule(input?: PushScheduleInput): () => void;
  /** 只读快照：定时是否已设置 / 已排期、当前模式（不改状态）。 */
  status(): PushStatus;
}
