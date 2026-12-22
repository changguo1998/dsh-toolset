// TUI/tests/main-herdr.test.ts — TUI 装配面 herdr 状态上报（真实 unix socket 协议闭环）
//
// 覆盖：握手驱动启动同步（会话 + 初始状态）、agent/status 投影、审批 / 提问 waterfall 阻塞桥、
// turn 阻塞与压缩期 working、dispose 释放、配置覆盖与未握手空转。协议细节与状态推导分别由
// herdr-client.test.ts / herdr-state.test.ts / herdr-status.test.ts 覆盖。

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assemble } from "../src/main.ts";
import type { RootAgentLike } from "../src/app/adapter/herdr-status.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

interface WireMessage {
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

const servers: Server[] = [];
const tempDirs: string[] = [];

after(() => {
  for (const server of servers) server.close();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** 临时 herdr socket 服务端：收集上报报文，逐连接回一行成功信封。 */
async function createHerdrServer(): Promise<{
  socketPath: string;
  messages: WireMessage[];
  close: () => Promise<void>;
}> {
  const dir = mkdtempSync(join(tmpdir(), "tui-herdr-"));
  tempDirs.push(dir);
  const socketPath = join(dir, "herdr.sock");
  const messages: WireMessage[] = [];
  const server = createServer((socket) => {
    socket.on("error", () => {});
    let buffer = "";
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line.trim() === "") continue;
        try {
          messages.push(JSON.parse(line) as WireMessage);
        } catch {
          // 坏报文由客户端用例覆盖；这里只记录可解析报文
        }
      }
      socket.write('{"result":{"type":"ok"}}\n');
    });
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return {
    socketPath,
    messages,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function envFor(socketPath: string): NodeJS.ProcessEnv {
  return {
    HERDR_ENV: "1",
    HERDR_SOCKET_PATH: socketPath,
    HERDR_PANE_ID: "w1:p1",
  };
}

interface CtxRecorder {
  listeners: Map<string, Array<(...args: unknown[]) => unknown>>;
  roots: RootAgentLike[];
}

function fakeCtx(
  sessionId: string,
  status: string,
): {
  ctx: unknown;
  rec: CtxRecorder;
} {
  const agent = createFakeAgent(sessionId);
  const rec: CtxRecorder = {
    listeners: new Map(),
    roots: [{ session: { id: sessionId }, status }],
  };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => [] },
    cBoundary: { register: () => () => {} },
    agents: {
      create: () =>
        Promise.resolve({ agent, dispose: () => Promise.resolve() }),
      resume: () =>
        Promise.resolve({ agent, dispose: () => Promise.resolve() }),
      list: () => rec.roots,
    },
  };
  const ctx = {
    get: (name: string) => services[name],
    on: (name: string, listener: (...args: unknown[]) => unknown) => {
      const list = rec.listeners.get(name) ?? [];
      list.push(listener);
      rec.listeners.set(name, list);
      return () => {};
    },
    effect: (execute: () => () => void) => {
      execute();
    },
    logger: () => ({ warn: () => {} }),
  };
  return { ctx, rec };
}

/** 触发某个宿主事件的全部已登记监听者。 */
function fire(
  rec: CtxRecorder,
  event: string,
  ...args: unknown[]
): Promise<unknown>[] {
  const results: Promise<unknown>[] = [];
  for (const listener of rec.listeners.get(event) ?? []) {
    const result = listener(...args);
    results.push(Promise.resolve(result));
  }
  return results;
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${String(timeoutMs)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function stateMessages(messages: readonly WireMessage[]): WireMessage[] {
  return messages.filter((m) => m.method === "pane.report_agent");
}

test("装配：启动同步上报会话与初始状态，agent/status 驱动 working / idle", async () => {
  const server = await createHerdrServer();
  const { ctx, rec } = fakeCtx("session-fake", "idle");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: envFor(server.socketPath),
    });
    await waitFor(
      () =>
        server.messages.some((m) => m.method === "pane.report_agent_session") &&
        server.messages.some((m) => m.method === "pane.report_agent"),
    );
    const session = server.messages.find(
      (m) => m.method === "pane.report_agent_session",
    );
    assert.equal(session?.params?.["pane_id"], "w1:p1");
    assert.equal(session?.params?.["source"], "dsh");
    assert.equal(session?.params?.["agent"], "dsh");
    assert.equal(session?.params?.["agent_session_id"], "session-fake");
    assert.equal(session?.params?.["session_start_source"], "startup");
    assert.equal(
      stateMessages(server.messages).at(-1)?.params?.["state"],
      "idle",
    );

    rec.roots[0] = { session: { id: "session-fake" }, status: "running" };
    await fire(rec, "agent/status", {
      agent: { session: { id: "session-fake" } },
      status: "running",
    });
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] === "working",
    );

