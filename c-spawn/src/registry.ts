/**
 * c-spawn 的进程内登记表（只在内存, 不落盘）。
 *
 * 职责: 每条拉起记录 `{ tabId, paneId, pid?, cwd?, sessionId?, alias?, state, startedAt,
 * reason? }` 的状态机（`starting` / `ready` / `unclaimed` / `closed`）与按会话 id / 别名 /
 * tab id 三路反查; `kill` 成功后移出, 卸载时清空。
 * 边界: 不连 herdr、不读 cSync（在线与别名以 cSync 为准, 本表只缓存本进程的对应关系）;
 * 存放口径见 `PLAN.md` 第 2 节第 5 条与第 5 节已定口径第 2 项。
 */

/** 记录状态: 拉起中 / 已就绪 / 未上报（超时） / 已关闭。 */
export const RECORD_STATES = ["starting", "ready", "unclaimed", "closed"] as const;

/** 记录状态类型。 */
export type RecordState = (typeof RECORD_STATES)[number];

/** 一条拉起记录。 */
export interface SpawnRecord {
  /** herdr tab id（`tab create` 回执）。 */
  readonly tabId: string;
  /** tab 内 root pane 的 id。 */
  readonly paneId: string;
  /** 进程 id（`pane process-info` 取到才有）。 */
  pid?: number;
  /** 工作目录。 */
  cwd?: string;
  /** 会话 id（就绪后由差集回填）。 */
  sessionId?: string;
  /** 别名（随会话 id 一起回填）。 */
  alias?: string;
  /** 状态。 */
  state: RecordState;
  /** 拉起时刻（毫秒）。 */
  readonly startedAt: number;
  /** 未就绪原因（`unclaimed` 时留下, 供 `coagent` 的 list 显示）。 */
  reason?: string;
}

/** 反查键: 三者至少给一个。 */
export interface RecordLookup {
  sessionId?: string | undefined;
  alias?: string | undefined;
  tabId?: string | undefined;
}

/** 登记表: 满足存活上限, 不抛错; 反查不到回 `undefined`（由调用方转明确失败）。 */
export class SpawnRegistry {
  readonly #records = new Map<string, SpawnRecord>();

  /** 新增一条 `starting` 记录（tab id 重复会覆盖, 由 service 串行保证不重复）。 */
  add(input: {
    tabId: string;
    paneId: string;
    startedAt: number;
    pid?: number | undefined;
    cwd?: string | undefined;
  }): SpawnRecord {
    const record: SpawnRecord = {
      tabId: input.tabId,
      paneId: input.paneId,
      state: "starting",
      startedAt: input.startedAt,
      ...(input.pid === undefined ? {} : { pid: input.pid }),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    };
    this.#records.set(record.tabId, record);
    return record;
  }

  /** 按 tab id 取记录。 */
  get(tabId: string): SpawnRecord | undefined {
    return this.#records.get(tabId);
  }

  /** 按会话 id 反查。 */
  bySessionId(sessionId: string): SpawnRecord | undefined {
    for (const record of this.#records.values()) {
      if (record.sessionId === sessionId) return record;
    }
    return undefined;
  }

  /** 按别名反查。 */
  byAlias(alias: string): SpawnRecord | undefined {
    for (const record of this.#records.values()) {
      if (record.alias === alias) return record;
    }
    return undefined;
  }

  /** 三路反查（会话 id → 别名 → tab id）; 全缺或都查不到回 `undefined`。 */
  resolve(target: RecordLookup): SpawnRecord | undefined {
    const { sessionId, alias, tabId } = target;
    if (sessionId !== undefined) {
      const found = this.bySessionId(sessionId);
      if (found !== undefined) return found;
    }
    if (alias !== undefined) {
      const found = this.byAlias(alias);
      if (found !== undefined) return found;
    }
    if (tabId !== undefined) return this.#records.get(tabId);
    return undefined;
  }

  /** 就绪: 回填会话 id 与别名, 状态转 `ready`; 记录不在（已 kill）回 `undefined`。 */
  markReady(
    tabId: string,
    outcome: { sessionId: string; alias?: string | undefined },
  ): SpawnRecord | undefined {
    const record = this.#records.get(tabId);
    if (record === undefined) return undefined;
    record.state = "ready";
    record.sessionId = outcome.sessionId;
    if (outcome.alias !== undefined) record.alias = outcome.alias;
    delete record.reason;
    return record;
  }

  /** 未上报就绪: 状态转 `unclaimed` 并留原因（不抛错, 回执照常返回）。 */
  markUnclaimed(tabId: string, reason: string): SpawnRecord | undefined {
    const record = this.#records.get(tabId);
    if (record === undefined) return undefined;
    record.state = "unclaimed";
    record.reason = reason;
    return record;
  }

  /** 关闭: 状态转 `closed` 后移出登记; 记录不在回 `undefined`（重复 kill 据此报明确失败）。 */
  close(tabId: string): SpawnRecord | undefined {
    const record = this.#records.get(tabId);
    if (record === undefined) return undefined;
    record.state = "closed";
    this.#records.delete(tabId);
    return record;
  }

  /** 当前全部记录（按拉起先后）。 */
  list(): readonly SpawnRecord[] {
    return [...this.#records.values()];
  }

  /** 存活记录数（`maxLive` 判据）。 */
  liveCount(): number {
    return this.#records.size;
  }

  /** 本进程已认到的会话 id（拉起前的就绪差集基线）。 */
  sessionIds(): readonly string[] {
    const ids: string[] = [];
    for (const record of this.#records.values()) {
      if (record.sessionId !== undefined) ids.push(record.sessionId);
    }
    return ids;
  }

  /** 清空（插件卸载时调用）。 */
  clear(): void {
    this.#records.clear();
  }
}
