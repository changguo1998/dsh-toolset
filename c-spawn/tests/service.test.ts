/**
 * 任务 7 用例：`spawn` / `kill` 装配。
 *
 * 判据: `spawn` 串行加 `maxLive` 上限, 通道失败抛 `c-spawn:` 起头的错误（fail-closed）,
 * 已开 tab 但未上报就绪不抛错、记录转 `unclaimed`; `kill` 先关 tab 再清本地登记并调一次
 * `cSync.aliasClear`; 卸载撤销后台等待并清空登记。口径见 `PLAN.md` 第 5 节已定口径与
 * 第 6 节第 2 至 5 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type {
  CSync,
  SyncAlias,
  SyncResourceSnapshot,
} from "@dsh-toolset/c-sync";

import type { ResolvedCSpawnConfig } from "../src/config.ts";
import { ChannelError, type HerdrChannel } from "../src/herdr.ts";
import { apply } from "../src/index.ts";
import type { Clock } from "../src/ready.ts";
import { SpawnRegistry } from "../src/registry.ts";
import { CSpawnService } from "../src/service.ts";

/** 假通道可注入的失败点。 */
type ChannelFailure = "create" | "run" | "send" | "close";

/** 假通道的调用记录。 */
interface ChannelCalls {
  sequence: string[];
  createTab: Array<{ cwd: string; label: string }>;
  runPane: Array<{ paneId: string; command: string }>;
  sendPrompt: Array<{ paneId: string; text: string }>;
  closeTab: string[];
  readPane: string[];
}

/** 造假通道（断点注入 + 调用记录）。 */
function makeFakeChannel(
  options: {
    available?: boolean;
    fail?: readonly ChannelFailure[];
    pid?: number | undefined;
    screen?: string | undefined;
    /** `false` = 等就绪标记超时（缺省视为等到了）。 */
    promptReady?: boolean;
  } = {},
): { channel: HerdrChannel; calls: ChannelCalls } {
  const failSet = new Set(options.fail ?? []);
  const calls: ChannelCalls = {
    sequence: [],
    createTab: [],
    runPane: [],
    sendPrompt: [],
    closeTab: [],
    readPane: [],
  };
  const available = options.available !== false;
  const pid = "pid" in options ? options.pid : 4242;
  let seq = 0;
  const channel: HerdrChannel = {
    binPath: available ? "/opt/herdr/bin/herdr" : undefined,
    socketPath: "/tmp/herdr-test.sock",
    assertAvailable(): void {
      if (!available) {
        throw new ChannelError(
          "herdr-unavailable",
          "c-spawn: herdr CLI 不可解析（无 herdrBinPath、无 HERDR_BIN_PATH、PATH 里也没有 herdr）; 拉起与退出都不可用（fail-closed, 不退回进程内 subagent）",
        );
      }
    },
    async createTab(input): Promise<{ tabId: string; paneId: string }> {
      calls.sequence.push("createTab");
      calls.createTab.push({ ...input });
      if (failSet.has("create")) {
        throw new ChannelError(
          "herdr-cli-failed",
          "c-spawn: herdr tab create 报错（boom）: tab 建不出来",
        );
      }
      seq += 1;
      return { tabId: `tab-${String(seq)}`, paneId: `pane-${String(seq)}` };
    },
    async runPane(paneId, command): Promise<void> {
      calls.sequence.push("runPane");
      calls.runPane.push({ paneId, command });
      if (failSet.has("run")) {
        throw new ChannelError(
          "herdr-cli-failed",
          "c-spawn: herdr pane run 报错（boom）: 命令没跑起来",
        );
      }
    },
    async waitPaneText(
      _paneId: string,
      _text: string,
      _timeoutMs: number,
    ): Promise<boolean> {
      calls.sequence.push("waitPaneText");
      return options.promptReady !== false;
    },
    async sendPrompt(paneId, text): Promise<void> {
      calls.sequence.push("sendPrompt");
      calls.sendPrompt.push({ paneId, text });
      if (failSet.has("send")) {
        throw new ChannelError(
          "herdr-cli-failed",
          "c-spawn: herdr pane send-text 报错（boom）: 投递失败",
        );
      }
    },
    async readPane(paneId) {
      calls.sequence.push("readPane");
      calls.readPane.push(paneId);
      return {
        ok: true,
        read: { paneId, text: options.screen ?? "" },
      };
    },
    async processInfo(): Promise<number | undefined> {
      return pid;
    },
    async closeTab(tabId): Promise<void> {
      calls.sequence.push("closeTab");
      calls.closeTab.push(tabId);
      if (failSet.has("close")) {
        throw new ChannelError(
          "herdr-cli-failed",
          "c-spawn: herdr tab close 报错（boom）: 关不掉",
        );
      }
    },
  };
  return { channel, calls };
}

