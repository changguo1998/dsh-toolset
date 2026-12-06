/**
 * 用例：真 Redis 联调（同进程两服务面 + 真跨进程）。
 *
 * 前置: `redis-cli -u redis://127.0.0.1:6379/0 ping` 退出码 0 且回 `PONG`; 不满足时整组跳过
 *   （`IMPLEMENTATION.md` 4.3 第 3 条）。
 * 判据: 两会话互发可收; 启动清空挡掉更早的消息; 同一收件箱连读两次按消息 id 去重; 退出清理
 *   把发给已退出会话的登记从键空间里摘掉; 别名解析跨进程准确。
 * 边界: 真 cSync 实例经 `@dsh-toolset/c-sync` 的公共入口取值（只在本用例内, 不进 `src/`）;
 *   跨进程子进程见 `c-channel/tests/helpers/peer.ts`。
 */

import assert from "node:assert/strict";
import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { createCSyncService } from "@dsh-toolset/c-sync";

import { resolveConfig } from "../src/config.ts";
import { formatSeq } from "../src/message.ts";
import { CChannelService } from "../src/service.ts";
import { FakeSessions, topSession } from "./helpers/fakes.ts";

/** 用例使用的 Redis 地址（与缺省一致）。 */
const REDIS_URL =
  process.env["CCHANNEL_TEST_REDIS_URL"] ?? "redis://127.0.0.1:6379/0";

/** 每次运行独立的键前缀, 避免与别的用例互相看到。 */
const KEY_PREFIX = `c-channel/live-test/${process.pid.toString(36)}${Date.now().toString(36)}/`;

/** Redis 可达性前置（按 `TASKS.md` 任务 11 的命令）。 */
function redisPing(): boolean {
  const result = spawnSync("redis-cli", ["-u", REDIS_URL, "ping"], {
    encoding: "utf8",
    timeout: 5_000,
  });
  return result.status === 0 && result.stdout.trim() === "PONG";
}

/** 删掉本次前缀下的全部键（用例收尾用）。 */
function clearPrefix(): void {
  const scan = spawnSync(
    "redis-cli",
    ["-u", REDIS_URL, "--scan", "--pattern", `${KEY_PREFIX}*`],
    { encoding: "utf8", timeout: 10_000 },
  );
  const keys = scan.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (keys.length === 0) return;
  spawnSync("redis-cli", ["-u", REDIS_URL, "del", ...keys], {
    encoding: "utf8",
    timeout: 10_000,
  });
}

const reachable = redisPing();
const skipReason = "Redis 不可达（redis-cli ping 非 0 或非 PONG）, 记未执行";
const skip: false | string = reachable ? false : skipReason;

/** 建一套真 cSync + 服务面（同一 Redis、同一键前缀 = 同一个跨进程键空间）。 */
function makePeer(options: { sessionId: string; sessions?: FakeSessions }): {
  service: CChannelService;
  sync: ReturnType<typeof createCSyncService>;
} {
  const sync = createCSyncService(
    { redisUrl: REDIS_URL, keyPrefix: KEY_PREFIX, pollIntervalMs: 20 },
    { warn: () => undefined },
  );
  const service = new CChannelService({
    config: resolveConfig({
      sessionId: options.sessionId,
      keyPrefix: KEY_PREFIX,
    }),
    warn: () => undefined,
    warnOnce: () => undefined,
    getSync: () => sync,
    getSessions: () => options.sessions,
  });
  return { service, sync };
}

