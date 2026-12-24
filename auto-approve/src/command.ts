/**
 * auto-approve 的 slash 命令 `autoapprove`: 查看状态与放行记录、切换模式、清空会话指纹、
 * 管理人工放行学来的形态.
 *
 * 职责: 自持命令声明的结构类型(不 import c-command), 声明 `cCommand` 命令树并登记;
 *   `status` / `mode` / `on` / `off` / `log` / `clear-fingerprints` / `learn` 七个子命令,
 *   顶层无参等价 `status`; `learn` 下再分 `off` / `on` / `list` / `undo <hash>` / `clear`;
 *   命令只调服务面与注入的清理 / 学习回调, 不改判定核心.
 * 边界: 只改当前进程运行态(重启回落配置); `log` 行不含参数原文; `learn` 只动形态表与学习
 *   开关, 不影响运行时裁定与精确指纹.
 * 失败语义: 缺 `cCommand` 面或登记抛错只告警一次, 不打断装配; 注销幂等.
 */

import {
  readService,
  type AutoApproveMode,
  type AutoApproveService,
  type FormView,
} from "./types.ts";

/** 参数声明的消费侧结构类型（c-command `ParamSpec` 的形状子集）。 */
export interface ParamSpecLike {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required?: boolean;
  readonly enum?: readonly string[];
  readonly hint?: string;
  readonly flag?: boolean;
}

/** 回执的消费侧结构类型（c-command `CommandResult` 的形状子集）。 */
export type CommandResultLike =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 回调入参（c-command `RouteInput` 的形状子集）。 */
export interface RouteInputLike {
  readonly path: readonly string[];
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly rawInput: string;
  readonly attachments: readonly unknown[];
  readonly sessionId?: string | undefined;
}

/** 回调返回值（c-command `ExecuteResult` 的形状子集）。 */
export type ExecuteResultLike =
  | CommandResultLike
  | undefined
  | void
  | Promise<CommandResultLike | undefined | void>;

/** 命令声明的消费侧结构类型（c-command `CommandSpec` 的形状子集）。 */
export interface CommandSpecLike {
  readonly name: string;
  readonly description: string;
  readonly params?: readonly ParamSpecLike[];
  readonly subcommands?: readonly CommandSpecLike[];
  readonly execute?: (input: RouteInputLike) => ExecuteResultLike;
  readonly definitionId?: string;
}

/** `cCommand` 服务面的消费侧结构类型。 */
export interface CommandFaceLike {
  register(
    spec: CommandSpecLike,
    options?: { readonly ctx?: unknown },
  ): () => void;
}

/** 学习层的写操作句柄（只读查询仍走服务面）。 */
export interface LearnCommandHandles {
  isEnabled(): boolean;
  setEnabled(on: boolean): void;
  /** 撤一条形态（返回撤掉的条数）。 */
  undo(hash: string): number;
  /** 清空本会话形态（返回清掉的条数）。 */
  clear(): number;
}

/** 命令名（不含前导 `/`）。 */
export const COMMAND_NAME = "autoapprove";

/** 模式取值顺序（与 `AutoApproveMode` 同集; `mode` 枚举与用法文案共用）。 */
const MODES: readonly AutoApproveMode[] = ["rules", "rules+llm", "all", "off"];

/** `log` 缺省条数。 */
const DEFAULT_LOG_LINES = 10;

/** 关闭回执（`mode off` 与 `off` 共用）。 */
const OFF_RECEIPT = "auto-approve: 已关闭（未命中的请求回到审批面板）";

/** 开启回执（`on` 专用）。 */
const ON_RECEIPT = "auto-approve: 已开启（模式 rules）";

/** 非法 `mode` 取值的用法回执。 */
const MODE_USAGE = `用法: /${COMMAND_NAME} mode <${MODES.join("|")}>`;

/** 错误文案: 优先 `Error.message`, 否则 `String`. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 取 `mode` 参数并做枚举校验（路由层已校验, 这里防御直调）。 */
function modeValueOf(raw: unknown): AutoApproveMode | undefined {
  if (typeof raw !== "string") return undefined;
  if (!(MODES as readonly string[]).includes(raw)) return undefined;
  return raw as AutoApproveMode;
}