/** 假 cSync 的调用记录。 */
interface FakeSync {
  face: CSync;
  resources: SyncResourceSnapshot[];
  statusCalls: number;
  aliasListCalls: number;
  aliasClearCalls: Array<{ alias?: string; sessionId?: string }>;
  /** 让登记里多出一条会话（模拟子会话自行 `report`）。 */
  report(sessionId: string, alias: string, updatedAt?: number): void;
  /** 让 `aliasClear` 抛错。 */
  failAliasClear?: boolean;
}

/** 造假 cSync（只实现本包用到的三个方法, 其余按类型断言）。 */
function makeFakeSync(options: { failAliasClear?: boolean } = {}): FakeSync {
  const resources: SyncResourceSnapshot[] = [];
  const state: FakeSync = {
    face: undefined as unknown as CSync,
    resources,
    statusCalls: 0,
    aliasListCalls: 0,
    aliasClearCalls: [],
    report(sessionId, alias, updatedAt = 0) {
      resources.push({
        kind: "session",
        key: sessionId,
        holders: [{ handleId: `alias:${sessionId}`, owner: alias }],
        waiting: [],
        updatedAt,
      });
    },
  };
  if (options.failAliasClear === true) state.failAliasClear = true;
  const face = {
    async status(): Promise<{
      resources: readonly SyncResourceSnapshot[];
      updatedAt: number;
      crossProcess: boolean;
    }> {
      state.statusCalls += 1;
      return {
        resources: resources.map((resource) => ({ ...resource })),
        updatedAt: 0,
        crossProcess: true,
      };
    },
    async aliasList(): Promise<readonly SyncAlias[]> {
      state.aliasListCalls += 1;
      return resources.map((resource) => ({
        alias: resource.holders[0]?.owner ?? "",
        sessionId: resource.key,
        online: true,
      }));
    },
    async aliasClear(filter?: {
      alias?: string;
      sessionId?: string;
    }): Promise<number> {
      state.aliasClearCalls.push(filter ?? {});
      if (state.failAliasClear === true) throw new Error("c-sync: unavailable");
      return 1;
    },
  };
  state.face = face as unknown as CSync;
  return state;
}

/** 假时钟。 */
function makeClock(start = 0): { clock: Clock; at: () => number } {
  let now = start;
  return {
    clock: {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
      },
    },
    at: () => now,
  };
}

/** 归一配置（测试用短超时）。 */
function makeConfig(
  overrides: Partial<ResolvedCSpawnConfig> = {},
): ResolvedCSpawnConfig {
  return {
    herdrBinPath: "/opt/herdr/bin/herdr",
    herdrSocketPath: "/tmp/herdr-test.sock",
    launchCommand: "dsh",
    createTimeoutMs: 5_000,
    closeTimeoutMs: 3_000,
    socketTimeoutMs: 500,
    readyTimeoutMs: 2_000,
    pollIntervalMs: 500,
    promptReadyPattern: "Type a message",
    promptReadyTimeoutMs: 200,
    maxLive: 4,
    ...overrides,
  };
}