/** 起一个跨进程子进程并等它报到。 */
async function startPeerChild(sessionId: string): Promise<{
  child: ChildProcessWithoutNullStreams;
  alias: string;
  inbox(): Promise<readonly { id: string; text: string }[]>;
  stop(): Promise<void>;
}> {
  const here = dirname(fileURLToPath(import.meta.url));
  const entry = resolve(here, "helpers/peer.ts");
  const child = spawn(
    process.execPath,
    ["--experimental-transform-types", entry],
    {
      env: {
        ...process.env,
        CCHANNEL_REDIS_URL: REDIS_URL,
        CCHANNEL_KEY_PREFIX: KEY_PREFIX,
        CCHANNEL_SESSION_ID: sessionId,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const pending = new Map<
    string,
    Array<(payload: Record<string, unknown>) => void>
  >();
  const buffered: Record<string, unknown>[] = [];
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      if (line === "") continue;
      const payload = JSON.parse(line) as Record<string, unknown>;
      const waiters = pending.get(String(payload["type"]));
      if (waiters !== undefined && waiters.length > 0) {
        const waiter = waiters.shift();
        waiter?.(payload);
      } else {
        buffered.push(payload);
      }
    }
  });
  const waitFor = (
    type: string,
    timeoutMs = 10_000,
  ): Promise<Record<string, unknown>> => {
    const ready = buffered.findIndex((payload) => payload["type"] === type);
    if (ready >= 0) {
      const [payload] = buffered.splice(ready, 1);
      return Promise.resolve(payload ?? {});
    }
    return new Promise((accept, reject) => {
      const list = pending.get(type) ?? [];
      list.push(accept);
      pending.set(type, list);
      setTimeout(
        () => reject(new Error(`peer 未回 ${type}`)),
        timeoutMs,
      ).unref?.();
    });
  };
  const ready = await waitFor("ready");
  return {
    child,
    alias: String(ready["alias"]),
    async inbox() {
      child.stdin.write("receive\n");
      const payload = await waitFor("inbox");
      return (payload["messages"] ?? []) as readonly {
        id: string;
        text: string;
      }[];
    },
    async stop() {
      child.stdin.write("exit\n");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill();
          resolve();
        }, 5_000);
        timer.unref?.();
        child.on("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

test.after(() => {
  if (reachable) clearPrefix();
});

test("前置: Redis 可达（redis-cli ping 回 PONG）", (t) => {
  if (!reachable) {
    process.stdout.write(`live-skip: ${skipReason}\n`);
    t.diagnostic(skipReason);
    return;
  }
  t.diagnostic(`Redis 可达: ${REDIS_URL}`);
});

test("同进程两服务面: A 发给 B, B 收到同一 id 与正文", { skip }, async () => {
  const sessions = new FakeSessions({
    "s-a": topSession("s-a"),
    "s-b": topSession("s-b"),
  });
  const a = makePeer({ sessionId: "s-a", sessions });
  const b = makePeer({ sessionId: "s-b", sessions });
  try {
    await a.sync.report("s-a");
    await b.service.receive(); // B 先启动: 收件箱清空
    const id = await a.service.send({ target: "s-b", text: "跨服务面投递" });
    const messages = await b.service.receive();
    assert.deepEqual(
      messages.map((message) => message.id),
      [id],
    );
    assert.equal(messages[0]?.from, "s-a");
    assert.equal(messages[0]?.text, "跨服务面投递");
    // 连读两次结果一致（按消息 id 去重, 读取不删）。
    assert.deepEqual(await b.service.receive(), messages);
  } finally {
    await a.service.dispose();
    await b.service.dispose();
    await a.sync.dispose();
    await b.sync.dispose();
  }
});

test("启动清空: B 启动之前 A 发的消息, B 读不到", { skip }, async () => {
  const sessions = new FakeSessions({
    "s-a2": topSession("s-a2"),
    "s-b2": topSession("s-b2"),
  });
  const a = makePeer({ sessionId: "s-a2", sessions });
  const early = makePeer({ sessionId: "s-b2", sessions });
  const b = makePeer({ sessionId: "s-b2", sessions });
  try {
    await a.sync.report("s-a2");
    await a.service.send({ target: "s-b2", text: "启动前到达" });
    // B2 的启动位晚于这条消息。
    await new Promise((resolve) => setTimeout(resolve, 5));
    await b.service.receive();
    assert.deepEqual(await b.service.receive(), [], "启动清空挡掉更早的消息");
    // 启动之后到达的消息照常读到。
    const id = await a.service.send({ target: "s-b2", text: "启动后到达" });
    assert.deepEqual(
      (await b.service.receive()).map((message) => message.id),
      [id],
    );
  } finally {
    await early.service.dispose();
    await a.service.dispose();
    await b.service.dispose();
    await a.sync.dispose();
    await b.sync.dispose();
    await early.sync.dispose();
  }
});

test("退出清理: 目标退出后发给它的登记从键空间摘掉", { skip }, async () => {
  const sessions = new FakeSessions({ "s-b3": topSession("s-b3") });
  const a = makePeer({ sessionId: "s-a3", sessions });
  try {
    await a.sync.report("s-a3");
    await a.service.send({ target: "s-b3", text: "发给本地目标" });
    const key = `${KEY_PREFIX}s-b3/${formatSeq(1)}`;
    const before = await a.sync.status({ kind: "queue", key });
    assert.equal(before.resources.length, 1);

    sessions.remove("s-b3");
    await a.service.sweepExited();
    const after = await a.sync.status({ kind: "queue", key });
    assert.equal(after.resources.length, 0, "登记从跨进程键空间摘掉");
  } finally {
    await a.service.dispose();
    await a.sync.dispose();
  }
});

test(
  "跨进程: 父进程发给子进程, 子进程收件箱读到; 别名解析跨进程准确",
  { skip, timeout: 60_000 },
  async () => {
    const peerId = "s-peer-live";
    const sessions = new FakeSessions({
      "s-parent-live": topSession("s-parent-live"),
    });
    const parent = makePeer({ sessionId: "s-parent-live", sessions });
    const child = await startPeerChild(peerId);
    try {
      const resolved = await parent.service.lookup(child.alias);
      assert.equal(resolved?.sessionId, peerId);
      assert.equal(resolved?.online, true);

      const id = await parent.service.send({
        target: child.alias,
        text: "跨进程投递",
      });
      const inbox = await child.inbox();
      assert.deepEqual(
        inbox.map((message) => message.id),
        [id],
      );
      assert.equal(inbox[0]?.text, "跨进程投递");
      // 再读一次仍只有这一条（按消息 id 去重）。
      assert.deepEqual(
        (await child.inbox()).map((message) => message.id),
        [id],
      );
    } finally {
      await child.stop();
      await parent.service.dispose();
      await parent.sync.dispose();
    }
  },
);

test(
  "跨进程: 发给已退出 / 不存在的会话直接报错",
  { skip, timeout: 60_000 },
  async () => {
    const sessions = new FakeSessions({
      "s-parent-live2": topSession("s-parent-live2"),
    });
    const parent = makePeer({ sessionId: "s-parent-live2", sessions });
    const child = await startPeerChild("s-peer-live2");
    try {
      const alias = child.alias;
      await child.stop();
      await new Promise((resolve) => setTimeout(resolve, 20));
      await assert.rejects(
        parent.service.send({ target: alias, text: "发不出去" }),
        (error: unknown) =>
          error instanceof Error &&
          error.message.startsWith("c-channel:") &&
          /不在线/u.test(error.message),
      );
      await assert.rejects(
        parent.service.send({ target: "s-ghost", text: "发不出去" }),
        (error: unknown) =>
          error instanceof Error && /不在线/u.test(error.message),
      );
    } finally {
      await parent.service.dispose();
      await parent.sync.dispose();
    }
  },
);
