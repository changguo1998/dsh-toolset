// TUI/tests/title-provider.test.ts — 自动会话标题 provider（宿主形状 / 窗口 / 路由 / 去重）
//
// 用假 `sessionTitle.register` 捕获 provider，用假 helper 注入替身验证：
// 只送 cutoff 之后的消息、config 不含 provider/model、messageSeqs 与所选一致、
// route 缺失回退 `requestHeader().config`、两者都缺 reject、既有 provider 只告警不抛。

import { test } from "node:test";
import assert from "node:assert/strict";
import { CommitCutoffTracker } from "../src/app/adapter/title-cutoff.ts";
import {
  buildTitleProvider,
  registerTitleProvider,
  TITLE_PROVIDER_ID,
  TitleSkipError,
  type TitleHelperLoader,
  type TitleProviderConfig,
} from "../src/app/adapter/title-provider.ts";
import type {
  SessionTitleProviderLike,
  SessionTitleProviderRequestLike,
  SessionTitleRouteLike,
} from "../src/app/adapter/types/session.ts";

/** 假 helper 的一次调用记录。 */
interface HelperCall {
  config: unknown;
  request: SessionTitleProviderRequestLike;
  titleProviderId: string;
  /** 0.2.2 形态的 prepared（generate 形态为空） */
  prepared?: unknown;
  /** 0.1.5 形态的被选消息（execute 形态为空） */
  selected?: readonly { seq: number; text: string }[] | undefined;
}

/** 0.2.2 形态假 helper：`resolveSessionTitleLlmConfig` + `executeSessionTitleLlm`。 */
function executeHelper(calls: HelperCall[]): TitleHelperLoader {
  return async () => ({
    resolveSessionTitleLlmConfig: (config: unknown) => config,
    executeSessionTitleLlm: async (
      _ctx: unknown,
      config: unknown,
      request: unknown,
      titleProviderId: string,
      prepared: unknown,
    ) => {
      calls.push({
        config,
        request: request as SessionTitleProviderRequestLike,
        titleProviderId,
        prepared,
      });
      return {
        blocks: [{ type: "text", text: "**新标题**" }],
        finish: { kind: "stop" },
        model: { provider: "route-p", model: "route-m" },
      };
    },
  });
}

/** 0.1.5 形态假 helper：只有 `generateSessionTitleWithLlm`。 */
function generateHelper(calls: HelperCall[]): TitleHelperLoader {
  return async () => ({
    generateSessionTitleWithLlm: async (
      _ctx: unknown,
      config: unknown,
      request: unknown,
      selected: readonly { seq: number; text: string }[],
      titleProviderId: string,
    ) => {
      calls.push({
        config,
        request: request as SessionTitleProviderRequestLike,
        titleProviderId,
        selected,
      });
      return {
        title: "旧形态标题",
        messageSeqs: selected.map((message) => message.seq),
        model: { provider: "route-p", model: "route-m" },
      };
    },
  });
}

/** 假 ctx：`sessionTitle.register` 捕获 provider，`sessionQuery.readSession` 回固定事件。 */
function makeCtx(options: {
  events?: readonly unknown[] | undefined;
  registerThrows?: Error | undefined;
}): { ctx: unknown; captured: SessionTitleProviderLike[]; disposed: number[] } {
  const captured: SessionTitleProviderLike[] = [];
  const disposed: number[] = [];
  const ctx = {
    get(name: string): unknown {
      if (name === "sessionTitle") {
        return {
          register(provider: unknown): unknown {
            if (options.registerThrows !== undefined)
              throw options.registerThrows;
            captured.push(provider as SessionTitleProviderLike);
            const index = disposed.length;
            disposed.push(0);
            return () => {
              disposed[index] = 1;
            };
          },
        };
      }
      if (name === "sessionQuery") {
        return {
          readSession: async (): Promise<unknown> => ({
            events: options.events ?? [],
          }),
        };
      }
      return undefined;
    },
  };
  return { ctx, captured, disposed };
}

const ROUTE: SessionTitleRouteLike = { provider: "live-p", model: "live-m" };

/** 造一个人消息窗口（seq 1..4）。 */
const MESSAGES = [
  { seq: 1, text: "第一条" },
  { seq: 2, text: "第二条" },
  { seq: 3, text: "第三条" },
  { seq: 4, text: "第四条" },
] as const;

