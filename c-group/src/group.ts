/**
 * 组状态的纯操作（无 IO）。
 *
 * 职责: 组的建 / 查 / 改 —— 建组、加成员、移除成员、建连接、追加指令记录、标记关闭与
 *   结算汇总; 全部只改内存结构, 不读依赖面、不看时钟（时刻由调用方传入）。
 * 边界: 不解析成员标识、不投递消息、不查在线状态; 组不存在 / 已关闭 / 重名一律抛
 *   `GroupError`, 由 `c-group/src/service.ts` 与 `c-group/src/tool.ts` 转成回执。
 * 口径: 关闭只标记并保留记录, `settle` 对已关闭组仍可用; 移除成员时一并摘掉它的连接
 *   （连接只对着成员才有意义）, 指令记录保留。
 */

import {
  GroupError,
  type ConnectionKind,
  type Group,
  type GroupConnection,
  type GroupMember,
  type GroupReply,
  type GroupView,
  type InstructionRecord,
  type MemberSettleView,
} from "./types.ts";

/** 成员引用（入口解析后的最小信息）。 */
export interface MemberRef {
  readonly sessionId: string;
  readonly alias?: string | undefined;
}

/** 建连接的入参（主方已按缺省规则定好）。 */
export interface ConnectSpec {
  readonly member: string;
  readonly kind: ConnectionKind;
  readonly other: string;
}

/** 组登记表: 一个进程一份, 卸载时清空。 */
export class GroupStore {
  readonly #groups = new Map<string, Group>();

