/**
 * 用例公共假面: 假 cSync（别名表与手控时钟）、假 cChannel（收件箱 / 投递记录 / 目标表）、
 * 假 cSpawn、假 cTool 与假宿主 ctx。
 *
 * 职责: 提供本包用例需要的结构面 —— cSync 的 `aliasList` / `now` 按 c-sync 语义在进程内实现;
 *   cChannel 的 `send` / `receive` / `lookup` 按 c-channel 语义实现（收件箱读取不删消息、目标
 *   不在线投递抛错）, 并带故障开关与「造一条回报」的入口; 假 ctx 提供 `get` / `set` /
 *   `effect` / `logger`; 另给 `makeService` 把上面的面装成 `CGroupService`, 等待步绑到手控
 *   时钟上, 让 instruct 的等待不必真等。
 * 边界: 只服务本包用例; 不实现 cSync 的 Redis 路径与 c-channel 的 5 秒后台拉取（真面用例不在
 *   本包）。不 import 依赖包实现, 只 `import type` 公共类型。
 */

import { CGroupService, createWarnOnce } from "../../src/service.ts";
import type {
  ChannelLike,
  ChannelMessageLike,
  ChannelSendInput,
  ChannelTargetLike,
  ResolvedCGroupConfig,
  SpawnLike,
  SyncAliasLike,
  SyncLike,
  WarnSink,
} from "../../src/types.ts";

/** 默认等待上限（毫秒）: 与 `DEFAULT_INSTRUCT_TIMEOUT_MS` 同值, 用例显式写出便于读。 */
export const TEST_TIMEOUT_MS = 60_000;

/** 手控时钟: 只前进不倒退, 用例按毫秒推进。 */
export class FakeClock {
  #now: number;

  constructor(startMs = 1_700_000_000_000) {
    this.#now = startMs;
  }

  now(): number {
    return this.#now;
  }

  advance(ms: number): void {
    this.#now += Math.max(0, ms);
  }

  /** 立即推进的等待步: 注入给服务面, 让 `instruct` 的轮询不必真等。 */
  sleep(ms: number): Promise<void> {
    this.advance(ms);
    return Promise.resolve();
  }
}

/** 假 cSync: 别名表加手控时钟。 */
export class FakeSync implements SyncLike {
  readonly clock: FakeClock;
  readonly aliases: SyncAliasLike[];
  failAliasList = false;

  constructor(clock: FakeClock, aliases: readonly SyncAliasLike[] = []) {
    this.clock = clock;
    this.aliases = [...aliases];
  }

  async aliasList(): Promise<readonly SyncAliasLike[]> {
    if (this.failAliasList) {
      throw new Error("c-sync: aliasList 失败（用例造）");
    }
    return [...this.aliases];
  }

  now(): number {
    return this.clock.now();
  }
}

/** 假 cSpawn: 记拉起调用, 回执带 tab id; `onSpawn` 可模拟拉起后上报 alias。 */
export class FakeSpawn implements SpawnLike {
  readonly calls: unknown[] = [];
  /** 拉起后要回执的 tab id。 */
  tabId = "tab-1";
  /** 拉起失败开关。 */
  fail = false;
  /** 拉起成功后的回调（模拟被拉起会话经 cSync 上报）。 */
  onSpawn: ((options: unknown) => void) | undefined;

  async spawn(options?: unknown): Promise<unknown> {
    this.calls.push(options);
    if (this.fail) throw new Error("c-spawn: 通道不可用（用例造）");
    this.onSpawn?.(options);
    return { tabId: this.tabId };
  }
}

/** 一次投递的记录。 */
export interface FakeSend {
  readonly target: string;
  readonly text: string;
  readonly replyTo?: string | undefined;
}

/** 造目标的选项。 */
export interface TargetOptions {
  readonly alias?: string | undefined;
  readonly tabs?: readonly string[] | undefined;
  readonly online?: boolean | undefined;
}