/** 装配一次服务面, 回齐用例要看的桩与告警。 */
function makeService(
  options: {
    channelOptions?: Parameters<typeof makeFakeChannel>[0];
    config?: Partial<ResolvedCSpawnConfig>;
    sync?: FakeSync | undefined;
    clock?: Clock;
    registry?: SpawnRegistry;
    /** 注入环境变量表（缺省空表: 不把跑测试的进程 env 带进断言）。 */
    env?: Readonly<Record<string, string | undefined>>;
  } = {},
): {
  service: CSpawnService;
  channel: HerdrChannel;
  calls: ChannelCalls;
  sync: FakeSync | undefined;
  warnings: string[];
  registry: SpawnRegistry;
} {
  const { channel, calls } = makeFakeChannel(options.channelOptions ?? {});
  const sync = "sync" in options ? options.sync : makeFakeSync();
  const warnings: string[] = [];
  const registry = options.registry ?? new SpawnRegistry();
  const service = new CSpawnService({
    config: makeConfig(options.config ?? {}),
    channel,
    registry,
    clock: options.clock ?? makeClock().clock,
    warn: (message) => warnings.push(message),
    getSync: () => sync?.face,
    env: () => options.env ?? {},
  });
  return { service, channel, calls, sync, warnings, registry };
}

test("spawn: tab create 带 cwd 与 label, pane run 带拼好的启动命令, 回执照常立即返回", async () => {
  const { service, calls } = makeService();
  const receipt = await service.spawn({
    cwd: "/tmp/work",
    model: "deepseek-flash",
    permission: "ask",
  });
  assert.deepEqual(receipt, { tabId: "tab-1", pid: 4242 });
  assert.deepEqual(calls.createTab, [{ cwd: "/tmp/work", label: "c-spawn/1" }]);
  assert.deepEqual(calls.runPane, [
    {
      paneId: "pane-1",
      command: "dsh --model deepseek-flash --permission ask",
    },
  ]);

  // 立即回执: 回执返回时记录仍是 starting（就绪在后台确认）。
  const record = service.registry.get("tab-1");
  assert.equal(record?.state, "starting");
  assert.equal(record?.cwd, "/tmp/work");

  await service.settle();
});

test("spawn: 首条指令不进 argv, 经 sendPrompt 投递", async () => {
  const { service, calls } = makeService();
  await service.spawn({ prompt: "看一下当前分支的改动" });
  assert.deepEqual(calls.runPane, [{ paneId: "pane-1", command: "dsh" }]);
  assert.deepEqual(calls.sendPrompt, [
    { paneId: "pane-1", text: "看一下当前分支的改动" },
  ]);
  await service.settle();
});

test("spawn: 投递前先等 pane 就绪标记（wait 在 send 之前）", async () => {
  // 真机缺陷 2026-12-10：`pane run` 之后立刻 send-text + enter，enter 早于 TUI 起来被丢，
  // 首条指令停在输入区未提交。修法 = 先 `pane wait-output` 等占位文案，再投递。
  const { service, calls } = makeService();
  await service.spawn({ prompt: "开始" });
  assert.deepEqual(
    calls.sequence.filter((step) => step !== "readPane"),
    ["createTab", "runPane", "waitPaneText", "sendPrompt"],
  );
  await service.settle();
});

test("spawn: 等就绪超时也照投, 并告警一次", async () => {
  const { service, calls, warnings } = makeService({
    channelOptions: { promptReady: false },
  });
  await service.spawn({ prompt: "开始" });
  assert.deepEqual(calls.sendPrompt, [{ paneId: "pane-1", text: "开始" }]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /等首条指令就绪超时/u);
  await service.settle();
});