  /** 已登记的组名（按字典序; 报错时给清单用）。 */
  names(): readonly string[] {
    return [...this.#groups.keys()].sort();
  }

  /** 取组; 未登记回 `undefined`。 */
  get(name: string): Group | undefined {
    return this.#groups.get(name);
  }

  /** 取组; 未登记抛 `missing`, 消息里给已登记组名清单。 */
  require(name: string): Group {
    const group = this.#groups.get(name);
    if (group !== undefined) return group;
    const known = this.names();
    throw new GroupError(
      "missing",
      `组「${name}」尚未登记; 已登记的组: ${known.length === 0 ? "无" : known.join(" / ")}`,
    );
  }

  /** 建组（可带初始成员）; 重名抛 `conflict`。 */
  create(name: string, members: readonly MemberRef[], now: number): Group {
    if (this.#groups.has(name)) {
      throw new GroupError(
        "conflict",
        `组「${name}」已存在, 换一个组名或先 close`,
      );
    }
    const group: Group = {
      name,
      createdAt: now,
      closed: false,
      members: new Map(),
      connections: [],
      records: [],
    };
    for (const ref of members) addMember(group, ref, now);
    this.#groups.set(name, group);
    return group;
  }

  /** 清空登记表（卸载时调用）。 */
  reset(): void {
    this.#groups.clear();
  }
}

/** 组未关闭断言; 已关闭抛 `closed`。 */
export function assertOpen(group: Group, action: string): void {
  if (group.closed) {
    throw new GroupError(
      "closed",
      `组「${group.name}」已关闭, 不能再执行 ${action}; settle 与查询仍可用`,
    );
  }
}

/** 加成员; 重复加入抛 `conflict`。 */
export function addMember(
  group: Group,
  ref: MemberRef,
  now: number,
): GroupMember {
  assertOpen(group, "add-member");
  if (group.members.has(ref.sessionId)) {
    throw new GroupError(
      "conflict",
      `成员 ${ref.sessionId} 已在组「${group.name}」中`,
    );
  }
  const member: GroupMember = {
    sessionId: ref.sessionId,
    joinedAt: now,
    ...(ref.alias === undefined ? {} : { alias: ref.alias }),
  };
  group.members.set(ref.sessionId, member);
  return member;
}

/** 移除成员（一并摘掉它的连接）; 不在组内抛 `missing`。 */
export function removeMember(group: Group, sessionId: string): GroupMember {
  assertOpen(group, "remove-member");
  const member = group.members.get(sessionId);
  if (member === undefined) {
    throw new GroupError(
      "missing",
      `成员 ${sessionId} 不在组「${group.name}」中`,
    );
  }
  group.members.delete(sessionId);
  const kept = group.connections.filter(
    (connection) =>
      connection.member !== sessionId && connection.other !== sessionId,
  );
  group.connections.length = 0;
  group.connections.push(...kept);
  return member;
}

/** 建连接; 成员不在组内、主方不在组内、重复连接都抛错。 */
export function connect(
  group: Group,
  spec: ConnectSpec,
  now: number,
): GroupConnection {
  assertOpen(group, "connect");
  if (!group.members.has(spec.member)) {
    throw new GroupError(
      "missing",
      `成员 ${spec.member} 不在组「${group.name}」中, 先 add-member`,
    );
  }
  if (!group.members.has(spec.other)) {
    throw new GroupError(
      "missing",
      `连接的${
        spec.kind === "master-slave" ? "主方" : "发起者"
      } ${spec.other} 不在组「${group.name}」中, 先 add-member`,
    );
  }
  if (spec.other === spec.member) {
    throw new GroupError("invalid", "连接的两端不能是同一个成员");
  }
  const duplicated = group.connections.some(
    (connection) =>
      connection.member === spec.member &&
      connection.kind === spec.kind &&
      (spec.kind === "peer" || connection.other === spec.other),
  );
  if (duplicated) {
    throw new GroupError(
      "conflict",
      `组「${group.name}」里 ${spec.member} 已有同类连接（${spec.kind}）`,
    );
  }
  const connection: GroupConnection = {
    kind: spec.kind,
    member: spec.member,
    other: spec.other,
    createdAt: now,
  };
  group.connections.push(connection);
  return connection;
}

/** 追加一条指令记录。 */
export function pushRecord(group: Group, record: InstructionRecord): void {
  group.records.push(record);
}

/** 追加命中的回报（按消息 id 去重）。 */
export function pushReplies(
  record: InstructionRecord,
  replies: readonly GroupReply[],
): void {
  for (const reply of replies) {
    if (record.replies.some((known) => known.messageId === reply.messageId)) {
      continue;
    }
    record.replies.push({ ...reply });
  }
}

/** 标记等待超时。 */
export function markTimedOut(record: InstructionRecord): void {
  record.timedOut = true;
}

/** 标记关闭; 重复关闭回 `false`（幂等, 不抛错）。 */
export function markClosed(group: Group, now: number): boolean {
  if (group.closed) return false;
  group.closed = true;
  group.closedAt = now;
  return true;
}

/** 结算一个成员: 指令条数、回报条数与最后一条回报（在线状态由调用方给出）。 */
export function summarizeMember(
  group: Group,
  sessionId: string,
  online: boolean | undefined,
): MemberSettleView {
  const member = group.members.get(sessionId);
  if (member === undefined) {
    throw new GroupError(
      "missing",
      `成员 ${sessionId} 不在组「${group.name}」中`,
    );
  }
  const records = group.records.filter((record) => record.member === sessionId);
  const allReplies = records.flatMap((record) => record.replies);
  const last = allReplies.at(-1);
  return {
    sessionId,
    joinedAt: member.joinedAt,
    ...(member.alias === undefined ? {} : { alias: member.alias }),
    ...(online === undefined ? {} : { online }),
    instructions: records.length,
    replies: allReplies.length,
    ...(last === undefined ? {} : { lastReply: { ...last } }),
  };
}

/** 组视图（供回执序列化; 成员与连接按登记先后）。 */
export function viewOf(group: Group): GroupView {
  return {
    name: group.name,
    closed: group.closed,
    createdAt: group.createdAt,
    ...(group.closedAt === undefined ? {} : { closedAt: group.closedAt }),
    memberCount: group.members.size,
    members: [...group.members.values()].map((member) => ({
      sessionId: member.sessionId,
      joinedAt: member.joinedAt,
      ...(member.alias === undefined ? {} : { alias: member.alias }),
    })),
    connections: group.connections.map((connection) => ({ ...connection })),
    recordCount: group.records.length,
  };
}
