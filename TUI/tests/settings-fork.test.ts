// TUI/tests/settings-fork.test.ts — /fork、/clean、/memory 转发与列表面板提示语义
//
// 覆盖：/fork 经 rc.4 路线 A（live 会话 readonlyView → sessionData.fork → agents.createFromData）
// 成功 / 不切换活跃 / 不依赖 Session.events / 错误码映射 / 缺服务 / 缺会话 / 空会话；
// /clean 等价 /cleanquit（均直接清理并退出）；`/memory <子命令>` 交宿主 c-memory 命令（无参才开本地面板）；
// /agents /jobs 提示行语义。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "./helpers/appHarness.ts";
import { commandPanelHint } from "../src/app/layout/hints.ts";
import { forkErrorMessage } from "../src/app/adapter/session-records.ts";

function settle(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

async function runCommand(
  press: (key: string) => void,
  flush: () => Promise<void>,
  line: string,
): Promise<void> {
  typeLine(press, line);
  press("enter");
  await settle();
  await flush();
}

/** 一次 `/fork` 的调用记录（顺序 + 参数 + 子句柄释放）。 */
interface ForkTrace {
  steps: string[];
  forkCalls: { childId: string; options: Record<string, unknown> }[];
  createCalls: { data: unknown; options: Record<string, unknown> }[];
  closeCalls: number;
  childDisposes: string[];
}

/** `/fork` 注入替身选项（缺省成功路径：源 3 条事件 → at=2）。 */
interface ForkFixtureOptions {
  /** 源会话事件数（seq；缺省 3 → 最后事件 seq = 2） */
  seq?: number;
  /** 源数据 fork() 抛出的错误 */
  forkError?: unknown;
  /** createFromData 抛出的错误 */
  createError?: unknown;
  /** createFromData 回执：valid = 正常句柄，invalid = 无 agent 字段 */
  handleMode?: "valid" | "invalid";
  /** live 会话来源：normal / missing（get 返回 undefined）/ no-readonly（无 readonlyView） */
  liveMode?: "normal" | "missing" | "no-readonly";
  /** 是否挂载 agents.createFromData（缺省 true） */
  withCreateFromData?: boolean;
}

/** 造 `/fork` 的宿主替身：source 只有 seq + fork（不含 events），live 会话只有 readonlyView。 */
function makeForkFixture(options: ForkFixtureOptions = {}): {
  trace: ForkTrace;
  sessions: () => unknown;
  agents: () => unknown;
  childData: () => unknown;
} {
  const trace: ForkTrace = {
    steps: [],
    forkCalls: [],
    createCalls: [],
    closeCalls: 0,
    childDisposes: [],
  };
  let childData: unknown;
  let lastChildId = "";
  const sourceData = {
    // 故意不提供 events：rc.4 源数据只有 seq + fork（不依赖 Session.events）
    seq: options.seq ?? 3,
    fork: async (
      childId: string,
      forkOptions: Record<string, unknown>,
    ): Promise<unknown> => {
      trace.steps.push("fork");
      trace.forkCalls.push({ childId, options: forkOptions });
      if (options.forkError !== undefined) throw options.forkError;
      lastChildId = childId;
      childData = {
        header: { id: childId },
        close: async (): Promise<void> => {
          trace.closeCalls += 1;
        },
      };
      return childData;
    },
  };
  const liveSession: Record<string, unknown> = {
    id: "session-1",
    readonlyView: (): unknown => {
      trace.steps.push("readonlyView");
      return sourceData;
    },
  };
  // 模拟 rc.4 live Session：没有 events 字段；若实现读取 events 会直接抛错
  Object.defineProperty(liveSession, "events", {
    get(): never {
      throw new Error("不应读取 Session.events");
    },
  });
  const sessions = (): unknown => ({
    get: (id: string): unknown => {
      trace.steps.push(`get:${id}`);
      if (options.liveMode === "missing") return undefined;
      if (options.liveMode === "no-readonly") return { id };
      return liveSession;
    },
  });
  const agents = (): unknown => ({
    create: async (): Promise<never> => {
      trace.steps.push("agents.create");
      throw new Error("分叉不应调用 agents.create");
    },
    resume: async (): Promise<never> => {
      trace.steps.push("agents.resume");
      throw new Error("分叉不应调用 agents.resume");
    },
    ...(options.withCreateFromData === false
      ? {}
      : {
          createFromData: async (
            data: unknown,
            createOptions: Record<string, unknown>,
          ): Promise<unknown> => {
            trace.steps.push("createFromData");
            trace.createCalls.push({ data, options: createOptions });
            if (options.createError !== undefined) throw options.createError;
            if (options.handleMode === "invalid") return { notAHandle: true };
            return {
              agent: {
                session: { id: lastChildId },
                followup: (): void => {},
              },
              dispose: (): void => {
                trace.childDisposes.push(lastChildId);
              },
            };
          },
        }),
  });
  return {
    trace,
    sessions,
    agents,
    childData: () => childData,
  };
}

test("/fork：成功走 sessionData.fork + agents.createFromData，参数/顺序正确且不切换活跃", async () => {
  const fixture = makeForkFixture();
  const { app, agent, press, contentText, flush } = createTestApp({
    sessionId: "session-1",
    agentOptions: { provider: "prov", model: "mod", reasoningEffort: "high" },
    sessions: fixture.sessions,
    agents: fixture.agents,
  });
  await runCommand(press, flush, "/fork");
  // 顺序：live 会话 → readonlyView → data.fork → agents.createFromData
  assert.deepEqual(fixture.trace.steps, [
    "get:session-1",
    "readonlyView",
    "fork",
    "createFromData",
  ]);
  const forkCall = fixture.trace.forkCalls[0];
  assert.ok(forkCall !== undefined);
  assert.match(forkCall.childId, /^tui-/u);
  assert.deepEqual(
    forkCall.options,
    { at: 2 },
    "at 必填 = 源最后事件 seq（seq 3 → 2）",
  );
  assert.deepEqual(Object.keys(forkCall.options), ["at"], "不传 meta");
  const createCall = fixture.trace.createCalls[0];
  assert.ok(createCall !== undefined);
  assert.equal(createCall.data, fixture.childData());
  assert.deepEqual(createCall.options, {
    mode: "create",
    agentOptions: { provider: "prov", model: "mod", reasoningEffort: "high" },
  });
  // 不切换活跃：activeSessionId 不变；后续输入仍交原 agent（未 adopt 子句柄）
  assert.equal(app.state.activeSessionId, "session-1");
  assert.equal(
    fixture.trace.steps.some(
      (step) => step === "agents.create" || step === "agents.resume",
    ),
    false,
  );
  typeLine(press, "hello");
  press("enter");
  await settle();
  await flush();
  assert.ok(
    agent.messages.some((message) =>
      message.content.some((b) => b.text === "hello"),
    ),
    "原 agent 仍在接收输入",
  );
  // notice 含新会话 id 与 /session 指引（在册期可直接经 /session 切换）
  const text = contentText();
  assert.ok(text.includes(`已分叉新会话 ${forkCall.childId}`));
  assert.ok(text.includes("可用 /session 查看或切换"));
  // 子句柄登记在册，未随 fork 结束释放；退出时释放一次
  assert.deepEqual(fixture.trace.childDisposes, []);
  app.dispose({ exit: false });
  assert.deepEqual(fixture.trace.childDisposes, [forkCall.childId]);
});

test("/fork：未配置模型路由时不传 agentOptions", async () => {
  const fixture = makeForkFixture({ seq: 1 });
  const { app, press, flush } = createTestApp({
    sessions: fixture.sessions,
    agents: fixture.agents,
  });
  await runCommand(press, flush, "/fork");
  assert.deepEqual(fixture.trace.forkCalls[0]?.options, { at: 0 });
  assert.deepEqual(fixture.trace.createCalls[0]?.options, { mode: "create" });
  app.dispose({ exit: false });
});

test("/fork：fork 抛错与 createFromData 失败均映射中文、不登记句柄", async () => {
  const cases: readonly [string, Record<string, unknown>, string][] = [
    [
      "INVALID_BOUNDARY",
      { code: "INVALID_BOUNDARY" },
      "分叉失败：分叉边界无效",
    ],
    [
      "SESSION_ALREADY_EXISTS",
      { code: "SESSION_ALREADY_EXISTS" },
      "分叉失败：目标会话已存在",
    ],
    [
      "SESSION_DATA_SERVICE_UNAVAILABLE",
      { code: "SESSION_DATA_SERVICE_UNAVAILABLE" },
      "分叉失败：宿主会话数据服务不可用（无法写入新会话）",
    ],
    // 旧 OPEN_TURN 已从 rc.4 SessionForkError 删除：不再映射旧文案，按普通错误透传
    ["OPEN_TURN", { code: "OPEN_TURN" }, "分叉失败：旧码不应出现"],
  ];
  for (const [code, props, expected] of cases) {
    const fixture = makeForkFixture({
      forkError: Object.assign(new Error("旧码不应出现"), props),
    });
    const { app, press, contentText, flush } = createTestApp({
      sessions: fixture.sessions,
      agents: fixture.agents,
    });
    await runCommand(press, flush, "/fork");
    assert.ok(
      contentText().includes(expected),
      `${code} 映射为中文提示（实际：${contentText()}）`,
    );
    assert.doesNotMatch(contentText(), /上一回合未闭合/u);
    assert.equal(fixture.trace.createCalls.length, 0);
    app.dispose({ exit: false });
    assert.deepEqual(fixture.trace.childDisposes, []);
  }

  // createFromData 失败：持久化错误类按 name 映射；兜底关闭子数据；不登记句柄
  const persistFixture = makeForkFixture({
    createError: Object.assign(new Error("duplicate"), {
      name: "SessionAlreadyExistsError",
    }),
  });
  const persistApp = createTestApp({
    sessions: persistFixture.sessions,
    agents: persistFixture.agents,
  });
  await runCommand(persistApp.press, persistApp.flush, "/fork");
  assert.match(persistApp.contentText(), /分叉失败：目标会话已存在/);
  assert.equal(persistFixture.trace.closeCalls, 1, "失败兜底关闭子数据");
  persistApp.app.dispose({ exit: false });
  assert.deepEqual(persistFixture.trace.childDisposes, []);

  // createFromData 回执无 agent：视为失败并关闭子数据
  const invalidFixture = makeForkFixture({ handleMode: "invalid" });
  const invalidApp = createTestApp({
    sessions: invalidFixture.sessions,
    agents: invalidFixture.agents,
  });
  await runCommand(invalidApp.press, invalidApp.flush, "/fork");
  assert.match(
    invalidApp.contentText(),
    /分叉失败：createFromData 未返回有效 agent/,
  );
  assert.equal(invalidFixture.trace.closeCalls, 1);
  invalidApp.app.dispose({ exit: false });
  assert.deepEqual(invalidFixture.trace.childDisposes, []);
});

test("/fork：缺服务 / 缺会话 / 无只读数据 / 缺 createFromData 只 warn 且不调 fork", async () => {
  // 缺 sessions 服务
  const noSessions = createTestApp();
  await runCommand(noSessions.press, noSessions.flush, "/fork");
  assert.match(noSessions.contentText(), /sessions 服务不可用/);
  noSessions.app.dispose({ exit: false });

  // sessions.get 返回 undefined（缺会话）
  const missing = makeForkFixture({ liveMode: "missing" });
  const missingApp = createTestApp({
    sessions: missing.sessions,
    agents: missing.agents,
  });
  await runCommand(missingApp.press, missingApp.flush, "/fork");
  assert.match(missingApp.contentText(), /分叉失败：源会话不存在/);
  assert.equal(missing.trace.forkCalls.length, 0);
  missingApp.app.dispose({ exit: false });

  // live 会话没有 readonlyView
  const noReadonly = makeForkFixture({ liveMode: "no-readonly" });
  const noReadonlyApp = createTestApp({
    sessions: noReadonly.sessions,
    agents: noReadonly.agents,
  });
  await runCommand(noReadonlyApp.press, noReadonlyApp.flush, "/fork");
  assert.match(
    noReadonlyApp.contentText(),
    /分叉失败：当前会话未提供只读数据（宿主缺少 sessionData）/,
  );
  assert.equal(noReadonly.trace.forkCalls.length, 0);
  noReadonlyApp.app.dispose({ exit: false });

  // 缺 agents.createFromData：前置检查失败，不先调 fork
  const noCreate = makeForkFixture({ withCreateFromData: false });
  const noCreateApp = createTestApp({
    sessions: noCreate.sessions,
    agents: noCreate.agents,
  });
  await runCommand(noCreateApp.press, noCreateApp.flush, "/fork");
  assert.match(
    noCreateApp.contentText(),
    /agents 服务不可用（宿主未暴露 createFromData）/,
  );
  assert.equal(noCreate.trace.forkCalls.length, 0);
  noCreateApp.app.dispose({ exit: false });
});

test("/fork：空会话、非法边界与无活跃会话只 warn 且不调 fork", async () => {
  // 空会话：rc.4 at 必填且必须命中已有序号，空源无合法边界
  const empty = makeForkFixture({ seq: 0 });
  const emptyApp = createTestApp({
    sessions: empty.sessions,
    agents: empty.agents,
  });
  await runCommand(emptyApp.press, emptyApp.flush, "/fork");
  assert.match(emptyApp.contentText(), /分叉失败：当前会话为空，无法分叉/);
  assert.equal(empty.trace.forkCalls.length, 0);
  emptyApp.app.dispose({ exit: false });

  // seq 非法（负数）→ 边界无效
  const invalid = makeForkFixture({ seq: -1 });
  const invalidApp = createTestApp({
    sessions: invalid.sessions,
    agents: invalid.agents,
  });
  await runCommand(invalidApp.press, invalidApp.flush, "/fork");
  assert.match(invalidApp.contentText(), /分叉失败：分叉边界无效/);
  assert.equal(invalid.trace.forkCalls.length, 0);
  invalidApp.app.dispose({ exit: false });

  // 无活跃会话
  const noActive = createTestApp({ sessionId: "" });
  await runCommand(noActive.press, noActive.flush, "/fork");
  assert.match(noActive.contentText(), /当前无活跃会话，无法分叉/);
  noActive.app.dispose({ exit: false });
});

test("/fork：错误码映射覆盖 rc.4 四码、持久化错误与旧 OPEN_TURN 移除", () => {
  const cases: readonly [unknown, string][] = [
    [{ code: "SESSION_NOT_FOUND" }, "源会话不存在"],
    [{ code: "SESSION_NOT_LIVE" }, "源会话不可用"],
    [{ code: "SESSION_ALREADY_EXISTS" }, "目标会话已存在"],
    [{ code: "INVALID_BOUNDARY" }, "分叉边界无效"],
    [
      { code: "SESSION_DATA_SERVICE_UNAVAILABLE" },
      "宿主会话数据服务不可用（无法写入新会话）",
    ],
    [
      Object.assign(new Error("duplicate"), {
        name: "SessionAlreadyExistsError",
      }),
      "目标会话已存在",
    ],
    [
      Object.assign(new Error("owned"), { name: "SessionAlreadyOwnedError" }),
      "目标会话已被占用",
    ],
    [
      Object.assign(new Error("missing"), {
        name: "SessionPersistenceNotFoundError",
      }),
      "宿主会话持久化记录不存在",
    ],
    [
      Object.assign(new Error("format"), {
        name: "SessionFormatUnsupportedError",
      }),
      "源会话日志格式不受当前宿主支持",
    ],
    [
      Object.assign(new Error("corrupt"), {
        name: "SessionPersistenceCorruptionError",
      }),
      "源会话日志损坏，无法读取",
    ],
    [Object.assign(new Error("旧码已删"), { code: "OPEN_TURN" }), "旧码已删"],
    [new Error("宿主报错原文"), "宿主报错原文"],
    ["非错误对象", "未知错误"],
  ];
  for (const [err, expected] of cases) {
    assert.equal(forkErrorMessage(err), expected);
  }
  assert.doesNotMatch(
    forkErrorMessage({ code: "OPEN_TURN" }),
    /上一回合未闭合/u,
  );
});

test("/clean：等价 /cleanquit，直接清理本会话并退出", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-clean-"));
  const sessionDir = join(root, "proj", "session-1");
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, "session.v3.jsonl.zstd"), "x");
  const prev = process.env["DSH_TUI_SESSION_ROOT"];
  process.env["DSH_TUI_SESSION_ROOT"] = root;
  try {
    const exits: number[] = [];
    const { app, press, flush } = createTestApp({
      sessionId: "session-1",
      exit: (code) => exits.push(code),
    });
    typeLine(press, "/clean");
    press("enter");
    await settle(20);
    await flush();
    assert.equal(app.state.question, null, "不弹退出确认面板");
    assert.deepEqual(exits, [0]);
    assert.equal(existsSync(sessionDir), false, "本会话目录已删除");
    app.dispose({ exit: false });
  } finally {
    if (prev === undefined) delete process.env["DSH_TUI_SESSION_ROOT"];
    else process.env["DSH_TUI_SESSION_ROOT"] = prev;
    rmSync(root, { recursive: true, force: true });
  }
});

