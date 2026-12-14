/**
 * c-group 公共类型面（组、成员、连接、指令记录、配置与动作回执）。
 *
 * 职责: 定义组状态（成员 / 连接 / 指令记录 / 结算视图）、动作入参与回执视图、依赖面的
 *   最小结构类型（cSync / cChannel / cSpawn）与统一错误 `GroupError`; 由 `index.ts` 转发
 *   导出, 消费方只 `import type`。
 * 边界: 不含实现与缺省值 —— 状态操作在 `c-group/src/group.ts`, 依赖调用与轮询在
 *   `c-group/src/service.ts`, 参数校验在 `c-group/src/tool.ts`; 不 `import` 依赖包源码。
 * 口径: 组与连接状态只存进程内内存, 回执写明「本进程内有效」; 组内成员一律存会话 id,
 *   别名与 tab id 只在入口解析（`docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 12 条、5.18）。
 */

/** 连接方式: 主从（`master-slave`）或平等（`peer`）。 */
export type ConnectionKind = "master-slave" | "peer";

/** 指令记录类别: 单发（`instruct`）与广播（`broadcast`）。 */
export type InstructionKind = "instruct" | "broadcast";

/** 组内成员; 组内一律存会话 id, 别名只作展示。 */
export interface GroupMember {
  /** 成员会话 id（组内标识, 入口处已归一）。 */
  readonly sessionId: string;
  /** 加入时解析到的别名; 没有别名时省略。 */
  readonly alias?: string | undefined;
  /** 加入时刻（Unix 毫秒）。 */
  readonly joinedAt: number;
}

/** 一条连接; `other` 是主从的主方或平等的发起者。 */
export interface GroupConnection {
  /** 连接方式。 */
  readonly kind: ConnectionKind;
  /** 被连接的成员会话 id。 */
  readonly member: string;
  /** 另一端: 主从的主方, 平等的发起者。 */
  readonly other: string;
  /** 建立时刻（Unix 毫秒）。 */
  readonly createdAt: number;
}

/** 一条回报（成员回给发起者的消息）。 */
export interface GroupReply {
  /** 回报消息 id。 */
  readonly messageId: string;
  /** 回报方会话 id。 */
  readonly from: string;
  /** 正文原文。 */
  readonly text: string;
  /** 到达时刻（Unix 毫秒）。 */
  readonly at: number;
}

/** 一条指令记录; 每次 `instruct` 与 `broadcast` 对每个成员各记一条。 */
export interface InstructionRecord {
  /** 指令 id（随正文尾行发出, 回报按它或消息 id 匹配）。 */
  readonly id: string;
  /** 记录类别。 */
  readonly kind: InstructionKind;
  /** 目标成员会话 id。 */
  readonly member: string;
  /** 指令正文（未加指令 id 尾行的原文）。 */
  readonly content: string;
  /** 发出时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 投递是否成功。 */
  readonly ok: boolean;
  /** 投递成功时的消息 id; 失败时省略。 */
  readonly messageId?: string | undefined;
  /** 是否等到等待上限仍未回报（`instruct` 才有）。 */
  timedOut?: boolean | undefined;
  /** 命中的回报（按消息 id 去重）。 */
  readonly replies: GroupReply[];
}