/** 假 cChannel: 收件箱读取不删消息, 投递按目标在线判定。 */
export class FakeChannel implements ChannelLike {
  readonly clock: FakeClock;
  /** 本会话收件箱（`receive` 只读不删）。 */
  readonly inbox: ChannelMessageLike[] = [];
  /** 投递记录（按调用先后）。 */
  readonly sent: FakeSend[] = [];
  /** 可解析的目标: 会话 id / 别名 / tab id 都指同一条目。 */
  readonly targets = new Map<string, ChannelTargetLike>();
  failSend = false;
  failReceive = false;
  failLookup = false;
  /** 投递后回调: 用例据此立刻造一条回报（拿到消息 id 与指令 id）。 */
  onSend: ((sent: FakeSend, messageId: string) => void) | undefined = undefined;
  /** `receive` 被调次数。 */
  receiveCount = 0;
  #seq = 0;

  constructor(clock: FakeClock) {
    this.clock = clock;
  }

  /** 登记一个可解析目标（会话 id 加可选别名与 tab id）。 */
  addTarget(sessionId: string, options: TargetOptions = {}): void {
    const target: ChannelTargetLike = {
      sessionId,
      online: options.online ?? true,
      ...(options.alias === undefined ? {} : { alias: options.alias }),
    };
    this.targets.set(sessionId, target);
    if (options.alias !== undefined) this.targets.set(options.alias, target);
    for (const tab of options.tabs ?? []) this.targets.set(tab, target);
  }

  /** 改在线状态（同一条目的全部键一起改）。 */
  setOnline(sessionId: string, online: boolean): void {
    for (const [key, target] of [...this.targets]) {
      if (target.sessionId === sessionId) {
        this.targets.set(key, { ...target, online });
      }
    }
  }

  /** 抹掉目标（模拟会话退出: `lookup` 解析不到）。 */
  removeTarget(sessionId: string): void {
    for (const [key, target] of [...this.targets]) {
      if (target.sessionId === sessionId) this.targets.delete(key);
    }
  }

  /** 造一条回报进本会话收件箱。 */
  pushReply(from: string, text: string, replyTo?: string): ChannelMessageLike {
    this.#seq += 1;
    const message: ChannelMessageLike = {
      id: `r-${String(this.#seq)}`,
      from,
      to: "s-root",
      text,
      at: this.clock.now(),
      ...(replyTo === undefined ? {} : { replyTo }),
    };
    this.inbox.push(message);
    return message;
  }

  async send(input: ChannelSendInput): Promise<string> {
    if (this.failSend) {
      throw new Error("c-channel: 通道不可用（用例造）");
    }
    const target = this.targets.get(input.target);
    if (target === undefined || !target.online) {
      throw new Error(`c-channel: 目标「${input.target}」不在线`);
    }
    this.#seq += 1;
    const messageId = `m-${String(this.#seq)}`;
    const sent: FakeSend = {
      target: input.target,
      text: input.text,
      ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    };
    this.sent.push(sent);
    this.onSend?.(sent, messageId);
    return messageId;
  }

  async receive(): Promise<readonly ChannelMessageLike[]> {
    this.receiveCount += 1;
    if (this.failReceive) {
      throw new Error("c-channel: cSync 未就绪（用例造）");
    }
    return [...this.inbox];
  }

  async lookup(target: string): Promise<ChannelTargetLike | undefined> {
    if (this.failLookup) {
      throw new Error("c-channel: lookup 失败（用例造）");
    }
    return this.targets.get(target);
  }
}

/** 假宿主 ctx 的收集面。 */
export interface FakeCtx {
  /** `ctx.get(name)` 读的服务面表（用例可随时增删, 模拟面晚于本包就位）。 */
  readonly services: Map<string, unknown>;
  /** `ctx.effect` 收集到的撤销动作。 */
  readonly effects: Array<() => void>;
  /** 宿主 logger 收到的 info 行。 */
  readonly logs: string[];
  /** 直接挂在 ctx 上的属性（如 `cGroupDispose`）。 */
  readonly props: Map<string, unknown>;
  /** 造好的 ctx 对象。 */
  readonly ctx: Record<string, unknown>;
}

