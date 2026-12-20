// TUI/tests/app-fork-lifecycle.test.ts — /fork 子 Agent 句柄生命周期
//
// 覆盖：/fork 成功后子句柄在册且不切换活跃；切换会话（/new、/session 切到非 live 会话，
// 以及 /session 选中在册 fork 子会话直接采纳切换）后释放其余在册子句柄、旧活跃句柄照常释放；
// 退出 / 卸载（dispose）时释放子句柄；切换失败时不释放子句柄（留待退出释放）；重复 dispose
// 不重复释放。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";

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

/** 生命周期事件记录（按发生顺序）。 */
interface LifecycleTrace {
  events: string[];
  forkChildIds: string[];
  childDisposes: string[];
  activeDisposes: string[];
}

function makeTrace(): LifecycleTrace {
  return {
    events: [],
    forkChildIds: [],
    childDisposes: [],
    activeDisposes: [],
  };
}

/** `agents` 替身：createFromData（按 data.header.id 建子句柄）、create、resume 都记录释放。 */
function makeLifecycleAgents(
  trace: LifecycleTrace,
  options: { resumeFails?: boolean } = {},
): () => unknown {
  return (): unknown => ({
    createFromData: async (data: unknown): Promise<unknown> => {
      const id =
        (data as { header?: { id?: string } } | null)?.header?.id ?? "child";
      trace.events.push(`fork:${id}`);
      trace.forkChildIds.push(id);
      return {
        agent: { session: { id }, followup: (): void => {} },
        dispose: (): void => {
          trace.childDisposes.push(id);
          trace.events.push(`dispose-child:${id}`);
        },
      };
    },
    create: async (): Promise<unknown> => {
      trace.events.push("create");
      return {
        agent: { session: { id: "s-new" }, followup: (): void => {} },
        dispose: (): void => {
          trace.activeDisposes.push("s-new");
          trace.events.push("dispose-active:s-new");
        },
      };
    },
    resume: async ({
      resumeSessionId,
    }: {
      resumeSessionId: string;
    }): Promise<unknown> => {
      trace.events.push(`resume:${resumeSessionId}`);
      if (options.resumeFails === true) throw new Error("resume failed");
      return {
        agent: { session: { id: resumeSessionId }, followup: (): void => {} },
        dispose: (): void => {
          trace.activeDisposes.push(resumeSessionId);
          trace.events.push(`dispose-active:${resumeSessionId}`);
        },
      };
    },
  });
}

/** 初始活跃句柄：记录释放（App 接管初始句柄）。 */
function makeInitialHandle(trace: LifecycleTrace): {
  agent: { session: { id: string } };
  dispose: () => void;
} {
  return {
    agent: { session: { id: "session-1" } },
    dispose: (): void => {
      trace.activeDisposes.push("session-1");
      trace.events.push("dispose-active:session-1");
    },
  };
}

/** live 会话替身：源会话只有 readonlyView() + seq + fork，不含 Session.events。 */
function makeForkSessions(): { sessions: () => unknown } {
  return {
    sessions: (): unknown => ({
      get: (id: string): unknown => {
        if (id !== "session-1") return undefined;
        return {
          id,
          readonlyView: (): unknown => ({
            seq: 2,
            fork: async (childId: string): Promise<unknown> => ({
              header: { id: childId },
            }),
          }),
        };
      },
    }),
  };
}

/** `/session` 列表替身：当前 session-1（live）+ 非 live 的 s-old（编辑时间更新，排第一）。 */
function makeHistoryQuery(): () => unknown {
  return () => ({
    listSessions: async (): Promise<readonly unknown[]> => [
      {
        header: { id: "session-1", createdAt: 1_000, cwd: process.cwd() },
        live: true,
        persisted: true,
      },
      {
        header: { id: "s-old", createdAt: 2_000, cwd: process.cwd() },
        live: false,
        persisted: true,
      },
    ],
    listEvents: async (id: string): Promise<readonly unknown[]> =>
      id === "s-old" ? [{ time: 5_000 }] : [{ time: 1_000 }],
    readTitle: async (): Promise<undefined> => undefined,
    readSurface: async (id: string): Promise<unknown> => ({
      session: { id },
      events: [],
    }),
  });
}

