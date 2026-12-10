/**
 * 审批分支: `never` 不请求宿主审批, `ask` 经 `ctx.get("approval")` 请求且仅 `allowed-once`
 * 放行(第 5 条、第 7 节第 1 项)。
 *
 * 职责: 读取宿主审批面(结构面, 不 import 宿主实现), 组织请求理由(语言 + 脚本正文首行, 至多
 *   120 字符), 把裁定收敛成放行或 `c-run: 审批未通过(<裁定词>)` 的明示例外。
 * 边界: 不做围栏、不执行脚本; 审批面缺面与请求抛错一律 fail-closed(不执行、不建溢写目录)。
 */

import type { ApprovalMode } from "./config.ts";
import { asRecord, readService } from "./faces.ts";
import { languageLabel, type RunLanguage } from "./languages.ts";

/** 唯一放行的裁定词。 */
export const APPROVAL_ALLOWED_ONCE = "allowed-once";

/** 审批理由里脚本首行的字符上限。 */
const REASON_SCRIPT_CHARS = 120;

/** 宿主审批面的结构面。 */
export interface ApprovalFace {
  /**
   * 请求一次审批。
   *
   * 宿主实现读 `req.agent.session` 判会话与策略（`dsh-user-approval` 的 `request()`），
   * 故 `agent` 必填；缺了宿主侧会抛 `TypeError: Cannot read properties of undefined`。
   */
  request(request: {
    readonly agent: unknown;
    readonly toolName: string;
    readonly reason: string;
    readonly callId?: string;
  }): unknown;
}

/** 读取宿主审批面(缺面 / 形状不符回 `undefined`)。 */
export function readApprovalFace(ctx: unknown): ApprovalFace | undefined {
  const face = readService<ApprovalFace>(ctx, "approval");
  if (face === undefined) return undefined;
  if (asRecord(face) === undefined) return undefined;
  if (typeof face.request !== "function") return undefined;
  return face;
}

/** 组织审批理由: 语言与脚本正文首行。 */
export function approvalReason(language: RunLanguage, script: string): string {
  const firstLine = script.split("\n")[0]?.trim() ?? "";
  const clipped =
    firstLine.length > REASON_SCRIPT_CHARS
      ? `${firstLine.slice(0, REASON_SCRIPT_CHARS)}…`
      : firstLine;
  return `c-run 执行 ${languageLabel(language)} 脚本: ${clipped}`;
}

/**
 * 按调用方指定的审批方式过审批。
 *
 * `never`: 直接返回, 不读审批面; `ask`: 请求一次, 仅 `allowed-once` 放行, 其余裁定与缺面
 * 抛 `c-run: 审批未通过(<裁定词>)`。
 */
export async function ensureApproved(options: {
  readonly mode: ApprovalMode;
  readonly face: ApprovalFace | undefined;
  readonly language: RunLanguage;
  readonly script: string;
  /** 发起调用的宿主 agent（审批面判会话与策略必需）。 */
  readonly agent?: unknown;
  /** 本次工具调用 id（可选，透传给审批面）。 */
  readonly callId?: string;
}): Promise<void> {
  if (options.mode === "never") return;
  const face = options.face;
  if (face === undefined) {
    throw new Error("c-run: 审批未通过(unavailable): 宿主审批服务不可用");
  }
  if (options.agent === undefined) {
    // 缺 agent 时宿主会抛 TypeError；这里直接 fail-closed 并给可读原因
    throw new Error(
      "c-run: 审批未通过(unavailable): 工具执行上下文缺 agent（审批面按 agent.session 判策略）",
    );
  }
  let outcome: unknown;
  try {
    outcome = await face.request({
      agent: options.agent,
      toolName: "c_run",
      reason: approvalReason(options.language, options.script),
      ...(options.callId === undefined ? {} : { callId: options.callId }),
    });
  } catch (error) {
    throw new Error(`c-run: 审批未通过(unavailable): ${String(error)}`);
  }
  if (outcome === APPROVAL_ALLOWED_ONCE) return;
  const word =
    typeof outcome === "string" && outcome !== "" ? outcome : "unavailable";
  throw new Error(`c-run: 审批未通过(${word})`);
}
