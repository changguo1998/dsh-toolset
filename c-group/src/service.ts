/**
 * c-group 的依赖面调用与等待轮询。
 *
 * 职责: 把八个动作落成对组状态的调用与依赖面调用 —— 成员标识归一（别名经
 *   `cSync.aliasList`, tab id 与会话 id 经 `cChannel.lookup`）、`add-member` 的在线校验、
 *   `instruct` 的投递与回报轮询、`broadcast` 的逐成员投递、`settle` 的在线状态核对。
 *   另收受保护读取宿主面的小件（`ctx.get` 容错、告警去重、`ctx.effect` 挂载、错误文案）。
 * 边界: 不改组状态的内部约定（那些在 `c-group/src/group.ts`）; 不 import 依赖包源码,
 *   一律结构类型加 `ctx.get`; 轮询间隔是内部常量, 不进配置。
 * 口径: 等待上限缺省取配置 `instructTimeoutMs`（60000 毫秒）, 到达上限不算错误, 回执写明
 *   「超时未回报」; 回报按 `replyTo` 或正文里含指令 id 匹配, 命中即返回
 *   （`docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 12 条、5.18）。
 */

import {
  addMember,
  assertOpen,
  connect as connectInGroup,
  GroupStore,
  markClosed,
  markTimedOut,
  pushRecord,
  pushReplies,
  removeMember,
  summarizeMember,
  viewOf,
  type MemberRef,
} from "./group.ts";
import {
  GroupError,
  type BroadcastInput,
  type BroadcastResult,
  type ChannelLike,
  type ChannelMessageLike,
  type ChannelTargetLike,
  type CloseInput,
  type ConnectInput,
  type ConnectionView,
  type CreateInput,
  type Group,
  type GroupMember,
  type GroupReply,
  type GroupView,
  type InstructInput,
  type InstructResult,
  type InstructionRecord,
  type MemberInput,
  type MemberSettleView,
  type MemberView,
  type ResolvedCGroupConfig,
  type ResolvedMember,
  type SettleInput,
  type SettleView,
  type SpawnLike,
  type SyncLike,
  type WarnSink,
} from "./types.ts";

/** 错误文案前缀（本包全部明示例外以此起头）。 */
export const ERROR_PREFIX = "c-group:";

/** 受保护读取 `ctx.get` 的服务面（缺面 / 抛错都回 `undefined`）。 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, serviceName);
    return value === null || value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

/** 告警出口: 优先宿主 logger, 否则写 stderr。 */
export function pickWarn(ctx: unknown, scope = "c-group"): WarnSink {
  const ownPrefix = `[${scope}] `;
  const writeStderr = (message: string): void => {
    const line = message.startsWith(ownPrefix)
      ? message
      : `${ownPrefix}warn: ${message}`;
    process.stderr.write(`${line}\n`);
  };
  if (ctx !== null && typeof ctx === "object") {
    const loggerFactory = (ctx as Record<string, unknown>)["logger"];
    if (typeof loggerFactory === "function") {
      try {
        const logger = (loggerFactory as (name: string) => unknown).call(
          ctx,
          scope,
        );
        const info =
          logger !== null && typeof logger === "object"
            ? (logger as Record<string, unknown>)["info"]
            : undefined;
        if (typeof info === "function") {
          return (message: string) => {
            // 宿主 logger 的 scope 已输出 `[scope] `, 剥离消息文案里重复的前缀
            const hostMessage = message.startsWith(ownPrefix)
              ? message.slice(ownPrefix.length)
              : message;
            (info as (text: string) => void).call(logger, hostMessage);
          };
        }
      } catch {
        // Fall through to stderr.
      }
    }
  }
  return writeStderr;
}

/** 去重后的告警出口: 按键去重, `count` 供用例断言告警条数。 */
export interface WarnOnce {
  (key: string, message: string): void;
  count(): number;
}

/** 告警去重: 同一键只放行第一次（装配期缺面只告警一次）。 */
export function createWarnOnce(warn: WarnSink): WarnOnce {
  const seen = new Set<string>();
  const once = (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    warn(message);
  };
  return Object.assign(once, { count: () => seen.size });
}