test("spawn: 启动命令透传父进程 DSH_HOME（herdr pane 不继承本进程 env）", async () => {
  const { service, calls } = makeService({
    env: { DSH_HOME: "/tmp/dsh-home" },
  });
  await service.spawn({});
  assert.deepEqual(calls.runPane, [
    { paneId: "pane-1", command: "env DSH_HOME=/tmp/dsh-home dsh" },
  ]);
  await service.settle();
});

test("spawn: DSH_HOME 含空白时不透传, 只告警", async () => {
  const { service, calls, warnings } = makeService({
    env: { DSH_HOME: "/tmp/with space" },
  });
  await service.spawn({});
  assert.deepEqual(calls.runPane, [{ paneId: "pane-1", command: "dsh" }]);
  assert.ok(warnings.some((line) => line.includes("DSH_HOME")));
  await service.settle();
});

test("spawn: 串行执行, 并发两次拉起各得一个 tab 与递增 label", async () => {
  const { service, calls } = makeService();
  const [first, second] = await Promise.all([service.spawn(), service.spawn()]);
  assert.deepEqual(first, { tabId: "tab-1", pid: 4242 });
  assert.deepEqual(second, { tabId: "tab-2", pid: 4242 });
  assert.deepEqual(
    calls.createTab.map((call) => call.label),
    ["c-spawn/1", "c-spawn/2"],
  );
  assert.equal(service.registry.liveCount(), 2);
  await service.settle();
});

test("spawn: maxLive 上限挡住第三次拉起", async () => {
  const { service } = makeService({ config: { maxLive: 2 } });
  await service.spawn();
  await service.spawn();
  await assert.rejects(service.spawn(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /^c-spawn: /u);
    assert.match(error.message, /maxLive=2/u);
    assert.match(error.message, /先 kill 一条再拉起/u);
    return true;
  });
  assert.equal(service.registry.liveCount(), 2);
  await service.settle();
});

test("spawn: 通道不可用时 fail-closed（抛 c-spawn: 错误, 不退化）", async () => {
  const { service, calls } = makeService({
    channelOptions: { available: false },
  });
  await assert.rejects(service.spawn(), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "herdr-unavailable");
    assert.match(error.message, /^c-spawn: /u);
    assert.match(error.message, /不退回进程内 subagent/u);
    return true;
  });
  assert.deepEqual(calls.createTab, []);
  assert.equal(service.registry.liveCount(), 0);
});

test("spawn: tab create 失败即抛错, 不登记也不回滚（tab 没建成）", async () => {
  const { service, calls } = makeService({
    channelOptions: { fail: ["create"] },
  });
  await assert.rejects(service.spawn(), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "herdr-cli-failed");
    assert.match(error.message, /^c-spawn: herdr tab create 报错/u);
    return true;
  });
  assert.equal(service.registry.liveCount(), 0);
  assert.deepEqual(calls.closeTab, []);
});

test("spawn: pane run 失败即抛错, 并回滚关闭已开的 tab", async () => {
  const { service, calls } = makeService({ channelOptions: { fail: ["run"] } });
  await assert.rejects(service.spawn(), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.match(error.message, /pane run/u);
    return true;
  });
  assert.deepEqual(calls.closeTab, ["tab-1"]);
  assert.equal(service.registry.liveCount(), 0);
});

test("spawn: 首条指令投递失败即抛错, 并回滚关闭 tab 与登记", async () => {
  const { service, calls } = makeService({
    channelOptions: { fail: ["send"] },
  });
  await assert.rejects(service.spawn({ prompt: "hi" }), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.match(error.message, /send-text/u);
    return true;
  });
  assert.deepEqual(calls.closeTab, ["tab-1"]);
  assert.equal(service.registry.liveCount(), 0);
});

test("spawn: 进程 id 取不到时回执省略 pid", async () => {
  const { service } = makeService({ channelOptions: { pid: undefined } });
  const receipt = await service.spawn();
  assert.deepEqual(receipt, { tabId: "tab-1" });
  assert.equal(service.registry.get("tab-1")?.pid, undefined);
  await service.settle();
});

