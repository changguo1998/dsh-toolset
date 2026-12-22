// TUI/tests/herdr-status.test.ts — herdr 状态上报器单测（记录器 sender + 注入读面）
//
// 移植旧版 herdr-integration/tests/main.test.ts 的核心语义，并补充本轮新增的配置归一、
// 默认 readRoots、退出 release 与周期补发排期用例。全程注入记录器 sender / readRoots /
// readHerdrEnv / env，不连真实 socket、不触真实 herdr。

import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";

import {
  createHerdrStatusReporter,
  type HerdrStatusOptions,
  type HerdrStatusReporter,
  type RootAgentLike,
  type TuiHerdrConfig,
} from "../src/app/adapter/herdr-status.ts";
import type {
  HerdrHandshake,
  HerdrSender,
  SessionRef,
} from "../src/app/adapter/herdr-client.ts";
import { COMPACTING_MESSAGE } from "../src/app/adapter/herdr-state.ts";
import type { AgentState } from "../src/app/adapter/herdr-state.ts";

const HANDSHAKE: HerdrHandshake = {
  paneId: "p1",
  socketPath: "/tmp/herdr-test.sock",
  source: "dsh",
  agent: "dsh",
};

/** 记录 sender：同步记录所有上报；releaseSync 供 exit 路径用例断言。 */
class RecordingSender implements HerdrSender {
  sessions: Array<{ ref: SessionRef; source: string | undefined }> = [];
  states: Array<{ state: AgentState; message?: string }> = [];
  refs: Array<SessionRef | undefined> = [];
  releases = 0;
  releaseSyncCalls = 0;

  setSessionRef(ref: SessionRef | undefined): void {
    this.refs.push(ref);
  }

  async reportSession(ref: SessionRef, source?: string): Promise<void> {
    this.sessions.push({ ref, source });
  }

  async reportState(state: AgentState, message?: string): Promise<void> {
    this.states.push(message === undefined ? { state } : { state, message });
  }

  async release(): Promise<void> {
    this.releases += 1;
  }

  releaseSync(): void {
    this.releaseSyncCalls += 1;
  }
}

/** 不带 releaseSync 的最小 sender（验证可选方法缺省时 exit 路径安全）。 */
class MinimalSender implements HerdrSender {
  releases = 0;

  setSessionRef(_ref: SessionRef | undefined): void {}

  async reportSession(_ref: SessionRef, _source?: string): Promise<void> {}

  async reportState(_state: AgentState, _message?: string): Promise<void> {}

  async release(): Promise<void> {
    this.releases += 1;
  }
}

/** 轮询谓词直到成立或超时（定时器有抖动，避免定长 sleep 造成偶发失败）。 */
async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return true;
}

interface ScheduledInterval {
  fn: () => void;
  ms: number;
  stopped: boolean;
}

/** 假排期器：记录注册的间隔与回调，不启真实定时器。 */
function fakeScheduler(): {
  intervals: ScheduledInterval[];
  scheduleInterval: (fn: () => void, ms: number) => () => void;
} {
  const intervals: ScheduledInterval[] = [];
  return {
    intervals,
    scheduleInterval: (fn: () => void, ms: number): (() => void) => {
      const entry: ScheduledInterval = { fn, ms, stopped: false };
      intervals.push(entry);
      return (): void => {
        entry.stopped = true;
      };
    },
  };
}

type ExitListener = (...args: unknown[]) => unknown;

interface StartOptions {
  ctx?: unknown;
  roots?: RootAgentLike[];
  config?: TuiHerdrConfig;
  /** false → 注入的 readHerdrEnv 返回 undefined（模拟未握手） */
  enabled?: boolean;
  sender?: RecordingSender;
  readRoots?: () => RootAgentLike[];
  readHerdrEnv?: (env: NodeJS.ProcessEnv) => HerdrHandshake | undefined;
  env?: NodeJS.ProcessEnv;
  activeSessionId?: () => string | null | undefined;
  scheduleInterval?: (fn: () => void, ms: number) => () => void;
  now?: () => number;
  warn?: (message: string) => void;
  /** true 时不注入 readHerdrEnv（走真实握手读取） */
  useDefaultHandshake?: boolean;
  /** true 时不注入 readRoots（走 ctx.agents 默认读取） */
  useDefaultRoots?: boolean;
}

interface Harness {
  reporter: HerdrStatusReporter;
  sender: RecordingSender;
  roots: RootAgentLike[];
  warns: string[];
  /** 创建期间新登记的 process exit 原始监听（once 包装） */
  newExitListeners: ExitListener[];
}

/** 起一个上报器：默认注入记录器 sender、可变根列表、readHerdrEnv=握手、fake 告警出口。 */
function startReporter(t: TestContext, options: StartOptions = {}): Harness {
  const roots = options.roots ?? [];
  const sender = options.sender ?? new RecordingSender();
  const warns: string[] = [];
  const reporterOptions: HerdrStatusOptions = {
    ctx: options.ctx ?? {},
    config: options.config ?? { refreshIntervalMs: 0 },
    env: options.env ?? {},
    warn:
      options.warn ??
      ((message: string): void => {
        warns.push(message);
      }),
    sender,
  };
  if (!options.useDefaultHandshake) {
    reporterOptions.readHerdrEnv =
      options.readHerdrEnv ??
      ((_env: NodeJS.ProcessEnv): HerdrHandshake | undefined =>
        options.enabled === false ? undefined : HANDSHAKE);
  }
  if (!options.useDefaultRoots) {
    reporterOptions.readRoots = options.readRoots ?? (() => roots);
  }
  if (options.activeSessionId !== undefined) {
    reporterOptions.activeSessionId = options.activeSessionId;
  }
  if (options.scheduleInterval !== undefined) {
    reporterOptions.scheduleInterval = options.scheduleInterval;
  }
  if (options.now !== undefined) {
    reporterOptions.now = options.now;
  }

  const beforeExit = new Set<Function>(process.rawListeners("exit"));
  const reporter = createHerdrStatusReporter(reporterOptions);
  const newExitListeners = (
    process.rawListeners("exit") as ExitListener[]
  ).filter((listener) => !beforeExit.has(listener));
  t.after(() => {
    reporter.dispose();
  });
  return { reporter, sender, roots, warns, newExitListeners };
}

