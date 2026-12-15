/**
 * 模型面工具 `c_group`（群组编排, 单工具按 action 分派八个动作）。
 *
 * 职责: 声明 `c_group` 的名称 / 说明 / 参数结构, 逐动作校验参数（非法参数回明确回执, 不抛到
 *   宿主）, 经 `ctx.get("cTool")` 的 `register` 登记（`source: "c-group"`）并归一注销函数;
 *   执行体只转调服务面（`c-group/src/service.ts`）, 再把结果渲染成一行说明加结构化载荷。
 * 边界: 自持结构类型, 不 `import` c-tool（不产生构建边）; 不碰组状态与依赖面, 成员解析与等待
 *   都在服务面; 参数的组名 / 成员 / 正文按数据对待, 本包不解释其中的指令。
 * 口径: 八个动作按 `action` 分派（create / add-member / connect / instruct / broadcast /
 *   settle / remove-member / close）, 参数含义见 `docs/new-generation/IMPLEMENTATION.md`
 *   5.0.2 第 12 条; 回执一律写明组与连接状态「本进程内有效」, 超时不算错误。
 */

import { errorText } from "./service.ts";
import {
  GroupError,
  type BroadcastInput,
  type BroadcastResult,
  type CloseInput,
  type ConnectInput,
  type ConnectionView,
  type CreateInput,
  type GroupErrorCode,
  type GroupView,
  type InstructInput,
  type InstructResult,
  type MemberInput,
  type MemberView,
  type SettleInput,
  type SettleView,
} from "./types.ts";

/** 工具名（`IMPLEMENTATION.md` 5.0.2 第 12 条）。 */
export const GROUP_TOOL = "c_group";

/** 八个动作。 */
export const GROUP_ACTIONS = [
  "create",
  "add-member",
  "connect",
  "instruct",
  "broadcast",
  "settle",
  "remove-member",
  "close",
] as const;

/** 动作类型。 */
export type GroupAction = (typeof GROUP_ACTIONS)[number];

/** 加 / 移除成员的回执。 */
export interface MemberReceipt {
  readonly group: GroupView;
  readonly member: MemberView;
}

/** `connect` 的回执; `masterDefaulted` 表示主方取自工具上下文的发起者。 */
export interface ConnectReceipt {
  readonly group: GroupView;
  readonly connection: ConnectionView;
  readonly masterDefaulted: boolean;
}

/** `close` 的回执; `changed` 为 `false` 表示此前已关闭。 */
export interface CloseReceipt {
  readonly group: GroupView;
  readonly changed: boolean;
}

/** 工具执行所需的八动作（服务面即满足; 用例可传桩）。 */
export interface GroupToolDeps {
  readonly create: (input: CreateInput) => Promise<GroupView>;
  readonly addMember: (input: MemberInput) => Promise<MemberReceipt>;
  readonly removeMember: (input: MemberInput) => Promise<MemberReceipt>;
  readonly connect: (input: ConnectInput) => Promise<ConnectReceipt>;
  readonly instruct: (input: InstructInput) => Promise<InstructResult>;
  readonly broadcast: (input: BroadcastInput) => Promise<BroadcastResult>;
  readonly settle: (input: SettleInput) => Promise<SettleView>;
  readonly close: (input: CloseInput) => Promise<CloseReceipt>;
}

/** 工具执行上下文（c-tool 透传; 只取会话 id）。 */
export interface ToolExecutionContextLike {
  readonly sessionId?: string | undefined;
}

/** 工具声明结构（与 c-tool 的 `ToolRegistration` 兼容的自持类型）。 */
export interface GroupTool {
  name: string;
  description: string;
  parameters: unknown;
  shortDescription: string;
  initial: boolean;
  source: string;
  execute(input: unknown, context?: ToolExecutionContextLike): Promise<unknown>;
}

/** 工具登记面（`ctx.get("cTool")` 的 duck type）。 */
export interface ToolRegistrar {
  register(tool: GroupTool): unknown;
}

