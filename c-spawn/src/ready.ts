/**
 * c-spawn 的就绪确认（后台差集判定）。
 *
 * 职责: 拉起后按 `pollIntervalMs` 读 `cSync.status({ kind: "session" })`（别名辅以
 * `aliasList()`）, 与拉起前的会话登记快照做差集, 命中新出现的一条即转 `ready` 并回填
 * `sessionId` 与 `alias`; 超 `readyTimeoutMs` 转 `unclaimed` 并留原因（不抛错）。
 * 判定只看上报信号, 不看进程是否起着; 屏内容只作超时原因的诊断证据, 不参与判定。
 * 边界: 不抛错、不写登记（调用方按结果转状态）、不连 herdr 写通道; 口径见 `PLAN.md`
 * 第 2 节第 6 条与第 5 节风险 2。
 */

import type { SyncAlias, SyncResourceSnapshot } from "@dsh-toolset/c-sync";

/** 时钟注入面（用例用假时钟推进超时, 不真等）。 */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** 缺省时钟。 */
export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    }),
};

/** 就绪确认轮询次数上限（防注入错的时钟让循环不收敛）。 */
const MAX_ATTEMPTS = 10_000;

/** 超时原因里附的屏尾长度。 */
const SCREEN_TAIL_CHARS = 200;

/** 一次就绪确认的入参。 */
export interface ReadyAttempt {
  /** 拉起前的会话登记快照（差集基线）。 */
  baseline: ReadonlySet<string>;
  /** 轮询间隔（毫秒）。 */
  pollIntervalMs: number;
  /** 总时长上限（毫秒）。 */
  readyTimeoutMs: number;
  /** 读会话登记快照（`cSync.status({ kind: "session" })` 的资源投影）。 */
  readStatus(): Promise<readonly SyncResourceSnapshot[]>;
  /** 读别名表（差集命中但快照没带持有者时回填别名）。 */
  readAliases?(): Promise<readonly SyncAlias[]>;
  /** 取 pane 屏文本（只用于超时原因, 失败即忽略）。 */
  readScreen?(): Promise<string | undefined>;
  /** 时钟（缺省真时钟）。 */
  clock?: Clock;
  /** 取消判定（插件卸载 / `kill` 后不再等）。 */
  isCancelled?(): boolean;
}

/** 就绪确认结果。 */
export type ReadyOutcome =
  | { kind: "ready"; sessionId: string; alias?: string }
  | { kind: "timeout"; reason: string; screen?: string }
  | { kind: "cancelled" };

/** 差集命中项。 */
export interface NewSession {
  sessionId: string;
  alias?: string;
  updatedAt: number;
}

/** 快捷判一条会话登记是否已过期。 */
function expired(
  resource: SyncResourceSnapshot,
  now: number,
): boolean {
  for (const holder of resource.holders) {
    if (holder.expiresAt === undefined) return false;
    if (holder.expiresAt > now) return false;
  }
  return resource.holders.length > 0;
}

/**
 * 从会话登记快照里挑出「拉起前不存在」的一条: 排除基线里的会话与已过期登记, 多条命中取
 * 最早更新的一条（同一时刻并发拉起时只能按差集猜, 认不到就留给超时路径, 不硬认）。
 */
export function pickNewSession(
  resources: readonly SyncResourceSnapshot[],
  baseline: ReadonlySet<string>,
  now: number,
): NewSession | undefined {
  const candidates: NewSession[] = [];
  for (const resource of resources) {
    if (resource.kind !== "session") continue;
    if (baseline.has(resource.key)) continue;
    if (expired(resource, now)) continue;
    const owner = resource.holders[0]?.owner;
    candidates.push({
      sessionId: resource.key,
      updatedAt: resource.updatedAt,
      ...(owner === undefined || owner === "" ? {} : { alias: owner }),
    });
  }
  candidates.sort((left, right) => left.updatedAt - right.updatedAt);
  return candidates[0];
}

/** 屏尾片段（压成单行, 只留最后若干个字符）。 */
function screenTail(screen: string): string {
  const flat = screen.replace(/\s+/gu, " ").trim();
  return flat.length <= SCREEN_TAIL_CHARS
    ? flat
    : flat.slice(flat.length - SCREEN_TAIL_CHARS);
}

/** 超时原因文案（回执与 `coagent` 的 list 共用）。 */
function timeoutReason(elapsedMs: number, lastError?: string): string {
  const parts = [
    `就绪超时（${String(Math.round(elapsedMs / 1000))}s 内 cSync 的会话登记里没出现新会话）`,
    "拉起已回执, 记录转 unclaimed",
    "可能原因: 子会话没调用 cSync.report、profile 没挂 c-sync、或子会话自身启动失败",
  ];
  if (lastError !== undefined) parts.push(`最近一次登记读取失败: ${lastError}`);
  return parts.join("; ");
}

/**
 * 轮询直到差集命中、超时或取消。
 *
 * 超时不抛错（`PLAN.md` 第 5 节已定口径第 1 项）: 回 `{ kind: "timeout", reason }`, 由调用方把
 * 记录转 `unclaimed`; 屏内容只附在原因里作诊断。
 */
export async function waitForReady(attempt: ReadyAttempt): Promise<ReadyOutcome> {
  const clock = attempt.clock ?? realClock;
  const startedAt = clock.now();
  let lastError: string | undefined;

  for (let round = 1; ; round += 1) {
    if (attempt.isCancelled?.() === true) return { kind: "cancelled" };
    try {
      const resources = await attempt.readStatus();
      const hit = pickNewSession(resources, attempt.baseline, clock.now());
      if (hit !== undefined) {
        const alias = hit.alias ?? (await aliasOf(attempt, hit.sessionId));
        return {
          kind: "ready",
          sessionId: hit.sessionId,
          ...(alias === undefined ? {} : { alias }),
        };
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    const elapsedMs = clock.now() - startedAt;
    if (elapsedMs >= attempt.readyTimeoutMs || round >= MAX_ATTEMPTS) {
      const screen = await readScreenQuietly(attempt);
      return {
        kind: "timeout",
        reason: timeoutReason(elapsedMs, lastError),
        ...(screen === undefined ? {} : { screen }),
      };
    }
    await clock.sleep(attempt.pollIntervalMs);
  }
}

/** 从别名表补别名（失败即忽略, 别名只是回填）。 */
async function aliasOf(
  attempt: ReadyAttempt,
  sessionId: string,
): Promise<string | undefined> {
  if (attempt.readAliases === undefined) return undefined;
  try {
    const aliases = await attempt.readAliases();
    return aliases.find((entry) => entry.sessionId === sessionId)?.alias;
  } catch {
    return undefined;
  }
}

/** 取屏尾（失败即忽略; 读通道只是诊断面）。 */
async function readScreenQuietly(
  attempt: ReadyAttempt,
): Promise<string | undefined> {
  if (attempt.readScreen === undefined) return undefined;
  try {
    const screen = await attempt.readScreen();
    if (screen === undefined || screen.trim() === "") return undefined;
    return screenTail(screen);
  } catch {
    return undefined;
  }
}
