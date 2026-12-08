// TUI/src/app/runtime/probes.ts — 标题栏/状态行的服务面惰读（本步只接 plan 段位）
//
// 标题栏 plan 符号的着色值来自本仓 `cFlow` 服务面：`ctx.get("cFlow")` 的
// `status({ sessionId })` 回执里的当前节点阶段。status 是异步方法（要读存续键），
// 且可能很慢，故按状态行节拍（1s）轮询：单飞（上一次未回不叠加）、值变化才落状态重绘。
// 服务未挂载 / 形状不符 / 抛错一律不动状态（plan 符号按灰），不阻塞出帧。
//
// 不 import cFlow 包：服务面用本地结构类型描述（写法同 `runtime/context.ts`）。

/** 标题栏 plan 符号的阶段快照（与 `state.types.ts` 的 `PlanStageState` 同形）。 */
export interface PlanStageSnapshot {
  stage: "explore" | "plan" | "implement" | "idle";
  readonly: boolean;
}

/** `cFlow` 服务面的结构面（只取 status；入参与回执都按结构读）。 */
export interface FlowServiceFace {
  status?(input: { sessionId?: string | undefined }): unknown;
}

/**
 * `cFlow.status()` 回执 → 段位快照（纯函数）：
 *  `null` = 没有任务树（未进流程 → 标题栏按灰）；`undefined` = 形状不符（调用方不改状态）。
 *
 *  阶段名优先：模式声明里的阶段名命中 `explore` / `plan` / `implement` / `idle` 四名
 *  （除 idle 外都是 cFlow 的只读/推进阶段口径）时直接采用；自由分解的树没有阶段名，
 *  按循环状态近似 —— idle 已建树待推进 → 绿（idle 段位）、running 推进中 → 黄（实施段位）、
 *  paused 停住待裁定 → 青（计划段位）。近似只为复用标题栏既有的四态配色。
 */
export function planStageOf(
  raw: unknown,
): PlanStageSnapshot | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== "object") return undefined;
  const status = raw as {
    rootId?: unknown;
    tree?: unknown;
    loop?: { state?: unknown } | undefined;
    currentNode?: { stage?: { name?: unknown; readonly?: unknown } } | null;
  };
  if (typeof status.rootId !== "string" || status.rootId === "") return null;
  if (!Array.isArray(status.tree) || status.tree.length === 0) return null;
  const stage = status.currentNode?.stage;
  const readonly = stage?.readonly === true;
  const name = stage?.name;
  if (
    name === "explore" ||
    name === "plan" ||
    name === "implement" ||
    name === "idle"
  ) {
    return { stage: name, readonly };
  }
  const loop = status.loop?.state;
  const mapped: PlanStageSnapshot["stage"] =
    loop === "running" ? "implement" : loop === "paused" ? "plan" : "idle";
  return { stage: mapped, readonly };
}

/** plan 段位保鲜依赖。 */
export interface PlanStageProbeOptions {
  /** `cFlow` 服务惰读（缺失 = 服务未挂载） */
  read?: (() => unknown) | undefined;
  /** 当前活跃会话 id（空 = 还没会话，不读） */
  sessionId: () => string | null;
  /** 当前状态里的段位（用于判等，避免无变化重绘） */
  current: () => PlanStageSnapshot | null | undefined;
  /** 段位变化时落状态（App 侧走 dispatch） */
  apply: (stage: PlanStageSnapshot | null) => void;
}

/** plan 段位保鲜句柄。 */
export interface PlanStageProbe {
  /** 节拍入口（同步返回；回执到达后异步落状态） */
  tick(): void;
  dispose(): void;
}

export function createPlanStageProbe(
  options: PlanStageProbeOptions,
): PlanStageProbe {
  let inFlight = false;
  let disposed = false;

  const settle = (next: PlanStageSnapshot | null | undefined): void => {
    if (disposed || next === undefined) return;
    if (JSON.stringify(options.current() ?? null) === JSON.stringify(next)) {
      return;
    }
    options.apply(next);
  };

  return {
    tick(): void {
      if (disposed || inFlight) return;
      const read = options.read;
      if (read === undefined) return;
      const sessionId = options.sessionId();
      if (sessionId === null || sessionId === "") return;
      let raw: unknown;
      try {
        const service = read() as FlowServiceFace | undefined;
        if (service === undefined || typeof service.status !== "function") {
          return;
        }
        raw = service.status({ sessionId });
      } catch {
        return;
      }
      inFlight = true;
      void Promise.resolve(raw)
        .then((value) => settle(planStageOf(value)))
        .catch(() => {
          // 读失败：保持既有段位，下个节拍再试
        })
        .finally(() => {
          inFlight = false;
        });
    },
    dispose(): void {
      disposed = true;
    },
  };
}