/** `c_group` 的参数结构（JSON Schema, 只声明本工具用到的字段）。 */
export const GROUP_PARAMETERS: unknown = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: [...GROUP_ACTIONS],
      description:
        "create 建组 / add-member 加成员 / connect 建连接 / instruct 发指令并等回报 / broadcast 广播 / settle 结算 / remove-member 移除成员 / close 关闭组",
    },
    group: {
      type: "string",
      description: "create: 新组名; 其余动作: 目标组名（须已登记）",
    },
    members: {
      type: "array",
      items: { type: "string" },
      description:
        "create: 初始成员（会话 id / 别名 / tab id）; settle: 结算范围（缺省全组）",
    },
    member: {
      type: "string",
      description:
        "add-member / remove-member / connect / instruct: 目标成员（会话 id / 别名 / tab id）",
    },
    mode: {
      type: "string",
      enum: ["master-slave", "peer"],
      description: "connect: 连接方式, 主从（master-slave）或平等（peer）",
    },
    master: {
      type: "string",
      description:
        "connect: 主从的主方; 缺省把发起连接者（工具上下文会话 id）视为主方",
    },
    instruction: {
      type: "string",
      description: "instruct: 指令内容; 发出后等待该成员回报",
    },
    waitMs: {
      type: "integer",
      description:
        "instruct: 等待回报的上限（毫秒, 正整数）; 缺省取配置 instructTimeoutMs（60000）",
    },
    content: { type: "string", description: "broadcast: 广播内容" },
    spawn: {
      type: "boolean",
      description:
        "add-member: 成员不在线时先经 cSpawn 拉起再入组（等它经 cSync 上报, 等不到回失败并写明 tab）",
    },
    model: {
      type: "string",
      description: "add-member 且 spawn: 拉起用的模型名",
    },
    permission: {
      type: "string",
      description: "add-member 且 spawn: 拉起用的权限档",
    },
    cwd: {
      type: "string",
      description: "add-member 且 spawn: 拉起用的工作目录（绝对路径）",
    },
    prompt: {
      type: "string",
      description: "add-member 且 spawn: 拉起后随附的首条指令",
    },
  },
  required: ["action"],
  additionalProperties: false,
};

/** 工具说明（写清八个动作、内存态、等待口径与缺面报错）。 */
export const GROUP_DESCRIPTION =
  "多智仆编组与回报结算, 按 action 分派八个动作: create 建组（可带初始成员）/ " +
  "add-member 加成员（须在线）/ connect 建主从或平等连接 / instruct 发一条指令并等待该成员回报 / " +
  "broadcast 向全组逐人投递（不等回报）/ settle 结算（每人的指令条数、回报条数与在线状态）/ " +
  "remove-member 移除成员 / close 关闭组。成员标识取会话 id、别名或 tab id, " +
  "本包统一归一成会话 id。组与连接状态只存进程内内存, 回执里写明「本进程内有效」; " +
  "关闭只标记并保留记录, settle 对已关闭组仍可用。instruct 的回报按 replyTo 或正文里的指令 id 匹配, " +
  "到等待上限仍未回报就记超时并返回（超时不算错误）。广播只投递一条消息, 不保证对方处理。";

/** 工具首屏短说明。 */
export const GROUP_SHORT_DESCRIPTION =
  "多智仆编组（建组 / 成员 / 连接 / 指令 / 广播 / 结算）";

/** 回执形态: 成功带回执体, 失败回原因、类别与下一步提示。 */
type ToolResult =
  | {
      ok: true;
      action: GroupAction;
      text: string;
      [key: string]: unknown;
    }
  | {
      ok: false;
      action?: string;
      error: string;
      code?: GroupErrorCode;
      next?: string;
    };

/** 失败类别对应的下一步提示。 */
const NEXT_HINTS: Record<GroupErrorCode, string> = {
  invalid: "成员标识取会话 id / 别名 / tab id; 组名与正文不能为空",
  missing: "先用 create 建组, 再 add-member 加成员; 用 settle 看当前成员",
  closed: "组已关闭, 只能 settle 查询; 需要继续协作请另建组",
  conflict: "组名已登记或成员重复; 换一个组名, 或先 remove-member",
  offline: "成员不在线; 等它登记后再 add-member, 或由宿主另起会话",
  unavailable: "确认 cSync / cChannel 已加载; 缺面时组操作与投递都不可用",
};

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

