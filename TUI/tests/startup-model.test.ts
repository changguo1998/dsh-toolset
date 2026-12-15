// TUI/tests/startup-model.test.ts — 启动模型参数的路由规划与句柄预置（纯函数）
//
// 覆盖：`planStartupRoute`（命令行 > 基线、--model 拆三段、拆分失败不覆盖、基线不全不猜）、
// `planStartupSelection`（显式字段优先、缺字段按当前选择补齐、补不齐不预置）、
// `presetAgentModel`（写 Agent.model.select，失败只告警不阻断）。
// 口径来源：旧代 `tmp/old-tui/TUI/tests/main.config.test.ts` 与提交 8efc96b0 / df6b33a6。

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStartupArgs } from "../src/app/runtime/lifecycle.ts";
import {
  planStartupRoute,
  planStartupSelection,
  presetAgentModel,
} from "../src/app/runtime/startup-model.ts";
import type { FakeModelSelection } from "./helpers/appHarness.ts";

test("planStartupRoute：命令行 > 基线；--model 带 provider 段同时改 provider", () => {
  const base = { provider: "tg", model: "ds41f", reasoningEffort: "low" };
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs([])),
    { route: { provider: "tg", model: "ds41f", reasoningEffort: "low" } },
    "无启动参数 → 路由原样、无 override",
  );
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs(["--model", "tg/ds4f"])),
    {
      route: { provider: "tg", model: "ds4f", reasoningEffort: "low" },
      override: { provider: "tg", model: "ds4f" },
    },
    "provider 段覆盖 provider；effort 沿用基线",
  );
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs(["--model", "ds4f:max"])),
    {
      route: { provider: "tg", model: "ds4f", reasoningEffort: "max" },
      override: { model: "ds4f", reasoningEffort: "max" },
    },
    "裸 model 用基线 provider；:effort 覆盖 effort",
  );
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs(["--provider", "ustc"])),
    {
      route: { provider: "ustc", model: "ds41f", reasoningEffort: "low" },
      override: { provider: "ustc" },
    },
    "--provider 单给保留 model / effort",
  );
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs(["--effort", "high"])),
    {
      route: { provider: "tg", model: "ds41f", reasoningEffort: "high" },
      override: { reasoningEffort: "high" },
    },
  );
});

test("planStartupRoute：--model 拆分失败 / 基线不全时不猜", () => {
  const base = { provider: "tg", model: "ds41f" };
  assert.deepEqual(
    planStartupRoute(base, parseStartupArgs(["--model", "p:"])),
    { route: { provider: "tg", model: "ds41f" } },
    "拆分失败 → 不覆盖（交给启动后目录校验告警）",
  );
  assert.deepEqual(
    planStartupRoute({}, parseStartupArgs(["--model", "ds4f"])),
    { route: {}, override: { model: "ds4f" } },
    "基线缺 provider：路由保持，override 仍交给句柄按记录选择补齐",
  );
});

test("planStartupSelection：显式字段优先，缺的按宿主当前选择补齐", () => {
  const current: FakeModelSelection = {
    provider: "tg",
    model: "ds41f",
    reasoningEffort: "low",
  };
  assert.equal(
    planStartupSelection(current, undefined),
    undefined,
    "无 override → 不预置（不写默认路由）",
  );
  assert.deepEqual(
    planStartupSelection(current, { provider: "other" }),
    { provider: "other", model: "ds41f", reasoningEffort: "low" },
    "--provider 单给保留记录选择的 model / effort",
  );
  assert.deepEqual(
    planStartupSelection(current, { model: "ds4f" }),
    { provider: "tg", model: "ds4f", reasoningEffort: "low" },
    "裸 model 保留记录选择的 provider / effort",
  );
  assert.equal(
    planStartupSelection(undefined, { reasoningEffort: "high" }),
    undefined,
    "provider / model 补不齐 → 不预置",
  );
});

test("presetAgentModel：写 Agent.model.select；缺面 / 抛错只告警不阻断", () => {
  const selections: FakeModelSelection[] = [];
  const agent = {
    model: {
      select: (selection: FakeModelSelection): void => {
        selections.push(selection);
      },
    },
  };
  const warnings: string[] = [];
  const warnOnce = (key: string, message: string): void => {
    warnings.push(`${key}:${message}`);
  };
  const selection = { provider: "tg", model: "ds4f", reasoningEffort: "high" };
  assert.equal(presetAgentModel(agent, selection, warnOnce), true);
  assert.deepEqual(selections, [selection]);
  assert.equal(warnings.length, 0);
  assert.equal(presetAgentModel(agent, undefined, warnOnce), false, "无预置");
  assert.equal(selections.length, 1);
  assert.equal(
    presetAgentModel({}, selection, warnOnce),
    false,
    "宿主缺 agent.model.select",
  );
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.startsWith("startup-model-preset:"));
  assert.ok(warnings[0]?.includes("启动模型预置跳过"));
});