/** `/session` 列表替身（带动态 fork 子会话）：在册子会话按创建顺序排最前，均为 live。 */
function makeHistoryQueryWithForkChildren(
  trace: LifecycleTrace,
): () => unknown {
  return () => ({
    listSessions: async (): Promise<readonly unknown[]> => [
      ...trace.forkChildIds.map((id, index) => ({
        header: { id, createdAt: 9_000 - index, cwd: process.cwd() },
        live: true,
        persisted: true,
      })),
      {
        header: { id: "session-1", createdAt: 1_000, cwd: process.cwd() },
        live: true,
        persisted: true,
      },
      {
        header: { id: "s-old", createdAt: 2_000, cwd: process.cwd() },
        live: false,
        persisted: true,
      },
    ],
    listEvents: async (id: string): Promise<readonly unknown[]> => {
      const index = trace.forkChildIds.indexOf(id);
      if (index >= 0) return [{ time: 9_000 - index }];
      return id === "s-old" ? [{ time: 5_000 }] : [{ time: 1_000 }];
    },
    readTitle: async (): Promise<undefined> => undefined,
    readSurface: async (id: string): Promise<unknown> => ({
      session: { id },
      events: [
        { type: "turn/start", seq: 1, time: 9_000, data: { turn: 1 } },
        {
          type: "user/message",
          seq: 2,
          time: 9_001,
          data: {
            turn: 1,
            id: "m1",
            source: { kind: "user" },
            content: [{ type: "text", text: "分叉子会话第一句" }],
          },
        },
      ],
    }),
  });
}

test("/fork 子句柄：/new 切换后释放全部子句柄，旧活跃句柄照常释放", async () => {
  const trace = makeTrace();
  const source = makeForkSessions();
  const { app, press, contentText, flush } = createTestApp({
    sessionId: "session-1",
    sessions: source.sessions,
    agents: makeLifecycleAgents(trace),
    initialHandle: makeInitialHandle(trace),
  });
  await runCommand(press, flush, "/fork");
  await runCommand(press, flush, "/fork");
  assert.equal(trace.forkChildIds.length, 2);
  assert.equal(app.state.activeSessionId, "session-1", "fork 不切活跃");
  assert.deepEqual(trace.childDisposes, [], "在册期不释放子句柄");
  assert.ok(contentText().includes(`已分叉新会话 ${trace.forkChildIds[0]}`));

  await runCommand(press, flush, "/new");
  assert.equal(app.state.activeSessionId, "s-new");
  assert.deepEqual(
    trace.childDisposes,
    trace.forkChildIds,
    "/new 切换后释放全部在册子句柄",
  );
  assert.deepEqual(trace.activeDisposes, ["session-1"]);
  assert.deepEqual(
    trace.events.map((event) => event.split(":")[0]),
    [
      "fork",
      "fork",
      "create",
      "dispose-active",
      "dispose-child",
      "dispose-child",
    ],
  );
  // 再次 dispose 不重复释放子句柄
  app.dispose({ exit: false });
  assert.deepEqual(trace.childDisposes, trace.forkChildIds);
});

test("/fork 子句柄：退出 / 卸载（dispose）时释放子句柄与活跃句柄一次", async () => {
  const trace = makeTrace();
  const source = makeForkSessions();
  const { app, press, flush } = createTestApp({
    sessionId: "session-1",
    sessions: source.sessions,
    agents: makeLifecycleAgents(trace),
    initialHandle: makeInitialHandle(trace),
  });
  await runCommand(press, flush, "/fork");
  const childId = trace.forkChildIds[0];
  assert.ok(childId !== undefined);
  assert.deepEqual(trace.childDisposes, []);

  app.dispose({ exit: false });
  assert.deepEqual(trace.childDisposes, [childId], "卸载 / 退出释放子句柄一次");
  assert.deepEqual(trace.activeDisposes, ["session-1"]);

  app.dispose({ exit: false });
  assert.deepEqual(trace.childDisposes, [childId], "重复 dispose 不重复释放");
});