/** 取字符串参数: 非字符串即非法; 空串视为未给。 */
function stringArg(
  args: Record<string, unknown>,
  key: string,
): { ok: true; value: string | undefined } | { ok: false } {
  const value = args[key];
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  return { ok: true, value: trimmed === "" ? undefined : trimmed };
}

/** 取字符串数组参数: 非数组或含非字符串即非法; 空数组视为未给。 */
function stringListArg(
  args: Record<string, unknown>,
  key: string,
): { ok: true; value: string[] | undefined } | { ok: false } {
  const value = args[key];
  if (value === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(value)) return { ok: false };
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { ok: false };
    const trimmed = item.trim();
    if (trimmed === "") return { ok: false };
    items.push(trimmed);
  }
  return { ok: true, value: items.length === 0 ? undefined : items };
}

/** 取正整数参数: 非正整数即非法; 未给回 `undefined`。 */
function positiveIntArg(
  args: Record<string, unknown>,
  key: string,
): { ok: true; value: number | undefined } | { ok: false } {
  const value = args[key];
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "number" || !Number.isFinite(value))
    return { ok: false };
  const rounded = Math.round(value);
  if (!Number.isInteger(rounded) || rounded <= 0) return { ok: false };
  return { ok: true, value: rounded };
}

/** 成功回执。 */
function pass(
  action: GroupAction,
  text: string,
  payload: Record<string, unknown>,
): ToolResult {
  return { ok: true, action, text, ...payload };
}

/** 失败回执: `GroupError` 带类别与下一步提示, 其余错误归一为 `c-group:` 起头。 */
function fail(action: string, error: unknown): ToolResult {
  if (error instanceof GroupError) {
    return {
      ok: false,
      action,
      error: error.message,
      code: error.code,
      next: NEXT_HINTS[error.code],
    };
  }
  return { ok: false, action, error: errorText(error) };
}

/** 参数非法回执。 */
function badArg(action: GroupAction, message: string): ToolResult {
  return {
    ok: false,
    action,
    error: `c-group: 参数非法: ${message}`,
    code: "invalid",
    next: NEXT_HINTS.invalid,
  };
}

/** 成员展示: 会话 id 加可选别名。 */
function memberLabel(member: {
  readonly sessionId: string;
  readonly alias?: string | undefined;
}): string {
  return member.alias === undefined
    ? member.sessionId
    : `${member.sessionId}（别名 ${member.alias}）`;
}

/** 组样貌一行: 成员 / 连接 / 记录条数, 并写明内存态。 */
export function renderGroup(view: GroupView): string {
  const lines = [
    `组「${view.name}」${view.closed ? "（已关闭）" : ""}: 成员 ${String(view.memberCount)} 人, 连接 ${String(view.connections.length)} 条, 指令记录 ${String(view.recordCount)} 条（组与连接状态只在本进程内有效）`,
  ];
  if (view.members.length > 0) {
    lines.push(`成员: ${view.members.map(memberLabel).join(" / ")}`);
  }
  return lines.join("\n");
}

/** `instruct` 回执文本: 命中回报、超时未回报与卸载中止三种口径分开写。 */
export function renderInstruct(result: InstructResult): string {
  const head = `指令 ${result.instructionId} 已发给 ${result.member}（消息 id ${result.messageId}）`;
  if (result.aborted === true) {
    return `${head}, 但等待回报被卸载中止（组状态随卸载清空）`;
  }
  if (result.timedOut) {
    return `${head}, 到等待上限仍无回报（超时未回报, 不算错误; 可用 settle 复查）`;
  }
  const lines = [
    `${head}, 收到 ${String(result.replies.length)} 条回报（本进程内有效）:`,
  ];
  for (const reply of result.replies) {
    const summary = reply.text.replace(/\s+/gu, " ").trim().slice(0, 200);
    lines.push(`- ${reply.messageId}\t${reply.from}\t${summary}`);
  }
  return lines.join("\n");
}