/** 取 `log` 条数: 有限正数向下取整, 否则回落缺省。 */
function logLinesOf(raw: unknown, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return fallback;
  }
  const lines = Math.floor(raw);
  return lines > 0 ? lines : fallback;
}

/** 切换模式后的回执文案。 */
function modeReceipt(mode: AutoApproveMode): string {
  return mode === "off" ? OFF_RECEIPT : `auto-approve: 模式已切到 ${mode}`;
}

/** 状态回执（顶层无参与 `status` 共用）。 */
function statusReceipt(service: AutoApproveService): CommandResultLike {
  return { kind: "success", text: renderStatus(service) };
}

/** 渲染状态文本（`/autoapprove status`）。 */
export function renderStatus(service: AutoApproveService): string {
  const status = service.status();
  const audit = status.audit;
  const lines = [
    `auto-approve: ${status.enabled ? "已启用" : "已关闭"}`,
    `模式: ${status.mode}（配置默认 ${status.configuredMode}）`,
    `LLM 审查: ${status.llmEnabled ? `开启（路由 ${status.llmRoute}）` : "关闭"}`,
    `名单: 只读类 ${status.readonlyTools} · 白名单 ${status.allowRules} · 拒绝名单 ${status.denyRules} · 升级白名单 ${status.upgradeRules}`,
    `本会话指纹: ${status.fingerprints}`,
    `学习（人工放行）: ${status.learnEnabled ? `开启 · 形态 ${status.forms}` : "关闭"}`,
    `审计（会话）: ${audit.sessionWritable ? (audit.sessionFilePath ?? "可用") : `不可用（${audit.degradedReason ?? "原因未知"}）`} · ${audit.sessionLines} 行${audit.truncated ? " · 已截断" : ""}`,
    `审计（项目）: ${audit.projectWritable ? "可用" : `跳过（已跳过 ${audit.projectSkipped} 行）`}`,
  ];
  return lines.join("\n");
}

/** 渲染最近 n 条自动裁定（**不含参数原文**）: 时间、放行 / 拒绝、工具名、来源、规则、风险。 */
export function renderLog(service: AutoApproveService, n: number): string {
  const rows = service.recent(n);
  if (rows.length === 0) return "auto-approve: 本进程还没有自动裁定记录";
  const lines = rows.map(
    (row) =>
      `${row.t} ${row.outcome === "allowed-once" ? "放行" : "拒绝"} ${row.toolName} ` +
      `来源=${row.source}${row.ruleId === undefined ? "" : ` 规则=${row.ruleId}`}` +
      `${row.risk === undefined ? "" : ` 风险=${row.risk}`}`,
  );
  return [`最近 ${rows.length} 条自动裁定:`, ...lines].join("\n");
}

/** 渲染形态列表（`learn list`；只列本会话，取不到会话时列全部）。 */
export function renderForms(
  rows: readonly FormView[],
  sessionId: string | undefined,
): string {
  const scope =
    sessionId === undefined ? "全部会话" : `本会话 ${sessionId.slice(0, 8)}`;
  if (rows.length === 0) return `auto-approve: ${scope}没有学来的形态`;
  const lines = rows.map(
    (row) =>
      `${row.formHash.slice(0, 8)} ${row.form} · ${row.toolName}` +
      ` · 来源=${row.source}` +
      `${row.target === undefined ? "" : ` · 升级 ${row.target}`}`,
  );
  return [`${scope}学来的形态（${rows.length} 条）:`, ...lines].join("\n");
}

/** `buildAutoApproveCommand` 的注入依赖。 */
export interface AutoApproveCommandOptions {
  /** 清空本会话指纹并返回清掉的条数。 */
  readonly clearFingerprints: () => number;
  /** `log` 缺省条数; 缺省 10。 */
  readonly defaultLogLines?: number | undefined;
  /** 学习层写操作（缺省 = 学习层不可用）。 */
  readonly learn?: LearnCommandHandles | undefined;
  /** 当前会话 id（`learn list/undo/clear` 的范围；取不到时作用于全部会话）。 */
  readonly sessionId?: (() => string | undefined) | undefined;
}