/** 造 provider 请求。 */
function makeRequest(options: {
  session: unknown;
  route?: SessionTitleRouteLike | undefined;
  currentTitle?: { title: string } | undefined;
  messages?: readonly { seq: number; text: string }[] | undefined;
}): SessionTitleProviderRequestLike {
  return {
    session: options.session as SessionTitleProviderRequestLike["session"],
    messages: options.messages ?? MESSAGES,
    signal: new AbortController().signal,
    ...(options.route === undefined ? {} : { route: options.route }),
    ...(options.currentTitle === undefined
      ? {}
      : { currentTitle: options.currentTitle }),
  };
}

/** 简单会话句柄：id + requestHeader。 */
function makeSession(header: { config?: unknown } | undefined): unknown {
  return {
    id: "s1",
    requestHeader: () => header,
  };
}

/** 断言 config 只含执行控制键（不含 provider / model）。 */
function assertExecutionConfig(config: unknown): void {
  assert.deepEqual(Object.keys(config as Record<string, unknown>).sort(), [
    "maxInputBytes",
    "maxOutputTokens",
    "timeoutMs",
  ]);
}

test("registerTitleProvider：捕获到 id 稳定、automatic=all-prompts 的 provider，注销句柄可调", () => {
  const { ctx, captured, disposed } = makeCtx({});
  const provider = buildTitleProvider({
    ctx,
    tracker: new CommitCutoffTracker(),
    loadHelper: executeHelper([]),
  });
  const dispose = registerTitleProvider(ctx, { provider });
  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.id, TITLE_PROVIDER_ID);
  assert.equal(captured[0]?.automatic, "all-prompts");
  dispose();
  assert.equal(disposed[0], 1, "注销时调用宿主返回的 disposer");
});

test("registerTitleProvider：既有 provider（宿主抛 already registered）只告警不抛", () => {
  const warnings: string[] = [];
  const { ctx } = makeCtx({
    registerThrows: new Error(
      'session-title provider "session-title-first-prompt-llm" is already registered',
    ),
  });
  const dispose = registerTitleProvider(ctx, {
    provider: buildTitleProvider({
      ctx,
      tracker: new CommitCutoffTracker(),
      loadHelper: executeHelper([]),
    }),
    warn: (message) => warnings.push(message),
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /注册失败/);
  assert.doesNotThrow(() => dispose());
});

test("registerTitleProvider：缺 sessionTitle 服务只告警", () => {
  const warnings: string[] = [];
  const dispose = registerTitleProvider(
    {
      get: () => undefined,
    },
    {
      provider: buildTitleProvider({
        ctx: {},
        tracker: new CommitCutoffTracker(),
        loadHelper: executeHelper([]),
      }),
      warn: (message) => warnings.push(message),
    },
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /sessionTitle 不可用/);
  assert.doesNotThrow(() => dispose());
});

test("generate（0.2.2 execute 形态）：只送 cutoff 之后的消息，config 不含 provider/model", async () => {
  const calls: HelperCall[] = [];
  const tracker = new CommitCutoffTracker();
  tracker.note("s1", 2);
  const provider = buildTitleProvider({
    ctx: {},
    tracker,
    loadHelper: executeHelper(calls),
  });
  const result = await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.titleProviderId, TITLE_PROVIDER_ID);
  assertExecutionConfig(call.config);
  assert.deepEqual(
    call.request.route,
    ROUTE,
    "route 原样交给 helper（会话当前模型）",
  );
  const prepared = call.prepared as {
    messageSeqs: readonly number[];
    system: string;
    input: string;
  };
  assert.deepEqual(
    prepared.messageSeqs,
    [3, 4],
    "只送 cutoff(seq=2) 之后的消息",
  );
  assert.match(prepared.system, /Create a concise title/);
  assert.match(prepared.input, /"seq":3/);
  assert.deepEqual(result.messageSeqs, [3, 4], "messageSeqs 与所选一致");
  assert.equal(result.title, "新标题", "去掉整行星号强调");
  assert.deepEqual(result.model, { provider: "route-p", model: "route-m" });
});

test("generate（0.2.2）：route 缺失回退 session.requestHeader().config", async () => {
  const calls: HelperCall[] = [];
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    loadHelper: executeHelper(calls),
  });
  await provider.generate(
    makeRequest({
      session: makeSession({ config: { provider: "hdr-p", model: "hdr-m" } }),
    }),
  );
  assert.deepEqual(calls[0]?.request.route, {
    provider: "hdr-p",
    model: "hdr-m",
  });
});

test("generate（0.2.2）：route 与 requestHeader 都没有 → reject 且不调 helper", async () => {
  const calls: HelperCall[] = [];
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    loadHelper: executeHelper(calls),
  });
  await assert.rejects(
    provider.generate(makeRequest({ session: makeSession(undefined) })),
    /尚无已记录的模型路由/,
  );
  assert.equal(calls.length, 0);
});

