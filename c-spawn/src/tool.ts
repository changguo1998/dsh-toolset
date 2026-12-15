/**
 * c-spawn 的模型面工具 `coagent`（拉起 / 查记录 / 收尾）。
 *
 * 职责: 声明 `coagent` 的三 action 面（spawn / list / kill）与参数结构, 经
 * `ctx.get("cTool")` 的 `register` 登记; 执行体只转调服务面与登记表, 失败回结构化回执
 * （不抛给模型）。
 * 边界: 只声明服务名与结构类型, 不 `import` c-tool（不产生构建边）; 终端操作不开放给模型;
 * 口径见 `PLAN.md` 第 2 节第 7 条与 `IMPLEMENTATION.md` 5.7 落地要点 3。
 */

import type { SpawnRecord } from "./registry.ts";
import type { KillTarget, SpawnOptions, SpawnReceipt } from "./index.ts";

/** 工具名（`IMPLEMENTATION.md` 5.7 模型面）。 */
export const COAGENT = "coagent";

/** 三个动作。 */
export const COAGENT_ACTIONS = ["spawn", "list", "kill"] as const;

/** 动作类型。 */
export type CoagentAction = (typeof COAGENT_ACTIONS)[number];

/** 工具执行所需的三个能力（服务面即满足; 用例可传桩）。 */
export interface CoagentDeps {
  spawn(options?: SpawnOptions): Promise<SpawnReceipt>;
  kill(target?: KillTarget): Promise<void>;
  records(): readonly SpawnRecord[];
}

/** 工具声明结构（与 c-tool 的 `ToolRegistration` 兼容的自持类型）。 */
export interface CoagentTool {
  name: string;
  description: string;
  parameters: unknown;
  execute(input: unknown): Promise<unknown>;
  shortDescription: string;
  initial: boolean;
}

/** 工具登记面（`ctx.get("cTool")` 的 duck type）。 */
export interface ToolRegistrar {
  register(tool: CoagentTool): unknown;
}

/** `coagent` 的参数结构（JSON Schema, 只声明本工具用到的字段）。 */
export const COAGENT_PARAMETERS: unknown = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [...COAGENT_ACTIONS],
      description: "spawn 拉起常驻会话 / list 查本会话记录 / kill 退出会话",
    },
    prompt: {
      type: "string",
      description: "spawn: 拉起后随附的首条指令（不进 argv, 经终端输入投递）",
    },
    cwd: {
      type: "string",
      description: "spawn: 工作目录（绝对路径）; 缺省为宿主进程当前目录",
    },
    model: { type: "string", description: "spawn: 指定模型" },
    permission: { type: "string", description: "spawn: 指定权限档" },
    sessionId: { type: "string", description: "kill: 目标会话 id" },
    alias: { type: "string", description: "kill: 目标别名" },
    tabId: { type: "string", description: "kill: 目标 tab id" },
  },
  required: ["action"],
  additionalProperties: false,
};

/** 工具说明（收进 catalog, 写清两种失败结局）。 */
export const COAGENT_DESCRIPTION =
  "拉起 / 查记录 / 退出常驻独立进程会话（herdr tab 内跑启动命令）。" +
  "spawn 立即回执 tab id 与可选进程 id, 就绪由子会话经 cSync 上报; " +
  "通道失败直接报错, 已开 tab 但未上报就绪的记录在 list 里显示 unclaimed（不报错）。" +
  "kill 收会话 id / 别名 / tab id 至少一个。终端操作不开放。";

/** 工具首屏短说明。 */
export const COAGENT_SHORT_DESCRIPTION = "拉起 / 查记录 / 退出常驻会话";

/** 回执形态: 成功带回执体, 失败回原因与下一步提示。 */
type ToolResult =
  | { ok: true; action: CoagentAction; text: string; [key: string]: unknown }
  | { ok: false; action?: string; error: string; next?: string };