/** 造一个假宿主 ctx（带 `get` / `set` / `effect` / `logger`）。 */
export function makeCtx(
  options: {
    readonly services?: Readonly<Record<string, unknown>>;
    readonly withEffect?: boolean;
    readonly withLogger?: boolean;
    readonly logs?: string[];
  } = {},
): FakeCtx {
  const services = new Map<string, unknown>(
    Object.entries(options.services ?? {}),
  );
  const effects: Array<() => void> = [];
  const logs = options.logs ?? [];
  const props = new Map<string, unknown>();

  const ctx: Record<string, unknown> = {
    get(key: string): unknown {
      return services.get(key);
    },
    set(key: string, value: unknown): void {
      services.set(key, value);
    },
  };
  if (options.withEffect !== false) {
    // cordis 语义：立即执行回调，保存其返回值作为撤销函数
    ctx["effect"] = (execute: () => () => void): void => {
      effects.push(execute());
    };
  }
  if (options.withLogger !== false) {
    ctx["logger"] = (scope: string) => ({
      info: (message: string) => {
        // 模拟宿主 exporter: 输出行前加 `[scope] `
        logs.push(`[${scope}] ${message}`);
      },
    });
  }
  const proxy = new Proxy(ctx, {
    set(target, property, value): boolean {
      if (typeof property === "string" && !(property in target)) {
        props.set(property, value);
      }
      return Reflect.set(target, property, value);
    },
  });

  return { services, effects, logs, props, ctx: proxy };
}

/** 假 cTool: 收集登记声明, 回注销句柄。 */
export class FakeToolRegistrar {
  readonly tools: Array<{
    name: string;
    description: string;
    parameters: unknown;
    execute(input: unknown, context?: unknown): Promise<unknown>;
    shortDescription?: string | undefined;
    initial?: boolean | undefined;
    source?: string | undefined;
  }> = [];
  /** 已注销的工具名。 */
  readonly disposed: string[] = [];
  failRegister = false;

  register(tool: {
    name: string;
    description: string;
    parameters: unknown;
    execute(input: unknown, context?: unknown): Promise<unknown>;
    shortDescription?: string | undefined;
    initial?: boolean | undefined;
    source?: string | undefined;
  }): unknown {
    if (this.failRegister) {
      throw new Error("fake: cTool.register 拒绝（用例造）");
    }
    if (this.tools.some((existing) => existing.name === tool.name)) {
      throw new Error(`fake: 已有同名工具 ${tool.name}`);
    }
    this.tools.push(tool);
    return {
      name: tool.name,
      dispose: () => {
        this.disposed.push(tool.name);
      },
    };
  }

  /** 按名执行（没登记即抛）。 */
  exec(name: string, input: unknown, context?: unknown): Promise<unknown> {
    const tool = this.tools.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`fake: 没有登记工具 ${name}`);
    return tool.execute(input, context);
  }
}

/** 造服务面用的全套假面。 */
export interface ServiceRig {
  readonly clock: FakeClock;
  readonly sync: FakeSync;
  readonly channel: FakeChannel;
  readonly spawn: FakeSpawn;
  readonly logs: string[];
  readonly service: CGroupService;
  readonly config: ResolvedCGroupConfig;
}

/** 装一个 `CGroupService`, 等待步绑在手控时钟上。 */
export function makeService(
  options: {
    readonly aliases?: readonly SyncAliasLike[] | undefined;
    readonly instructTimeoutMs?: number | undefined;
    readonly withSync?: boolean | undefined;
    readonly withChannel?: boolean | undefined;
    readonly withSpawn?: boolean | undefined;
  } = {},
): ServiceRig {
  const clock = new FakeClock();
  const sync = new FakeSync(clock, options.aliases ?? []);
  const channel = new FakeChannel(clock);
  const spawn = new FakeSpawn();
  const logs: string[] = [];
  const config: ResolvedCGroupConfig = {
    instructTimeoutMs: options.instructTimeoutMs ?? TEST_TIMEOUT_MS,
  };
  const warn: WarnSink = (message: string) => {
    logs.push(message);
  };
  const warnOnce = createWarnOnce(warn);
  const service = new CGroupService({
    config,
    warn,
    warnOnce,
    getSync: () => (options.withSync === false ? undefined : sync),
    getChannel: () => (options.withChannel === false ? undefined : channel),
    getSpawn: () => (options.withSpawn === false ? undefined : spawn),
    sleep: (ms: number) => clock.sleep(ms),
    now: () => clock.now(),
  });
  return { clock, sync, channel, spawn, logs, service, config };
}

/** 从已投递正文里取指令 id（尾行的 `c-group 指令 id: <id>`）。 */
export function instructionIdOf(text: string): string | undefined {
  const matched = /c-group 指令 id: (\S+?)[（(]/u.exec(text);
  return matched?.[1];
}