/** 把撤销动作挂到 `ctx.effect`（无 effect / 抛错回 false）。 */
export function attachEffect(ctx: unknown, dispose: () => void): boolean {
  if (ctx === null || typeof ctx !== "object") return false;
  const effect = (ctx as Record<string, unknown>)["effect"];
  if (typeof effect !== "function") return false;
  try {
    // cordis 的 effect 会**立即执行**回调并用其返回值当注销函数：直接把 dispose 传进去
    // 等于当场注销（真机 2026-12-10 复现：工具登记后被立刻摘除），故必须包一层。
    (effect as (execute: () => () => void) => unknown).call(ctx, () => dispose);
    return true;
  } catch {
    return false;
  }
}

/** 错误文案归一为 `c-group:` 起头。 */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith(ERROR_PREFIX)
    ? message
    : `${ERROR_PREFIX} ${message}`;
}

/** 等待轮询的步长（毫秒）: 内部常量, 不进配置。 */
export const POLL_INTERVAL_MS = 200;

/** 服务面依赖（依赖面全部按需读取: 缺面时执行期回明示例外）。 */
export interface CGroupServiceDeps {
  /** 归一后的配置。 */
  readonly config: ResolvedCGroupConfig;
  /** 告警出口。 */
  readonly warn: WarnSink;
  /** 去重告警出口。 */
  readonly warnOnce: WarnOnce;
  /** 读 cSync（别名表与时钟）。 */
  readonly getSync: () => SyncLike | undefined;
  /** 读 cChannel（投递、收件箱与寻址）。 */
  readonly getChannel: () => ChannelLike | undefined;
  /** 读 cSpawn（批次 6 只探测可用性, 不代拉起）。 */
  readonly getSpawn: () => SpawnLike | undefined;
  /** 等待步（毫秒）; 缺省 `setTimeout`。用例传假实现以便立即推进等待。 */
  readonly sleep?: ((delayMs: number) => Promise<void>) | undefined;
  /** 时钟（毫秒）; 缺省取 cSync 的 `now`, 再退回 `Date.now`。 */
  readonly now?: (() => number) | undefined;
  /** 拉起后等上报的上限（毫秒; 缺省 30000）。 */
  readonly spawnWaitMs?: number | undefined;
  /** 拉起后等上报的轮询间隔（毫秒; 缺省 200）。 */
  readonly spawnIntervalMs?: number | undefined;
}

/** 组名归一: 去空白后为空即非法。 */
function groupNameOf(value: string): string {
  const name = value.trim();
  if (name === "") throw new GroupError("invalid", "组名不能为空");
  return name;
}

/** 正文归一: 去空白后为空即非法。 */
function contentOf(value: string, label: string): string {
  const text = value.trim();
  if (text === "") throw new GroupError("invalid", `${label}不能为空`);
  return text;
}

/** 成员视图（回执里可序列化的形态）。 */
function memberViewOf(member: GroupMember): MemberView {
  return {
    sessionId: member.sessionId,
    joinedAt: member.joinedAt,
    ...(member.alias === undefined ? {} : { alias: member.alias }),
  };
}

/** 投递正文: 原文加尾行, 尾行带指令 id 供回报匹配。 */
function instructionText(content: string, id: string): string {
  return `${content}\n\n[c-group 指令 id: ${id}（回报时在正文带上此 id, 或用 replyTo 回到本条消息）]`;
}

/** 一条消息是否是该指令记录的回报: 同一成员, 且 `replyTo` 或正文含指令 id。 */
function matchesRecord(
  record: InstructionRecord,
  message: ChannelMessageLike,
): boolean {
  if (message.from !== record.member) return false;
  if (
    message.replyTo !== undefined &&
    (message.replyTo === record.messageId || message.replyTo === record.id)
  ) {
    return true;
  }
  return message.text.includes(record.id);
}

/** 消息视图 → 回报视图。 */
function replyOf(message: ChannelMessageLike): GroupReply {
  return {
    messageId: message.id,
    from: message.from,
    text: message.text,
    at: message.at,
  };
}

