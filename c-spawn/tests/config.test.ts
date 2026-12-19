/**
 * 任务 1 用例：配置归一与三级缺省。
 *
 * 判据: 配置优先于环境变量与固定缺省; 非法值回退下一级并只告警一次; 寻址口径与超时、
 * 上限的缺省值同 `PLAN.md` 第 2 节第 2 条。全部用例经注入面固定环境变量与可执行判定,
 * 不依赖真 herdr 与真实 `PATH`。
 */

import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  DEFAULT_CLOSE_TIMEOUT_MS,
  DEFAULT_CREATE_TIMEOUT_MS,
  DEFAULT_LAUNCH_COMMAND,
  DEFAULT_MAX_LIVE,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_READY_TIMEOUT_MS,
  DEFAULT_SOCKET_TIMEOUT_MS,
  resolveConfig,
  type CSpawnConfig,
} from "../src/config.ts";

/** 用例固定环境: 不带 herdr 相关变量, `PATH` 指向空目录集合。 */
const BASE_ENV: Readonly<Record<string, string | undefined>> = {
  PATH: "/usr/local/bin:/usr/bin",
  HOME: "/home/tester",
};

/** 收集告警并固定环境与可执行判定。 */
function makeDeps(
  env: Readonly<Record<string, string | undefined>> = BASE_ENV,
  isExecutable: (path: string) => boolean = () => false,
): {
  deps: {
    env: Readonly<Record<string, string | undefined>>;
    warn: (message: string) => void;
    isExecutable: (path: string) => boolean;
  };
  warnings: string[];
} {
  const warnings: string[] = [];
  return {
    deps: { env, warn: (message) => warnings.push(message), isExecutable },
    warnings,
  };
}

test("配置优先: 配置自带的九项原样采用, 环境变量不参与", () => {
  const { deps, warnings } = makeDeps({
    ...BASE_ENV,
    HERDR_BIN_PATH: "/env/herdr",
    HERDR_SOCKET_PATH: "/env/herdr.sock",
  });
  const config: CSpawnConfig = {
    herdrBinPath: "/cfg/herdr",
    herdrSocketPath: "/cfg/herdr.sock",
    launchCommand: "dsh --profile fff",
    createTimeoutMs: 1_500,
    closeTimeoutMs: 800,
    socketTimeoutMs: 200,
    readyTimeoutMs: 9_000,
    pollIntervalMs: 120,
    maxLive: 2,
  };
  assert.deepEqual(resolveConfig(config, deps), {
    herdrBinPath: "/cfg/herdr",
    herdrSocketPath: "/cfg/herdr.sock",
    launchCommand: "dsh --profile fff",
    createTimeoutMs: 1_500,
    closeTimeoutMs: 800,
    socketTimeoutMs: 200,
    readyTimeoutMs: 9_000,
    pollIntervalMs: 120,
    promptReadyPattern: "Type a message",
    promptReadyTimeoutMs: 20_000,
    maxLive: 2,
  });
  assert.deepEqual(warnings, []);
});

test("环境变量回落: 两个路径字段各取自己的环境变量, 其余走固定缺省", () => {
  const { deps, warnings } = makeDeps({
    ...BASE_ENV,
    HERDR_BIN_PATH: "/env/herdr",
    HERDR_SOCKET_PATH: "/env/herdr.sock",
  });
  const resolved = resolveConfig({}, deps);
  assert.equal(resolved.herdrBinPath, "/env/herdr");
  assert.equal(resolved.herdrSocketPath, "/env/herdr.sock");
  assert.equal(resolved.launchCommand, DEFAULT_LAUNCH_COMMAND);
  assert.deepEqual(warnings, []);
});

test("socket 配置目录三级: XDG 先于 HOME/.config, 都缺省落进程用户目录的 .config", () => {
  const withXdg = makeDeps({ ...BASE_ENV, XDG_CONFIG_HOME: "/xdg" });
  assert.equal(
    resolveConfig({}, withXdg.deps).herdrSocketPath,
    join("/xdg", "herdr", "herdr.sock"),
  );

  const withHome = makeDeps({ PATH: "/usr/bin", HOME: "/home/tester" });
  assert.equal(
    resolveConfig({}, withHome.deps).herdrSocketPath,
    join("/home/tester", ".config", "herdr", "herdr.sock"),
  );

  const withoutHome = makeDeps({ PATH: "/usr/bin" });
  assert.equal(
    resolveConfig({}, withoutHome.deps).herdrSocketPath,
    join(homedir(), ".config", "herdr", "herdr.sock"),
  );
});

