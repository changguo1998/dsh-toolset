/**
 * c-flow 执行后端三类: command 走 `cRun.exec`, subagent / workflow 走宿主面「拉起并等结束」。
 *
 * 职责: 按节点的 `backend.kind` 分派执行, 把结果归一成三种出口 —— 干完（`done`）、运行失败
 *   （`failed`）、可选面缺失（`blocked`）; 宿主结果带 `stopReason` 且不是 `completed` 时统一按
 *   运行失败处理, workflow 成功摘要取 `WorkflowResult.value`（无该字段回落回执文本）。
 * 边界: 只负责把活干完, 判对错在 `c-flow/src/accept.ts`（`c-flow/DESIGN.md` 第 5.3 节第 1 条）;
 *   不做超时与取消（subagent / workflow 两条后端没有等待上限, PLAN 第 5 节第 7 条）。
 * 口径: `c-flow/PLAN.md` 第 7.7 节（三类实现范围）与第 7.8 节（缺面与运行失败分开）。
 */

import type { ActivationOutcome, HostFaces } from "./hosts.ts";
import { awaitActivation, subagentSpec } from "./hosts.ts";
import type { ResolvedFlowConfig } from "./types.ts";
import type { FlowNode } from "./types.ts";

/** `cRun` 的结构面（只取 `exec`; 与 c-run 的 `CRun` 结构兼容）。 */
export interface RunFace {
  /** 执行命令或脚本。 */
  exec(input: {
    readonly script: string;
    readonly language?: "bash";
    readonly approval?: "never" | "ask";
    readonly timeoutMs?: number;
    readonly cwd?: string;
  }): Promise<{
    readonly stdout: string;
    readonly stderr: string;
    readonly code: number;
    readonly timedOut?: boolean;
  }>;
}

/** 执行后端依赖。 */
export interface ExecutorDeps {
  /** `cRun` 面（缺面时 command 后端按 `blocked` 处理）。 */
  readonly run: RunFace | undefined;
  /** 两个宿主可选面。 */
  readonly hosts: HostFaces;
  /** 父 agent（`turn/end` 实参上的 `session.agent`; 取不到按缺面处理）。 */
  readonly parent: unknown;
  /** 归一后的配置（command 后端的超时）。 */
  readonly config: ResolvedFlowConfig;
}

/** 执行出口: 干完 / 运行失败 / 可选面缺失。 */
export type ExecOutcome =
  | { readonly kind: "done"; readonly summary: string }
  | {
      readonly kind: "failed";
      readonly summary: string;
      readonly code?: number | undefined;
    }
  | { readonly kind: "blocked"; readonly reason: string };

/** 一段文本压成一行摘要（换行折成空格, 超长截断）。 */
function oneLine(text: string, maxChars = 300): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}

/** 宿主失败说明: workflow 先取 `error`, subagent 先取 `diagnostic`; 返回 `字段=内容` 形态。 */
function hostFailureDetail(
  backend: "subagent" | "workflow",
  outcome: ActivationOutcome,
): string | undefined {
  const candidates: ReadonlyArray<readonly [string, string | undefined]> =
    backend === "workflow"
      ? [
          ["error", outcome.error],
          ["diagnostic", outcome.diagnostic],
        ]
      : [
          ["diagnostic", outcome.diagnostic],
          ["error", outcome.error],
        ];
  for (const [field, text] of candidates) {
    if (text !== undefined && text.trim().length > 0) {
      return `${field}=${oneLine(text)}`;
    }
  }
  return undefined;
}

/**
 * 宿主结果非正常结束时的失败摘要: 带 `stopReason` 与宿主失败说明（`error` / `diagnostic`）;
 * 失败说明缺失时回落回执文本, 两者都没有时只写 `stopReason`。
 */
function abnormalSummary(
  backend: "subagent" | "workflow",
  outcome: ActivationOutcome,
): string {
  const parts = [`stopReason=${outcome.stopReason ?? "unknown"}`];
  const detail = hostFailureDetail(backend, outcome);
  if (detail !== undefined) {
    parts.push(detail);
  } else {
    const receipt = oneLine(outcome.text);
    if (receipt.length > 0) parts.push(`回执=${receipt}`);
  }
  return `${backend} 执行失败（${parts.join("，")}）`;
}

/**
 * workflow 成功摘要: 优先取 `WorkflowResult.value`（字符串原样、其他 JSON 序列化、`null` 记
 * 「（无返回值）」）; 结果不带 `value` 字段时回落回执文本。
 */
function workflowSummary(outcome: ActivationOutcome): string {
  if (!("value" in outcome)) return oneLine(outcome.text);
  const value = outcome.value;
  if (value === null || value === undefined) return "（无返回值）";
  if (typeof value === "string") return oneLine(value);
  try {
    const serialized = JSON.stringify(value);
    if (serialized !== undefined) return oneLine(serialized);
  } catch {
    // 非宿主 JSON 形态的替身序列化失败时回落回执文本
  }
  return oneLine(outcome.text);
}