/**
 * 组服务面: 八个动作都经它落到组状态与依赖面。
 *
 * 组与连接状态只存进程内内存（`GroupStore`）, 卸载即清空; 一次 `apply` 一个实例。
 */
export class CGroupService {
  readonly #deps: CGroupServiceDeps;
  readonly #store = new GroupStore();
  #disposed = false;
  #seq = 0;

  constructor(deps: CGroupServiceDeps) {
    this.#deps = deps;
  }

  /** 是否已卸载（卸载后等待轮询立即返回, 组状态已清空）。 */
  get disposed(): boolean {
    return this.#disposed;
  }

  /** 已登记的组名（按字典序）。 */
  names(): readonly string[] {
    return this.#store.names();
  }

  /** 取组（只读; 未登记回 `undefined`）。 */
  groupOf(name: string): Group | undefined {
    return this.#store.get(name);
  }

  /** cSpawn 是否就绪（批次 6 只探测, 不代拉起成员）。 */
  spawnAvailable(): boolean {
    return this.#deps.getSpawn() !== undefined;
  }

  /** 当前时刻（毫秒）: 入参时钟优先, 再取 cSync 的时钟, 最后 `Date.now`。 */
  now(): number {
    const read = this.#deps.now;
    if (read !== undefined) {
      try {
        const value = read();
        if (Number.isFinite(value)) return value;
      } catch {
        // 时钟坏了就退回系统时钟。
      }
    }
    const sync = this.#deps.getSync();
    const syncNow = sync?.now;
    if (syncNow !== undefined) {
      try {
        const value = syncNow();
        if (Number.isFinite(value)) return value;
      } catch {
        // 同上。
      }
    }
    return Date.now();
  }