/** 受保护读取 `ctx.get` 的服务面（缺面 / 抛错都回 `undefined`）。 */
export function readService<T>(ctx: unknown, name: string): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, name);
    return value === null || value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

/** 取参数对象（先拆 `arguments` / `params` / `input` 包装，非对象回空对象）。 */
function argsOf(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object") return {};
  const record = input as Record<string, unknown>;
  // cTool.register 派发给执行体的是 `{ arguments, callId, agent, … }` 执行上下文，
  // 模型参数在 `arguments` 里；只读裸对象会把整份参数读成空（真机 2026-12-10 复现）。
  for (const key of ["arguments", "params", "input"] as const) {
    const wrapped = record[key];
    if (wrapped !== null && typeof wrapped === "object")
      return wrapped as Record<string, unknown>;
  }
  return record;
}

/** 取一组可选字符串参数: 空串视为未给; 任一项类型不符即整组拒收。 */
function takeStrings(
  args: Record<string, unknown>,
  keys: readonly string[],
):
  | { ok: true; values: Readonly<Record<string, string | undefined>> }
  | { ok: false; key: string } {
  const values: Record<string, string | undefined> = {};
  for (const key of keys) {
    const value = args[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return { ok: false, key };
    const trimmed = value.trim();
    values[key] = trimmed === "" ? undefined : trimmed;
  }
  return { ok: true, values };
}

/** 单行化（说明字段压成一行）。 */
function oneLine(text: string | undefined): string {
  return text === undefined ? "-" : text.replace(/\s+/gu, " ").trim();
}

/** 列表文本: 每条记录的 tab / 状态 / 会话 / 别名 / pid / 原因。 */
export function renderRecords(records: readonly SpawnRecord[]): string {
  if (records.length === 0) return "本会话没有拉起记录";
  const lines = ["tab\tstate\tsession\talias\tpid\treason"];
  for (const record of records) {
    lines.push(
      [
        record.tabId,
        record.state,
        record.sessionId ?? "-",
        record.alias ?? "-",
        record.pid === undefined ? "-" : String(record.pid),
        oneLine(record.reason),
      ].join("\t"),
    );
  }
  return lines.join("\n");
}

/** 错误文案归一为 `c-spawn:` 起头。 */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith("c-spawn:") ? message : `c-spawn: ${message}`;
}

/** 执行 `spawn` 动作。 */
async function spawnAction(
  deps: CoagentDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const taken = takeStrings(args, ["prompt", "cwd", "model", "permission"]);
  if (!taken.ok) {
    return {
      ok: false,
      action: "spawn",
      error: `c-spawn: 参数非法: ${taken.key} 必须是字符串`,
    };
  }
  const prompt = taken.values["prompt"];
  const cwd = taken.values["cwd"];
  const model = taken.values["model"];
  const permission = taken.values["permission"];
  try {
    const receipt = await deps.spawn({
      ...(prompt === undefined ? {} : { prompt }),
      ...(cwd === undefined ? {} : { cwd }),
      ...(model === undefined ? {} : { model }),
      ...(permission === undefined ? {} : { permission }),
    });
    return {
      ok: true,
      action: "spawn",
      tabId: receipt.tabId,
      ...(receipt.pid === undefined ? {} : { pid: receipt.pid }),
      text:
        `已拉起 tab ${receipt.tabId}` +
        (receipt.pid === undefined ? "" : `（pid ${String(receipt.pid)}）`) +
        "; 就绪由子会话经 cSync 上报, 用 list 查看状态",
    };
  } catch (error) {
    return {
      ok: false,
      action: "spawn",
      error: errorText(error),
      next: "通道不可用或参数非法时不退化; 按错误文案修环境或参数后重试",
    };
  }
}