/** `broadcast` 回执文本: 成功与失败成员分列。 */
export function renderBroadcast(result: BroadcastResult): string {
  const lines = [
    `广播已发给组「${result.group}」: 成功 ${String(result.sent.length)} 人 / 失败 ${String(result.failed.length)} 人（只投递不等待回报, 指令记录只在本进程内有效）`,
  ];
  for (const item of result.sent)
    lines.push(`- ✓ ${item.member}\t${item.messageId}`);
  for (const item of result.failed)
    lines.push(`- ✗ ${item.member}\t${item.error}`);
  return lines.join("\n");
}

/** `settle` 回执文本: 每人的在线状态、指令条数、回报条数与最后一条回报。 */
export function renderSettle(view: SettleView): string {
  const lines = [
    `组「${view.group}」${view.closed ? "（已关闭）" : ""} 结算: 成员 ${String(view.members.length)} 人（本进程内有效）`,
  ];
  for (const member of view.members) {
    const online =
      member.online === undefined ? "判不出" : member.online ? "在线" : "离线";
    const last =
      member.lastReply === undefined
        ? "无"
        : `${member.lastReply.messageId} ${member.lastReply.text.replace(/\s+/gu, " ").trim().slice(0, 120)}`;
    lines.push(
      `- ${memberLabel(member)}\t${online}\t指令 ${String(member.instructions)} 条\t回报 ${String(member.replies)} 条\t最后一条: ${last}`,
    );
  }
  return lines.join("\n");
}

/** `create` 动作。 */
async function createAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  const members = stringListArg(args, "members");
  if (!group.ok || !members.ok) {
    return badArg(
      "create",
      "group 与 members 的类型不对（members 为字符串数组）",
    );
  }
  if (group.value === undefined) {
    return badArg("create", "create 需要组名（group）");
  }
  try {
    const view = await deps.create({
      group: group.value,
      ...(members.value === undefined ? {} : { members: members.value }),
    });
    return pass("create", renderGroup(view), { group: view });
  } catch (error) {
    return fail("create", error);
  }
}

/** `add-member` 与 `remove-member` 共用参数校验。 */
function memberInputOf(
  action: GroupAction,
  args: Record<string, unknown>,
): MemberInput | ToolResult {
  const group = stringArg(args, "group");
  const member = stringArg(args, "member");
  if (!group.ok || !member.ok) {
    return badArg(action, "group 与 member 必须是字符串");
  }
  if (group.value === undefined || member.value === undefined) {
    return badArg(action, ` 需要 group 与 member`);
  }
  if (action !== "add-member") {
    return { group: group.value, member: member.value };
  }
  // add-member 可带拉起选项（其余动作不认这些字段）
  const opt = (key: string): string | undefined => {
    const parsed = stringArg(args, key);
    return parsed.ok ? parsed.value : undefined;
  };
  const model = opt("model");
  const permission = opt("permission");
  const cwd = opt("cwd");
  const prompt = opt("prompt");
  return {
    group: group.value,
    member: member.value,
    ...(args["spawn"] === true ? { spawn: true } : {}),
    ...(model === undefined ? {} : { model }),
    ...(permission === undefined ? {} : { permission }),
    ...(cwd === undefined ? {} : { cwd }),
    ...(prompt === undefined ? {} : { prompt }),
  };
}

/** `add-member` 动作。 */
async function addMemberAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const input = memberInputOf("add-member", args);
  if ("ok" in input) return input;
  try {
    const receipt = await deps.addMember(input);
    return pass(
      "add-member",
      `已把 ${memberLabel(receipt.member)} 加入组「${receipt.group.name}」（本进程内有效）, 当前 ${String(receipt.group.memberCount)} 人`,
      { group: receipt.group, member: receipt.member },
    );
  } catch (error) {
    return fail("add-member", error);
  }
}