/** 卸下本轮测试中记录的全部 exit 监听（防止用例失败后残留）。 */
function removeExitListeners(listeners: readonly ExitListener[]): void {
  for (const listener of listeners) {
    process.removeListener("exit", listener);
  }
}

describe("握手与空转", () => {
  test("握手未启用：enabled:false 空转，不排期、不挂 exit 监听、不发送", async (t) => {
    const schedule = fakeScheduler();
    const { reporter, sender, newExitListeners } = startReporter(t, {
      enabled: false,
      roots: [{ session: { id: "s1" }, status: "running" }],
      config: {},
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.equal(reporter.enabled, false);
    assert.equal(schedule.intervals.length, 0, "无定时器");
    assert.equal(newExitListeners.length, 0, "无 exit 监听");
    assert.deepEqual(sender.sessions, []);
    assert.deepEqual(sender.states, []);
    assert.equal(sender.releases, 0);

    // 事件与 dispose 全部 no-op
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { reason: "blocked" } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    reporter.onActiveSession("s1");
    reporter.onActiveSession(null);
    reporter.dispose();
    reporter.dispose();
    assert.deepEqual(sender.sessions, []);
    assert.deepEqual(sender.states, []);
    assert.equal(sender.releases, 0);
    assert.equal(sender.releaseSyncCalls, 0);
  });

  test("握手未启用：trackBlocked 直接执行 run，结果与异常原样透传", async (t) => {
    const { reporter, sender } = startReporter(t, { enabled: false });
    assert.equal(reporter.enabled, false);
    assert.equal(
      await reporter.trackBlocked(
        "approval",
        "waiting for approval",
        async () => 42,
      ),
      42,
    );
    const boom = new Error("boom");
    await assert.rejects(
      reporter.trackBlocked("approval", "waiting for approval", async () => {
        throw boom;
      }),
      (error: unknown) => error === boom,
    );
    await assert.rejects(
      reporter.trackBlocked("approval", "waiting for approval", () => {
        throw boom;
      }),
      (error: unknown) => error === boom,
    );
    assert.deepEqual(sender.states, []);
    assert.equal(sender.releases, 0);
  });

  test("握手未启用：非法配置也不告警（整段空转）", (t) => {
    const { reporter, warns } = startReporter(t, {
      enabled: false,
      config: {
        source: "herdr:own",
        agent: "",
        attemptTimeoutMs: 0,
        refreshIntervalMs: -1,
      },
    });
    assert.equal(reporter.enabled, false);
    assert.deepEqual(warns, []);
  });

  test("默认握手读取：env 缺 HERDR_* 或不全时空转", (t) => {
    const envs: NodeJS.ProcessEnv[] = [
      {},
      { HERDR_ENV: "1", HERDR_PANE_ID: "p1" },
      { HERDR_ENV: "1", HERDR_SOCKET_PATH: "/tmp/herdr-test.sock" },
      {
        HERDR_ENV: "0",
        HERDR_SOCKET_PATH: "/tmp/herdr-test.sock",
        HERDR_PANE_ID: "p1",
      },
    ];
    for (const env of envs) {
      const { reporter, sender, newExitListeners } = startReporter(t, {
        useDefaultHandshake: true,
        env,
        roots: [{ session: { id: "s1" }, status: "running" }],
      });
      assert.equal(reporter.enabled, false);
      assert.equal(newExitListeners.length, 0);
      assert.deepEqual(sender.states, []);
      reporter.dispose();
    }
  });

  test("默认握手读取：HERDR_* 齐全时启用（sender 注入，不连 socket）", (t) => {
    const { reporter, sender } = startReporter(t, {
      useDefaultHandshake: true,
      env: {
        HERDR_ENV: "1",
        HERDR_SOCKET_PATH: "/tmp/herdr-test.sock",
        HERDR_PANE_ID: "p1",
      },
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    assert.equal(reporter.enabled, true);
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });
});

describe("配置归一与告警", () => {
  test("合法配置不告警，周期补发按配置间隔排期", (t) => {
    const schedule = fakeScheduler();
    const { reporter, warns } = startReporter(t, {
      config: {
        source: "custom-src",
        agent: "custom-agent",
        attemptTimeoutMs: 250,
        refreshIntervalMs: 1234,
      },
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.equal(reporter.enabled, true);
    assert.deepEqual(warns, []);
    assert.equal(schedule.intervals.length, 1);
    assert.equal(schedule.intervals[0]?.ms, 1234);
    reporter.dispose();
    assert.equal(schedule.intervals[0]?.stopped, true);
  });

  test("缺省配置：refreshIntervalMs 缺省 20000，不告警", (t) => {
    const schedule = fakeScheduler();
    const { warns } = startReporter(t, {
      config: {},
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.deepEqual(warns, []);
    assert.equal(schedule.intervals.length, 1);
    assert.equal(schedule.intervals[0]?.ms, 20_000);
  });

  test("source 非法：告警一次并回退握手值", (t) => {
    for (const bad of ["", "herdr:", "herdr:own", 123]) {
      const { reporter, warns } = startReporter(t, {
        config: {
          source: bad as unknown as string,
          refreshIntervalMs: 0,
        },
      });
      assert.equal(warns.length, 1, `source=${String(bad)} 应告警一次`);
      assert.match(warns[0] ?? "", /herdr\.source/u);
      assert.match(warns[0] ?? "", /dsh/u, "回退握手值 dsh");
      reporter.dispose();
    }
  });

  test("agent 非法：告警一次并回退握手值", (t) => {
    for (const bad of ["", 123]) {
      const { reporter, warns } = startReporter(t, {
        config: { agent: bad as unknown as string, refreshIntervalMs: 0 },
      });
      assert.equal(warns.length, 1, `agent=${String(bad)} 应告警一次`);
      assert.match(warns[0] ?? "", /herdr\.agent/u);
      assert.match(warns[0] ?? "", /dsh/u, "回退握手值 dsh");
      reporter.dispose();
    }
  });

  test("attemptTimeoutMs 非法：告警一次并回退缺省 500", (t) => {
    for (const bad of [
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "500" as unknown as number,
    ]) {
      const { reporter, warns } = startReporter(t, {
        config: { attemptTimeoutMs: bad, refreshIntervalMs: 0 },
      });
      assert.equal(warns.length, 1, `attemptTimeoutMs=${String(bad)}`);
      assert.match(warns[0] ?? "", /herdr\.attemptTimeoutMs/u);
      assert.match(warns[0] ?? "", /500/u);
      reporter.dispose();
    }
  });

  test("refreshIntervalMs 非法：告警一次并回退缺省 20000（照常排期）", (t) => {
    for (const bad of [-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const schedule = fakeScheduler();
      const { reporter, warns } = startReporter(t, {
        config: { refreshIntervalMs: bad },
        scheduleInterval: schedule.scheduleInterval,
      });
      assert.equal(warns.length, 1, `refreshIntervalMs=${String(bad)}`);
      assert.match(warns[0] ?? "", /herdr\.refreshIntervalMs/u);
      assert.match(warns[0] ?? "", /20000/u);
      assert.equal(schedule.intervals.length, 1);
      assert.equal(schedule.intervals[0]?.ms, 20_000);
      reporter.dispose();
    }
  });

  test("refreshIntervalMs: 0 合法：不告警、不排期", (t) => {
    const schedule = fakeScheduler();
    const { reporter, warns } = startReporter(t, {
      config: { refreshIntervalMs: 0 },
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.deepEqual(warns, []);
    assert.equal(schedule.intervals.length, 0);
    reporter.dispose();
  });

  test("四项同时非法：各告警一次并回退缺省", (t) => {
    const schedule = fakeScheduler();
    const { reporter, warns } = startReporter(t, {
      config: {
        source: "herdr:x",
        agent: "",
        attemptTimeoutMs: -2,
        refreshIntervalMs: Number.NaN,
      },
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.equal(warns.length, 4);
    assert.deepEqual(
      warns.map((message) => /herdr\.(\w+)/u.exec(message)?.[1]),
      ["source", "agent", "attemptTimeoutMs", "refreshIntervalMs"],
    );
    assert.equal(schedule.intervals[0]?.ms, 20_000);
    reporter.dispose();
  });

  test("未注入 warn：非法配置告警写 stderr 的 [tui] warn: 行", () => {
    const chunks: string[] = [];
    const original = process.stderr.write;
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      chunks.push(
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
      );
      return true;
    }) as typeof process.stderr.write;
    let reporter: HerdrStatusReporter | undefined;
    try {
      reporter = createHerdrStatusReporter({
        ctx: {},
        config: { attemptTimeoutMs: 0, refreshIntervalMs: 0 },
        env: {},
        sender: new RecordingSender(),
        readHerdrEnv: () => HANDSHAKE,
        readRoots: () => [],
      });
    } finally {
      process.stderr.write = original;
      reporter?.dispose();
    }
    const output = chunks.join("");
    assert.match(output, /^\[tui\] warn: herdr\.attemptTimeoutMs 非法/u);
    assert.equal(output.includes("[tui] [tui]"), false);
  });
});

describe("启动同步与默认 readRoots", () => {
  test("启动同步：既有根 agent running → 会话(startup) + working", (t) => {
    const { sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);
    assert.deepEqual(sender.refs, [{ id: "s1" }]);
  });

  test("启动同步：既有根 agent idle → 会话(startup) + idle", (t) => {
    const { sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "idle" }]);
  });

  test("启动同步：无根 agent 只强制上报 idle，不上报会话", (t) => {
    const { sender } = startReporter(t, { roots: [] });
    assert.deepEqual(sender.sessions, []);
    assert.deepEqual(sender.states, [{ state: "idle" }]);
  });

  test("启动同步：根 agent 缺会话 id 时不上报会话，只上报状态", (t) => {
    const { sender } = startReporter(t, { roots: [{ status: "running" }] });
    assert.deepEqual(sender.sessions, []);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });

  test("启动同步：多个根 agent 逐一会话（仅首个带 startup），活跃取任一 running", (t) => {
    const { sender } = startReporter(t, {
      roots: [
        { session: { id: "r1" }, status: "idle" },
        { session: { id: "r2" }, status: "running" },
      ],
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "r1" }, source: "startup" },
      { ref: { id: "r2" }, source: undefined },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });

  test("启动同步：readRoots 抛错按无根处理（不抛出、上报 idle）", (t) => {
    const { reporter, sender } = startReporter(t, {
      readRoots: () => {
        throw new Error("roots boom");
      },
    });
    assert.equal(reporter.enabled, true);
    assert.deepEqual(sender.sessions, []);
    assert.deepEqual(sender.states, [{ state: "idle" }]);
  });

  test("默认 readRoots：按 rc.4 origin / delegationDepth 排除子代理，rewind / side / 普通均算根", (t) => {
    const all: RootAgentLike[] = [
      { session: { id: "root-1" }, status: "idle" },
      {
        session: {
          id: "child-origin",
          header: { origin: "subagent", parentSession: "root-1" },
        },
        status: "running",
      },
      {
        session: {
          id: "child-depth",
          header: { delegationDepth: 1, parentSession: "root-1" },
        },
        status: "running",
      },
      {
        session: {
          id: "rewind-1",
          header: {
            origin: "rewind",
            parentSession: "root-1",
            delegationDepth: 0,
          },
        },
        status: "idle",
      },
      {
        session: {
          id: "side-1",
          header: {
            origin: "side",
            parentSession: "root-1",
            delegationDepth: 0,
          },
        },
        status: "idle",
      },
      // 仅带 parentSession（无 subagent 标记）按 rc.4 契约仍算根：
      // parentSession 也用于 side / rewind 子会话，不能据此判子代理。
      {
        session: { id: "plain-1", header: { parentSession: "root-1" } },
        status: "idle",
      },
    ];
    const ctx = {
      get: (name: string) =>
        name === "agents" ? { list: () => all } : undefined,
    };
    const { reporter, sender } = startReporter(t, {
      useDefaultRoots: true,
      ctx,
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "root-1" }, source: "startup" },
      { ref: { id: "rewind-1" }, source: undefined },
      { ref: { id: "side-1" }, source: undefined },
      { ref: { id: "plain-1" }, source: undefined },
    ]);
    assert.deepEqual(
      sender.states,
      [{ state: "idle" }],
      "子代理 running 不翻转（origin / delegationDepth 均排除）",
    );

    // rewind 根 running 计入活跃度；迟到的子代理事件不换会话、不翻转
    all[3] = {
      session: {
        id: "rewind-1",
        header: {
          origin: "rewind",
          parentSession: "root-1",
          delegationDepth: 0,
        },
      },
      status: "running",
    };
    reporter.onAgentStatus({
      agent: { session: { id: "child-origin" } },
      status: "running",
    });
    assert.deepEqual(sender.states.at(-1), { state: "working" });
    assert.equal(sender.sessions.length, 4, "子代理会话未被采纳");

    // 根回 idle、子代理仍 running → 面板跟随根回 idle
    all[3] = {
      session: {
        id: "rewind-1",
        header: {
          origin: "rewind",
          parentSession: "root-1",
          delegationDepth: 0,
        },
      },
      status: "idle",
    };
    reporter.onAgentStatus({
      agent: { session: { id: "child-depth" } },
      status: "running",
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("默认 readRoots：兼容 agents.roots()（优先于 list）", (t) => {
    const rootsList: RootAgentLike[] = [
      { session: { id: "root-r" }, status: "running" },
    ];
    const list: RootAgentLike[] = [
      { session: { id: "root-l" }, status: "idle" },
    ];
    const ctx = {
      get: (name: string) =>
        name === "agents"
          ? { roots: () => rootsList, list: () => list }
          : undefined,
    };
    const { sender } = startReporter(t, { useDefaultRoots: true, ctx });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "root-r" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });

  test("默认 readRoots：roots() 返回非数组时回落 list()", (t) => {
    const ctx = {
      get: () => ({
        roots: () => null,
        list: () => [{ session: { id: "root-l" }, status: "running" }],
      }),
    };
    const { sender } = startReporter(t, { useDefaultRoots: true, ctx });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "root-l" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });

  test("默认 readRoots：缺 agents 服务 / 非数组 / 抛错都回 []", (t) => {
    const cases: unknown[] = [
      {},
      { get: () => undefined },
      { get: () => ({}) },
      { get: () => ({ roots: () => null, list: () => null }) },
      { get: () => ({ list: () => "oops" }) },
      {
        get: () => {
          throw new Error("get boom");
        },
      },
      {
        get: () => ({
          list: () => {
            throw new Error("list boom");
          },
        }),
      },
      {
        get: () => ({
          roots: () => {
            throw new Error("roots boom");
          },
          list: () => [{ session: { id: "ignored" }, status: "running" }],
        }),
      },
    ];
    for (const ctx of cases) {
      const { reporter, sender } = startReporter(t, {
        useDefaultRoots: true,
        ctx,
      });
      assert.deepEqual(sender.sessions, [], "无会话上报");
      assert.deepEqual(sender.states, [{ state: "idle" }], "强制上报 idle");
      reporter.dispose();
    }
  });
});

describe("agent/status 投影", () => {
  test("agent/status：running → working，idle → idle，变化才上报", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    assert.equal(sender.states.length, 1);

    // 同状态事件 → 不上报
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    assert.equal(sender.states.length, 1);

    // 转 idle → 上报
    roots[0] = { session: { id: "s1" }, status: "idle" };
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "idle",
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
    assert.equal(sender.states.length, 2);

    // 再次 idle → 不重复
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "idle",
    });
    assert.equal(sender.states.length, 2);

    // 回 running → 上报 working
    roots[0] = { session: { id: "s1" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    assert.deepEqual(sender.states.at(-1), { state: "working" });
    assert.equal(sender.states.length, 3);
  });

  test("agent/status：活跃度取根 agent 全集实时状态（payload.status 不决定状态）", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    roots[0] = { session: { id: "s1" }, status: "idle" };
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("子 agent 状态事件被忽略（不翻转状态、不换会话）", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    const before = sender.states.length;
    // 子 agent running，根 agent 仍 idle
    reporter.onAgentStatus({
      agent: { session: { id: "child-1" } },
      status: "running",
    });
    assert.equal(sender.states.length, before);
    assert.equal(sender.sessions.length, 1);
    assert.deepEqual(sender.sessions[0], {
      ref: { id: "s1" },
      source: "startup",
    });
  });

  test("agent/status：payload 会话不在当前根列表 → 不采纳为新会话", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    reporter.onAgentStatus({
      agent: { session: { id: "s9" } },
      status: "running",
    });
    assert.equal(sender.sessions.length, 1);
    assert.deepEqual(sender.states, [{ state: "idle" }]);
  });

  test("agent/status：畸形载荷不抛出、不产生状态变化", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    const before = sender.states.length;
    for (const payload of [
      null,
      undefined,
      "oops",
      42,
      [],
      { agent: "not-object", status: 1 },
      { agent: { session: { id: 42 } }, status: "running" },
    ]) {
      assert.doesNotThrow(() => {
        reporter.onAgentStatus(payload);
      });
    }
    assert.equal(sender.states.length, before);
    assert.equal(sender.sessions.length, 1);
    // 缺字段对象也不抛；根仍 running → 保持 working
    assert.doesNotThrow(() => {
      reporter.onAgentStatus({});
    });
    assert.equal(sender.states.length, before);
  });

  test("agent/status：readRoots 抛错不掀翻处理，按无根 agent 回落 idle", (t) => {
    let fail = false;
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, {
      roots,
      readRoots: () => {
        if (fail) throw new Error("roots boom");
        return roots;
      },
    });
    assert.deepEqual(sender.states, [{ state: "working" }]);
    fail = true;
    assert.doesNotThrow(() => {
      reporter.onAgentStatus({
        agent: { session: { id: "s1" } },
        status: "running",
      });
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });
});

describe("trackBlocked 阻塞桥", () => {
  test("approval：pending → blocked（waiting for approval），沉降后回 working", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveRun!: (value: string) => void;
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<string>((resolve) => {
          resolveRun = resolve;
        }),
    );
    // begin 同步执行 → blocked 已上报
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    resolveRun("allowed-once");
    assert.equal(await pending, "allowed-once", "run 结果原样返回");
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("ask-user：pending → blocked（waiting for user），沉降后回 idle", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    let resolveRun!: (value: unknown) => void;
    const pending = reporter.trackBlocked(
      "ask-user",
      "waiting for user",
      () =>
        new Promise<unknown>((resolve) => {
          resolveRun = resolve;
        }),
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for user",
    });
    resolveRun({ answers: [] });
    await pending;
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("approval 被拒绝：同样解除阻塞且异常原样透传", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    const boom = new Error("rejected");
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      async () => {
        throw boom;
      },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    await assert.rejects(pending, (error: unknown) => error === boom);
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("run 同步抛错：finally 解除阻塞并透传异常", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    const before = sender.states.length;
    const boom = new Error("sync boom");
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () => {
        throw boom;
      },
    );
    // run 同步抛错时，begin / end 都在返回 promise 前同步执行完（异常仍以 rejection 透传）
    assert.deepEqual(sender.states.slice(before), [
      { state: "blocked", message: "waiting for approval" },
      { state: "working" },
    ]);
    await assert.rejects(pending, (error: unknown) => error === boom);
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("并发阻塞：ask-user + approval 同时 pending，全部解除才释放", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveUser!: (value: unknown) => void;
    let resolveApproval!: (value: unknown) => void;
    const userPending = reporter.trackBlocked(
      "ask-user",
      "waiting for user",
      () =>
        new Promise<unknown>((resolve) => {
          resolveUser = resolve;
        }),
    );
    const approvalPending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<unknown>((resolve) => {
          resolveApproval = resolve;
        }),
    );
    // 两个来源都 begin → blocked（message 取最近一次 begin）
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    // 先解除一个 → 仍 blocked（另一个还在）
    resolveUser({ answers: [] });
    await userPending;
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    // 全部解除 → working
    resolveApproval("allowed-once");
    await approvalPending;
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("并发阻塞：同来源两次 pending 各自计数，全部解除才释放", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    const first = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<unknown>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const second = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<unknown>((resolve) => {
          resolveSecond = resolve;
        }),
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    resolveFirst("allowed-once");
    await first;
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    resolveSecond("rejected");
    await second;
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("blocked 优先于 working：running 下审批 pending 报 blocked，结算后回 working", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveApproval!: (value: string) => void;
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<string>((resolve) => {
          resolveApproval = resolve;
        }),
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    resolveApproval("rejected");
    await pending;
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("并发阻塞：approval + turn-blocked 同时存在，全部解除才释放", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveApproval!: (value: string) => void;
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<string>((resolve) => {
          resolveApproval = resolve;
        }),
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    // 两个来源都 begin → blocked（message 取最近一次 begin）
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });
    // 先解除 approval → 仍 blocked（turn-blocked 还在）
    resolveApproval("allowed-once");
    await pending;
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });
    // turn/start → 解除 turn-blocked → working
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/start", data: { turn: 2 } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });
});

describe("session/event：turn 与压缩", () => {
  test("turn/end{reason:'blocked'} → blocked，下一次 turn/start 解除", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    assert.deepEqual(sender.states.at(-1), { state: "working" });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/start", data: { turn: 2 } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("turn/end reason 联合兼容（{kind:'blocked'}）→ blocked，turn/start 回 idle", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: { kind: "blocked" } } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/start", data: { turn: 2 } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("turn/end 非 blocked / 畸形载荷忽略；无前置 begin 的 turn/start 不上报", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    const before = sender.states.length;

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "completed" } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      {
        type: "turn/end",
        data: {
          turn: 1,
          reason: { kind: "error", error: { code: "E", message: "m" } },
        },
      },
    );
    reporter.onSessionEvent({ id: "s1" }, null);
    reporter.onSessionEvent({ id: "s1" }, undefined);
    reporter.onSessionEvent({ id: "s1" }, "bad");
    reporter.onSessionEvent({ id: "s1" }, { type: 42 });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "assistant/attempt", data: {} },
    );
    reporter.onSessionEvent({ id: "s1" }, { type: "turn/end", data: null });
    reporter.onSessionEvent({ id: "s1" }, { type: "turn/end" });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { reason: { kind: 42 } } },
    );
    assert.equal(sender.states.length, before);

    // 无前置 blocked 的 turn/start → 无操作
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/start", data: { turn: 2 } },
    );
    assert.equal(sender.states.length, before);
  });

  test("压缩 start/end：idle 根 agent 压缩期报 working(compacting)，结束回落 idle", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("压缩期间根 agent running 仍带 compacting 文案，结束后回普通 working", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1" } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("压缩失败（end 带 error）同样回落", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s1" },
      {
        type: "compaction/end",
        data: { compactionId: "c1", turn: null, error: "boom" },
      },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("压缩中 turn 阻塞：blocked 优先，解除后回到压缩 working", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    // turn/end{blocked} → blocked 压过压缩的 working
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });
    // 压缩仍在途 → 解除阻塞后回到 working（带压缩文案）
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/start", data: { turn: 2 } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("子会话压缩被忽略（不翻转面板状态）", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    const before = sender.states.length;
    reporter.onSessionEvent(
      { id: "child-1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    reporter.onSessionEvent(
      { id: "child-1" },
      { type: "compaction/end", data: { compactionId: "c1", turn: null } },
    );
    assert.equal(sender.states.length, before);
  });

  test("压缩只认当前根会话：会话切换后旧会话压缩被忽略", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "idle",
    });
    const before = sender.states.length;
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    assert.equal(sender.states.length, before);
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
  });

  test("压缩会话 id 不可得时放行（首参缺 id / 当前会话未知）", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    // 当前根会话为 s1，事件首参取不到 id → 放行
    reporter.onSessionEvent(
      {},
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(null, {
      type: "compaction/end",
      data: { compactionId: "c1" },
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });

    // 当前会话引用未知（无根 agent）→ 任意会话的压缩均放行
    const idle = startReporter(t, { roots: [] });
    idle.reporter.onSessionEvent(
      { id: "any-session" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.deepEqual(idle.sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    idle.reporter.dispose();
  });

  test("未配对 end / 畸形压缩载荷不上报也不卡在 working；重复 start 幂等", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    const before = sender.states.length;

    // 无前置 start 的 end / 缺 compactionId / 非字符串 compactionId / data 缺失
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1", turn: null } },
    );
    reporter.onSessionEvent({ id: "s1" }, { type: "compaction/start" });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: 42 } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: null },
    );
    reporter.onSessionEvent({ id: "s1" }, { type: "compaction/prune" });
    reporter.onSessionEvent({ id: "s1" }, null);
    assert.equal(sender.states.length, before);

    // 重复 start 幂等；单个配对 end 即回落
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    assert.equal(sender.states.length, before + 1, "重复 start 不重复上报");
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1", turn: null } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
    assert.equal(
      sender.states.length,
      before + 2,
      "只有 start 与 end 各一次上报",
    );
  });

  test("两个压缩并发：仅全部 end 才回落；未配对 end 不误减", (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.equal(sender.states.at(-1)?.message, COMPACTING_MESSAGE);
    // 未配对 id 的 end 不影响在途集合
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "not-started" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c2", error: "boom" } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });
});