test("/fork 子句柄：/session 切换成功后释放子句柄", async () => {
  const trace = makeTrace();
  const source = makeForkSessions();
  const { app, press, flush } = createTestApp({
    sessionId: "session-1",
    sessions: source.sessions,
    agents: makeLifecycleAgents(trace),
    initialHandle: makeInitialHandle(trace),
    sessionQuery: makeHistoryQuery(),
  });
  await runCommand(press, flush, "/fork");
  assert.equal(trace.forkChildIds.length, 1);

  await runCommand(press, flush, "/session");
  press("enter");
  await flush();
  await settle();
  await flush();

  assert.equal(app.state.activeSessionId, "s-old");
  assert.deepEqual(
    trace.childDisposes,
    trace.forkChildIds,
    "/session 切换成功后释放子句柄",
  );
  assert.deepEqual(trace.activeDisposes, ["session-1"]);
  assert.deepEqual(
    trace.events.map((event) => event.split(":")[0]),
    ["fork", "resume", "dispose-active", "dispose-child"],
  );
  app.dispose({ exit: false });
});

test("/fork 子句柄：/session 选中在册子会话直接采纳切换，释放旧活跃与其余子句柄", async () => {
  const trace = makeTrace();
  const source = makeForkSessions();
  const { app, press, flush } = createTestApp({
    sessionId: "session-1",
    sessions: source.sessions,
    agents: makeLifecycleAgents(trace),
    initialHandle: makeInitialHandle(trace),
    sessionQuery: makeHistoryQueryWithForkChildren(trace),
  });
  await runCommand(press, flush, "/fork");
  await runCommand(press, flush, "/fork");
  const [first, second] = trace.forkChildIds;
  assert.ok(first !== undefined && second !== undefined);
  assert.deepEqual(trace.childDisposes, [], "在册期不释放子句柄");

  await runCommand(press, flush, "/session");
  assert.equal(app.state.history?.records[0]?.id, first);
  press("enter");
  await flush();
  await settle();
  await flush();

  assert.equal(
    app.state.activeSessionId,
    first,
    "采纳在册 fork 子句柄成为活跃会话",
  );
  assert.equal(app.state.history, null);
  assert.equal(app.state.sessionTitle, "分叉子会话第一句");
  assert.deepEqual(
    trace.childDisposes,
    [second],
    "其余在册子句柄释放；采纳的句柄不释放",
  );
  assert.deepEqual(trace.activeDisposes, ["session-1"], "旧活跃句柄释放");
  assert.equal(trace.events.includes("resume"), false, "不调用 agents.resume");

  app.dispose({ exit: false });
  assert.deepEqual(
    trace.childDisposes,
    [second, first],
    "退出释放活跃子句柄一次，不重复释放已释放的其余子句柄",
  );
});

test("/fork 子句柄：切换失败不释放，留待退出时释放", async () => {
  const trace = makeTrace();
  const source = makeForkSessions();
  const { app, press, flush } = createTestApp({
    sessionId: "session-1",
    sessions: source.sessions,
    agents: makeLifecycleAgents(trace, { resumeFails: true }),
    initialHandle: makeInitialHandle(trace),
    sessionQuery: makeHistoryQuery(),
  });
  await runCommand(press, flush, "/fork");
  const childId = trace.forkChildIds[0];
  assert.ok(childId !== undefined);

  await runCommand(press, flush, "/session");
  press("enter");
  await flush();
  await settle();
  await flush();

  assert.equal(
    app.state.activeSessionId,
    "session-1",
    "切换失败保留原活跃会话",
  );
  assert.equal(app.state.history?.phase, "error");
  assert.deepEqual(trace.childDisposes, [], "切换失败不释放子句柄");
  assert.deepEqual(trace.activeDisposes, [], "切换失败不释放原活跃句柄");

  app.dispose({ exit: false });
  assert.deepEqual(trace.childDisposes, [childId], "退出时再释放子句柄");
  assert.deepEqual(trace.activeDisposes, ["session-1"]);
});