/** 执行 `kill` 动作。 */
async function killAction(
  deps: CoagentDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const taken = takeStrings(args, ["sessionId", "alias", "tabId"]);
  if (!taken.ok) {
    return {
      ok: false,
      action: "kill",
      error: `c-spawn: 参数非法: ${taken.key} 必须是字符串`,
    };
  }
  const sessionId = taken.values["sessionId"];
  const alias = taken.values["alias"];
  const tabId = taken.values["tabId"];
  if (sessionId === undefined && alias === undefined && tabId === undefined) {
    return {
      ok: false,
      action: "kill",
      error: "c-spawn: kill 需要会话 id / 别名 / tab id 至少一个",
      next: "先用 list 取 tabId / sessionId / alias 再 kill",
    };
  }
  try {
    await deps.kill({
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(alias === undefined ? {} : { alias }),
      ...(tabId === undefined ? {} : { tabId }),
    });
    return { ok: true, action: "kill", text: "已退出并清理登记" };
  } catch (error) {
    return { ok: false, action: "kill", error: errorText(error) };
  }
}

/** 执行 `list` 动作（只读本地登记, 通道不可用时照常可用）。 */
function listAction(deps: CoagentDeps): ToolResult {
  const records = deps.records();
  return {
    ok: true,
    action: "list",
    records: records.map((record) => ({ ...record })),
    text: renderRecords(records),
  };
}

/** 建 `coagent` 工具声明: 三 action 分派, 未知动作回可用动作清单。 */
export function buildCoagentTool(deps: CoagentDeps): CoagentTool {
  return {
    name: COAGENT,
    description: COAGENT_DESCRIPTION,
    parameters: COAGENT_PARAMETERS,
    shortDescription: COAGENT_SHORT_DESCRIPTION,
    initial: false,
    async execute(input: unknown): Promise<unknown> {
      const args = argsOf(input);
      const action = args["action"];
      if (
        typeof action !== "string" ||
        !(COAGENT_ACTIONS as readonly string[]).includes(action)
      ) {
        return {
          ok: false,
          error: `c-spawn: 未知动作 ${JSON.stringify(action)}: 只支持 ${COAGENT_ACTIONS.join(" / ")}`,
          next: "action 取 spawn（拉起）/ list（查记录）/ kill（退出）",
        } satisfies ToolResult;
      }
      switch (action as CoagentAction) {
        case "spawn":
          return spawnAction(deps, args);
        case "kill":
          return killAction(deps, args);
        case "list":
          return listAction(deps);
      }
      // 理论上不可达（action 已收窄到三个字面量）; 留一条兜底以免新增动作时静默落空。
      return {
        ok: false,
        error: `c-spawn: 动作 ${action} 未接线`,
      } satisfies ToolResult;
    },
  };
}

/** 登记结果: 拿到撤销句柄或未登记原因。 */
export type RegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/**
 * 向 `cTool` 登记 `coagent`。
 *
 * 返回 `missing` 时调用方可等工具面就绪后重试; `failed` 表示登记调用本身抛错（已告警）。
 */
export function registerCoagent(
  ctx: unknown,
  deps: CoagentDeps,
  warn: (message: string) => void,
): RegisterOutcome {
  const registrar = readService<ToolRegistrar>(ctx, "cTool");
  if (registrar === undefined || typeof registrar.register !== "function") {
    warn("[c-spawn] warn: cTool 未就绪, coagent 暂未登记");
    return { registered: false, reason: "missing" };
  }
  try {
    const returned = registrar.register(buildCoagentTool(deps));
    return { registered: true, dispose: toDisposer(returned) };
  } catch (error) {
    warn(`[c-spawn] warn: coagent 登记失败: ${String(error)}`);
    return { registered: false, reason: "failed" };
  }
}

/** 登记回执归一为注销函数（函数 / `{ dispose }` / 无回执三态）。 */
function toDisposer(returned: unknown): () => void {
  if (typeof returned === "function") return returned as () => void;
  if (returned !== null && typeof returned === "object") {
    const dispose = (returned as Record<string, unknown>)["dispose"];
    if (typeof dispose === "function") {
      return () => {
        (dispose as () => void).call(returned);
      };
    }
  }
  return () => undefined;
}