test("就绪: cSync 多出一条登记后记录转 ready 并回填 sessionId / alias", async () => {
  const { service, sync } = makeService();
  assert.ok(sync !== undefined);
  await service.spawn();
  sync.report("session-new", "w1", 10);
  await service.settle();

  const record = service.registry.get("tab-1");
  assert.equal(record?.state, "ready");
  assert.equal(record?.sessionId, "session-new");
  assert.equal(record?.alias, "w1");
  assert.equal(record?.reason, undefined);
  assert.ok(sync.statusCalls > 0, "就绪判定必须读 cSync.status");
});

test("就绪超时: 不抛错, 记录转 unclaimed 并留原因（附屏尾）", async () => {
  const { service, warnings } = makeService({
    config: { readyTimeoutMs: 1_000, pollIntervalMs: 500 },
    channelOptions: { screen: "dsh: command not found\n$" },
  });
  const receipt = await service.spawn();
  assert.equal(receipt.tabId, "tab-1");
  await service.settle();

  const record = service.registry.get("tab-1");
  assert.equal(record?.state, "unclaimed");
  assert.match(record?.reason ?? "", /就绪超时/u);
  assert.match(record?.reason ?? "", /屏尾: dsh: command not found \$/u);
  assert.equal(record?.sessionId, undefined);
  assert.equal(
    warnings.some((message) => message.includes("未上报就绪")),
    true,
  );
});

test("就绪: cSync 未挂上时拉起仍回执, 记录走 unclaimed 并告警一次", async () => {
  const { service, warnings } = makeService({
    sync: undefined,
    config: { readyTimeoutMs: 1_000 },
  });
  const receipt = await service.spawn();
  assert.equal(receipt.tabId, "tab-1");
  await service.settle();
  assert.equal(service.registry.get("tab-1")?.state, "unclaimed");
  assert.equal(
    warnings.filter((message) => message.includes("就绪判定只能等它挂上"))
      .length,
    1,
  );
});

test("kill: 先关 tab 再清登记, 并调一次 cSync.aliasClear", async () => {
  const { service, calls, sync } = makeService();
  assert.ok(sync !== undefined);
  await service.spawn();
  sync.report("session-new", "w1", 10);
  await service.settle();
  assert.equal(service.registry.get("tab-1")?.state, "ready");

  await service.kill({ sessionId: "session-new" });
  assert.deepEqual(calls.closeTab, ["tab-1"]);
  assert.equal(service.registry.get("tab-1"), undefined);
  assert.equal(service.registry.liveCount(), 0);
  assert.deepEqual(sync.aliasClearCalls, [{ sessionId: "session-new" }]);
});

test("kill: 可按别名与 tab id 反查", async () => {
  const byAlias = makeService();
  assert.ok(byAlias.sync !== undefined);
  await byAlias.service.spawn();
  byAlias.sync.report("session-a", "w1", 10);
  await byAlias.service.settle();
  await byAlias.service.kill({ alias: "w1" });
  assert.deepEqual(byAlias.calls.closeTab, ["tab-1"]);

  const byTab = makeService();
  await byTab.service.spawn();
  await byTab.service.settle();
  await byTab.service.kill({ tabId: "tab-1" });
  assert.deepEqual(byTab.calls.closeTab, ["tab-1"]);
});

test("kill: 重复 kill 与全缺参数都回明确失败", async () => {
  const { service } = makeService();
  await service.spawn();
  await service.settle();
  await service.kill({ tabId: "tab-1" });

  await assert.rejects(service.kill({ tabId: "tab-1" }), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /^c-spawn: /u);
    assert.match(error.message, /反查不到目标会话/u);
    assert.match(error.message, /c-spawn\//u);
    return true;
  });
  await assert.rejects(service.kill({}), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /^c-spawn: kill 需要会话 id/u);
    return true;
  });
});

