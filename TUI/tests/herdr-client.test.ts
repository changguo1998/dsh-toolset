// TUI/tests/herdr-client.test.ts — herdr 协议客户端单测
//
// 覆盖：握手判定、三 method 报文、会话引用（id 优先 / 无引用 / 无启动来源 / 清除）、
// seq 单调与墙钟下界 / 时钟回拨（注入 now 做确定断言）、状态队列合并去抖与串行保序、
// 首档成功取消超时 / 首档超时补发一次（上限固定 1500ms、同一报文）、连接失败重试不抛、
// releaseSync 送达与 socket 不存在不抛。用临时目录下的真实 unix socket 服务端；
// readHerdrEnv 传显式环境对象，不改 process.env。

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";

import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  HerdrClient,
  RETRY_TIMEOUT_MS,
  readHerdrEnv,
  type HerdrClientOptions,
} from "../src/app/adapter/herdr-client.ts";

const tempDirs: string[] = [];
const openServers: SocketServer[] = [];

after(async () => {
  for (const server of openServers) {
    await server.close();
  }
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface SocketServer {
  lines: string[];
  listen(): Promise<void>;
  close(): Promise<void>;
}

/**
 * 收集 socket 上行行的临时服务端：默认收到即回一行响应，让客户端首个 attempt 收尾；
 * respond=false 时只收不回，用于触发超时补发。
 */
function createSocketServer(
  socketPath: string,
  options: { respond?: boolean } = {},
): SocketServer {
  const respond = options.respond ?? true;
  const lines: string[] = [];
  const sockets = new Set<Socket>();
  let closed = false;
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let buffer = "";
    // 客户端收到响应即 destroy；服务端回写可能晚一步，对端关闭按正常收尾处理
    socket.on("error", () => {});
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        lines.push(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
      if (respond) socket.write("ok\n");
    });
  });
  const handle: SocketServer = {
    lines,
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, () => {
          server.off("error", reject);
          resolve();
        });
      }),
    close: () => {
      if (closed) return Promise.resolve();
      closed = true;
      for (const socket of sockets) socket.destroy();
      if (!server.listening) return Promise.resolve();
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
  openServers.push(handle);
  return handle;
}

