// TUI/tests/app-model-panel.test.ts — 模型选择面板（/model /provider /effort）
//
// 覆盖：打开（三列初值来自宿主 llm 目录与 agent 当前选择）、思考等级列异步补齐、
// 焦点列筛选（可打印字符 + Backspace）、空格预选、Enter 提交走 `Agent.model.select`
// 并回显状态行与 notice、Esc 两段语义、目录不可用时不打开空面板。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { pickerVisibleModels } from "../src/app/picker-filter.ts";
import type { AppState } from "../src/app/state.ts";

/** 等 slash 派发与异步目录/等级回执落地。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 假 `llm` 服务：两个 provider，deepseek 下两个模型，推理等级 low/high（默认 low）。 */
function fakeLlm(): { read: () => unknown } {
  return {
    read: () => ({
      listProviders: () => [
        { id: "deepseek", name: "DeepSeek" },
        { id: "other", name: "Other" },
      ],
      listModels: (provider: string) =>
        Promise.resolve(
          provider === "deepseek"
            ? [
                { id: "deepseek-flash", name: "Flash" },
                { id: "deepseek-v4-pro", name: "V4 Pro" },
              ]
            : [{ id: "m1", name: "M1" }],
        ),
      resolveModelInfo: () =>
        Promise.resolve({
          reasoning: {
            efforts: [
              { id: "low", name: "Low" },
              { id: "high", name: "High" },
            ],
            defaultEffort: "low",
          },
        }),
    }),
  };
}

function picker(app: { state: AppState }): NonNullable<AppState["picker"]> {
  const value = app.state.picker;
  assert.ok(value !== null, "模型面板应已打开");
  return value;
}

test("/model：三列初值来自宿主目录与当前选择，思考等级列异步补齐", async () => {
  const llm = fakeLlm();
  const { app, agent, press, flush } = createTestApp({ llm: llm.read });
  agent.model.selection = { provider: "deepseek", model: "deepseek-flash" };
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  const state = picker(app);
  assert.equal(state.phase, 1, "焦点缺省在 model 列");
  assert.deepEqual(state.providers, ["deepseek", "other"]);
  assert.deepEqual(state.models, ["deepseek-flash", "deepseek-v4-pro"]);
  assert.equal(state.selectedProvider, "deepseek");
  assert.equal(state.selectedModel, "deepseek-flash");
  assert.deepEqual(
    state.efforts.map((effort) => effort.id),
    ["low", "high"],
  );
  assert.equal(state.effortIndex, 0, "按 provider 默认等级预设");
  app.dispose({ exit: false });
});

test("筛选 + 空格预选 + Enter 提交：走 Agent.model.select 并回显状态行与 notice", async () => {
  const llm = fakeLlm();
  const { app, agent, press, flush } = createTestApp({ llm: llm.read });
  agent.model.selection = { provider: "deepseek", model: "deepseek-flash" };
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  // model 列筛选：只剩 v4-pro（按匹配度排序，焦点自动跟到唯一命中项）
  typeLine(press, "v4");
  assert.equal(picker(app).modelFilter, "v4");
  assert.deepEqual(pickerVisibleModels(picker(app)), ["deepseek-v4-pro"]);
  assert.equal(picker(app).modelIndex, 0);
  press(" ");
  assert.equal(picker(app).selectedModel, "deepseek-v4-pro");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.picker, null, "提交后关面板");
  assert.deepEqual(agent.model.selections, [
    { provider: "deepseek", model: "deepseek-v4-pro", reasoningEffort: "low" },
  ]);
  assert.equal(app.state.systemStatus.model, "deepseek/deepseek-v4-pro:low");
  assert.equal(app.state.systemStatus.modelThinking, "low");
  assert.ok(
    app.state.local.some((line) =>
      line.text.includes("current model -> deepseek/deepseek-v4-pro:low"),
    ),
    "成功回显进提示",
  );
  app.dispose({ exit: false });
});

test("Esc 两段语义：先清本列筛选词，再按一次才关面板", async () => {
  const llm = fakeLlm();
  const { app, press, flush } = createTestApp({ llm: llm.read });
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  typeLine(press, "pro");
  assert.equal(picker(app).modelFilter, "pro");
  press("escape");
  assert.equal(picker(app).modelFilter, "", "第一段只清词");
  assert.notEqual(app.state.picker, null);
  press("escape");
  assert.equal(app.state.picker, null, "第二段关面板");
  app.dispose({ exit: false });
});

test("/provider 与 /effort：焦点列由命令名决定，切列与移项都可用", async () => {
  const llm = fakeLlm();
  const { app, agent, press, flush } = createTestApp({ llm: llm.read });
  agent.model.selection = { provider: "deepseek", model: "deepseek-flash" };
  typeLine(press, "/provider");
  press("enter");
  await flush();
  await settle();
  assert.equal(picker(app).phase, 0);
  press("down");
  assert.equal(picker(app).providerIndex, 1);
  press(" ");
  assert.equal(picker(app).selectedProvider, "other");
  assert.deepEqual(picker(app).models, ["m1"], "模型列跟随选中 provider");
  // ←/→ 切列（clamp 不循环）
  press("right");
  assert.equal(picker(app).phase, 1);
  press("left");
  press("left");
  assert.equal(picker(app).phase, 0, "左到头保持不动");
  press("escape");
  press("escape");

  typeLine(press, "/effort");
  press("enter");
  await flush();
  await settle();
  assert.equal(picker(app).phase, 2);
  press("down");
  assert.equal(picker(app).effortIndex, 1);
  press(" ");
  assert.equal(picker(app).selectedEffort, "high");
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(agent.model.selections, [
    { provider: "deepseek", model: "deepseek-flash", reasoningEffort: "high" },
  ]);
  app.dispose({ exit: false });
});

test("llm 未挂载：/model 只告警，不开空面板", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.picker, null);
  assert.ok(
    app.state.local.some((line) => line.text.includes("没有可用模型")),
    "失败路径给 warn 提示",
  );
  app.dispose({ exit: false });
});

test("已是当前模型 + 等级：只提示 already on，不调 Agent.model.select", async () => {
  const llm = fakeLlm();
  const { app, agent, press, flush } = createTestApp({ llm: llm.read });
  agent.model.selection = {
    provider: "deepseek",
    model: "deepseek-flash",
    reasoningEffort: "low",
  };
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  // 面板初值即当前值；effort 预设与当前等级一致
  assert.equal(picker(app).effortIndex, 0);
  press("enter");
  await flush();
  await settle();
  assert.deepEqual(agent.model.selections, []);
  assert.ok(
    app.state.local.some((line) =>
      line.text.includes("already on current model"),
    ),
  );
  app.dispose({ exit: false });
});