describe("会话上报与切换", () => {
  test("会话切换（新根 agent 换 id）→ 再次上报会话（startup 只首次）", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.refs, [{ id: "s1" }]);

    // resume / 切换至新会话
    roots[0] = { session: { id: "s2" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "running",
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
      { ref: { id: "s2" }, source: undefined },
    ]);
    assert.deepEqual(sender.refs, [{ id: "s1" }, { id: "s2" }]);

    // 同一会话再次事件 → 不重复上报
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "running",
    });
    assert.equal(sender.sessions.length, 2);
    assert.equal(sender.refs.length, 2);
  });

  test("会话切换伴随活跃度变化：会话与状态都更新", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "idle",
    });
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states, [{ state: "working" }, { state: "idle" }]);
  });
});

describe("活跃会话切换与陈旧状态修复", () => {
  test("onActiveSession：切换到空闲会话即时上报 session（不带 startup）且状态回落 idle", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);

    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onActiveSession("s2");
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
      { ref: { id: "s2" }, source: undefined },
    ]);
    assert.deepEqual(sender.refs, [{ id: "s1" }, { id: "s2" }]);
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("onActiveSession：相同 id、空串、null / undefined 均 no-op", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    const statesBefore = sender.states.length;
    const sessionsBefore = sender.sessions.length;
    const refsBefore = sender.refs.length;
    reporter.onActiveSession("s1");
    reporter.onActiveSession("");
    reporter.onActiveSession(null);
    reporter.onActiveSession(undefined);
    assert.equal(sender.states.length, statesBefore);
    assert.equal(sender.sessions.length, sessionsBefore);
    assert.equal(sender.refs.length, refsBefore);
  });

  test("onActiveSession：切换清 turn-blocked 并按根列表重算活跃度", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    // 切到空闲新会话：turn-blocked 清除 + 根列表无 running → idle
    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onActiveSession("s2");
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });

    // 新会话被阻塞后切到 running 会话：清阻塞并按根列表重算 → working
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "turn/end", data: { turn: 2, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });
    roots[0] = { session: { id: "s3" }, status: "running" };
    reporter.onActiveSession("s3");
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("onActiveSession：清 turn-blocked 但保留在途 approval 阻塞", async (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, { roots });
    let resolveApproval!: (value: string) => void;
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<string>((resolve) => {
          resolveApproval = resolve;
        }),
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    reporter.onActiveSession("s2");
    // turn-blocked 已清，但 approval 仍在途 → 保持 blocked（message 沿用最近一次 begin 文案）
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    resolveApproval("allowed-once");
    await pending;
    // approval 结算后全部解除；根 s1 仍 running → working
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("onActiveSession：切换清旧压缩，新会话压缩正常配对，旧 end 不误触发", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });

    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onActiveSession("s2");
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });

    // 旧会话压缩 end 迟到：旧集合已清且旧会话不是当前根 → 不上报、不误减
    const before = sender.states.length;
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1" } },
    );
    assert.equal(sender.states.length, before);

    // 新会话压缩照常进入 working(compacting)；单个配对 end 即回落 idle（旧 c1 未残留）
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/end", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("onActiveSession 与启动同步幂等：同 id 不重复上报；无根启动首次采纳带 startup", (t) => {
    // 启动同步已采纳 s1：onActiveSession(s1) 不重复上报
    const started = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    started.reporter.onActiveSession("s1");
    assert.deepEqual(started.sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.equal(started.sender.states.length, 1);
    started.reporter.dispose();

    // 无根启动（启动同步未采纳会话）：首次 onActiveSession 采纳并带 startup，重复同 id 幂等
    const empty = startReporter(t, { roots: [] });
    empty.reporter.onActiveSession("s2");
    assert.deepEqual(empty.sender.sessions, [
      { ref: { id: "s2" }, source: "startup" },
    ]);
    assert.equal(empty.sender.states.length, 1, "idle → idle 不重复上报状态");
    empty.reporter.onActiveSession("s2");
    assert.equal(empty.sender.sessions.length, 1);
    empty.reporter.onActiveSession("s3");
    assert.deepEqual(empty.sender.sessions, [
      { ref: { id: "s2" }, source: "startup" },
      { ref: { id: "s3" }, source: undefined },
    ]);
    assert.deepEqual(empty.sender.refs, [{ id: "s2" }, { id: "s3" }]);
    empty.reporter.dispose();
  });

  test("只认活跃会话：旧会话迟到 agent/status 不改回当前会话", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    let active = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);

    // App 已切到 s2（新根就位、旧根移除）；旧会话 s1 的 agent/status 迟到：
    // 开头自动同步到 s2，不采纳 payload 的旧会话 s1
    active = "s2";
    roots[0] = { session: { id: "s2" }, status: "idle" };
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "idle",
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
      { ref: { id: "s2" }, source: undefined },
    ]);
    assert.equal(sender.refs.at(-1)?.id, "s2");

    // 旧会话 s1 的 running 事件再次迟到：不切回、不翻转
    const statesBefore = sender.states.length;
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    assert.equal(sender.sessions.length, 2, "不切回旧会话 s1");
    assert.equal(sender.refs.length, 2);
    assert.equal(
      sender.states.length,
      statesBefore,
      "旧会话迟到事件不产生状态变化",
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("agent/status：payload 不是当前根但活跃会话在根列表里 → 采纳活跃会话", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    // 新会话 s2 成为当前根且 running；旧根 s1 已移除；旧 s1 的迟到事件先触发同步
    roots[0] = { session: { id: "s2" }, status: "running" };
    active = "s2";
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "idle",
    });
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("activeSessionId getter 在 agent/status 自动同步会话与状态", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    assert.deepEqual(sender.sessions, [
      { ref: { id: "s1" }, source: "startup" },
    ]);
    assert.deepEqual(sender.states, [{ state: "working" }]);

    roots[0] = { session: { id: "s2" }, status: "idle" };
    active = "s2";
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "idle",
    });
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states, [{ state: "working" }, { state: "idle" }]);
  });

  test("activeSessionId getter 在畸形 agent/status 载荷下仍先同步", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    roots[0] = { session: { id: "s2" }, status: "running" };
    active = "s2";
    reporter.onAgentStatus(null);
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("activeSessionId getter 在 session/event 自动同步并清旧压缩 / turn-blocked", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    // 旧会话进入压缩与 turn 阻塞
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { turn: 1, reason: "blocked" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });

    // App 切到 s2（新根 idle）；旧会话 s1 的压缩 end 迟到
    roots[0] = { session: { id: "s2" }, status: "idle" };
    active = "s2";
    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/end", data: { compactionId: "c1" } },
    );
    // 开头自动同步：采纳 s2、清 turn-blocked 与旧压缩 → idle；随后旧会话压缩 end 被忽略
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), { state: "idle" });

    // 新会话压缩照常进入 working(compacting)
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/end", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("session/event 自动同步后，新活跃会话的事件照常处理", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    roots[0] = { session: { id: "s2" }, status: "running" };
    active = "s2";
    // 事件来自新会话 s2：开头先同步到 s2，再按 s2 的压缩事件处理
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/start", data: { compactionId: "c2" } },
    );
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });
  });

  test("activeSessionId 缺失或为空时保持旧口径（payload 根会话可切换）", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    let active: string | null | undefined = null;
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    // active 为 null → 不触发自动切换；payload 会话在根列表里 → 采纳
    roots[0] = { session: { id: "s2" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "running",
    });
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s2" },
      source: undefined,
    });
    // active 为空串 → 同样走旧口径
    active = "";
    roots[0] = { session: { id: "s3" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s3" } },
      status: "running",
    });
    assert.deepEqual(sender.sessions.at(-1), {
      ref: { id: "s3" },
      source: undefined,
    });
  });

  test("activeSessionId getter 抛错安全忽略（不掀翻事件处理）", (t) => {
    const roots: RootAgentLike[] = [
      { session: { id: "s1" }, status: "running" },
    ];
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => {
        throw new Error("active boom");
      },
    });
    assert.doesNotThrow(() => {
      reporter.onAgentStatus({
        agent: { session: { id: "s1" } },
        status: "running",
      });
      reporter.onSessionEvent(
        { id: "s1" },
        { type: "turn/start", data: { turn: 1 } },
      );
    });
    assert.equal(sender.sessions.length, 1);
    assert.deepEqual(sender.states, [{ state: "working" }]);
  });

  test("dispose 后 onActiveSession 与 activeSessionId 自动同步均 no-op", (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    let active: string | null = "s1";
    const { reporter, sender } = startReporter(t, {
      roots,
      activeSessionId: () => active,
    });
    reporter.dispose();
    const statesBefore = sender.states.length;
    const sessionsBefore = sender.sessions.length;
    const refsBefore = sender.refs.length;

    reporter.onActiveSession("s2");
    roots[0] = { session: { id: "s2" }, status: "running" };
    active = "s2";
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "running",
    });
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "turn/end", data: { reason: "blocked" } },
    );
    assert.equal(sender.states.length, statesBefore);
    assert.equal(sender.sessions.length, sessionsBefore);
    assert.equal(sender.refs.length, refsBefore);
  });
});

