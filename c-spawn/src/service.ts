/**
 * c-spawn 的两动作装配（`spawn` / `kill`）。
 *
 * 职责: `spawn` 进程内串行并判 `maxLive`, 依次做通道可用性检查、启动计划、开 tab、跑启动
 * 命令、取进程 id、投递首条指令、登记, 再在后台起就绪确认; `kill` 按三路反查关 tab、清本地
 * 登记并撤销 cSync 别名。通道失败一律抛以 `c-spawn:` 起头的明确错误（fail-closed）, 已开 tab
 * 但未上报就绪不抛错、记录转 `unclaimed`。
 * 边界: 不拼命令（归 `launch.ts`）、不封通道（归 `herdr.ts`）、不判就绪（归 `ready.ts`）、
 * 不登记工具（归 `tool.ts`）; 口径见 `PLAN.md` 第 2 节第 8 条与第 5 节已定口径。
 */

import type { CSync, SyncResourceSnapshot } from "@dsh-toolset/c-sync";

import type { ResolvedCSpawnConfig, WarnSink } from "./config.ts";
import { ChannelError, type HerdrChannel } from "./herdr.ts";
import { planLaunch } from "./launch.ts";
import { SpawnRegistry, type SpawnRecord } from "./registry.ts";
import { realClock, waitForReady, type Clock } from "./ready.ts";
import type {
  CSpawn,
  KillTarget,
  SpawnOptions,
  SpawnReceipt,
} from "./index.ts";

/** 装配入参（通道与 cSync 读取面都可注入, 用例不依赖真 herdr 与真 Redis）。 */
export interface CSpawnServiceDeps {
  /** 归一后的配置。 */
  config: ResolvedCSpawnConfig;
  /** herdr 通道（写走 CLI、读走 socket）。 */
  channel: HerdrChannel;
  /** 登记表; 缺省新建（用例可传入预置记录的表）。 */
  registry?: SpawnRegistry;
  /** 时钟; 缺省真时钟（用例推进就绪超时）。 */
  clock?: Clock;
  /** 告警出口; 缺省写 stderr。 */
  warn?: WarnSink;
  /** 受保护读取 cSync（每调用一次取一次, 装配期缺面不报错）。 */
  getSync?: () => CSync | undefined;
  /** 环境变量表; 缺省 `process.env`（透传白名单只取 `DSH_HOME`）。 */
  env?: () => Readonly<Record<string, string | undefined>>;
}

/** 失败文案统一前缀（`PLAN.md` 第 4 节第 3 条）。 */
export const ERROR_PREFIX = "c-spawn:";

/** 造一条以 `c-spawn:` 起头的失败（无通道语义的失败都走这里）。 */
function fail(message: string): Error {
  return new Error(`${ERROR_PREFIX} ${message}`);
}

/** 错误描述（非 Error 也压成字符串）。 */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 反查键的可读描述（失败文案用）。 */
function describeTarget(target: KillTarget): string {
  const parts: string[] = [];
  if (target.sessionId !== undefined)
    parts.push(`sessionId=${target.sessionId}`);
  if (target.alias !== undefined) parts.push(`alias=${target.alias}`);
  if (target.tabId !== undefined) parts.push(`tabId=${target.tabId}`);
  return parts.join(", ");
}

/** 服务面实现: `spawn` 串行, `kill` 反查, 卸载时清空登记并撤销后台等待。 */
export class CSpawnService implements CSpawn {
  readonly #config: ResolvedCSpawnConfig;
  readonly #channel: HerdrChannel;
  readonly #registry: SpawnRegistry;
  readonly #clock: Clock;
  readonly #warn: WarnSink;
  readonly #getSync: (() => CSync | undefined) | undefined;
  /** 环境变量表（透传白名单用; 缺省 `process.env`, 用例可注入）。 */
  readonly #env: () => Readonly<Record<string, string | undefined>>;
  /** 动作串行队列（并发 `spawn` 不各开一个 tab 抢同一批差集）。 */
  #queue: Promise<void> = Promise.resolve();
  /** 后台就绪确认的取消面（按 tab id）。 */
  readonly #watchers = new Map<string, () => void>();
  /** 进行中的就绪确认（`settle` 与卸载用）。 */
  readonly #pending = new Set<Promise<void>>();
  /** tab 标签序号（`c-spawn/<序号>`）。 */
  #labelSeq = 0;
  #disposed = false;

  constructor(deps: CSpawnServiceDeps) {
    this.#config = deps.config;
    this.#channel = deps.channel;
    this.#registry = deps.registry ?? new SpawnRegistry();
    this.#clock = deps.clock ?? realClock;
    this.#env = deps.env ?? (() => process.env);
    this.#warn =
      deps.warn ??
      ((message: string): void => {
        // 带 `[c-spawn] ` 的文案原样写出, 其余补 `[c-spawn] warn: `
        const line = message.startsWith("[c-spawn] ")
          ? message
          : `[c-spawn] warn: ${message}`;
        process.stderr.write(`${line}\n`);
      });
    this.#getSync = deps.getSync;
  }