/** command 后端: 跑 `backend.script`; 没脚本即无事可做。 */
async function runCommand(
  node: FlowNode,
  deps: ExecutorDeps,
): Promise<ExecOutcome> {
  const script = node.backend.script?.trim() ?? "";
  if (script.length === 0) return { kind: "done", summary: "（无命令）" };
  const run = deps.run;
  if (run === undefined) {
    return {
      kind: "blocked",
      reason: `cRun 不可用，节点 ${node.id} 的 command 后端跑不了`,
    };
  }
  try {
    const result = await run.exec({
      script,
      language: "bash",
      approval: "never",
      timeoutMs: deps.config.commandTimeoutMs,
    });
    if (result.code === 0) {
      return { kind: "done", summary: oneLine(result.stdout) };
    }
    return {
      kind: "failed",
      summary: oneLine(
        `command 退出码 ${result.code}${result.timedOut === true ? "（超时）" : ""}: ${result.stderr}`,
      ),
      code: result.code,
    };
  } catch (error) {
    return {
      kind: "failed",
      summary: `command 执行抛错: ${oneLine(String(error))}`,
    };
  }
}

/** subagent 后端: 经 `ctx.subagents.startActivation` 拉起并等结束。 */
async function runSubagent(
  node: FlowNode,
  deps: ExecutorDeps,
): Promise<ExecOutcome> {
  const face = deps.hosts.subagents;
  if (face === undefined) {
    return {
      kind: "blocked",
      reason: `宿主 subagents 面未挂载，节点 ${node.id} 的 subagent 后端跑不了`,
    };
  }
  if (deps.parent === undefined) {
    return {
      kind: "blocked",
      reason: `取不到父 agent，节点 ${node.id} 的 subagent 后端跑不了`,
    };
  }
  const prompt = node.backend.prompt ?? node.goal;
  try {
    const activation = face.startActivation(
      subagentSpec({
        provider: deps.config.subagentProvider,
        label: `c-flow 执行 ${node.id}`,
        prompt,
        parent: deps.parent,
      }),
    );
    const outcome = await awaitActivation(activation);
    // stopReason 缺省按正常完成兼容旧替身; 非 completed 一律按运行失败, 不进入验收
    if (
      outcome.stopReason !== undefined &&
      outcome.stopReason !== "completed"
    ) {
      return { kind: "failed", summary: abnormalSummary("subagent", outcome) };
    }
    return { kind: "done", summary: oneLine(outcome.text) };
  } catch (error) {
    return {
      kind: "failed",
      summary: `subagent 执行抛错: ${oneLine(String(error))}`,
    };
  }
}

/** workflow 后端: 起一次运行, 等 `result` 后 `dispose()`。 */
async function runWorkflow(
  node: FlowNode,
  deps: ExecutorDeps,
): Promise<ExecOutcome> {
  const face = deps.hosts.workflowEngine;
  if (face === undefined) {
    return {
      kind: "blocked",
      reason: `宿主 workflowEngine 面未挂载，节点 ${node.id} 的 workflow 后端跑不了`,
    };
  }
  if (deps.parent === undefined) {
    return {
      kind: "blocked",
      reason: `取不到父 agent，节点 ${node.id} 的 workflow 后端跑不了`,
    };
  }
  const script = node.backend.script?.trim() ?? "";
  if (script.length === 0) {
    return {
      kind: "blocked",
      reason: `节点 ${node.id} 的 workflow 后端缺 script`,
    };
  }
  let run: unknown;
  try {
    run = face.start({
      script,
      meta: { name: `c-flow:${node.id}`, description: node.goal },
      parent: deps.parent,
    });
    const outcome = await awaitActivation(run);
    if (
      outcome.stopReason !== undefined &&
      outcome.stopReason !== "completed"
    ) {
      return { kind: "failed", summary: abnormalSummary("workflow", outcome) };
    }
    return { kind: "done", summary: workflowSummary(outcome) };
  } catch (error) {
    return {
      kind: "failed",
      summary: `workflow 执行抛错: ${oneLine(String(error))}`,
    };
  } finally {
    // 等 result 之后必须释放运行体（PLAN 第 7.7 节）
    const dispose =
      run !== null && typeof run === "object"
        ? (run as Record<string, unknown>)["dispose"]
        : undefined;
    if (typeof dispose === "function") {
      try {
        (dispose as () => unknown).call(run);
      } catch {
        // 释放失败不影响后端结论
      }
    }
  }
}

/** 按节点声明分派执行后端。 */
export async function runBackend(
  node: FlowNode,
  deps: ExecutorDeps,
): Promise<ExecOutcome> {
  switch (node.backend.kind) {
    case "subagent":
      return runSubagent(node, deps);
    case "workflow":
      return runWorkflow(node, deps);
    case "command":
      return runCommand(node, deps);
    default:
      return runCommand(node, deps);
  }
}