describe("周期补发", () => {
  test("小间隔周期补发：同态也按当前状态原样重发（自愈）", async (t) => {
    const { sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
      config: { refreshIntervalMs: 10 },
    });
    assert.equal(sender.states.length, 1);
    assert.ok(
      await waitUntil(() => sender.states.length >= 3),
      `补发次数不足：${sender.states.length}`,
    );
    assert.deepEqual(sender.states.at(-1), { state: "idle" });
  });

  test("补发跟随当前状态（working 期间补发 working）", async (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, {
      roots,
      config: { refreshIntervalMs: 10 },
    });
    roots[0] = { session: { id: "s1" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s1" } },
      status: "running",
    });
    const afterChange = sender.states.length;
    assert.ok(await waitUntil(() => sender.states.length > afterChange));
    assert.deepEqual(sender.states.at(-1), { state: "working" });
  });

  test("补发内容随当前推导状态（压缩 / 阻塞带对应 message）", (t) => {
    const schedule = fakeScheduler();
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
      config: { refreshIntervalMs: 5000 },
      scheduleInterval: schedule.scheduleInterval,
    });
    const tick = (): void => {
      schedule.intervals[0]?.fn();
    };
    assert.equal(schedule.intervals.length, 1);
    assert.equal(schedule.intervals[0]?.ms, 5000);

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    const afterStart = sender.states.length;
    tick();
    assert.equal(sender.states.length, afterStart + 1, "force 跳过同态判断");
    assert.deepEqual(sender.states.at(-1), {
      state: "working",
      message: COMPACTING_MESSAGE,
    });

    reporter.onSessionEvent(
      { id: "s1" },
      { type: "turn/end", data: { reason: "blocked" } },
    );
    const afterBlocked = sender.states.length;
    tick();
    assert.equal(sender.states.length, afterBlocked + 1);
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for input",
    });
  });

  test("refreshIntervalMs: 0 关闭补发（不排期、不补发）", async (t) => {
    const schedule = fakeScheduler();
    const { sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
      config: { refreshIntervalMs: 0 },
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.equal(schedule.intervals.length, 0);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(sender.states.length, 1);
  });

  test("dispose 撤销排期：假排期停止标记 + 回调不再补发", async (t) => {
    const schedule = fakeScheduler();
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
      config: { refreshIntervalMs: 10 },
      scheduleInterval: schedule.scheduleInterval,
    });
    assert.equal(schedule.intervals.length, 1);
    reporter.dispose();
    assert.equal(schedule.intervals[0]?.stopped, true);
    const before = sender.states.length;
    // 即使排期回调被外部再次触发，dispose 后也不应再发送
    schedule.intervals[0]?.fn();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(sender.states.length, before);
  });

  test("dispose 后真实定时器不再补发", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
      config: { refreshIntervalMs: 10 },
    });
    reporter.dispose();
    const before = sender.states.length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(sender.states.length, before);
  });
});