/** `remove-member` 动作。 */
async function removeMemberAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const input = memberInputOf("remove-member", args);
  if ("ok" in input) return input;
  try {
    const receipt = await deps.removeMember(input);
    return pass(
      "remove-member",
      `已把 ${memberLabel(receipt.member)} 移出组「${receipt.group.name}」（本进程内有效; 它的连接一并摘掉, 指令记录保留）, 当前 ${String(receipt.group.memberCount)} 人`,
      { group: receipt.group, member: receipt.member },
    );
  } catch (error) {
    return fail("remove-member", error);
  }
}

/** `connect` 动作: 主从与平等两种方式, 主方缺省取发起连接者。 */
async function connectAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
  context: ToolExecutionContextLike | undefined,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  const member = stringArg(args, "member");
  const mode = stringArg(args, "mode");
  const master = stringArg(args, "master");
  if (!group.ok || !member.ok || !mode.ok || !master.ok) {
    return badArg(
      "connect",
      "group / member / mode / master 必须是字符串（master 可省略）",
    );
  }
  if (group.value === undefined || member.value === undefined) {
    return badArg("connect", "connect 需要 group 与 member");
  }
  if (mode.value !== "master-slave" && mode.value !== "peer") {
    return badArg("connect", "mode 取 master-slave（主从）或 peer（平等）");
  }
  const initiator = context?.sessionId;
  try {
    const receipt = await deps.connect({
      group: group.value,
      member: member.value,
      mode: mode.value,
      ...(master.value === undefined ? {} : { master: master.value }),
      ...(initiator === undefined ? {} : { initiator }),
    });
    const { connection } = receipt;
    const tail =
      mode.value === "master-slave"
        ? `${connection.other} 为主方${receipt.masterDefaulted ? "（缺省取发起连接者）" : ""}`
        : `发起者 ${connection.other}`;
    return pass(
      "connect",
      `已在组「${receipt.group.name}」建${mode.value === "master-slave" ? "主从" : "平等"}连接: 成员 ${connection.member}, ${tail}（本进程内有效）`,
      { group: receipt.group, connection },
    );
  } catch (error) {
    return fail("connect", error);
  }
}

/** `instruct` 动作。 */
async function instructAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  const member = stringArg(args, "member");
  const instruction = stringArg(args, "instruction");
  const waitMs = positiveIntArg(args, "waitMs");
  if (!group.ok || !member.ok || !instruction.ok || !waitMs.ok) {
    return badArg(
      "instruct",
      "group / member / instruction 必须是字符串, waitMs 必须是正整数",
    );
  }
  if (
    group.value === undefined ||
    member.value === undefined ||
    instruction.value === undefined
  ) {
    return badArg("instruct", "instruct 需要 group、member 与 instruction");
  }
  try {
    const result = await deps.instruct({
      group: group.value,
      member: member.value,
      instruction: instruction.value,
      ...(waitMs.value === undefined ? {} : { waitMs: waitMs.value }),
    });
    return pass("instruct", renderInstruct(result), { result });
  } catch (error) {
    return fail("instruct", error);
  }
}

/** `broadcast` 动作。 */
async function broadcastAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  const content = stringArg(args, "content");
  if (!group.ok || !content.ok) {
    return badArg("broadcast", "group 与 content 必须是字符串");
  }
  if (group.value === undefined || content.value === undefined) {
    return badArg("broadcast", "broadcast 需要 group 与 content");
  }
  try {
    const result = await deps.broadcast({
      group: group.value,
      content: content.value,
    });
    return pass("broadcast", renderBroadcast(result), { result });
  } catch (error) {
    return fail("broadcast", error);
  }
}

/** `settle` 动作。 */
async function settleAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  const members = stringListArg(args, "members");
  if (!group.ok || !members.ok) {
    return badArg("settle", "group 为字符串, members 为字符串数组");
  }
  if (group.value === undefined) {
    return badArg("settle", "settle 需要 group");
  }
  try {
    const view = await deps.settle({
      group: group.value,
      ...(members.value === undefined ? {} : { members: members.value }),
    });
    return pass("settle", renderSettle(view), { result: view });
  } catch (error) {
    return fail("settle", error);
  }
}