test("herdr 路径末级: 在 PATH 里找到可执行的 herdr 即采用", () => {
  const target = join("/opt/herdr/bin", "herdr");
  const found = makeDeps(
    { PATH: "/opt/herdr/bin:/usr/bin", HOME: "/home/tester" },
    (path) => path === target,
  );
  assert.equal(resolveConfig({}, found.deps).herdrBinPath, target);
  assert.deepEqual(found.warnings, []);

  const missing = makeDeps({ PATH: "/usr/bin", HOME: "/home/tester" });
  assert.equal(resolveConfig({}, missing.deps).herdrBinPath, undefined);
});

test("固定缺省: 空配置空环境时九项缺省值同规划", () => {
  const { deps, warnings } = makeDeps({ PATH: "/usr/bin" });
  const resolved = resolveConfig({}, deps);
  assert.equal(resolved.herdrBinPath, undefined);
  assert.equal(
    resolved.herdrSocketPath,
    join(homedir(), ".config", "herdr", "herdr.sock"),
  );
  assert.equal(resolved.launchCommand, "dsh");
  assert.equal(resolved.createTimeoutMs, 5_000);
  assert.equal(resolved.closeTimeoutMs, 3_000);
  assert.equal(resolved.socketTimeoutMs, 500);
  assert.equal(resolved.readyTimeoutMs, 120_000);
  assert.equal(resolved.pollIntervalMs, 500);
  assert.equal(resolved.maxLive, 4);
  assert.equal(DEFAULT_LAUNCH_COMMAND, "dsh");
  assert.equal(DEFAULT_CREATE_TIMEOUT_MS, 5_000);
  assert.equal(DEFAULT_CLOSE_TIMEOUT_MS, 3_000);
  assert.equal(DEFAULT_SOCKET_TIMEOUT_MS, 500);
  assert.equal(DEFAULT_READY_TIMEOUT_MS, 120_000);
  assert.equal(DEFAULT_POLL_INTERVAL_MS, 500);
  assert.equal(DEFAULT_MAX_LIVE, 4);
  assert.deepEqual(warnings, []);
});

test("非法值回退缺省并告警一次: 每个非法字段各一条告警", () => {
  const { deps, warnings } = makeDeps({
    ...BASE_ENV,
    HERDR_BIN_PATH: "/env/herdr",
  });
  const config = {
    herdrBinPath: "",
    launchCommand: "   ",
    createTimeoutMs: -1,
    closeTimeoutMs: Number.NaN,
    socketTimeoutMs: "500",
    readyTimeoutMs: -0.5,
    pollIntervalMs: Number.POSITIVE_INFINITY,
    maxLive: 0,
  } as unknown as CSpawnConfig;
  const resolved = resolveConfig(config, deps);

  // herdrBinPath 配置级非法 → 回退环境变量级
  assert.equal(resolved.herdrBinPath, "/env/herdr");
  assert.equal(resolved.launchCommand, DEFAULT_LAUNCH_COMMAND);
  assert.equal(resolved.createTimeoutMs, DEFAULT_CREATE_TIMEOUT_MS);
  assert.equal(resolved.closeTimeoutMs, DEFAULT_CLOSE_TIMEOUT_MS);
  assert.equal(resolved.socketTimeoutMs, DEFAULT_SOCKET_TIMEOUT_MS);
  assert.equal(resolved.readyTimeoutMs, DEFAULT_READY_TIMEOUT_MS);
  assert.equal(resolved.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS);
  assert.equal(resolved.maxLive, DEFAULT_MAX_LIVE);

  for (const field of [
    "herdrBinPath",
    "launchCommand",
    "createTimeoutMs",
    "closeTimeoutMs",
    "socketTimeoutMs",
    "readyTimeoutMs",
    "pollIntervalMs",
    "maxLive",
  ]) {
    const hits = warnings.filter((message) => message.includes(field));
    assert.equal(
      hits.length,
      1,
      `字段 ${field} 应只告警一次（实际 ${String(hits.length)} 次）`,
    );
    assert.match(hits[0] ?? "", /非法/);
    assert.match(hits[0] ?? "", /回退下一级/);
  }
  assert.equal(warnings.length, 8);
});

test("非法值回退缺省并告警一次: 同一字段配置级与环境级都非法也只报一条", () => {
  const { deps, warnings } = makeDeps({
    ...BASE_ENV,
    HERDR_SOCKET_PATH: 123,
    XDG_CONFIG_HOME: "",
  } as unknown as Readonly<Record<string, string | undefined>>);
  const config = { herdrSocketPath: 42 } as unknown as CSpawnConfig;
  const resolved = resolveConfig(config, deps);
  assert.equal(
    resolved.herdrSocketPath,
    join("/home/tester", ".config", "herdr", "herdr.sock"),
  );
  const hits = warnings.filter((message) =>
    message.includes("herdrSocketPath"),
  );
  assert.equal(
    hits.length,
    1,
    `herdrSocketPath 应只告警一次（实际 ${String(hits.length)} 次）`,
  );
});