test("generate（0.2.2）：窗口过滤为空时回退全量", async () => {
  const calls: HelperCall[] = [];
  const tracker = new CommitCutoffTracker();
  tracker.note("s1", 4);
  const provider = buildTitleProvider({
    ctx: {},
    tracker,
    loadHelper: executeHelper(calls),
  });
  await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  const prepared = calls[0]?.prepared as { messageSeqs: readonly number[] };
  assert.deepEqual(prepared.messageSeqs, [1, 2, 3, 4], "过滤为空回退全量");
});

test("generate（0.1.5 generate 形态）：回退到 helper 自带措辞的生成路径", async () => {
  const calls: HelperCall[] = [];
  const tracker = new CommitCutoffTracker();
  tracker.note("s1", 1);
  const provider = buildTitleProvider({
    ctx: {},
    tracker,
    loadHelper: generateHelper(calls),
  });
  const result = await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  const call = calls[0];
  assert.ok(call !== undefined);
  assert.deepEqual(
    call.selected?.map((message) => message.seq),
    [2, 3, 4],
    "只递 cutoff 之后的选中消息",
  );
  const config = call.config as Record<string, unknown>;
  assert.equal("provider" in config, false);
  assert.equal("model" in config, false);
  assert.equal(config["targetWords"], 5);
  assert.equal(result.title, "旧形态标题");
  assert.deepEqual(result.messageSeqs, [2, 3, 4]);
});

test("generate：helper 解析失败只告警一次且 provider reject", async () => {
  const warnings: string[] = [];
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    loadHelper: async () => undefined,
    warn: (message) => warnings.push(message),
  });
  const request = makeRequest({
    session: makeSession(undefined),
    route: ROUTE,
  });
  await assert.rejects(provider.generate(request), /helper 未加载/);
  await assert.rejects(provider.generate(request), /helper 未加载/);
  assert.equal(warnings.length, 1, "同一 key 只告警一次");
});

test("去重 1：同窗口且当前标题未变 → 不重复调模型", async () => {
  const calls: HelperCall[] = [];
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    loadHelper: executeHelper(calls),
  });
  await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  assert.equal(calls.length, 1);
  await assert.rejects(
    provider.generate(
      makeRequest({
        session: makeSession(undefined),
        route: ROUTE,
        currentTitle: { title: "新标题" },
      }),
    ),
    (error: unknown) => error instanceof TitleSkipError,
  );
  assert.equal(calls.length, 1, "同一窗口不重复调模型");
});

test("去重 2：生成结果与当前标题相同 → 不返回新标题", async () => {
  const calls: HelperCall[] = [];
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    loadHelper: executeHelper(calls),
  });
  await assert.rejects(
    provider.generate(
      makeRequest({
        session: makeSession(undefined),
        route: ROUTE,
        currentTitle: { title: "新标题" },
      }),
    ),
    (error: unknown) => error instanceof TitleSkipError,
  );
  assert.equal(calls.length, 1, "模型调用过，但结果被去重");
});

test("重启后 cutoff 经 sessionQuery.readSession 重建", async () => {
  const calls: HelperCall[] = [];
  const tracker = new CommitCutoffTracker();
  assert.equal(tracker.get("s1"), undefined);
  const { ctx } = makeCtx({
    events: [
      { seq: 1, type: "tool/call", data: { arguments: '{"command":"ls"}' } },
      {
        seq: 2,
        type: "tool/call",
        data: { arguments: '{"command":"git commit -m x"}' },
      },
    ],
  });
  const provider = buildTitleProvider({
    ctx,
    tracker,
    loadHelper: executeHelper(calls),
  });
  await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  assert.equal(tracker.get("s1"), 2, "重建后写入记账");
  const prepared = calls[0]?.prepared as { messageSeqs: readonly number[] };
  assert.deepEqual(prepared.messageSeqs, [3, 4]);
});

test("配置可注入：maxInputBytes 等上限透传给 helper 执行控制键", async () => {
  const calls: HelperCall[] = [];
  const config: TitleProviderConfig = {
    maxInputBytes: 4096,
    maxOutputTokens: 128,
    timeoutMs: 5000,
  };
  const provider = buildTitleProvider({
    ctx: {},
    tracker: new CommitCutoffTracker(),
    config,
    loadHelper: executeHelper(calls),
  });
  await provider.generate(
    makeRequest({ session: makeSession(undefined), route: ROUTE }),
  );
  assert.deepEqual(calls[0]?.config, {
    maxInputBytes: 4096,
    maxOutputTokens: 128,
    timeoutMs: 5000,
  });
});
