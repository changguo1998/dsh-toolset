/**
 * 任务 6 用例：就绪确认（差集判定 + 假时钟推进）。
 *
 * 判据: 与拉起前的会话登记快照做差集, 命中新出现的一条即回填 `sessionId` / `alias`; 超
 * `readyTimeoutMs` 转超时结果并留原因（不抛错）; 屏内容只作超时原因的诊断。口径见
 * `PLAN.md` 第 2 节第 6 条与第 5 节已定口径第 1 项。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type {
  SyncAlias,
  SyncResourceSnapshot,
  SyncResourceKind,
} from "@dsh-toolset/c-sync";

import { pickNewSession, waitForReady, type Clock } from "../src/ready.ts";

/** 造一条 `session` 登记快照。 */
function session(
  key: string,
  options: {
    alias?: string;
    updatedAt?: number;
    expiresAt?: number;
    kind?: SyncResourceKind;
    noHolders?: boolean;
  } = {},
): SyncResourceSnapshot {
  return {
    kind: options.kind ?? "session",
    key,
    holders:
      options.noHolders === true
        ? []
        : [
            {
              handleId: `alias:${key}`,
              owner: options.alias ?? "w0",
              ...(options.expiresAt === undefined
                ? {}
                : { expiresAt: options.expiresAt }),
            },
          ],
    waiting: [],
    updatedAt: options.updatedAt ?? 0,
  };
}

/** 造会话登记快照（顶层结构, 用例只取 `resources`）。 */
function snapshot(resources: readonly SyncResourceSnapshot[]): {
  resources: readonly SyncResourceSnapshot[];
} {
  return { resources };
}

/** 假时钟: `sleep` 直接推进, 不真等。 */
function makeClock(start = 0): {
  clock: Clock;
  advance: (ms: number) => void;
  at: () => number;
  sleeps: () => number;
} {
  let now = start;
  let sleeps = 0;
  return {
    clock: {
      now: () => now,
      sleep: async (ms: number) => {
        sleeps += 1;
        now += ms;
      },
    },
    advance: (ms: number) => {
      now += ms;
    },
    at: () => now,
    sleeps: () => sleeps,
  };
}

/** 按轮次回放快照（超出轮次即回最后一份）。 */
function statusScript(
  rounds: ReadonlyArray<{ resources: readonly SyncResourceSnapshot[] }>,
): () => Promise<readonly SyncResourceSnapshot[]> {
  let index = 0;
  return async () => {
    const current = rounds[index] ?? rounds[rounds.length - 1] ?? { resources: [] };
    index += 1;
    return current.resources;
  };
}

test("命中新会话: 转 ready 并回填 sessionId 与 alias", async () => {
  const fake = makeClock();
  const outcome = await waitForReady({
    baseline: new Set(["session-old"]),
    pollIntervalMs: 500,
    readyTimeoutMs: 120_000,
    readStatus: statusScript([
      snapshot([session("session-old", { alias: "w0" })]),
      snapshot([
        session("session-old", { alias: "w0" }),
        session("session-new", { alias: "w1", updatedAt: 10 }),
      ]),
    ]),
    clock: fake.clock,
  });
  assert.deepEqual(outcome, {
    kind: "ready",
    sessionId: "session-new",
    alias: "w1",
  });
  assert.equal(fake.sleeps(), 1);
});

test("基线排除: 拉起前已存在的会话不算命中", () => {
  const now = 1_000;
  const hit = pickNewSession(
    [session("session-old", { updatedAt: 1 })],
    new Set(["session-old"]),
    now,
  );
  assert.equal(hit, undefined);
});

test("多条新会话: 取最早更新的一条（并发拉起时只能按差集猜）", () => {
  const hit = pickNewSession(
    [
      session("session-b", { updatedAt: 50, alias: "w2" }),
      session("session-a", { updatedAt: 10, alias: "w1" }),
    ],
    new Set([]),
    1_000,
  );
  assert.deepEqual(hit, {
    sessionId: "session-a",
    alias: "w1",
    updatedAt: 10,
  });
});