test("kill: 通道不可用时 fail-closed", async () => {
  const { service } = makeService({ channelOptions: { available: false } });
  await assert.rejects(service.kill({ tabId: "tab-1" }), (error: unknown) => {
    assert.ok(error instanceof ChannelError);
    assert.equal(error.code, "herdr-unavailable");
    return true;
  });
});

test("kill: aliasClear 失败只告警, 不抛错（登记已清）", async () => {
  const sync = makeFakeSync({ failAliasClear: true });
  const { service, warnings } = makeService({ sync });
  await service.spawn();
  sync.report("session-new", "w1", 10);
  await service.settle();

  await service.kill({ tabId: "tab-1" });
  assert.equal(service.registry.get("tab-1"), undefined);
  assert.equal(
    warnings.some((message) => message.includes("aliasClear")),
    true,
  );
});

test("卸载: dispose 清空登记并撤销后台就绪等待", async () => {
  const { service } = makeService({ config: { readyTimeoutMs: 120_000 } });
  await service.spawn();
  service.dispose();
  assert.deepEqual(service.registry.list(), []);
  await service.settle();
  await assert.rejects(service.spawn(), /插件已卸载/u);
});

/** 造最小 cSync 桩（挂载用例只验接线, 不验就绪）。 */
function makeSyncStub(): CSync {
  const face = {
    async status() {
      return { resources: [], updatedAt: 0, crossProcess: true };
    },
    async aliasList() {
      return [];
    },
    async aliasClear() {
      return 0;
    },
  };
  return face as unknown as CSync;
}

test("apply 接线: 挂 cSpawn、经 cTool 登记 coagent、撤销挂 ctx.effect", () => {
  const provided = new Map<string, unknown>();
  const effects: Array<() => void> = [];
  const tools: unknown[] = [];
  const messages: string[] = [];
  const ctx: Record<string, unknown> = {
    provide: (key: string, value: unknown): void => {
      provided.set(key, value);
    },
    // cordis 语义：立即执行回调，保存其返回值作为撤销函数
    effect: (execute: () => () => void): void => {
      effects.push(execute());
    },
    logger: (scope: string) => ({
      info: (message: string) => messages.push(`[${scope}] ${message}`),
    }),
    get: (key: string): unknown => {
      if (key === "cSync") return makeSyncStub();
      if (key === "cTool") {
        return {
          register: (tool: unknown): (() => void) => {
            tools.push(tool);
            return () => undefined;
          },
        };
      }
      return undefined;
    },
  };

  apply(ctx, {
    herdrBinPath: "/opt/herdr/bin/herdr",
    herdrSocketPath: "/tmp/herdr-test.sock",
  });

  const service = provided.get("cSpawn") as {
    spawn: unknown;
    kill: unknown;
  };
  assert.equal(typeof service.spawn, "function");
  assert.equal(typeof service.kill, "function");
  assert.equal(tools.length, 1);
  assert.equal((tools[0] as { name: string }).name, "coagent");
  assert.equal(effects.length, 2, "一个登记注销 + 一个服务面 dispose");
  for (const dispose of effects) dispose();
});

test("apply 接线: 极简 ctx 退回属性挂载并交出 cSpawnDispose", () => {
  const ctx: Record<string, unknown> = {};
  assert.doesNotThrow(() =>
    apply(ctx, {
      herdrBinPath: "/opt/herdr/bin/herdr",
      herdrSocketPath: "/tmp/herdr-test.sock",
    }),
  );
  const service = ctx["cSpawn"] as { spawn: unknown; kill: unknown };
  assert.equal(typeof service.spawn, "function");
  assert.equal(typeof ctx["cSpawnDispose"], "function");
  (ctx["cSpawnDispose"] as () => void)();
});