/** 等待服务端收到 n 行（带超时守卫，避免测试无限挂起）。 */
async function waitLines(
  lines: string[],
  n: number,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (lines.length < n) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${n} socket lines`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** 临时目录 + 未占用的 socket 路径（清理见 after）。 */
function tmpSocketPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "herdr-test-"));
  tempDirs.push(dir);
  return join(dir, "test.sock");
}

interface WireMessage {
  id: string;
  method: string;
  params: Record<string, unknown>;
}

function parseLine(line: string | undefined): WireMessage {
  assert.ok(line !== undefined, "期望收到一行报文");
  return JSON.parse(line) as WireMessage;
}

function parseLines(lines: string[]): WireMessage[] {
  return lines.map((line) => parseLine(line));
}

function seqsOf(messages: WireMessage[]): number[] {
  return messages.map((msg) => {
    const seq = msg.params.seq;
    assert.equal(typeof seq, "number");
    return seq as number;
  });
}

function clientFor(
  socketPath: string,
  overrides: Partial<HerdrClientOptions> = {},
): HerdrClient {
  return new HerdrClient({
    paneId: "p1",
    socketPath,
    source: "dsh",
    agent: "dsh",
    attemptTimeoutMs: 200,
    ...overrides,
  });
}

interface ScheduledTimer {
  fn: () => void;
  ms: number;
  canceled: boolean;
}

/** 手动排期器：记录排期与取消，由用例显式触发超时，避免真等待。 */
function manualScheduler(): {
  timers: ScheduledTimer[];
  scheduleTimeout: (fn: () => void, ms: number) => unknown;
  cancelTimeout: (handle: unknown) => void;
} {
  const timers: ScheduledTimer[] = [];
  return {
    timers,
    scheduleTimeout: (fn, ms) => {
      const timer: ScheduledTimer = { fn, ms, canceled: false };
      timers.push(timer);
      return timer;
    },
    cancelTimeout: (handle) => {
      (handle as ScheduledTimer).canceled = true;
    },
  };
}

describe("readHerdrEnv 握手判定", () => {
  test("HERDR_ENV=1 且 socket/pane 齐全 → 启用，source/agent 缺省 dsh", () => {
    const handshake = readHerdrEnv({
      HERDR_ENV: "1",
      HERDR_SOCKET_PATH: "/tmp/herdr.sock",
      HERDR_PANE_ID: "p1",
    });
    assert.ok(handshake);
    assert.deepEqual(handshake, {
      paneId: "p1",
      socketPath: "/tmp/herdr.sock",
      source: "dsh",
      agent: "dsh",
    });
    assert.ok(
      !handshake.source.startsWith("herdr:"),
      "source 不得占用 herdr: 保留前缀",
    );
  });

  test("HERDR_ENV 非 1（缺失 / 0 / true）→ 禁用", () => {
    const base = {
      HERDR_SOCKET_PATH: "/tmp/herdr.sock",
      HERDR_PANE_ID: "p1",
    };
    assert.equal(readHerdrEnv({ ...base }), undefined);
    assert.equal(readHerdrEnv({ ...base, HERDR_ENV: "0" }), undefined);
    assert.equal(readHerdrEnv({ ...base, HERDR_ENV: "true" }), undefined);
  });

  test("socket 或 pane 缺失 / 空串 → 禁用", () => {
    assert.equal(
      readHerdrEnv({ HERDR_ENV: "1", HERDR_SOCKET_PATH: "/tmp/herdr.sock" }),
      undefined,
    );
    assert.equal(
      readHerdrEnv({ HERDR_ENV: "1", HERDR_PANE_ID: "p1" }),
      undefined,
    );
    assert.equal(
      readHerdrEnv({
        HERDR_ENV: "1",
        HERDR_SOCKET_PATH: "",
        HERDR_PANE_ID: "p1",
      }),
      undefined,
    );
    assert.equal(
      readHerdrEnv({
        HERDR_ENV: "1",
        HERDR_SOCKET_PATH: "/tmp/herdr.sock",
        HERDR_PANE_ID: "",
      }),
      undefined,
    );
  });
});

describe("HerdrClient unix socket 协议", () => {
  test("reportSession 发送 pane.report_agent_session（含会话引用与启动来源）", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    await client.reportSession({ id: "sess-1" }, "startup");

    assert.equal(server.lines.length, 1);
    const msg = parseLine(server.lines[0]);
    assert.equal(msg.method, "pane.report_agent_session");
    assert.ok(typeof msg.id === "string" && msg.id.startsWith("dsh:session:"));
    assert.equal(msg.params.pane_id, "p1");
    assert.equal(msg.params.source, "dsh");
    assert.equal(msg.params.agent, "dsh");
    assert.equal(msg.params.agent_session_id, "sess-1");
    assert.equal(msg.params.session_start_source, "startup");
    assert.equal(typeof msg.params.seq, "number");

    await server.close();
  });

  test("reportState 发送 pane.report_agent（id 优先于 path 的会话引用随附）", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    client.setSessionRef({ id: "sess-1", path: "/sessions/sess-1.jsonl" });
    await client.reportState("blocked", "waiting for user");
    await waitLines(server.lines, 1);

    assert.equal(server.lines.length, 1);
    const msg = parseLine(server.lines[0]);
    assert.equal(msg.method, "pane.report_agent");
    assert.equal(msg.params.state, "blocked");
    assert.equal(msg.params.message, "waiting for user");
    // id 优先 → 只带 agent_session_id
    assert.equal(msg.params.agent_session_id, "sess-1");
    assert.equal("agent_session_path" in msg.params, false);

    await server.close();
  });

  test("reportSession 的会话引用同样 id 优先于 path", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    await client.reportSession({
      id: "sess-1",
      path: "/sessions/sess-1.jsonl",
    });
    await waitLines(server.lines, 1);

    const msg = parseLine(server.lines[0]);
    assert.equal(msg.params.agent_session_id, "sess-1");
    assert.equal("agent_session_path" in msg.params, false);

    await server.close();
  });

  test("reportSession 无启动来源 → 省略该字段；仅 path 走 agent_session_path", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    await client.reportSession({ path: "/sessions/sess-1.jsonl" });
    await waitLines(server.lines, 1);

    assert.equal(server.lines.length, 1);
    const msg = parseLine(server.lines[0]);
    assert.equal(msg.method, "pane.report_agent_session");
    assert.equal(msg.params.agent_session_path, "/sessions/sess-1.jsonl");
    assert.equal("agent_session_id" in msg.params, false);
    assert.equal("session_start_source" in msg.params, false);

    await server.close();
  });

  test("release 发送 pane.release_agent（pane/source/agent/seq）", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    await client.release();

    assert.equal(server.lines.length, 1);
    const msg = parseLine(server.lines[0]);
    assert.equal(msg.method, "pane.release_agent");
    assert.ok(typeof msg.id === "string" && msg.id.startsWith("dsh:release:"));
    assert.equal(msg.params.pane_id, "p1");
    assert.equal(msg.params.source, "dsh");
    assert.equal(msg.params.agent, "dsh");
    assert.equal(typeof msg.params.seq, "number");
    assert.equal("agent_session_id" in msg.params, false);

    await server.close();
  });

  test("无会话引用且无 message 时状态消息省略会话与 message 字段", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    await client.reportState("idle");
    await waitLines(server.lines, 1);

    const msg = parseLine(server.lines[0]);
    assert.equal(msg.params.state, "idle");
    assert.equal("agent_session_id" in msg.params, false);
    assert.equal("agent_session_path" in msg.params, false);
    assert.equal("message" in msg.params, false);

    await server.close();
  });

  test("setSessionRef(undefined) 后状态消息不再随附会话引用", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    client.setSessionRef({ id: "sess-1" });
    client.setSessionRef(undefined);
    await client.reportState("idle");
    await waitLines(server.lines, 1);

    const msg = parseLine(server.lines[0]);
    assert.equal("agent_session_id" in msg.params, false);
    assert.equal("agent_session_path" in msg.params, false);

    await server.close();
  });

  test("seq 跨消息单调递增", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const clock = 1_700_000_000_000;
    const client = clientFor(socketPath, { now: () => clock });
    client.setSessionRef({ id: "sess-1" });
    await client.reportSession({ id: "sess-1" });
    await client.reportState("working");
    await waitLines(server.lines, 2);

    const messages = parseLines(server.lines);
    assert.equal(messages.length, 2);
    const [first, second] = seqsOf(messages);
    assert.ok(first !== undefined && second !== undefined);
    assert.equal(first, clock * 1000 + 1);
    assert.equal(second, clock * 1000 + 2);
    assert.ok(first < second);

    await server.close();
  });

  test("seq 取墙钟下界：运行一段时间后的上报不低于当前墙钟量级", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    let clock = 1_700_000_000_000;
    const client = clientFor(socketPath, { now: () => clock });
    // 只按「启动时刻 + 条数」时此处 seq 只有 clock*1000+1，会被更晚墙钟量级的上报永久压住
    clock += 5_000;
    await client.reportState("working");
    await waitLines(server.lines, 1);

    const msg = parseLine(server.lines[0]);
    assert.equal(msg.params.seq, clock * 1000);

    await server.close();
  });

  test("seq 不倒退：墙钟回拨时仍严格递增", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    let clock = 2_000_000_000_000;
    const client = clientFor(socketPath, { now: () => clock });
    await client.reportState("working");
    await waitLines(server.lines, 1);

    // 模拟墙钟回拨（NTP 校正）：仍须靠「上一条 + 1」保持严格递增
    clock -= 60_000;
    await client.reportState("idle");
    await waitLines(server.lines, 2);

    const [first, second] = seqsOf(parseLines(server.lines));
    assert.ok(first !== undefined && second !== undefined);
    assert.equal(second, first + 1);
    assert.ok(second > first, `seq 不应倒退：${second} <= ${first}`);

    await server.close();
  });

  test("状态队列：同刻多条只发最新（合并去抖，丢弃中间态）", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    client.setSessionRef({ id: "sess-1" });
    // 三次调用在首个 drain 完成前同步到达：working 已在发送中，
    // blocked 被 idle 覆盖 → 只落 working 与 idle 两条。
    await client.reportState("working");
    await client.reportState("blocked", "waiting for user");
    await client.reportState("idle");
    await waitLines(server.lines, 2);

    const messages = parseLines(server.lines);
    assert.deepEqual(
      messages.map((msg) => msg.params.state),
      ["working", "idle"],
    );
    // 被覆盖的 blocked 及其 message 不进报文
    assert.equal("message" in parseLine(server.lines[0]).params, false);

    await server.close();
  });

  test("状态队列：逐条确认后串行保序", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    client.setSessionRef({ id: "sess-1" });
    // 每条发完后等服务端收到，再发下一条 → 三条全部落盘且保序
    await client.reportState("working");
    await waitLines(server.lines, 1);
    await client.reportState("blocked", "waiting for user");
    await waitLines(server.lines, 2);
    await client.reportState("idle");
    await waitLines(server.lines, 3);

    const messages = parseLines(server.lines);
    assert.equal(messages.length, 3);
    assert.deepEqual(
      messages.map((msg) => msg.params.state),
      ["working", "blocked", "idle"],
    );
    assert.equal(messages[1]?.params.message, "waiting for user");
    const [s0, s1, s2] = seqsOf(messages);
    assert.ok(s0 !== undefined && s1 !== undefined && s2 !== undefined);
    assert.ok(s0 < s1 && s1 < s2);

    await server.close();
  });

  test("发送成功：只尝试一档并取消超时定时器", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const scheduler = manualScheduler();
    const client = clientFor(socketPath, {
      attemptTimeoutMs: 123,
      scheduleTimeout: scheduler.scheduleTimeout,
      cancelTimeout: scheduler.cancelTimeout,
    });
    await client.release();

    assert.equal(server.lines.length, 1);
    assert.equal(scheduler.timers.length, 1);
    const [timer] = scheduler.timers;
    assert.ok(timer);
    assert.equal(timer.ms, 123);
    assert.equal(timer.canceled, true);

    await server.close();
  });

  test("首档超时立即补发一次（上限固定 RETRY_TIMEOUT_MS），重发同一报文且不抛", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath, { respond: false });
    await server.listen();
    const scheduler = manualScheduler();
    // 不传 attemptTimeoutMs：首档等待上限取缺省值
    const client = new HerdrClient({
      paneId: "p1",
      socketPath,
      source: "dsh",
      agent: "dsh",
      scheduleTimeout: scheduler.scheduleTimeout,
      cancelTimeout: scheduler.cancelTimeout,
    });
    const promise = client.release();
    await waitLines(server.lines, 1);
    assert.equal(scheduler.timers.length, 1);
    const [firstTimer] = scheduler.timers;
    assert.ok(firstTimer);
    assert.equal(firstTimer.ms, DEFAULT_ATTEMPT_TIMEOUT_MS);
    assert.equal(firstTimer.canceled, false);

    // 首档超时 → 立即补发，第二档等待上限固定 1500ms
    firstTimer.fn();
    await waitLines(server.lines, 2);
    assert.equal(scheduler.timers.length, 2);
    const secondTimer = scheduler.timers[1];
    assert.ok(secondTimer);
    assert.equal(secondTimer.ms, RETRY_TIMEOUT_MS);
    assert.equal(firstTimer.canceled, true);
    assert.equal(server.lines[0], server.lines[1], "补发复用同一报文");

    // 补发仍无响应 → 超时后静默结束（不抛）
    secondTimer.fn();
    await promise;
    assert.equal(secondTimer.canceled, true);
    assert.equal(scheduler.timers.length, 2);

    await server.close();
  });

  test("连接失败：补发一次后静默结束，不 reject", async () => {
    const socketPath = tmpSocketPath();
    const scheduler = manualScheduler();
    const client = clientFor(socketPath, {
      attemptTimeoutMs: 50,
      scheduleTimeout: scheduler.scheduleTimeout,
      cancelTimeout: scheduler.cancelTimeout,
    });
    await assert.doesNotReject(() => client.release());
    // 连接错误视同首档失败：补发一次；两次均取消各自超时，不留悬挂定时器
    assert.equal(scheduler.timers.length, 2);
    assert.ok(scheduler.timers.every((timer) => timer.canceled));
  });

  test("releaseSync: 同步子进程送达 pane.release_agent（进程退出路径）", async () => {
    const socketPath = tmpSocketPath();
    const server = createSocketServer(socketPath);
    await server.listen();
    const client = clientFor(socketPath);
    client.releaseSync();
    await waitLines(server.lines, 1, 5000);

    const msg = parseLine(server.lines[0]);
    assert.equal(msg.method, "pane.release_agent");
    assert.ok(typeof msg.id === "string" && msg.id.startsWith("dsh:release:"));
    assert.equal(msg.params.pane_id, "p1");
    assert.equal(msg.params.source, "dsh");
    assert.equal(typeof msg.params.seq, "number");

    await server.close();
  });

  test("releaseSync: socket 不存在时静默返回（退出路径不抛）", () => {
    const client = clientFor(tmpSocketPath());
    assert.doesNotThrow(() => client.releaseSync());
  });
});