test("/memory：带参转发宿主 c-memory 命令；无参开本地面板", async () => {
  const hostLines: string[] = [];
  const commands = {
    execute: (_agent: unknown, line: string) => {
      hostLines.push(line);
      return Promise.resolve({
        result: { kind: "success", text: "记忆检索命中 2 条" },
      });
    },
  };
  const { app, press, contentText, flush } = createTestApp({
    commands: () => commands,
    cMemory: () => ({
      read: () => [{ key: "k1", level: "P", category: "c", text: "正文" }],
    }),
  });
  typeLine(press, "/memory search 风格");
  press("enter");
  await settle();
  await flush();
  assert.deepEqual(hostLines, ["/memory search 风格"]);
  assert.match(contentText(), /记忆检索命中 2 条/);

  typeLine(press, "/memory");
  press("enter");
  await settle();
  await flush();
  assert.equal(app.state.commandPanel?.kind, "search");
  app.dispose({ exit: false });
});

test("列表面板提示：/agents 详情、/jobs 取消、全部列表支持 r 刷新", () => {
  const agents = commandPanelHint("agents");
  assert.match(agents, /\[Enter\]详情/);
  assert.doesNotMatch(agents, /中断/);
  const jobs = commandPanelHint("jobs");
  assert.match(jobs, /\[Enter\]取消/);
  assert.match(jobs, /\[r\]刷新/);
  assert.match(commandPanelHint("tools"), /\[r\]刷新/);
  assert.match(commandPanelHint("task"), /\[空格\]展开\/折叠/);
  assert.doesNotMatch(commandPanelHint("workflows"), /刷新|Enter/u);
});