test("apply 接线: cTool 晚到时经 ready 事件补登记一次", () => {
  const tools: unknown[] = [];
  const handlers = new Map<string, () => void>();
  const messages: string[] = [];
  let toolReady = false;
  const ctx: Record<string, unknown> = {
    provide: (): void => undefined,
    effect: (): void => undefined,
    logger: (scope: string) => ({
      info: (message: string) => messages.push(`[${scope}] ${message}`),
    }),
    on: (event: string, handler: () => void): void => {
      handlers.set(event, handler);
    },
    get: (key: string): unknown => {
      if (key === "cSync") return makeSyncStub();
      if (key === "cTool") {
        return toolReady
          ? {
              register: (tool: unknown): (() => void) => {
                tools.push(tool);
                return () => undefined;
              },
            }
          : undefined;
      }
      return undefined;
    },
  };

  apply(ctx, {
    herdrBinPath: "/opt/herdr/bin/herdr",
    herdrSocketPath: "/tmp/herdr-test.sock",
  });
  assert.equal(tools.length, 0);
  const warning = messages.find((message) => message.includes("cTool 未就绪"));
  assert.ok(warning !== undefined, messages.join(" | "));
  assert.match(
    warning,
    /^\[c-spawn\] warn: cTool 未就绪/u,
    "宿主 logger 下只保留一个 [c-spawn] 前缀",
  );

  toolReady = true;
  handlers.get("ready")?.();
  assert.equal(tools.length, 1);
});

test("apply 接线: ctx 不是对象时只告警, 不抛错", () => {
  assert.doesNotThrow(() => apply(null));
  assert.doesNotThrow(() => apply(42));
});

test("apply 告警出口: 无前缀配置文案在宿主 logger 下只带一个 [c-spawn]", () => {
  const messages: string[] = [];
  const ctx: Record<string, unknown> = {
    logger: (scope: string) => ({
      info: (message: string) => messages.push(`[${scope}] ${message}`),
    }),
  };
  apply(ctx, {
    herdrBinPath: "/opt/herdr/bin/herdr",
    herdrSocketPath: "/tmp/herdr-test.sock",
    maxLive: 0,
  });
  const warning = messages.find((message) => message.includes("maxLive"));
  assert.ok(warning !== undefined, messages.join(" | "));
  assert.match(warning, /^\[c-spawn\] 配置 maxLive 非法/u);
  assert.equal(warning.startsWith("[c-spawn] [c-spawn]"), false);
});

test("apply 告警出口: 无 logger 回落 stderr, 为无前缀文案补 [c-spawn] warn:", () => {
  const chunks: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    return true;
  }) as typeof process.stderr.write;
  try {
    apply(
      {},
      {
        herdrBinPath: "/opt/herdr/bin/herdr",
        herdrSocketPath: "/tmp/herdr-test.sock",
        maxLive: 0,
      },
    );
  } finally {
    process.stderr.write = original;
  }
  const lines = chunks.join("").trimEnd().split("\n");
  const configLine = lines.find((line) => line.includes("maxLive"));
  assert.ok(configLine !== undefined, lines.join(" | "));
  assert.match(configLine, /^\[c-spawn\] warn: 配置 maxLive 非法/u);
  for (const line of lines) {
    assert.equal(
      line.startsWith("[c-spawn] [c-spawn]"),
      false,
      `不应双前缀: ${line}`,
    );
  }
});

test("service 默认告警兜底: 带前缀文案不重复 [c-spawn]", async () => {
  const { channel } = makeFakeChannel({ promptReady: false });
  const service = new CSpawnService({
    config: makeConfig(),
    channel,
    clock: makeClock().clock,
    env: () => ({}),
    getSync: () => makeFakeSync().face,
  });
  const chunks: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    return true;
  }) as typeof process.stderr.write;
  try {
    await service.spawn({ prompt: "开始" });
  } finally {
    process.stderr.write = original;
  }
  const line = chunks.join("").trim();
  assert.match(line, /^\[c-spawn\] warn: 等首条指令就绪超时/u);
  assert.equal(line.startsWith("[c-spawn] warn: [c-spawn]"), false);
  await service.settle();
});
