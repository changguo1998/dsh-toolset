/**
 * c-flow 验收链: 机械命令、语义子代理、无命令记 `skipped`, 以及阶段记录的组装。
 *
 * 职责: 按节点的 `acceptKind` 判一次验收并产出阶段记录 —— 机械命令经 `cRun.exec({ language: "bash", approval: "never" })`
 *   判退出码 0; 语义验收起一次性子代理, 按固定判词分流（含「通过」判 `passed`、含「不通过」判打回、
 *   其余判 `blocked`）; 无命令且非语义判 `skipped`（视为通过, 不静默吞掉）。
 * 边界: 只管一次验收, 打回计数与上限比较在 `c-flow/src/engine.ts`; 不写存续键（记录由引擎落盘）。
 * 口径: `c-flow/PLAN.md` 第 7.6 节与第 5 节第 10 条; `c-flow/DESIGN.md` 第 5.3 节。
 */

import type { RunFace } from "./executor.ts";
import type { HostFaces } from "./hosts.ts";
import { awaitActivation, subagentSpec } from "./hosts.ts";
import type {
  FlowNode,
  FlowStageRecord,
  FlowStageResult,
  ResolvedFlowConfig,
} from "./types.ts";

/** 无阶段归属的节点在阶段记录里的占位名（不写节点 id, 免得与阶段名混淆）。 */
export const EMPTY_STAGE_NAME = "（无阶段）";

/** 语义验收的固定判词（PLAN 第 5 节第 10 条）。 */
export const PASS_WORD = "通过";
export const FAIL_WORD = "不通过";

/** 摘要保留的尾部行数（完整输出仍在 c-run 的溢写目录里, 本包不复制）。 */
export const SUMMARY_TAIL_LINES = 5;

/** 摘要的字符上限。 */
export const SUMMARY_MAX_CHARS = 600;

/** 验收依赖。 */
export interface AcceptDeps {
  /** `cRun` 面（缺面时机械验收按 `blocked` 处理）。 */
  readonly run: RunFace | undefined;
  /** 两个宿主可选面（语义验收用 subagents）。 */
  readonly hosts: HostFaces;
  /** 父 agent; 取不到按缺面处理。 */
  readonly parent: unknown;
  /** 归一后的配置（验收命令超时）。 */
  readonly config: ResolvedFlowConfig;
  /** 本次阶段记录序号。 */
  readonly seq: number;
  /** 验收时刻（Unix 毫秒）。 */
  readonly at: number;
}

/** 验收出口: 通过 / 跳过 / 打回 / 阻塞, 各带一条阶段记录。 */
export type AcceptOutcome =
  | { readonly kind: "passed"; readonly record: FlowStageRecord }
  | { readonly kind: "skipped"; readonly record: FlowStageRecord }
  | {
      readonly kind: "retry";
      readonly record: FlowStageRecord;
      readonly reason: string;
    }
  | {
      readonly kind: "blocked";
      readonly record: FlowStageRecord;
      readonly reason: string;
    };

/** 输出摘要: 取尾部若干行并截断字符。 */
export function summarize(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  const lines = trimmed.split(/\r?\n/u);
  const tail = lines.slice(-SUMMARY_TAIL_LINES).join("\n");
  return tail.length > SUMMARY_MAX_CHARS
    ? `${tail.slice(0, SUMMARY_MAX_CHARS)}…`
    : tail;
}

/** 阶段的展示名: 有阶段归属取阶段名, 自由分解取节点 id。 */
export function stageNameOf(node: FlowNode): string {
  return node.stage?.name ?? node.id;
}

/** 组装一条阶段记录（可选字段按值有无做条件展开）。 */
export function stageRecord(
  node: FlowNode,
  deps: AcceptDeps,
  result: FlowStageResult,
  outputs: {
    readonly command?: string | undefined;
    readonly code?: number | undefined;
    readonly stdout?: string | undefined;
    readonly stderr?: string | undefined;
  },
): FlowStageRecord {
  const command = outputs.command;
  const code = outputs.code;
  return {
    seq: deps.seq,
    nodeId: node.id,
    stage: node.stage?.name ?? EMPTY_STAGE_NAME,
    result,
    ...(command === undefined || command.length === 0 ? {} : { command }),
    ...(code === undefined ? {} : { code }),
    stdoutSummary: summarize(outputs.stdout ?? ""),
    stderrSummary: summarize(outputs.stderr ?? ""),
    at: deps.at,
    retries: node.retries,
  };
}