/** `learn` 子命令树（`/autoapprove learn off|on|list|undo <hash>|clear`）。 */
function buildLearnCommand(
  service: AutoApproveService,
  options: AutoApproveCommandOptions,
): CommandSpecLike {
  const learn = options.learn;
  const sessionId = (): string | undefined => options.sessionId?.();
  const unavailable = (): CommandResultLike => ({
    kind: "error",
    text: "学习层不可用",
  });
  const list = (): CommandResultLike => {
    const current = sessionId();
    return {
      kind: "success",
      text: renderForms(service.forms(current), current),
    };
  };
  return {
    name: "learn",
    description:
      "管理人工放行学来的形态（学习层开关 off / on；list / undo <hash> / clear）",
    execute: () => list(),
    subcommands: [
      {
        name: "off",
        description: "关闭学习（人工放行不再入表；已有形态仍生效）",
        execute: () => {
          if (learn === undefined) {
            return {
              kind: "error",
              text: "学习层不可用（配置 learnFromManual: false）",
            };
          }
          learn.setEnabled(false);
          return {
            kind: "success",
            text: "auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）",
          };
        },
      },
      {
        name: "on",
        description: "开启学习（人工放行照常入表）",
        execute: () => {
          if (learn === undefined) {
            return {
              kind: "error",
              text: "学习层不可用（配置 learnFromManual: false）",
            };
          }
          learn.setEnabled(true);
          return {
            kind: "success",
            text: "auto-approve: 学习已开启（人工放行照常入表）",
          };
        },
      },
      {
        name: "list",
        description: "列出学来的形态（只列本会话；取不到会话时列全部）",
        execute: () => list(),
      },
      {
        name: "undo",
        description:
          "撤销一条学来的形态（支持完整 id 与 8 位前缀；只在本会话内找）",
        params: [
          {
            name: "hash",
            type: "string",
            required: true,
            hint: "形态 id（见 learn list；支持 8 位前缀）",
          },
        ],
        execute: (input) => {
          const raw = input.params["hash"];
          const hash = typeof raw === "string" ? raw : "";
          if (hash.length === 0) {
            return {
              kind: "error",
              text: `用法: /${COMMAND_NAME} learn undo <形态 id>（见 learn list）`,
            };
          }
          if (learn === undefined) return unavailable();
          const removed = learn.undo(hash);
          return {
            kind: "success",
            text:
              removed === 0
                ? `auto-approve: 没有匹配 ${hash} 的形态（支持完整 id 与 8 位前缀）`
                : `auto-approve: 已撤销 ${removed} 条形态`,
          };
        },
      },
      {
        name: "clear",
        description: "清空学来的形态（只清本会话；取不到会话时清全部）",
        execute: () => {
          if (learn === undefined) return unavailable();
          const current = sessionId();
          const cleared = learn.clear();
          return {
            kind: "success",
            text:
              `auto-approve: 已清空 ${cleared} 条学来的形态` +
              `（${current === undefined ? "全部会话" : "本会话"}；不影响运行时裁定与精确指纹）`,
          };
        },
      },
    ],
  };
}

