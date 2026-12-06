/**
 * c-flow 阶段门禁: 向 `cBoundary.register` 注册 `c-flow:stage`（`pre-execute` / `judge`）。
 *
 * 职责: 只读阶段下按工具名分类拦写面 —— 内置写类工具名单（`write` / `edit` / `apply_patch` /
 *   `patch` / `hash_edit`）、条件型两条（`ast_replace` 在 `write: true` 时、`md_logic` 在
 *   `action: "replace"` 时）与整体拦 `bash` / `c_run`（不解析命令内容）; 命中回
 *   `{ verdict: "deny", reason }`, 原因写当前阶段与下一步。
 * 边界: 未命中一律弃权（不返回 `allow`）, 其余判定留给链上其他判别者与宿主; 只注册一次,
 *   阶段属性从树里现读（`c-flow/DESIGN.md` 第 5.1、5.2 节）。
 * 口径: `c-flow/PLAN.md` 第 7.9 节（只读阶段是硬约束, 按直判 `deny`, 不追加送审）。
 */

import type { Warner } from "./log.ts";
import type { FlowNode } from "./types.ts";

/** 判别 id（约定 `<包名>:<用途>`; 本包在优先级表末位）。 */
export const GATE_ID = "c-flow:stage";

/** 门禁用途与时机（与 `c-boundary` 的取值表一致）。 */
export const GATE_USE = "judge";
export const GATE_STAGE = "pre-execute";

/** 内置写类工具名单（命中即拦）。 */
export const WRITE_TOOL_NAMES: readonly string[] = Object.freeze([
  "write",
  "edit",
  "apply_patch",
  "patch",
  "hash_edit",
]);

/** 整体拦的两条执行通道（不解析命令内容）。 */
export const SHELL_TOOL_NAMES: readonly string[] = Object.freeze([
  "bash",
  "c_run",
]);

/** 判别回执（与 `c-boundary` 的 `JudgeResult` 结构兼容）。 */
export interface GateVerdict {
  /** 判定词（本包只回 `deny`）。 */
  readonly verdict: "deny";
  /** 原因（同链多处命中时取先注册者）。 */
  readonly reason: string;
}

/** 只在对象形态下取字段值。 */
function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[key];
}

/** 参数对象归一（兼容 `arguments` / `params` / `input` 三种包装）。 */
function argumentRecord(args: unknown): Record<string, unknown> {
  if (args === null || typeof args !== "object") return {};
  const record = args as Record<string, unknown>;
  for (const key of ["arguments", "params", "input"]) {
    const inner = record[key];
    if (inner !== null && typeof inner === "object" && !Array.isArray(inner)) {
      return inner as Record<string, unknown>;
    }
  }
  return record;
}

/**
 * 判一次工具调用是否要拦。
 *
 * 返回 `undefined` 表示弃权（无只读阶段、名单外工具、条件型参数不满足）。
 */
export function judgeStage(
  node: FlowNode | undefined,
  toolName: string,
  args: unknown,
): GateVerdict | undefined {
  if (node === undefined) return undefined;
  const stage = node.stage;
  if (stage === undefined || !stage.readonly) return undefined;
  const record = argumentRecord(args);
  let hit = false;
  if (WRITE_TOOL_NAMES.includes(toolName)) {
    hit = true;
  } else if (SHELL_TOOL_NAMES.includes(toolName)) {
    hit = true;
  } else if (toolName === "ast_replace" && fieldOf(record, "write") === true) {
    hit = true;
  } else if (
    toolName === "md_logic" &&
    fieldOf(record, "action") === "replace"
  ) {
    hit = true;
  }
  if (!hit) return undefined;
  return {
    verdict: "deny",
    reason: [
      `当前阶段 ${stage.name} 只读：工具 ${toolName} 会写盘或跑命令，本阶段只允许只读工具。`,
      `当前节点 ${node.id}（${node.goal}）；下一步是完成本阶段的分析并用只读工具给出结论，`,
      `验收通过后进入下一阶段。`,
    ].join(""),
  };
}

/** `cBoundary` 的结构面（只取 `register`; 与 `CBoundary` 结构兼容）。 */
export interface BoundaryFace {
  /** 注册判别者或观察者。 */
  register(registration: {
    readonly id: string;
    readonly use?: "judge" | "observe";
    readonly stage: "pre-execute" | "approval" | "post-execute";
    readonly callback: (context: {
      readonly stage: string;
      readonly toolName: string;
      readonly arguments?: unknown;
      readonly sessionId?: string | undefined;
      readonly agent?: string | undefined;
    }) => GateVerdict | undefined | Promise<GateVerdict | undefined>;
  }): unknown;
}

/** 门禁登记依赖。 */
export interface GateDeps {
  /** 按会话 id 取当前节点（无树 / 无阶段归属时回 `undefined`）。 */
  readonly currentNodeOf: (
    sessionId: string | undefined,
  ) => Promise<FlowNode | undefined> | FlowNode | undefined;
  /** 告警去重面。 */
  readonly warner: Warner;
}

/**
 * 注册阶段门禁, 返回幂等注销函数。
 *
 * `cBoundary` 缺面或登记抛错都只告警一次（只读阶段不再拦, 记风险, 不整体不接管 —
 * `c-flow/DESIGN.md` 第 6 节第 9 条）。
 */
export function registerGate(ctx: unknown, deps: GateDeps): () => void {
  const boundary = ((): BoundaryFace | undefined => {
    if (ctx === null || typeof ctx !== "object") return undefined;
    const get = (ctx as Record<string, unknown>)["get"];
    if (typeof get !== "function") return undefined;
    try {
      const value = (get as (key: string) => unknown).call(ctx, "cBoundary");
      if (value === null || value === undefined) return undefined;
      const face = value as Record<string, unknown>;
      return typeof face["register"] === "function"
        ? (value as unknown as BoundaryFace)
        : undefined;
    } catch {
      return undefined;
    }
  })();
  if (boundary === undefined) {
    deps.warner.warnOnce(
      "cBoundary-missing",
      "cBoundary 不可用，阶段门禁未注册（只读阶段不再拦写面）",
    );
    return (): void => {};
  }
  let disposed = false;
  try {
    const returned = boundary.register({
      id: GATE_ID,
      use: "judge",
      stage: "pre-execute",
      callback: async (context) => {
        const node = await deps.currentNodeOf(context.sessionId);
        return judgeStage(node, context.toolName, context.arguments);
      },
    });
    return (): void => {
      if (disposed) return;
      disposed = true;
      if (typeof returned === "function") {
        try {
          (returned as () => unknown)();
        } catch {
          // 重复注销或 fiber 已失效: 不影响本包收尾
        }
      }
    };
  } catch (error) {
    deps.warner.warnOnce(
      "gate-register",
      `阶段门禁登记失败（只读阶段不再拦写面）: ${String(error)}`,
    );
    return (): void => {};
  }
}
