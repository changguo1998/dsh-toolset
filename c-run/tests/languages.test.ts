/**
 * 语言归一与解释器探测用例(PLAN 第 2 节第 2 条七级规则)。
 */

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import { interpreterArgs, normalizeLanguage } from "../src/languages.ts";
import {
  InterpreterCache,
  isExecutableFile,
  renderProbeSteps,
  resolveInterpreter,
  searchExecutable,
} from "../src/probe.ts";
import {
  HAS_BASH,
  HAS_NODE,
  HAS_PYTHON,
  makeTempDir,
  removeTempDir,
} from "./helpers.ts";

const config = resolveConfig(undefined, () => {});

test("语言别名归一", () => {
  assert.equal(normalizeLanguage("bash"), "bash");
  assert.equal(normalizeLanguage("SH"), "bash");
  assert.equal(normalizeLanguage("shell"), "bash");
  assert.equal(normalizeLanguage("py"), "python");
  assert.equal(normalizeLanguage("Python3"), "python");
  assert.equal(normalizeLanguage("js"), "node");
  assert.equal(normalizeLanguage("nodejs"), "node");
  assert.equal(normalizeLanguage("ruby"), undefined);
  assert.equal(normalizeLanguage(42), undefined);
});

test("解释器参数按语言给(脚本经 stdin)", () => {
  assert.deepEqual([...interpreterArgs("bash")], ["-s"]);
  assert.deepEqual([...interpreterArgs("python")], ["-u", "-"]);
  assert.deepEqual([...interpreterArgs("node")], ["-"]);
});

test("可执行判定与 PATH 搜索", { skip: !HAS_BASH }, () => {
  assert.equal(isExecutableFile("/bin/sh"), true);
  assert.equal(isExecutableFile("/nonexistent/x"), false);
  const found = searchExecutable("bash", process.env["PATH"] ?? "");
  assert.ok(found !== undefined);
});

test("配置覆盖命中即停", { skip: !HAS_BASH }, () => {
  const outcome = resolveInterpreter({
    language: "bash",
    cwd: process.cwd(),
    config: resolveConfig({ bashPath: "/bin/bash" }, () => {}),
    env: {},
  });
  assert.equal(outcome.path, "/bin/bash");
  assert.equal(outcome.steps[0]?.level, "config");
  assert.match(renderProbeSteps(outcome.steps), /config:\/bin\/bash\(命中\)/);
});

test("配置给了却不可执行即判缺失, 不回落", () => {
  const outcome = resolveInterpreter({
    language: "python",
    cwd: process.cwd(),
    config: resolveConfig({ pythonPath: "/nonexistent/python" }, () => {}),
    env: { PATH: "/usr/bin" },
  });
  assert.equal(outcome.path, undefined);
  assert.equal(outcome.reason, "config-not-executable");
});

test("环境变量覆盖命中; 给了却不可执行即判缺失", () => {
  const hit = resolveInterpreter({
    language: "bash",
    cwd: process.cwd(),
    config,
    env: { C_RUN_BASH: "/bin/bash" },
  });
  // bash 显式入口不读环境变量覆盖: 仍走 PATH
  assert.notEqual(hit.steps[0]?.level, "env");

  const miss = resolveInterpreter({
    language: "node",
    cwd: process.cwd(),
    config,
    env: { C_RUN_NODE: "/nonexistent/node", PATH: "/usr/bin" },
  });
  assert.equal(miss.path, undefined);
  assert.equal(miss.reason, "env-not-executable");
});

test("工作目录 .venv 优先于 PATH(仅 python)", { skip: !HAS_PYTHON }, () => {
  const cwd = makeTempDir();
  try {
    const bin = join(cwd, ".venv", "bin");
    mkdirSync(bin, { recursive: true });
    // 用 bash 伪装成 .venv/bin/python: 只验路径选择, 不验可执行语义
    writeFileSync(join(bin, "python"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const outcome = resolveInterpreter({
      language: "python",
      cwd,
      config,
      env: { PATH: process.env["PATH"] ?? "" },
    });
    assert.equal(outcome.path, join(bin, "python"));
    assert.ok(outcome.steps.some((step) => step.level === "venv" && step.hit));
  } finally {
    removeTempDir(cwd);
  }
});

test("PATH 级取 python3 优先", { skip: !HAS_PYTHON }, () => {
  const outcome = resolveInterpreter({
    language: "python",
    cwd: process.cwd(),
    config,
    env: { PATH: process.env["PATH"] ?? "" },
  });
  assert.ok(outcome.path !== undefined);
  assert.match(outcome.path, /python3?$/);
});

test("环境变量覆盖 node 命中", { skip: !HAS_NODE }, () => {
  const outcome = resolveInterpreter({
    language: "node",
    cwd: process.cwd(),
    config,
    env: { C_RUN_NODE: process.execPath, PATH: "" },
  });
  assert.equal(outcome.path, process.execPath);
  assert.equal(outcome.reason, undefined);
});

test("解释器缓存按最近最少用淘汰", () => {
  const cache = new InterpreterCache(2);
  cache.set("bash", "/a", "/bin/bash");
  cache.set("node", "/b", "/usr/bin/node");
  assert.equal(cache.get("bash", "/a"), "/bin/bash");
  cache.set("python", "/c", "/usr/bin/python3");
  assert.equal(cache.size(), 2);
  assert.equal(cache.get("node", "/b"), undefined);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test("探测痕迹渲染成一行", () => {
  const line = renderProbeSteps([
    { level: "config", target: "未给", hit: false },
    { level: "path", target: "/usr/bin/bash", hit: true },
  ]);
  assert.equal(line, "config:未给(未命中) → path:/usr/bin/bash(命中)");
});