    rec.roots[0] = { session: { id: "session-fake" }, status: "idle" };
    await fire(rec, "agent/status", {
      agent: { session: { id: "session-fake" } },
      status: "idle",
    });
    await waitFor(
      () => stateMessages(server.messages).at(-1)?.params?.["state"] === "idle",
    );
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：配置覆盖 source / agent", async () => {
  const server = await createHerdrServer();
  const { ctx } = fakeCtx("session-cfg", "idle");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: {
        herdr: { source: "my-dsh", agent: "my-agent", refreshIntervalMs: 0 },
      },
      env: envFor(server.socketPath),
    });
    await waitFor(
      () =>
        server.messages.filter((m) => m.method === "pane.report_agent").length >
        0,
    );
    const state = stateMessages(server.messages)[0];
    assert.equal(state?.params?.["source"], "my-dsh");
    assert.equal(state?.params?.["agent"], "my-agent");
    const session = server.messages.find(
      (m) => m.method === "pane.report_agent_session",
    );
    assert.equal(session?.params?.["source"], "my-dsh");
    assert.equal(session?.params?.["agent"], "my-agent");
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：审批 / 提问 waterfall 包装为 blocked，沉降后回落", async () => {
  const server = await createHerdrServer();
  const { ctx, rec } = fakeCtx("session-wait", "running");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: envFor(server.socketPath),
    });
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] === "working",
    );

    // 形状不符的请求由 TUI 应答者放行给 next；观察者仍应在请求挂起期间报 blocked
    let resolveApproval!: (value: unknown) => void;
    const approvalPending = fire(
      rec,
      "approval/request",
      {},
      () =>
        new Promise<unknown>((resolve) => {
          resolveApproval = resolve;
        }),
    );
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] ===
          "blocked" &&
        stateMessages(server.messages).at(-1)?.params?.["message"] ===
          "waiting for approval",
    );
    resolveApproval("allowed-once");
    await Promise.all(approvalPending);
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] === "working",
    );

    let resolveQuestion!: (value: unknown) => void;
    const questionPending = fire(
      rec,
      "user-questions/request",
      {},
      () =>
        new Promise<unknown>((resolve) => {
          resolveQuestion = resolve;
        }),
    );
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] ===
          "blocked" &&
        stateMessages(server.messages).at(-1)?.params?.["message"] ===
          "waiting for user",
    );
    resolveQuestion({ answers: [] });
    await Promise.all(questionPending);
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] === "working",
    );
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：session/event 的 turn 阻塞与压缩期 working", async () => {
  const server = await createHerdrServer();
  const { ctx, rec } = fakeCtx("session-event", "idle");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: envFor(server.socketPath),
    });
    await waitFor(() => stateMessages(server.messages).length > 0);
    const session = { id: "session-event" };

    await fire(rec, "session/event", session, {
      type: "turn/end",
      data: { turn: 1, reason: { kind: "blocked" } },
    });
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] ===
          "blocked" &&
        stateMessages(server.messages).at(-1)?.params?.["message"] ===
          "waiting for input",
    );

    await fire(rec, "session/event", session, {
      type: "turn/start",
      data: { turn: 2 },
    });
    await waitFor(
      () => stateMessages(server.messages).at(-1)?.params?.["state"] === "idle",
    );

    await fire(rec, "session/event", session, {
      type: "compaction/start",
      data: { compactionId: "c1", turn: null },
    });
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] ===
          "working" &&
        stateMessages(server.messages).at(-1)?.params?.["message"] ===
          "compacting context",
    );

    await fire(rec, "session/event", session, {
      type: "compaction/end",
      data: { compactionId: "c1", turn: null },
    });
    await waitFor(
      () => stateMessages(server.messages).at(-1)?.params?.["state"] === "idle",
    );
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：dispose 发送 release，且之后不再上报状态", async () => {
  const server = await createHerdrServer();
  const { ctx, rec } = fakeCtx("session-dispose", "idle");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: envFor(server.socketPath),
    });
    await waitFor(() => stateMessages(server.messages).length > 0);
    assembly.dispose({ exit: false });
    assembly = undefined;
    await waitFor(() =>
      server.messages.some((m) => m.method === "pane.release_agent"),
    );
    const release = server.messages.find(
      (m) => m.method === "pane.release_agent",
    );
    assert.equal(release?.params?.["pane_id"], "w1:p1");
    assert.equal(release?.params?.["source"], "dsh");
    assert.equal(release?.params?.["agent"], "dsh");
    assert.equal(release?.params?.["agent_session_id"], undefined);

    const before = server.messages.length;
    await fire(rec, "agent/status", {
      agent: { session: { id: "session-dispose" } },
      status: "running",
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(server.messages.length, before);
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：会话切换回调即时上报新会话，旧会话迟到事件不改回", async () => {
  const server = await createHerdrServer();
  const { ctx, rec } = fakeCtx("session-a", "idle");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: envFor(server.socketPath),
    });
    await waitFor(() =>
      server.messages.some(
        (m) =>
          m.method === "pane.report_agent_session" &&
          m.params?.["agent_session_id"] === "session-a",
      ),
    );

    // 模拟 TUI 切换会话：activeSessionId 状态变化 → App 回调 → 上报器即时采纳
    rec.roots = [{ session: { id: "session-b" }, status: "idle" }];
    assembly.app.dispatch({
      type: "session-switch",
      id: "session-b",
      title: "",
    });
    await waitFor(() =>
      server.messages.some(
        (m) =>
          m.method === "pane.report_agent_session" &&
          m.params?.["agent_session_id"] === "session-b",
      ),
    );
    const switched = server.messages.filter(
      (m) => m.method === "pane.report_agent_session",
    );
    assert.equal(switched.at(-1)?.params?.["agent_session_id"], "session-b");
    assert.equal(switched.at(-1)?.params?.["session_start_source"], undefined);
    assert.equal(
      stateMessages(server.messages).at(-1)?.params?.["state"],
      "idle",
    );

    // 新会话开始工作
    rec.roots = [{ session: { id: "session-b" }, status: "running" }];
    await fire(rec, "agent/status", {
      agent: { session: { id: "session-b" } },
      status: "running",
    });
    await waitFor(
      () =>
        stateMessages(server.messages).at(-1)?.params?.["state"] === "working",
    );

    // 旧会话迟到的 idle/running 事件：只认当前活跃会话，不把会话引用改回旧值
    rec.roots = [{ session: { id: "session-b" }, status: "idle" }];
    await fire(rec, "agent/status", {
      agent: { session: { id: "session-a" } },
      status: "idle",
    });
    await waitFor(
      () => stateMessages(server.messages).at(-1)?.params?.["state"] === "idle",
    );
    assert.equal(
      server.messages
        .filter((m) => m.method === "pane.report_agent_session")
        .at(-1)?.params?.["agent_session_id"],
      "session-b",
    );
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});

test("装配：未握手时不上报、不报错", async () => {
  const server = await createHerdrServer();
  const { ctx } = fakeCtx("session-off", "running");
  let assembly: Awaited<ReturnType<typeof assemble>> | undefined;
  try {
    assembly = await assemble({
      ctx,
      renderer: createFakeRenderer(),
      config: { herdr: { refreshIntervalMs: 0 } },
      env: {},
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.messages.length, 0);
  } finally {
    assembly?.dispose({ exit: false });
    await server.close();
  }
});