/** 组状态（只存进程内内存, 不落盘、不进 cMemory）。 */
export interface Group {
  /** 组名（登记表内唯一）。 */
  readonly name: string;
  /** 建组时刻（Unix 毫秒）。 */
  readonly createdAt: number;
  /** 是否已关闭; 关闭后记录保留, `settle` 仍可用。 */
  closed: boolean;
  /** 关闭时刻; 未关闭时省略。 */
  closedAt?: number | undefined;
  /** 成员（键为会话 id）。 */
  readonly members: Map<string, GroupMember>;
  /** 连接列表（按建立先后）。 */
  readonly connections: GroupConnection[];
  /** 指令记录（按发出先后）。 */
  readonly records: InstructionRecord[];
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 `config` 键）。 */
export interface CGroupConfig {
  /** `instruct` 的等待上限（毫秒, 正整数）; 缺省 60000。 */
  readonly instructTimeoutMs?: number | undefined;
}

/** 归一后的配置（全字段就位）。 */
export interface ResolvedCGroupConfig {
  readonly instructTimeoutMs: number;
}

/** `cSync.aliasList()` 条目（结构类型, 不 `import` c-sync）。 */
export interface SyncAliasLike {
  readonly alias: string;
  readonly sessionId: string;
  readonly online: boolean;
}

/** cSync 的最小结构面: 别名表、时钟与进程内定时器。 */
export interface SyncLike {
  aliasList(): Promise<readonly SyncAliasLike[]>;
  now?(): number;
  schedule?(delayMs: number, callback: () => void): () => void;
  interval?(intervalMs: number, callback: () => void): () => void;
}

/** cChannel 的消息视图（结构类型, 不 `import` c-channel）。 */
export interface ChannelMessageLike {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly text: string;
  readonly at: number;
  readonly replyTo?: string | undefined;
}

/** cChannel 的目标视图。 */
export interface ChannelTargetLike {
  readonly sessionId: string;
  readonly alias?: string | undefined;
  readonly online: boolean;
}

/** `cChannel.send` 的入参。 */
export interface ChannelSendInput {
  readonly target: string;
  readonly text: string;
  readonly replyTo?: string | undefined;
}

/** cChannel 的最小结构面: 投递、收件箱与寻址。 */
export interface ChannelLike {
  send(input: ChannelSendInput): Promise<string>;
  receive(): Promise<readonly ChannelMessageLike[]>;
  lookup(target: string): Promise<ChannelTargetLike | undefined>;
}

/** cSpawn 的最小结构面（批次 6 只探测可用性, 不代拉起）。 */
export interface SpawnLike {
  spawn(options?: unknown): Promise<unknown>;
}

/** 告警出口（缺省写 stderr; 宿主可转成 `ctx.logger`）。 */
export type WarnSink = (message: string) => void;

/** 成员解析结果。 */
export interface ResolvedMember {
  /** 归一后的会话 id。 */
  readonly sessionId: string;
  /** 解析到的别名; 没有时省略。 */
  readonly alias?: string | undefined;
  /** 解析时看到的在线状态（`lookup` 或别名表给出）。 */
  readonly online: boolean;
}

/** 成员视图（回执里可序列化的形态）。 */
export interface MemberView {
  readonly sessionId: string;
  readonly alias?: string | undefined;
  readonly joinedAt: number;
}

/** 连接视图。 */
export interface ConnectionView {
  readonly kind: ConnectionKind;
  readonly member: string;
  readonly other: string;
  readonly createdAt: number;
}

/** 组视图。 */
export interface GroupView {
  readonly name: string;
  readonly closed: boolean;
  readonly createdAt: number;
  readonly closedAt?: number | undefined;
  readonly memberCount: number;
  readonly members: readonly MemberView[];
  readonly connections: readonly ConnectionView[];
  readonly recordCount: number;
}

/** 结算视图: 每人的指令条数、回报条数与最后一条回报。 */
export interface MemberSettleView {
  readonly sessionId: string;
  readonly alias?: string | undefined;
  readonly joinedAt: number;
  /** 在线状态; `undefined` 表示判不出（`lookup` 失败或面缺失）。 */
  readonly online?: boolean | undefined;
  /** 名下指令条数（含投递失败的记录）。 */
  readonly instructions: number;
  /** 回报条数（按记录汇总）。 */
  readonly replies: number;
  /** 最后一条回报; 没有回报时省略。 */
  readonly lastReply?: GroupReply | undefined;
}

/** 组的结算结果。 */
export interface SettleView {
  readonly group: string;
  readonly closed: boolean;
  readonly members: readonly MemberSettleView[];
}

/** `instruct` 的回执。 */
export interface InstructResult {
  readonly group: string;
  readonly member: string;
  readonly instructionId: string;
  readonly messageId: string;
  /** 是否等到等待上限仍未回报（超时不算错误）。 */
  readonly timedOut: boolean;
  /** 等待是否被服务面卸载中止。 */
  readonly aborted?: boolean | undefined;
  readonly replies: readonly GroupReply[];
}

/** `broadcast` 的回执。 */
export interface BroadcastResult {
  readonly group: string;
  readonly sent: readonly {
    readonly member: string;
    readonly messageId: string;
  }[];
  readonly failed: readonly {
    readonly member: string;
    readonly error: string;
  }[];
}

/** `create` 的入参。 */
export interface CreateInput {
  readonly group: string;
  readonly members?: readonly string[] | undefined;
}

/** `add-member` 与 `remove-member` 的入参。 */
export interface MemberInput {
  readonly group: string;
  readonly member: string;
  /**
   * 仅 `add-member` 用：成员当前不在线时先经 `cSpawn` 拉起，再等它登记入组。
   * 拉起后等不到上报时回 `unclaimed` 类失败（tab 已开、可稍后再 add-member）。
   */
  readonly spawn?: boolean | undefined;
  /** 拉起选项（`spawn: true` 时生效）：模型名。 */
  readonly model?: string | undefined;
  /** 拉起选项：权限档。 */
  readonly permission?: string | undefined;
  /** 拉起选项：工作目录。 */
  readonly cwd?: string | undefined;
  /** 拉起选项：随附首条指令。 */
  readonly prompt?: string | undefined;
}

/** `connect` 的入参。 */
export interface ConnectInput {
  readonly group: string;
  readonly member: string;
  readonly mode: ConnectionKind;
  /** 主从的主方; 缺省取发起者（工具上下文里的会话 id）。 */
  readonly master?: string | undefined;
  /** 发起者会话 id（工具上下文给出时才带）。 */
  readonly initiator?: string | undefined;
}

/** `instruct` 的入参。 */
export interface InstructInput {
  readonly group: string;
  readonly member: string;
  readonly instruction: string;
  /** 等待上限（毫秒）; 缺省取配置 `instructTimeoutMs`。 */
  readonly waitMs?: number | undefined;
}

/** `broadcast` 的入参。 */
export interface BroadcastInput {
  readonly group: string;
  readonly content: string;
}

/** `settle` 的入参。 */
export interface SettleInput {
  readonly group: string;
  /** 结算范围; 缺省全组。 */
  readonly members?: readonly string[] | undefined;
}

/** `close` 的入参。 */
export interface CloseInput {
  readonly group: string;
}

/** 失败类别: 入参非法 / 组不存在 / 组已关闭 / 重名或重复登记 / 成员不在线 / 依赖面不可用。 */
export type GroupErrorCode =
  "invalid" | "missing" | "closed" | "conflict" | "offline" | "unavailable";

/** 统一错误: `code` 区分失败类别, 消息一律以 `c-group:` 起头。 */
export class GroupError extends Error {
  readonly code: GroupErrorCode;

  constructor(code: GroupErrorCode, message: string) {
    super(message.startsWith("c-group:") ? message : `c-group: ${message}`);
    this.name = "GroupError";
    this.code = code;
  }
}