test("非 session 种类与已过期登记都不参与差集", () => {
  const now = 1_000;
  assert.equal(
    pickNewSession([session("queue-key", { kind: "queue" })], new Set(), now),
    undefined,
  );
  assert.equal(
    pickNewSession(
      [session("session-dead", { expiresAt: now - 1 })],
      new Set(),
      now,
    ),
    undefined,
  );
  assert.equal(
    pickNewSession(
      [session("session-live", { expiresAt: now + 1 })],
      new Set(),
      now,
    )?.sessionId,
    "session-live",
  );
});

test("快照没带持有者时经 aliasList 回填别名", async () => {
  const fake = makeClock();
  const aliases: readonly SyncAlias[] = [
    { alias: "w7", sessionId: "session-new", online: true },
  ];
  const outcome = await waitForReady({
    baseline: new Set<string>(),
    pollIntervalMs: 500,
    readyTimeoutMs: 5_000,
    readStatus: async () =>
      snapshot([session("session-new", { noHolders: true })]).resources,
    readAliases: async () => aliases,
    clock: fake.clock,
  });
  assert.deepEqual(outcome, {
    kind: "ready",
    sessionId: "session-new",
    alias: "w7",
  });
});

test("超时: 不抛错, 回原因并转 unclaimed（附屏尾诊断）", async () => {
  const fake = makeClock();
  const outcome = await waitForReady({
    baseline: new Set(["session-old"]),
    pollIntervalMs: 500,
    readyTimeoutMs: 1_000,
    readStatus: async () => snapshot([session("session-old")]).resources,
    readScreen: async () => "dsh: command not found\n$",
    clock: fake.clock,
  });
  assert.equal(outcome.kind, "timeout");
  if (outcome.kind !== "timeout") return;
  assert.match(outcome.reason, /就绪超时（1s/u);
  assert.match(outcome.reason, /unclaimed/u);
  assert.match(outcome.reason, /cSync\.report/u);
  assert.equal(outcome.screen, "dsh: command not found $");
  assert.equal(fake.at(), 1_000);
});

test("超时: 登记读取一直失败时原因里带最近一次失败", async () => {
  const fake = makeClock();
  const outcome = await waitForReady({
    baseline: new Set<string>(),
    pollIntervalMs: 500,
    readyTimeoutMs: 1_000,
    readStatus: async () => {
      throw new Error("c-sync: unavailable");
    },
    clock: fake.clock,
  });
  assert.equal(outcome.kind, "timeout");
  if (outcome.kind !== "timeout") return;
  assert.match(outcome.reason, /最近一次登记读取失败: c-sync: unavailable/u);
  assert.equal("screen" in outcome, false, "没给 readScreen 时不应有 screen 键");
});

test("读取抖动: 一轮失败后仍能在后续轮次命中", async () => {
  const fake = makeClock();
  let round = 0;
  const outcome = await waitForReady({
    baseline: new Set<string>(),
    pollIntervalMs: 500,
    readyTimeoutMs: 5_000,
    readStatus: async () => {
      round += 1;
      if (round === 1) throw new Error("瞬时失败");
      return snapshot([session("session-new", { alias: "w3" })]).resources;
    },
    clock: fake.clock,
  });
  assert.deepEqual(outcome, {
    kind: "ready",
    sessionId: "session-new",
    alias: "w3",
  });
});

test("取消: isCancelled 为真即停, 不继续轮询", async () => {
  const fake = makeClock();
  let cancelled = false;
  let reads = 0;
  const outcome = await waitForReady({
    baseline: new Set<string>(),
    pollIntervalMs: 500,
    readyTimeoutMs: 120_000,
    readStatus: async () => {
      reads += 1;
      cancelled = true;
      return [];
    },
    clock: fake.clock,
    isCancelled: () => cancelled,
  });
  assert.deepEqual(outcome, { kind: "cancelled" });
  assert.equal(reads, 1, "取消后不再读登记");
  assert.equal(fake.sleeps(), 1, "取消只发生在读完第一轮之后");
});