/** 语义验收: 起一次性子代理并按固定判词分流。 */
async function acceptSemantic(
  node: FlowNode,
  deps: AcceptDeps,
): Promise<AcceptOutcome> {
  const face = deps.hosts.subagents;
  if (face === undefined) {
    // 原因写进阶段记录: `loop.message` 会被后续回合覆盖, 事后只能靠记录回溯
    const reason = `宿主 subagents 面未挂载，节点 ${node.id} 的语义验收跑不了`;
    return {
      kind: "blocked",
      record: stageRecord(node, deps, "blocked", { stdout: reason }),
      reason,
    };
  }
  if (deps.parent === undefined) {
    const reason = `取不到父 agent（turn/end 实参上没有 session.agent），节点 ${node.id} 的语义验收跑不了`;
    return {
      kind: "blocked",
      record: stageRecord(node, deps, "blocked", { stdout: reason }),
      reason,
    };
  }
  const criteria = node.acceptCriteria ?? node.acceptCommand ?? "";
  const prompt = [
    `验收下面这个任务节点, 只回一行结论: 满足验收标准回「通过」，不满足回「不通过」并写一句原因。`,
    `节点 id: ${node.id}`,
    `目标: ${node.goal}`,
    criteria.length === 0 ? "" : `验收标准: ${criteria}`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
  let text = "";
  let outcomeMeta: {
    stopReason?: string | undefined;
    diagnostic?: string | undefined;
    outputLength?: number | undefined;
  } = {};
  try {
    const outcome = await awaitActivation(
      face.startActivation(
        subagentSpec({
          provider: deps.config.subagentProvider,
          label: `c-flow 验收 ${node.id}`,
          prompt,
          parent: deps.parent,
        }),
      ),
    );
    text = outcome.text;
    outcomeMeta = {
      stopReason: outcome.stopReason,
      diagnostic: outcome.diagnostic,
      outputLength: outcome.outputLength,
    };
  } catch (error) {
    return {
      kind: "blocked",
      record: stageRecord(node, deps, "blocked", {
        stdout: String(error),
      }),
      reason: `语义验收子代理抛错: ${String(error)}`,
    };
  }
  const output = { stdout: text };
  if (text.includes(FAIL_WORD)) {
    return {
      kind: "retry",
      record: stageRecord(node, deps, "failed", output),
      reason: `语义验收不通过: ${summarize(text)}`,
    };
  }
  if (text.includes(PASS_WORD)) {
    return {
      kind: "passed",
      record: stageRecord(node, deps, "passed", output),
    };
  }
  // 正文读不出时把宿主的终止原因与失败说明一并写进记录与原因，避免只有一句空回执
  const metaParts: string[] = [];
  if (outcomeMeta.stopReason !== undefined) {
    metaParts.push(`stopReason=${outcomeMeta.stopReason}`);
  }
  if (outcomeMeta.outputLength !== undefined) {
    metaParts.push(`output=${outcomeMeta.outputLength} 块`);
  }
  if (outcomeMeta.diagnostic !== undefined) {
    metaParts.push(`diagnostic=${summarize(outcomeMeta.diagnostic)}`);
  }
  const metaText = metaParts.length === 0 ? "" : `（${metaParts.join("，")}）`;
  return {
    kind: "blocked",
    record: stageRecord(node, deps, "blocked", {
      ...output,
      stderr: outcomeMeta.diagnostic ?? "",
    }),
    reason: `语义验收结论解析不出（回执里既无「${PASS_WORD}」也无「${FAIL_WORD}」）: ${summarize(text)}${metaText}`,
  };
}

/** 机械验收: 跑节点的验收命令, 退出码 0 即通过。 */
async function acceptMechanical(
  node: FlowNode,
  deps: AcceptDeps,
): Promise<AcceptOutcome> {
  const command = node.acceptCommand?.trim() ?? "";
  if (command.length === 0) {
    return {
      kind: "retry",
      record: stageRecord(node, deps, "failed", {}),
      reason: `节点 ${node.id} 声明为机械验收却没有验收命令`,
    };
  }
  const run = deps.run;
  if (run === undefined) {
    return {
      kind: "blocked",
      record: stageRecord(node, deps, "blocked", { command }),
      reason: `cRun 不可用，节点 ${node.id} 的机械验收跑不了`,
    };
  }
  try {
    const result = await run.exec({
      script: command,
      language: "bash",
      approval: "never",
      timeoutMs: deps.config.commandTimeoutMs,
    });
    const output = {
      command,
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
    };
    if (result.code === 0) {
      return {
        kind: "passed",
        record: stageRecord(node, deps, "passed", output),
      };
    }
    return {
      kind: "retry",
      record: stageRecord(node, deps, "failed", output),
      reason: `验收命令退出码 ${result.code}${result.timedOut === true ? "（超时）" : ""}: ${summarize(result.stderr) || summarize(result.stdout)}`,
    };
  } catch (error) {
    return {
      kind: "retry",
      record: stageRecord(node, deps, "failed", { command }),
      reason: `验收命令执行抛错: ${String(error)}`,
    };
  }
}

/** 判一次验收（出口四选一, 各带一条阶段记录）。 */
export async function acceptNode(
  node: FlowNode,
  deps: AcceptDeps,
): Promise<AcceptOutcome> {
  if (node.acceptKind === "semantic") return acceptSemantic(node, deps);
  if (node.acceptKind === "skipped") {
    return {
      kind: "skipped",
      record: stageRecord(node, deps, "skipped", {}),
    };
  }
  return acceptMechanical(node, deps);
}