  /** 卸载: 清空组登记表并让在等的轮询收尾（幂等）。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#store.reset();
  }

  /** `create`: 建组, 初始成员逐个解析并校验在线, 全部通过才登记。 */
  async create(input: CreateInput): Promise<GroupView> {
    const name = groupNameOf(input.group);
    const refs: MemberRef[] = [];
    for (const target of input.members ?? []) {
      const resolved = await this.resolve(target);
      if (refs.some((ref) => ref.sessionId === resolved.sessionId)) {
        throw new GroupError(
          "conflict",
          `初始成员 ${resolved.sessionId} 重复登记`,
        );
      }
      if (!resolved.online) {
        throw new GroupError(
          "offline",
          `成员 ${describe(resolved)} 不在线, 不能加入组「${name}」`,
        );
      }
      refs.push(toRef(resolved));
    }
    return viewOf(this.#store.create(name, refs, this.now()));
  }

  /** `add-member`: 解析成员并校验在线后加入组（`spawn: true` 时先拉起）。 */
  async addMember(
    input: MemberInput,
  ): Promise<{ group: GroupView; member: MemberView }> {
    const group = this.#store.require(groupNameOf(input.group));
    assertOpen(group, "add-member");
    // 解析不到（还没拉起、别名尚不存在）时，带 spawn 的调用不算错：转拉起路径
    let resolved: ResolvedMember | undefined;
    try {
      resolved = await this.resolve(input.member, group);
    } catch (error) {
      if (input.spawn !== true) throw error;
    }
    if (resolved !== undefined && group.members.has(resolved.sessionId)) {
      throw new GroupError(
        "conflict",
        `成员 ${describe(resolved)} 已在组「${group.name}」中`,
      );
    }
    if (resolved !== undefined && resolved.online) {
      const member = addMember(group, toRef(resolved), this.now());
      return { group: viewOf(group), member: memberViewOf(member) };
    }
    // 拉起即入组：成员不在线（或尚未存在）时经 cSpawn 拉起，等它经 cSync 上报后再入组
    if (input.spawn !== true) {
      const offline = resolved ?? { sessionId: input.member, online: false };
      throw new GroupError(
        "offline",
        `成员 ${describe(offline)} 不在线, 不能加入组「${group.name}」; 等它登记后再加, 或由 cSpawn 拉起（add-member 带 spawn: true）`,
      );
    }
    const spawned = await this.#spawnAndWait(input);
    const member = addMember(group, toRef(spawned), this.now());
    return { group: viewOf(group), member: memberViewOf(member) };
  }

  /**
   * 拉起一个常驻会话并等它上报（`add-member` 的 `spawn: true` 分支）。
   *
   * 先记下别名表基线，再调 `cSpawn.spawn`，然后按 `spawnIntervalMs` 轮询 `cSync.aliasList`，
   * 取基线之外新出现的会话 id；`spawnWaitMs` 内等不到即回 `unavailable`（写明 tab 已开）。
   * 任何一步缺面都回明确错误，不静默退化。
   */
  async #spawnAndWait(input: MemberInput): Promise<ResolvedMember> {
    const spawn = this.#deps.getSpawn();
    if (spawn === undefined || typeof spawn.spawn !== "function") {
      throw new GroupError(
        "unavailable",
        "cSpawn 服务面不可用, 无法拉起成员（改为先手动拉起再 add-member）",
      );
    }
    const sync = this.#deps.getSync();
    if (sync === undefined || typeof sync.aliasList !== "function") {
      throw new GroupError(
        "unavailable",
        "cSync 服务面不可用, 拉起后无法判定就绪（成员靠 cSync 别名表上报）",
      );
    }
    const baseline = new Set(
      aliasEntriesOf(await safeCall(() => sync.aliasList())).map(
        (entry) => entry.sessionId,
      ),
    );
    let tabId: string | undefined;
    try {
      const receipt = await spawn.spawn({
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.permission === undefined
          ? {}
          : { permission: input.permission }),
        ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
        ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
      });
      tabId = tabIdOf(receipt);
    } catch (error) {
      throw new GroupError(
        "unavailable",
        `拉起成员失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const deadline = this.now() + this.#spawnWaitMs();
    while (true) {
      const entries = aliasEntriesOf(await safeCall(() => sync.aliasList()));
      const fresh = entries.find((entry) => !baseline.has(entry.sessionId));
      if (fresh !== undefined) {
        return {
          sessionId: fresh.sessionId,
          ...(fresh.alias === undefined ? {} : { alias: fresh.alias }),
          online: true,
        };
      }
      if (this.now() >= deadline) {
        throw new GroupError(
          "unavailable",
          `已拉起${tabId === undefined ? "" : `（tab ${tabId}）`}但没等到它上报, 成员未入组; 稍后用 add-member 再加`,
        );
      }
      await this.#sleep(this.#spawnIntervalMs());
    }
  }

  /** 拉起等待上限（毫秒）。 */
  #spawnWaitMs(): number {
    return this.#deps.spawnWaitMs ?? 30000;
  }

  /** 拉起等待的轮询间隔（毫秒）。 */
  #spawnIntervalMs(): number {
    return this.#deps.spawnIntervalMs ?? 200;
  }

  /** `remove-member`: 解析成员后移除（一并摘掉它的连接, 记录保留）。 */
  async removeMember(
    input: MemberInput,
  ): Promise<{ group: GroupView; member: MemberView }> {
    const group = this.#store.require(groupNameOf(input.group));
    assertOpen(group, "remove-member");
    const resolved = await this.resolve(input.member, group);
    const member = removeMember(group, resolved.sessionId);
    return { group: viewOf(group), member: memberViewOf(member) };
  }

  /** `connect`: 建主从或平等连接; 主从缺主方时取工具上下文里的发起者。 */
  async connect(input: ConnectInput): Promise<{
    group: GroupView;
    connection: ConnectionView;
    masterDefaulted: boolean;
  }> {
    const group = this.#store.require(groupNameOf(input.group));
    assertOpen(group, "connect");
    const member = await this.resolve(input.member, group);

    const explicitMaster = normalText(input.master);
    const initiator = normalText(input.initiator);
    const defaulted =
      input.mode === "master-slave" && explicitMaster === undefined;
    const otherTarget =
      input.mode === "master-slave" ? (explicitMaster ?? initiator) : initiator;
    if (otherTarget === undefined) {
      throw new GroupError(
        "invalid",
        input.mode === "master-slave"
          ? "主从连接缺主方: 给 master, 或让工具上下文带上发起者会话 id"
          : "平等连接缺发起者: 工具上下文未给出会话 id, 需宿主透传",
      );
    }
    const other = await this.resolve(otherTarget, group);
    const connection = connectInGroup(
      group,
      {
        member: member.sessionId,
        kind: input.mode,
        other: other.sessionId,
      },
      this.now(),
    );
    return {
      group: viewOf(group),
      connection: { ...connection },
      masterDefaulted: defaulted,
    };
  }

  /** `instruct`: 投递一条指令并轮询回报, 命中或到等待上限即返回（超时不算错误）。 */
  async instruct(input: InstructInput): Promise<InstructResult> {
    const group = this.#store.require(groupNameOf(input.group));
    assertOpen(group, "instruct");
    const content = contentOf(input.instruction, "指令");
    const waitMs = Math.max(
      1,
      normalizeWaitMs(input.waitMs) ?? this.#deps.config.instructTimeoutMs,
    );
    const member = await this.resolve(input.member, group);
    if (!group.members.has(member.sessionId)) {
      throw new GroupError(
        "missing",
        `成员 ${describe(member)} 不在组「${group.name}」中, 先 add-member`,
      );
    }
    const channel = this.#requireChannel("instruct");
    const id = this.#nextId("i");
    const at = this.now();
    const text = instructionText(content, id);

    let messageId: string;
    try {
      messageId = await channel.send({ target: member.sessionId, text });
    } catch (error) {
      // 投递失败也记一条（`ok: false`）, 然后回明示例外。
      pushRecord(group, {
        id,
        kind: "instruct",
        member: member.sessionId,
        content,
        at,
        ok: false,
        replies: [],
      });
      throw new GroupError(
        "unavailable",
        `指令投递给 ${describe(member)} 失败: ${errorText(error)}`,
      );
    }
    const record: InstructionRecord = {
      id,
      kind: "instruct",
      member: member.sessionId,
      content,
      at,
      ok: true,
      messageId,
      replies: [],
    };
    pushRecord(group, record);

    const outcome = await this.#awaitReplies(channel, record, waitMs);
    return {
      group: group.name,
      member: member.sessionId,
      instructionId: id,
      messageId,
      timedOut: outcome.timedOut,
      ...(outcome.aborted ? { aborted: true } : {}),
      replies: record.replies.map((reply) => ({ ...reply })),
    };
  }

  /** `broadcast`: 逐成员投递并汇总成功 / 失败成员（不等回报）。 */
  async broadcast(input: BroadcastInput): Promise<BroadcastResult> {
    const group = this.#store.require(groupNameOf(input.group));
    assertOpen(group, "broadcast");
    const content = contentOf(input.content, "广播内容");
    const channel = this.#requireChannel("broadcast");
    const sent: Array<{ member: string; messageId: string }> = [];
    const failed: Array<{ member: string; error: string }> = [];

    for (const member of [...group.members.values()]) {
      const id = this.#nextId("b");
      const at = this.now();
      try {
        const messageId = await channel.send({
          target: member.sessionId,
          text: instructionText(content, id),
        });
        pushRecord(group, {
          id,
          kind: "broadcast",
          member: member.sessionId,
          content,
          at,
          ok: true,
          messageId,
          replies: [],
        });
        sent.push({ member: member.sessionId, messageId });
      } catch (error) {
        pushRecord(group, {
          id,
          kind: "broadcast",
          member: member.sessionId,
          content,
          at,
          ok: false,
          replies: [],
        });
        failed.push({
          member: member.sessionId,
          error: errorText(error),
        });
      }
    }
    return { group: group.name, sent, failed };
  }

  /** `settle`: 按指令记录汇总每人的回报条数与在线状态; 已关闭组仍可用。 */
  async settle(input: SettleInput): Promise<SettleView> {
    const group = this.#store.require(groupNameOf(input.group));
    const targets: string[] = [];
    const requested = input.members ?? [];
    if (requested.length === 0) {
      targets.push(...group.members.keys());
    } else {
      for (const target of requested) {
        const resolved = await this.resolve(target, group);
        if (group.members.has(resolved.sessionId)) {
          targets.push(resolved.sessionId);
        } else {
          throw new GroupError(
            "missing",
            `成员 ${describe(resolved)} 不在组「${group.name}」中`,
          );
        }
      }
    }
    const members: MemberSettleView[] = [];
    for (const sessionId of targets) {
      const online = await this.onlineOf(sessionId);
      members.push(summarizeMember(group, sessionId, online));
    }
    return { group: group.name, closed: group.closed, members };
  }

  /** `close`: 只标记关闭并保留记录（重复关闭不报错）。 */
  async close(
    input: CloseInput,
  ): Promise<{ group: GroupView; changed: boolean }> {
    const group = this.#store.require(groupNameOf(input.group));
    const changed = markClosed(group, this.now());
    return { group: viewOf(group), changed };
  }

  /**
   * 成员标识归一: 组内一律回会话 id。
   *
   * 顺序: 组内已有成员（直取会话 id）→ `cSync.aliasList()` 的别名 → `cChannel.lookup()`
   * 的 tab id / 会话 id; 三级都不中回 `invalid`, 两面都缺回 `unavailable`。
   */
  async resolve(target: string, group?: Group): Promise<ResolvedMember> {
    const key = target.trim();
    if (key === "") throw new GroupError("invalid", "成员标识不能为空");

    const known = group?.members.get(key);
    if (known !== undefined) {
      const online = (await this.onlineOf(known.sessionId)) ?? false;
      return {
        sessionId: known.sessionId,
        ...(known.alias === undefined ? {} : { alias: known.alias }),
        online,
      };
    }

    const sync = this.#deps.getSync();
    if (sync !== undefined) {
      try {
        const aliases = await sync.aliasList();
        const hit = aliases.find((entry) => entry.alias === key);
        if (hit !== undefined) {
          return {
            sessionId: hit.sessionId,
            alias: hit.alias,
            online: hit.online,
          };
        }
      } catch (error) {
        this.#deps.warnOnce(
          "aliasList",
          `[c-group] warn: cSync.aliasList 读取失败, 别名解析改走 cChannel.lookup: ${errorText(error)}`,
        );
      }
    }

    const channel = this.#deps.getChannel();
    if (channel === undefined) {
      throw new GroupError(
        "unavailable",
        `cChannel 未就绪, 解析不到成员「${key}」; 成员标识需要 cChannel 的 lookup（别名走 cSync.aliasList）`,
      );
    }
    let found: ChannelTargetLike | undefined;
    try {
      found = await channel.lookup(key);
    } catch (error) {
      throw new GroupError(
        "unavailable",
        `cChannel.lookup 失败, 解析不到成员「${key}」: ${errorText(error)}`,
      );
    }
    if (found === undefined) {
      throw new GroupError(
        "invalid",
        `解析不到成员「${key}」: 取在线会话的会话 id / 别名 / tab id, 先用 c_channel 的 lookup 复查`,
      );
    }
    return {
      sessionId: found.sessionId,
      ...(found.alias === undefined ? {} : { alias: found.alias }),
      online: found.online,
    };
  }

  /** 现取某会话的在线状态: 面缺失或查不动回 `undefined`（判不出）, 解析不到回 `false`。 */
  async onlineOf(sessionId: string): Promise<boolean | undefined> {
    const channel = this.#deps.getChannel();
    if (channel === undefined) return undefined;
    try {
      const found = await channel.lookup(sessionId);
      if (found === undefined) return false;
      return found.online;
    } catch (error) {
      this.#deps.warnOnce(
        "lookup",
        `[c-group] warn: cChannel.lookup 复查在线状态失败, 本次记判不出: ${errorText(error)}`,
      );
      return undefined;
    }
  }

  /** 取必需的 cChannel（缺面即回 `unavailable`）。 */
  #requireChannel(action: string): ChannelLike {
    const channel = this.#deps.getChannel();
    if (channel === undefined) {
      throw new GroupError(
        "unavailable",
        `cChannel 未就绪, ${action} 无法执行; 确认 c-channel 已加载后重试`,
      );
    }
    return channel;
  }

  /** 轮询回报直到命中或到等待上限; 卸载时中止（不算超时）。 */
  async #awaitReplies(
    channel: ChannelLike,
    record: InstructionRecord,
    waitMs: number,
  ): Promise<{ timedOut: boolean; aborted: boolean }> {
    const deadline = this.now() + waitMs;
    for (;;) {
      if (this.#disposed) return { timedOut: false, aborted: true };
      await this.#collect(channel, record);
      if (record.replies.length > 0) return { timedOut: false, aborted: false };
      const remaining = deadline - this.now();
      if (remaining <= 0) {
        markTimedOut(record);
        return { timedOut: true, aborted: false };
      }
      await this.#sleep(Math.min(POLL_INTERVAL_MS, remaining));
    }
  }

  /** 拉一轮收件箱, 把命中本记录的回报并入记录（按消息 id 去重）。 */
  async #collect(
    channel: ChannelLike,
    record: InstructionRecord,
  ): Promise<void> {
    let messages: readonly ChannelMessageLike[];
    try {
      messages = await channel.receive();
    } catch (error) {
      this.#deps.warnOnce(
        "receive",
        `[c-group] warn: cChannel.receive 轮询失败, 本轮跳过: ${errorText(error)}`,
      );
      return;
    }
    pushReplies(
      record,
      messages.filter((message) => matchesRecord(record, message)).map(replyOf),
    );
  }

  /** 等一步（毫秒）: 用例可注入假实现。 */
  #sleep(delayMs: number): Promise<void> {
    const sleep = this.#deps.sleep;
    if (sleep !== undefined) return sleep(delayMs);
    return new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }

  /** 指令 id: 前缀 + 时刻 base36 + 进程内序号 base36（同进程唯一即可）。 */
  #nextId(prefix: "i" | "b"): string {
    this.#seq += 1;
    return `${prefix}-${this.now().toString(36)}-${this.#seq.toString(36)}`;
  }
}

/** 解析结果 → 组内成员引用。 */
function toRef(resolved: ResolvedMember): MemberRef {
  return {
    sessionId: resolved.sessionId,
    ...(resolved.alias === undefined ? {} : { alias: resolved.alias }),
  };
}

/** 成员描述: 会话 id 加可选别名。 */
function describe(resolved: ResolvedMember): string {
  return resolved.alias === undefined
    ? resolved.sessionId
    : `${resolved.sessionId}（别名 ${resolved.alias}）`;
}

/** 文本归一: 去空白; 空串视为未给。 */
function normalText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  return text === "" ? undefined : text;
}

/** 等待上限归一: 正整数才收, 非法值回 `undefined`（由调用方回退配置）。 */
function normalizeWaitMs(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Number.isInteger(rounded) && rounded > 0 ? rounded : undefined;
}

/** 别名表条目（`cSync.aliasList` 回执里的形状子集）。 */
interface AliasEntryLike {
  readonly sessionId: string;
  readonly alias?: string | undefined;
}

/** 别名表回执归一（非数组 / 条目形状不符一律跳过）。 */
function aliasEntriesOf(raw: unknown): AliasEntryLike[] {
  if (!Array.isArray(raw)) return [];
  const out: AliasEntryLike[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") continue;
    const record = entry as { sessionId?: unknown; alias?: unknown };
    if (typeof record.sessionId !== "string" || record.sessionId === "")
      continue;
    out.push({
      sessionId: record.sessionId,
      ...(typeof record.alias === "string" && record.alias !== ""
        ? { alias: record.alias }
        : {}),
    });
  }
  return out;
}

/** 拉起回执里的 tab id（形状不符回 undefined）。 */
function tabIdOf(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const tabId = (raw as { tabId?: unknown }).tabId;
  return typeof tabId === "string" && tabId !== "" ? tabId : undefined;
}

/** 受保护调用：抛错一律回 `undefined`（拉起/等待路径的读取用）。 */
async function safeCall(run: () => unknown): Promise<unknown> {
  try {
    return await Promise.resolve(run());
  } catch {
    return undefined;
  }
}