/** `close` 动作。 */
async function closeAction(
  deps: GroupToolDeps,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const group = stringArg(args, "group");
  if (!group.ok) return badArg("close", "group 必须是字符串");
  if (group.value === undefined) return badArg("close", "close 需要 group");
  try {
    const receipt = await deps.close({ group: group.value });
    return pass(
      "close",
      receipt.changed
        ? `已关闭组「${receipt.group.name}」（只标记关闭, 指令记录保留; settle 仍可用; 本进程内有效）`
        : `组「${receipt.group.name}」此前已关闭（记录保留; settle 仍可用）`,
      { group: receipt.group, changed: receipt.changed },
    );
  } catch (error) {
    return fail("close", error);
  }
}

/** 建 `c_group` 工具声明: 八动作分派, 未知动作回可用动作清单。 */
export function buildGroupTool(deps: GroupToolDeps): GroupTool {
  return {
    name: GROUP_TOOL,
    description: GROUP_DESCRIPTION,
    shortDescription: GROUP_SHORT_DESCRIPTION,
    parameters: GROUP_PARAMETERS,
    initial: false,
    source: "c-group",
    async execute(
      input: unknown,
      context?: ToolExecutionContextLike,
    ): Promise<unknown> {
      const args = argsOf(input);
      const action = args["action"];
      if (
        typeof action !== "string" ||
        !(GROUP_ACTIONS as readonly string[]).includes(action)
      ) {
        return {
          ok: false,
          error: `c-group: 未知动作 ${JSON.stringify(action)}: 只支持 ${GROUP_ACTIONS.join(" / ")}`,
          next: "action 取 create / add-member / connect / instruct / broadcast / settle / remove-member / close",
        } satisfies ToolResult;
      }
      switch (action as GroupAction) {
        case "create":
          return createAction(deps, args);
        case "add-member":
          return addMemberAction(deps, args);
        case "connect":
          return connectAction(deps, args, context);
        case "instruct":
          return instructAction(deps, args);
        case "broadcast":
          return broadcastAction(deps, args);
        case "settle":
          return settleAction(deps, args);
        case "remove-member":
          return removeMemberAction(deps, args);
        case "close":
          return closeAction(deps, args);
      }
      return {
        ok: false,
        error: `c-group: 动作 ${String(action)} 未接线`,
      } satisfies ToolResult;
    },
  };
}

/** 登记结果: 拿到撤销句柄或未登记原因。 */
export type RegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/** 登记回执归一为注销函数（函数 / `{ dispose }` / 无回执三态）。 */
export function toDisposer(returned: unknown): () => void {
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

/** 读取 cTool 登记面（缺面 / 形状不符回 `undefined`）。 */
export function readToolRegistrar(ctx: unknown): ToolRegistrar | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  let face: unknown;
  try {
    face = (get as (key: string) => unknown).call(ctx, "cTool");
  } catch {
    return undefined;
  }
  if (face === null || typeof face !== "object") return undefined;
  if (typeof (face as ToolRegistrar).register !== "function") return undefined;
  return face as ToolRegistrar;
}

/**
 * 向 `cTool` 登记 `c_group`。
 *
 * 缺面回 `missing`（装配层已按同一键告警一次）, 登记调用本身抛错回 `failed`（已告警）。
 */
export function registerGroupTool(
  registrar: unknown,
  deps: GroupToolDeps,
  warn: (message: string) => void,
): RegisterOutcome {
  if (
    registrar === undefined ||
    registrar === null ||
    typeof (registrar as ToolRegistrar).register !== "function"
  ) {
    warn("[c-group] warn: cTool 未就绪, c_group 暂未登记");
    return { registered: false, reason: "missing" };
  }
  try {
    const returned = (registrar as ToolRegistrar).register(
      buildGroupTool(deps),
    );
    return { registered: true, dispose: toDisposer(returned) };
  } catch (error) {
    warn(`[c-group] warn: c_group 登记失败: ${String(error)}`);
    return { registered: false, reason: "failed" };
  }
}
