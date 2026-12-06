/**
 * 配置归一与超时钳位用例(PLAN 第 2 节第 6 条表、第 7 节第 1、5 项)。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  clampTimeout,
  DEFAULT_APPROVAL,
  DEFAULT_MAX_OUTPUT_CHARS,
  DEFAULT_MAX_TIMEOUT_MS,
  DEFAULT_SPILL_KEEP,
  DEFAULT_TIMEOUT_GRACE_MS,
  DEFAULT_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  resolveConfig,
} from "../src/config.ts";
import { makeWarnLog } from "./helpers.ts";

test("缺省配置与定稿口径一致", () => {
  const config = resolveConfig(undefined, () => {});
  assert.equal(config.approval, DEFAULT_APPROVAL);
  assert.equal(config.approval, "never");
  assert.equal(config.timeoutMs, 60000);
  assert.equal(config.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(config.maxTimeoutMs, DEFAULT_MAX_TIMEOUT_MS);
  assert.equal(config.timeoutGraceMs, DEFAULT_TIMEOUT_GRACE_MS);
  assert.equal(config.maxOutputChars, DEFAULT_MAX_OUTPUT_CHARS);
  assert.equal(config.spillKeep, DEFAULT_SPILL_KEEP);
  assert.equal(config.pythonPath, undefined);
  assert.equal(config.nodePath, undefined);
  assert.equal(config.bashPath, undefined);
});

test("审批配置可改 ask", () => {
  const config = resolveConfig({ approval: "ask" }, () => {});
  assert.equal(config.approval, "ask");
});

test("非法审批值回退 never 并告警一次", () => {
  const warns = makeWarnLog();
  const config = resolveConfig(
    { approval: "always" as unknown as "never" },
    warns.warn,
  );
  assert.equal(config.approval, "never");
  assert.equal(warns.lines.length, 1);
  assert.match(warns.lines[0] ?? "", /approval/);
});

test("缺省超时按上限钳位", () => {
  const config = resolveConfig(
    { timeoutMs: 900000, maxTimeoutMs: 120000 },
    () => {},
  );
  assert.equal(config.timeoutMs, 120000);
});

test("调用方超时按下限与上限钳位", () => {
  assert.equal(clampTimeout(10, DEFAULT_MAX_TIMEOUT_MS), MIN_TIMEOUT_MS);
  assert.equal(clampTimeout(120000, 60000), 60000);
  assert.equal(clampTimeout(5000, 60000), 5000);
});

test("上限低于下限时按超时下限兜底", () => {
  assert.equal(clampTimeout(10, 100), MIN_TIMEOUT_MS);
  const config = resolveConfig({ maxTimeoutMs: 200 }, () => {});
  assert.equal(config.timeoutMs, MIN_TIMEOUT_MS);
});

test("timeoutGraceMs 允许 0(立即 SIGKILL)", () => {
  const config = resolveConfig({ timeoutGraceMs: 0 }, () => {});
  assert.equal(config.timeoutGraceMs, 0);
});

test("解释器路径配置去空白, 空串视为未给", () => {
  const config = resolveConfig(
    { pythonPath: "  /opt/py/bin/python3  ", nodePath: "   " },
    () => {},
  );
  assert.equal(config.pythonPath, "/opt/py/bin/python3");
  assert.equal(config.nodePath, undefined);
});

test("非正整数回退缺省并逐键告警", () => {
  const warns = makeWarnLog();
  const config = resolveConfig(
    {
      maxOutputChars: -1,
      spillKeep: 0,
      timeoutMs: Number.NaN,
    },
    warns.warn,
  );
  assert.equal(config.maxOutputChars, DEFAULT_MAX_OUTPUT_CHARS);
  assert.equal(config.spillKeep, DEFAULT_SPILL_KEEP);
  assert.equal(config.timeoutMs, DEFAULT_TIMEOUT_MS);
  assert.equal(warns.lines.length, 3);
});

test("非对象配置当空配置处理", () => {
  const config = resolveConfig("bad" as unknown as undefined, () => {});
  assert.equal(config.approval, "never");
});
