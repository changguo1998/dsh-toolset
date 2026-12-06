/**
 * 任务 2 用例：herdr 写通道（CLI argv 封装）。
 *
 * 判据: 五条写动作的 argv 与信封解析同 `PLAN.md` 第 2 节第 3 条; 通道不可用、CLI 报错、
 * 超时、坏报文各有明确失败（消息以 `c-spawn:` 起头, 坏报文附原始响应前 200 字符）。
 * 全部经注入的假 Runner, 不依赖真 herdr。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  ChannelError,
  createHerdrChannel,
  parseEnvelope,
  type CliRunResult,
  type HerdrChannel,
  type HerdrRunner,
} from "../src/herdr.ts";

/** 无输出成功（`pane run` / `pane send-text` 实测如此）。 */
const SILENT: CliRunResult = {
  stdout: "",
  stderr: "",
  exitCode: 0,
  timedOut: false,
};

/** 造一条成功信封的 CLI 结果。 */
function success(result: unknown): CliRunResult {
  return {
    stdout: JSON.stringify({ id: "req-1", result }),
    stderr: "",
    exitCode: 0,
    timedOut: false,
  };
}

/** 造一条错误信封的 CLI 结果（herdr 实测写 stderr）。 */
function failure(code: string, message: string): CliRunResult {
  return {
    stdout: "",
    stderr: JSON.stringify({ id: "req-1", error: { code, message } }),
    exitCode: 1,
    timedOut: false,
  };
}

/** 记录型假 Runner: 逐次回放给定结果, 并留下每次 argv 与超时。 */
function makeRunner(
  results: readonly CliRunResult[] | ((args: string[]) => CliRunResult),
): { runner: HerdrRunner; calls: Array<{ args: string[]; timeoutMs: number }> } {
  const calls: Array<{ args: string[]; timeoutMs: number }> = [];
  let index = 0;
  const runner: HerdrRunner = {
    async run(args, timeoutMs) {
      calls.push({ args: [...args], timeoutMs });
      if (typeof results === "function") return results(args);
      const next = results[index] ?? SILENT;
      index += 1;
      return next;
    },
  };
  return { runner, calls };
}

/** 造通道: 默认「bin 与 socket 都在」, workspace 固定。 */
function makeChannel(
  runner: HerdrRunner,
  overrides: {
    binPath?: string | undefined;
    workspaceId?: string | undefined;
    socketPresent?: boolean;
    isSocketPresent?: (path: string) => boolean;
  } = {},
): HerdrChannel {
  return createHerdrChannel({
    binPath: "binPath" in overrides ? overrides.binPath : "/opt/herdr/bin/herdr",
    socketPath: "/tmp/herdr.sock",
    workspaceId: "workspaceId" in overrides ? overrides.workspaceId : "ws-1",
    runner,
    createTimeoutMs: 5_000,
    closeTimeoutMs: 3_000,
    socketTimeoutMs: 500,
    isSocketPresent:
      overrides.isSocketPresent ?? (() => overrides.socketPresent ?? true),
  });
}

test("tab create: argv 带 workspace / cwd / label / no-focus, 回执取 tab 与 root pane", async () => {
  const { runner, calls } = makeRunner([
    success({ tab: { tab_id: "tab-1" }, root_pane: { pane_id: "pane-1" } }),
  ]);
  const channel = makeChannel(runner);
  const created = await channel.createTab({ cwd: "/tmp/work", label: "c-spawn/1" });
  assert.deepEqual(created, { tabId: "tab-1", paneId: "pane-1" });
  assert.deepEqual(calls[0]?.args, [
    "tab",
    "create",
    "--workspace",
    "ws-1",
    "--cwd",
    "/tmp/work",
    "--label",
    "c-spawn/1",
    "--no-focus",
  ]);
  assert.equal(calls[0]?.timeoutMs, 5_000);
});

test("tab create: 无 workspace 时省略 --workspace", async () => {
  const { runner, calls } = makeRunner([
    success({ tab: { tab_id: "tab-1" }, root_pane: { pane_id: "pane-1" } }),
  ]);
  const channel = makeChannel(runner, { workspaceId: undefined });
  await channel.createTab({ cwd: "/tmp/work", label: "c-spawn/2" });
  assert.deepEqual(calls[0]?.args, [
    "tab",
    "create",
    "--cwd",
    "/tmp/work",
    "--label",
    "c-spawn/2",
    "--no-focus",
  ]);
});

test("tab create: 缺 tab_id 或 root pane 即 herdr-bad-response（附原始响应）", async () => {
  const noTab = makeRunner([success({ tab: {}, root_pane: { pane_id: "pane-1" } })]);
  await assert.rejects(
    makeChannel(noTab.runner).createTab({ cwd: "/tmp", label: "l" }),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-bad-response");
      assert.match(error.message, /^c-spawn: /u);
      assert.match(error.message, /原始响应/u);
      return true;
    },
  );

  const noPane = makeRunner([
    success({ tab: { tab_id: "tab-9" }, root_pane: {} }),
  ]);
  await assert.rejects(
    makeChannel(noPane.runner).createTab({ cwd: "/tmp", label: "l" }),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-bad-response");
      assert.match(error.message, /root_pane\.pane_id/u);
      return true;
    },
  );
});