describe("dispose 与退出释放", () => {
  test("dispose 后事件不再上报，trackBlocked 直接透传 run", async (t) => {
    const roots: RootAgentLike[] = [{ session: { id: "s1" }, status: "idle" }];
    const { reporter, sender } = startReporter(t, { roots });
    reporter.dispose();
    const statesBefore = sender.states.length;
    const sessionsBefore = sender.sessions.length;
    const refsBefore = sender.refs.length;

    // 根变化 + 新会话载荷 + session/event 均不再上报
    roots[0] = { session: { id: "s2" }, status: "running" };
    reporter.onAgentStatus({
      agent: { session: { id: "s2" } },
      status: "running",
    });
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "turn/end", data: { reason: "blocked" } },
    );
    reporter.onSessionEvent(
      { id: "s2" },
      { type: "compaction/start", data: { compactionId: "c1" } },
    );
    reporter.onSessionEvent({ id: "s2" }, { type: "turn/start" });
    assert.equal(sender.states.length, statesBefore);
    assert.equal(sender.sessions.length, sessionsBefore);
    assert.equal(sender.refs.length, refsBefore);

    // trackBlocked 透传 run：不报 blocked、不改结果 / 异常
    assert.equal(
      await reporter.trackBlocked(
        "approval",
        "waiting for approval",
        async () => "ok",
      ),
      "ok",
    );
    const boom = new Error("boom");
    await assert.rejects(
      reporter.trackBlocked("approval", "waiting for approval", async () => {
        throw boom;
      }),
      (error: unknown) => error === boom,
    );
    assert.equal(sender.states.length, statesBefore);
    assert.equal(sender.sessions.length, sessionsBefore);
  });

  test("dispose 后在途 trackBlocked 沉降时不再补发状态", async (t) => {
    const { reporter, sender } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "running" }],
    });
    let resolveRun!: (value: unknown) => void;
    const pending = reporter.trackBlocked(
      "approval",
      "waiting for approval",
      () =>
        new Promise<unknown>((resolve) => {
          resolveRun = resolve;
        }),
    );
    assert.deepEqual(sender.states.at(-1), {
      state: "blocked",
      message: "waiting for approval",
    });
    reporter.dispose();
    const before = sender.states.length;
    resolveRun("allowed-once");
    await pending;
    assert.equal(sender.states.length, before, "dispose 后 finally 不再补发");
  });

  test("dispose 异步 release 恰好一次（幂等），移除 exit 监听且不走 releaseSync", (t) => {
    const { reporter, sender, newExitListeners } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    assert.equal(newExitListeners.length, 1, "创建时挂一个 exit 监听");
    assert.equal(sender.releases, 0);

    reporter.dispose();
    assert.equal(sender.releases, 1);
    assert.equal(sender.releaseSyncCalls, 0, "卸载路径不走同步 release");
    const addedRaw = newExitListeners[0];
    assert.ok(addedRaw !== undefined);
    assert.equal(
      process.rawListeners("exit").includes(addedRaw),
      false,
      "exit 监听已移除",
    );

    reporter.dispose();
    assert.equal(sender.releases, 1, "重复 dispose 不再 release");
    removeExitListeners(newExitListeners);
  });

  test("进程 exit：同步 releaseSync，随后 dispose 不再异步 release", (t) => {
    const { reporter, sender, newExitListeners } = startReporter(t, {
      roots: [{ session: { id: "s1" }, status: "idle" }],
    });
    const rawExit = newExitListeners[0];
    assert.ok(rawExit !== undefined, "应登记 exit 监听");
    rawExit();
    assert.equal(sender.releaseSyncCalls, 1);
    assert.equal(sender.releases, 0, "退出路径不走异步 release");
    // once：原始包装自移除
    assert.equal(process.rawListeners("exit").includes(rawExit), false);

    reporter.dispose();
    assert.equal(sender.releases, 0, "已 exiting：dispose 不重复 release");
    assert.equal(sender.releaseSyncCalls, 1);
    removeExitListeners(newExitListeners);
  });

  test("进程 exit：sender 无 releaseSync 时安全空转", (t) => {
    const sender = new MinimalSender();
    const beforeExit = new Set<Function>(process.rawListeners("exit"));
    const reporter = createHerdrStatusReporter({
      ctx: {},
      config: { refreshIntervalMs: 0 },
      env: {},
      warn: () => {},
      sender,
      readHerdrEnv: () => HANDSHAKE,
      readRoots: () => [],
    });
    t.after(() => {
      reporter.dispose();
    });
    const added = (process.rawListeners("exit") as ExitListener[]).filter(
      (listener) => !beforeExit.has(listener),
    );
    assert.equal(added.length, 1);
    const rawExit = added[0];
    assert.ok(rawExit !== undefined);
    assert.doesNotThrow(() => {
      rawExit();
    });
    reporter.dispose();
    assert.equal(sender.releases, 0, "已 exiting：不再异步 release");
    removeExitListeners(added);
  });
});
