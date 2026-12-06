/**
 * 任务 3 用例：socket 读通道（单请求连接）。
 *
 * 判据: 请求报文是一条 JSON 行（`pane.read` + `recent_unwrapped` 下划线来源）, 响应分
 * 成功 / 超时 / 坏报文三态; 超时与连接失败都回结构化结果, 不抛错。全部经注入的假
 * Connector, 不依赖真 herdr socket。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  SOCKET_READ_SOURCE,
  createHerdrChannel,
  interpretReadResponse,
  type HerdrChannel,
  type SocketConnector,
  type SocketResponse,
} from "../src/herdr.ts";

/** 记录型假 Connector: 逐次回放给定响应, 并留下每次请求报文。 */
function makeConnector(
  responses: readonly SocketResponse[] | ((payload: string) => SocketResponse),
): {
  connector: SocketConnector;
  calls: Array<{ socketPath: string; payload: string; timeoutMs: number }>;
} {
  const calls: Array<{ socketPath: string; payload: string; timeoutMs: number }> =
    [];
  let index = 0;
  const connector: SocketConnector = {
    async request(socketPath, payload, timeoutMs) {
      calls.push({ socketPath, payload, timeoutMs });
      if (typeof responses === "function") return responses(payload);
      const next = responses[index] ?? { kind: "error", message: "无更多假响应" };
      index += 1;
      return next;
    },
  };
  return { connector, calls };
}

/** 造读通道（写动作面用不到的 Runner 一律给空实现）。 */
function makeChannel(connector: SocketConnector): HerdrChannel {
  return createHerdrChannel({
    binPath: "/opt/herdr/bin/herdr",
    socketPath: "/tmp/herdr-test.sock",
    runner: { run: async () => ({ stdout: "", stderr: "", exitCode: 0, timedOut: false }) },
    connector,
    createTimeoutMs: 5_000,
    closeTimeoutMs: 3_000,
    socketTimeoutMs: 500,
    isSocketPresent: () => true,
  });
}

/** 造一条成功读回执行。 */
function readLine(read: Record<string, unknown>): SocketResponse {
  return {
    kind: "data",
    text: JSON.stringify({ id: "req-1", result: { type: "pane_read", read } }),
  };
}

test("pane.read 请求: 一条 JSON 行, 取屏来源用下划线写法, 带单请求超时", async () => {
  const { connector, calls } = makeConnector([readLine({ text: "hi" })]);
  await makeChannel(connector).readPane("pane-1");

  const call = calls[0];
  assert.equal(call?.socketPath, "/tmp/herdr-test.sock");
  assert.equal(call?.timeoutMs, 500);
  assert.equal(call?.payload.endsWith("\n"), true, "报文须以换行结束");
  assert.equal(call?.payload.split("\n").length, 2, "报文只允许一行");
  const request = JSON.parse(call?.payload ?? "{}") as {
    id: string;
    method: string;
    params: Record<string, unknown>;
  };
  assert.equal(request.method, "pane.read");
  assert.equal(typeof request.id, "string");
  assert.deepEqual(request.params, {
    pane_id: "pane-1",
    source: SOCKET_READ_SOURCE,
    format: "text",
    strip_ansi: true,
  });
  assert.equal(SOCKET_READ_SOURCE, "recent_unwrapped");
});

test("pane.read 请求: 给了 lines 才带上该字段", async () => {
  const { connector, calls } = makeConnector([readLine({ text: "" })]);
  await makeChannel(connector).readPane("pane-2", { lines: 40 });
  const request = JSON.parse(calls[0]?.payload ?? "{}") as {
    params: Record<string, unknown>;
  };
  assert.equal(request.params["lines"], 40);
});

test("成功回执: 取 read.text 与 revision / truncated", async () => {
  const { connector } = makeConnector([
    readLine({ pane_id: "pane-1", text: "line-1\nline-2", revision: 7, truncated: true }),
  ]);
  const outcome = await makeChannel(connector).readPane("pane-1");
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.deepEqual(outcome.read, {
    paneId: "pane-1",
    text: "line-1\nline-2",
    revision: 7,
    truncated: true,
  });
});

test("超时: 回 socket-timeout, 不抛错", async () => {
  const { connector } = makeConnector([{ kind: "timeout" }]);
  const outcome = await makeChannel(connector).readPane("pane-1");
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "socket-timeout");
  assert.match(outcome.message, /^c-spawn: /u);
  assert.match(outcome.message, /500ms/u);
});

test("连接失败: 回 socket-error, 不抛错", async () => {
  const { connector } = makeConnector([
    { kind: "error", message: "connect ENOENT /tmp/herdr-test.sock" },
  ]);
  const outcome = await makeChannel(connector).readPane("pane-1");
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "socket-error");
  assert.match(outcome.message, /ENOENT/u);
});

test("服务端错误信封: 回 socket-error 并带 herdr 错误码", async () => {
  const { connector } = makeConnector([
    {
      kind: "data",
      text: JSON.stringify({
        id: "req-1",
        error: { code: "pane-not-found", message: "pane 不存在" },
      }),
    },
  ]);
  const outcome = await makeChannel(connector).readPane("pane-404");
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "socket-error");
  assert.match(outcome.message, /pane-not-found/u);
  assert.match(outcome.message, /pane 不存在/u);
});

test("坏报文: 回 herdr-bad-response 并附响应前 200 字符", () => {
  const raw = `oops ${"y".repeat(400)}`;
  const outcome = interpretReadResponse(raw);
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "herdr-bad-response");
  const tail = outcome.message.split("原始响应 ")[1] ?? "";
  assert.ok(
    tail.length <= 201,
    `附带的原文应截到 200 字符（实际 ${String(tail.length)}）`,
  );
});

test("回执形状不符: 缺 result.read 或 read.text 非字符串都回 herdr-bad-response", () => {
  const noRead = interpretReadResponse(
    JSON.stringify({ id: "1", result: { type: "pane_read" } }),
  );
  assert.equal(noRead.ok, false);
  if (!noRead.ok) assert.equal(noRead.code, "herdr-bad-response");

  const badText = interpretReadResponse(
    JSON.stringify({ id: "1", result: { read: { text: 12 } } }),
  );
  assert.equal(badText.ok, false);
  if (!badText.ok) {
    assert.equal(badText.code, "herdr-bad-response");
    assert.match(badText.message, /read\.text 不是字符串/u);
  }
});