test("pane run: 一条 argv 元素, 无输出即成功", async () => {
  const { runner, calls } = makeRunner([SILENT]);
  const channel = makeChannel(runner);
  await channel.runPane("pane-1", "dsh --model deepseek-flash");
  assert.deepEqual(calls[0]?.args, [
    "pane",
    "run",
    "pane-1",
    "dsh --model deepseek-flash",
  ]);
});

test("pane send-text / send-keys: 首条指令投递成两次调用", async () => {
  const { runner, calls } = makeRunner([SILENT, SILENT]);
  const channel = makeChannel(runner);
  await channel.sendPrompt("pane-1", "说明一下当前分支");
  assert.deepEqual(calls[0]?.args, [
    "pane",
    "send-text",
    "pane-1",
    "说明一下当前分支",
  ]);
  assert.deepEqual(calls[1]?.args, ["pane", "send-keys", "pane-1", "enter"]);
});

test("pane process-info: 取前台进程 pid", async () => {
  const { runner, calls } = makeRunner([
    success({
      process_info: {
        shell_pid: 100,
        foreground_processes: [{ pid: 200, name: "dsh" }],
      },
    }),
  ]);
  const channel = makeChannel(runner);
  assert.equal(await channel.processInfo("pane-1"), 200);
  assert.deepEqual(calls[0]?.args, [
    "pane",
    "process-info",
    "--pane",
    "pane-1",
  ]);
});

test("pane process-info: 只给 shell_pid 时取它, 都没有即 undefined", async () => {
  const shellOnly = makeRunner([
    success({ process_info: { shell_pid: 100, foreground_processes: [] } }),
  ]);
  assert.equal(
    await makeChannel(shellOnly.runner).processInfo("pane-1"),
    100,
  );

  const empty = makeRunner([success({ process_info: {} })]);
  assert.equal(await makeChannel(empty.runner).processInfo("pane-1"), undefined);
});

test("tab close: argv 与 closeTimeoutMs", async () => {
  const { runner, calls } = makeRunner([SILENT]);
  const channel = makeChannel(runner);
  await channel.closeTab("tab-1");
  assert.deepEqual(calls[0]?.args, ["tab", "close", "tab-1"]);
  assert.equal(calls[0]?.timeoutMs, 3_000);
});

test("错误信封: 归一为 herdr-cli-failed, 带上 herdr 错误码", async () => {
  const { runner } = makeRunner([failure("tab-not-found", "tab 不存在")]);
  await assert.rejects(
    makeChannel(runner).closeTab("tab-404"),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-cli-failed");
      assert.match(error.message, /^c-spawn: /u);
      assert.match(error.message, /tab-not-found/u);
      assert.match(error.message, /tab 不存在/u);
      return true;
    },
  );
});

test("超时: 归一为 herdr-cli-failed 并写明毫秒数", async () => {
  const { runner } = makeRunner([
    { stdout: "", stderr: "", exitCode: -1, timedOut: true },
  ]);
  await assert.rejects(
    makeChannel(runner).createTab({ cwd: "/tmp", label: "l" }),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-cli-failed");
      assert.match(error.message, /超时/u);
      assert.match(error.message, /5000ms/u);
      return true;
    },
  );
});

test("坏报文: 归一为 herdr-bad-response 并附原始响应前 200 字符", async () => {
  const raw = `not json ${"x".repeat(400)}`;
  const { runner } = makeRunner([
    { stdout: raw, stderr: "", exitCode: 0, timedOut: false },
  ]);
  await assert.rejects(
    makeChannel(runner).runPane("pane-1", "dsh"),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-bad-response");
      const tail = error.message.split("原始响应 ")[1] ?? "";
      assert.ok(tail.length <= 201, `附带的原文应截到 200 字符（实际 ${String(tail.length)}）`);
      return true;
    },
  );
});

test("信封解析: 错误信封优先于同批的成功信封", () => {
  const parsed = parseEnvelope(
    JSON.stringify({ id: "1", result: { ok: true } }),
    JSON.stringify({ id: "1", error: { code: "boom", message: "炸了" } }),
    1,
  );
  assert.equal(parsed.kind, "error");
  if (parsed.kind === "error") assert.equal(parsed.error.code, "boom");
});

test("通道可用性: 无 bin 或无 socket 一律 herdr-unavailable", async () => {
  const { runner } = makeRunner([SILENT]);
  const noBin = makeChannel(runner, { binPath: undefined });
  assert.throws(
    () => noBin.assertAvailable(),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-unavailable");
      assert.match(error.message, /herdr CLI 不可解析/u);
      assert.match(error.message, /fail-closed/u);
      return true;
    },
  );
  await assert.rejects(noBin.createTab({ cwd: "/tmp", label: "l" }), /c-spawn: /u);

  const noSocket = makeChannel(runner, { socketPresent: false });
  assert.throws(
    () => noSocket.assertAvailable(),
    (error: unknown) => {
      assert.ok(error instanceof ChannelError);
      assert.equal(error.code, "herdr-unavailable");
      assert.match(error.message, /herdr socket 不在/u);
      return true;
    },
  );

  const healthy = makeChannel(runner);
  assert.doesNotThrow(() => healthy.assertAvailable());
  assert.equal(healthy.binPath, "/opt/herdr/bin/herdr");
  assert.equal(healthy.socketPath, "/tmp/herdr.sock");
});