/** 造 `autoapprove` 命令声明（七个子命令与顶层无参入口）。 */
export function buildAutoApproveCommand(
  service: AutoApproveService,
  options: AutoApproveCommandOptions,
): CommandSpecLike {
  const defaultLogLines = options.defaultLogLines ?? DEFAULT_LOG_LINES;
  return {
    name: COMMAND_NAME,
    definitionId: `auto-approve:${COMMAND_NAME}`,
    description:
      "自动审批插件：查看状态与放行记录、切换模式、清空会话指纹、管理人工放行学来的形态（学习层）",
    execute: () => statusReceipt(service),
    subcommands: [
      {
        name: "status",
        description:
          "查看当前模式、LLM 审查路由、名单计数、本会话指纹与审计健康度",
        execute: () => statusReceipt(service),
      },
      {
        name: "mode",
        description:
          "切换运行态模式（rules / rules+llm / all / off；只影响当前进程）",
        params: [
          {
            name: "mode",
            type: "string",
            required: true,
            enum: MODES,
            hint: "目标模式（rules / rules+llm / all / off）",
          },
        ],
        execute: (input) => {
          const mode = modeValueOf(input.params["mode"]);
          if (mode === undefined) return { kind: "error", text: MODE_USAGE };
          service.setMode(mode);
          return { kind: "success", text: modeReceipt(mode) };
        },
      },
      {
        name: "on",
        description: "开启自动裁定（等价 mode rules；只影响当前进程）",
        execute: () => {
          service.setMode("rules");
          return { kind: "success", text: ON_RECEIPT };
        },
      },
      {
        name: "off",
        description: "关闭自动裁定（等价 mode off；未命中的请求回到审批面板）",
        execute: () => {
          service.setMode("off");
          return { kind: "success", text: OFF_RECEIPT };
        },
      },
      {
        name: "log",
        description: "查看最近自动裁定记录（不含参数原文）",
        params: [
          {
            name: "n",
            type: "number",
            required: false,
            hint: "条数，缺省 10",
          },
        ],
        execute: (input) => {
          const n = logLinesOf(input.params["n"], defaultLogLines);
          return { kind: "success", text: renderLog(service, n) };
        },
      },
      {
        name: "clear-fingerprints",
        description: "清空本会话已批准的指纹",
        execute: () => {
          const cleared = options.clearFingerprints();
          return {
            kind: "success",
            text: `auto-approve: 已清空 ${cleared} 条会话指纹`,
          };
        },
      },
      buildLearnCommand(service, options),
    ],
  };
}

/** `registerAutoApproveCommand` 的入参。 */
export interface RegisterAutoApproveCommandInput {
  /** 插件 ctx（经 `ctx.get("cCommand")` 取命令面）。 */
  readonly ctx: unknown;
  /** 服务面实现。 */
  readonly service: AutoApproveService;
  /** 清空本会话指纹并返回清掉的条数。 */
  readonly clearFingerprints: () => number;
  /** 告警器（缺省静默）。 */
  readonly warn?: ((message: string) => void) | undefined;
  /** `log` 缺省条数; 缺省 10。 */
  readonly defaultLogLines?: number | undefined;
  /** 学习层写操作（缺省 = 学习层不可用）。 */
  readonly learn?: LearnCommandHandles | undefined;
  /** 当前会话 id（`learn list/undo/clear` 的范围；取不到时作用于全部会话）。 */
  readonly sessionId?: (() => string | undefined) | undefined;
}

/**
 * 登记 `/autoapprove` 命令; 返回幂等注销函数。
 *
 * 缺 `cCommand` 面或登记抛错时只告警一次, 不抛错、不打断装配。
 */
export function registerAutoApproveCommand(
  input: RegisterAutoApproveCommandInput,
): () => void {
  const face = readService<CommandFaceLike>(input.ctx, "cCommand");
  if (face === undefined || typeof face.register !== "function") {
    input.warn?.(
      "cCommand 服务面不可用，/autoapprove 命令未登记（服务面照常）",
    );
    return () => {};
  }
  const spec = buildAutoApproveCommand(input.service, {
    clearFingerprints: input.clearFingerprints,
    ...(input.defaultLogLines === undefined
      ? {}
      : { defaultLogLines: input.defaultLogLines }),
    ...(input.learn === undefined ? {} : { learn: input.learn }),
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
  });
  let stop: unknown;
  try {
    stop = face.register(spec, { ctx: input.ctx });
  } catch (error) {
    input.warn?.(
      `cCommand 登记 /autoapprove 命令失败，记未登记：${describeError(error)}`,
    );
    return () => {};
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (typeof stop !== "function") return;
    try {
      (stop as () => void)();
    } catch {
      /* 宿主已摘除或 fiber 失效: 不影响卸载收尾 */
    }
  };
}