  /** 登记表（`coagent` 的 list 与用例共用）。 */
  get registry(): SpawnRegistry {
    return this.#registry;
  }

  /** 当前记录（按拉起先后）。 */
  records(): readonly SpawnRecord[] {
    return this.#registry.list();
  }

  /** 拉起一个常驻会话: 立即回执, 就绪在后台确认。 */
  async spawn(options?: SpawnOptions): Promise<SpawnReceipt> {
    return this.#serialize(() => this.#spawnOnce(options ?? {}));
  }

  /** 退出常驻会话: 关 tab、清本地登记、撤销 cSync 别名。 */
  async kill(target?: KillTarget): Promise<void> {
    return this.#serialize(() => this.#killOnce(target ?? {}));
  }

  /** 等全部后台就绪确认收敛（用例与卸载前使用）。 */
  async settle(): Promise<void> {
    while (this.#pending.size > 0) {
      await Promise.allSettled([...this.#pending]);
    }
  }

  /** 卸载: 撤销后台等待并清空登记（tab 不自动回收, 见 `PLAN.md` 第 5 节风险 5）。 */
  dispose(): void {
    this.#disposed = true;
    for (const cancel of this.#watchers.values()) cancel();
    this.#watchers.clear();
    this.#registry.clear();
  }

  /** 串行执行一个动作（前一个失败不影响后一个）。 */
  #serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 受保护读取 cSync（缺面回 `undefined`, 不空转重试）。 */
  #sync(): CSync | undefined {
    if (this.#getSync === undefined) return undefined;
    try {
      return this.#getSync();
    } catch (error) {
      this.#warn(`读取 cSync 失败: ${describe(error)}`);
      return undefined;
    }
  }

  /** `spawn` 主体（已在串行队列内）。 */
  async #spawnOnce(options: SpawnOptions): Promise<SpawnReceipt> {
    if (this.#disposed) throw fail("插件已卸载, 不再拉起会话");
    // 通道不可用即 fail-closed, 不退化为宿主进程内 subagent。
    this.#channel.assertAvailable();

    const live = this.#registry.liveCount();
    if (live >= this.#config.maxLive) {
      throw fail(
        `同时存活会话已达上限 maxLive=${String(this.#config.maxLive)}（当前 ${String(live)} 条）; 先 kill 一条再拉起`,
      );
    }

    // 透传父进程的 DSH_HOME：herdr pane 继承 herdr 服务进程的 env，不带就会去 ~/.dsh 找 profile
    const planned = planLaunch(options, this.#config, {
      env: this.#env(),
      warn: this.#warn,
    });
    if (!planned.ok) throw fail(`参数非法: ${planned.reason}`);
    const plan = planned.plan;

    const sync = this.#sync();
    const baseline = await this.#baseline(sync);

    const created = await this.#channel.createTab({
      cwd: plan.cwd,
      label: this.#nextLabel(),
    });

    try {
      await this.#channel.runPane(created.paneId, plan.command);
    } catch (error) {
      await this.#closeQuietly(created.tabId);
      throw error;
    }

    const pid = await this.#processInfoQuietly(created.paneId);
    const record = this.#registry.add({
      tabId: created.tabId,
      paneId: created.paneId,
      startedAt: this.#clock.now(),
      pid,
      cwd: plan.cwd,
    });

    if (plan.prompt !== undefined) {
      try {
        // 先等子会话屏上出现就绪标记（TUI 输入区占位）再投递: `pane run` 之后到 TUI 起来之间
        // 有窗口, 早发的 `send-keys enter` 会丢, 首条指令就只剩在输入区里没提交
        // （真机 2026-12-10 复现）。等不到也照投, 只告警一次。
        const ready = await this.#channel.waitPaneText(
          created.paneId,
          this.#config.promptReadyPattern,
          this.#config.promptReadyTimeoutMs,
        );
        if (!ready) {
          this.#warn(
            `[c-spawn] warn: 等首条指令就绪超时（${String(this.#config.promptReadyTimeoutMs)}ms 内 pane 上没出现「${this.#config.promptReadyPattern}」）, 仍照投; 若指令停在输入区未提交, 请手动回车或调大 promptReadyTimeoutMs`,
          );
        }
        await this.#channel.sendPrompt(created.paneId, plan.prompt);
      } catch (error) {
        await this.#closeQuietly(created.tabId);
        this.#registry.close(created.tabId);
        throw error;
      }
    }

    this.#watchReady(record, baseline, sync);
    return {
      tabId: record.tabId,
      ...(pid === undefined ? {} : { pid }),
    };
  }

  /** `kill` 主体（已在串行队列内）。 */
  async #killOnce(target: KillTarget): Promise<void> {
    if (this.#disposed) throw fail("插件已卸载, 不再退出会话");
    if (
      target.sessionId === undefined &&
      target.alias === undefined &&
      target.tabId === undefined
    ) {
      throw fail("kill 需要会话 id / 别名 / tab id 至少一个");
    }
    this.#channel.assertAvailable();

    const record = this.#registry.resolve(target);
    if (record === undefined) {
      throw fail(
        `反查不到目标会话（${describeTarget(target)}）; 本进程记录里没有它, 进程重启前的残留 tab 按 label 前缀 c-spawn/ 识别, 由用户手工关闭`,
      );
    }

    await this.#channel.closeTab(record.tabId);
    this.#watchers.get(record.tabId)?.();
    this.#watchers.delete(record.tabId);
    this.#registry.close(record.tabId);

    const sessionId = record.sessionId ?? target.sessionId;
    const sync = this.#sync();
    if (sessionId === undefined) return;
    if (sync === undefined) {
      this.#warn(
        `cSync 不可用, kill 后未撤销别名（session 登记在 60 秒存活期后自动下线）: ${sessionId}`,
      );
      return;
    }
    try {
      await sync.aliasClear({ sessionId });
    } catch (error) {
      this.#warn(
        `cSync.aliasClear 失败（只告警, session 登记会到期下线）: ${describe(error)}`,
      );
    }
  }

  /** 拉起前的会话登记基线（差集用）。 */
  async #baseline(sync: CSync | undefined): Promise<ReadonlySet<string>> {
    if (sync === undefined) {
      this.#warn(
        "cSync 未就绪: 就绪判定只能等它挂上, 本次拉起的记录会走 unclaimed",
      );
      return new Set<string>();
    }
    try {
      const snapshot = await sync.status({ kind: "session" });
      return new Set(
        snapshot.resources
          .filter((resource) => resource.kind === "session")
          .map((resource) => resource.key),
      );
    } catch (error) {
      this.#warn(
        `读取会话登记基线失败（按本进程已知会话兜底）: ${describe(error)}`,
      );
      return new Set(this.#registry.sessionIds());
    }
  }

  /** 后台就绪确认: 命中即回填, 超时即转 `unclaimed`, 取消即停。 */
  #watchReady(
    record: SpawnRecord,
    baseline: ReadonlySet<string>,
    sync: CSync | undefined,
  ): void {
    let cancelled = false;
    this.#watchers.set(record.tabId, () => {
      cancelled = true;
    });
    const task: Promise<void> = waitForReady({
      baseline,
      pollIntervalMs: this.#config.pollIntervalMs,
      readyTimeoutMs: this.#config.readyTimeoutMs,
      readStatus: async (): Promise<readonly SyncResourceSnapshot[]> => {
        if (sync === undefined) {
          throw new Error("cSync 未就绪, 读不到会话登记");
        }
        const snapshot = await sync.status({ kind: "session" });
        return snapshot.resources;
      },
      readAliases: async () => (sync === undefined ? [] : sync.aliasList()),
      readScreen: async () => {
        const outcome = await this.#channel.readPane(record.paneId);
        return outcome.ok ? outcome.read.text : undefined;
      },
      clock: this.#clock,
      isCancelled: () => cancelled || this.#disposed,
    })
      .then((outcome) => {
        if (outcome.kind === "ready") {
          this.#registry.markReady(record.tabId, {
            sessionId: outcome.sessionId,
            alias: outcome.alias,
          });
          return;
        }
        if (outcome.kind === "timeout") {
          const reason =
            outcome.screen === undefined
              ? outcome.reason
              : `${outcome.reason}; 屏尾: ${outcome.screen}`;
          this.#registry.markUnclaimed(record.tabId, reason);
          this.#warn(`tab ${record.tabId} 未上报就绪: ${reason}`);
        }
      })
      .catch((error: unknown) => {
        this.#registry.markUnclaimed(
          record.tabId,
          `就绪确认内部错误: ${describe(error)}`,
        );
      })
      .finally(() => {
        this.#watchers.delete(record.tabId);
        this.#pending.delete(task);
      });
    this.#pending.add(task);
  }

  /** 取进程 id; 取不到即省略（失败只告警, 不影响回执）。 */
  async #processInfoQuietly(paneId: string): Promise<number | undefined> {
    try {
      return await this.#channel.processInfo(paneId);
    } catch (error) {
      this.#warn(`pane process-info 失败（回执省略 pid）: ${describe(error)}`);
      return undefined;
    }
  }

  /** 失败回滚时关 tab: 关不掉只告警（原始失败优先）。 */
  async #closeQuietly(tabId: string): Promise<void> {
    try {
      await this.#channel.closeTab(tabId);
    } catch (error) {
      this.#warn(
        `回滚关闭 tab ${tabId} 失败（需人工关闭）: ${describe(error)}`,
      );
    }
  }

  /** 下一个 tab 标签（残留 tab 按前缀 `c-spawn/` 识别）。 */
  #nextLabel(): string {
    this.#labelSeq += 1;
    return `c-spawn/${String(this.#labelSeq)}`;
  }
}

/** 造服务面（与类二选一, 便于装配处注入）。 */
export function createCSpawnService(deps: CSpawnServiceDeps): CSpawnService {
  return new CSpawnService(deps);
}

/** 把任意错误转成 `c-spawn:` 起头的失败文案（工具面回执用）。 */
export function errorText(error: unknown): string {
  if (error instanceof ChannelError) return error.message;
  const message = describe(error);
  return message.startsWith(ERROR_PREFIX)
    ? message
    : `${ERROR_PREFIX} ${message}`;
}
