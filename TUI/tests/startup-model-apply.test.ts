// TUI/tests/startup-model-apply.test.ts — 启动模型参数接线（assemble 集成 + App 落地校验）
//
// 覆盖：`--model` 合并初始路由 → 句柄就绪同步预置 → 启动后目录校验与状态行/notice 回显；
// `--resume` + `--provider` 按恢复会话记录补齐并压过记录选择；`--effort` 未命中回退最低等级；
// `--model` 拆分失败 / 目录组合不存在只告警并保留命令行路由；启动参数不足以构成路由时告警；
// `App.applyStartupModel` 的各条失败与成功口径（旧代 applyStartupModel 同口径）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { assemble } from "../src/main.ts";
import type { StartupModelApplyArgs } from "../src/app/runtime/startup-model.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import {
  createFakeAgent,
  createTestApp,
  type FakeAgent,
  type FakeModelSelection,
} from "./helpers/appHarness.ts";

// 隔离宿主环境里的 herdr 握手变量：本文件不测 herdr 上报，避免在 herdr 面板内跑测时外发状态
for (const key of ["HERDR_ENV", "HERDR_SOCKET_PATH", "HERDR_PANE_ID"]) {
  delete process.env[key];
}

/** 等异步目录 / 推理元数据 / 状态回显落地。 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

/** 假模型目录：tg / ustc 各带 ds41f、ds4f，推理等级 low / high / max（默认 low）。 */
function fakeLlm(): { read: () => unknown } {
  return {
    read: () => ({
      listProviders: () => [
        { id: "tg", name: "TG" },
        { id: "ustc", name: "USTC" },
      ],
      listModels: (provider: string) =>
        Promise.resolve(
          provider === "tg" || provider === "ustc"
            ? [
                { id: "ds41f", name: "DS41F" },
                { id: "ds4f", name: "DS4F" },
              ]
            : [],
        ),
      resolveModelInfo: () =>
        Promise.resolve({
          reasoning: {
            efforts: [
              { id: "low", name: "Low" },
              { id: "high", name: "High" },
              { id: "max", name: "Max" },
            ],
            defaultEffort: "low",
          },
        }),
    }),
  };
}

interface Recorded {
  created: Record<string, unknown>[];
  resumed: Record<string, unknown>[];
  warns: string[];
}

interface FakeCtxOptions {
  args?: string[];
  agentModel?: FakeModelSelection | undefined;
  defaultModel?: FakeModelSelection | undefined;
  withLlm?: boolean;
}

function fakeCtx(options: FakeCtxOptions = {}): {
  ctx: unknown;
  recorded: Recorded;
  agent: FakeAgent;
} {
  const agent = createFakeAgent("session-fake");
  if (options.agentModel !== undefined)
    agent.model.selection = options.agentModel;
  const recorded: Recorded = { created: [], resumed: [], warns: [] };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => options.args ?? [] },
    agents: {
      create: (input: Record<string, unknown>) => {
        recorded.created.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
      resume: (input: Record<string, unknown>) => {
        recorded.resumed.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
    },
  };
  if (options.defaultModel !== undefined) {
    services["agentDefaultModel"] = {
      currentSelection: () => options.defaultModel,
    };
  }
  if (options.withLlm !== false) {
    services["llm"] = fakeLlm().read();
  }
  const ctx = {
    get: (name: string) => services[name],
    on: () => () => {},
    effect: () => {},
    logger: () => ({
      warn: (line: string) => {
        recorded.warns.push(line);
      },
    }),
  };
  return { ctx, recorded, agent };
}

const DEFAULT_MODEL: FakeModelSelection = {
  provider: "tg",
  model: "ds41f",
  reasoningEffort: "low",
};

test("assemble：--model 合并初始路由、同步预置并按目录校验回显", async () => {
  const { ctx, recorded, agent } = fakeCtx({
    args: ["--model", "tg/ds4f"],
    defaultModel: DEFAULT_MODEL,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  try {
    // 初始路由：命令行 > 宿主默认（基线 effort 沿用）
    assert.deepEqual(recorded.created[0]?.agentOptions, {
      provider: "tg",
      model: "ds4f",
      reasoningEffort: "low",
    });
    // 句柄就绪同步预置（新建会话无记录选择：只预置显式字段 provider / model）
    assert.deepEqual(agent.model.selections[0], {
      provider: "tg",
      model: "ds4f",
    });
    await settle();
    // 启动后校验落地：最终选择仍是 tg/ds4f（effort 未显式给出 → 无后缀；状态行取默认等级）
    assert.deepEqual(agent.model.selections.at(-1), {
      provider: "tg",
      model: "ds4f",
    });
    assert.equal(assembly.app.state.systemStatus.model, "tg/ds4f");
    assert.equal(assembly.app.state.systemStatus.modelThinking, "low");
    assert.ok(
      assembly.app.state.local.some((line) =>
        line.text.includes("current model -> tg/ds4f"),
      ),
      "启动模型回显进提示",
    );
    assert.ok(
      !recorded.warns.some((line) => line.includes("model-route-empty")),
      "合并路由完整时不报空路由",
    );
  } finally {
    assembly.dispose({ exit: false });
  }
});

test("assemble：--resume + --provider 按恢复会话记录补齐并压过记录选择", async () => {
  const { ctx, recorded, agent } = fakeCtx({
    args: ["--resume", "old-session", "--provider", "ustc"],
    agentModel: DEFAULT_MODEL,
    defaultModel: DEFAULT_MODEL,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  try {
    assert.equal(recorded.created.length, 0);
    assert.deepEqual(recorded.resumed[0], {
      resumeSessionId: "old-session",
      agentOptions: {
        provider: "ustc",
        model: "ds41f",
        reasoningEffort: "low",
      },
    });
    assert.deepEqual(agent.model.selections[0], {
      provider: "ustc",
      model: "ds41f",
      reasoningEffort: "low",
    });
    await settle();
    assert.deepEqual(agent.model.selections.at(-1), {
      provider: "ustc",
      model: "ds41f",
      reasoningEffort: "low",
    });
    assert.equal(assembly.app.state.systemStatus.model, "ustc/ds41f:low");
    assert.equal(assembly.app.state.systemStatus.modelThinking, "low");
    assert.ok(
      assembly.app.state.local.some((line) =>
        line.text.includes("current model -> ustc/ds41f:low"),
      ),
    );
  } finally {
    assembly.dispose({ exit: false });
  }
});

test("assemble：--effort 未命中回退该模型最低等级并告警", async () => {
  const { ctx, recorded, agent } = fakeCtx({
    args: ["--effort", "ultra"],
    defaultModel: DEFAULT_MODEL,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  try {
    assert.deepEqual(recorded.created[0]?.agentOptions, {
      provider: "tg",
      model: "ds41f",
      reasoningEffort: "ultra",
    });
    assert.deepEqual(
      agent.model.selections,
      [],
      "基线有完整 route 且只给 --effort：新建会话无当前选择可补齐，不放预置",
    );
    await settle();
    assert.deepEqual(agent.model.selections, [
      { provider: "tg", model: "ds41f", reasoningEffort: "low" },
    ]);
    assert.equal(assembly.app.state.systemStatus.model, "tg/ds41f:low");
    assert.ok(
      assembly.app.state.local.some((line) =>
        line.text.includes(
          'startup effort "ultra" not available for tg/ds41f; using low',
        ),
      ),
    );
  } finally {
    assembly.dispose({ exit: false });
  }
});

test("assemble：--model 拆分失败 / 目录组合不存在只告警并保留命令行路由", async () => {
  // 拆分失败：不覆盖基线路由、不预置；启动后告警 invalid --model
  const invalid = fakeCtx({
    args: ["--model", "p:"],
    defaultModel: DEFAULT_MODEL,
  });
  const invalidAssembly = await assemble({
    ctx: invalid.ctx,
    renderer: createFakeRenderer(),
  });
  try {
    assert.deepEqual(invalid.recorded.created[0]?.agentOptions, {
      provider: "tg",
      model: "ds41f",
      reasoningEffort: "low",
    });
    assert.deepEqual(invalid.agent.model.selections, []);
    await settle();
    assert.ok(
      invalidAssembly.app.state.local.some((line) =>
        line.text.includes('startup model: invalid --model "p:"'),
      ),
    );
    assert.deepEqual(invalid.agent.model.selections, []);
  } finally {
    invalidAssembly.dispose({ exit: false });
  }

  // 目录组合不存在：命令行路由进 agentOptions 且被同步预置；启动后告警并保留，不再写第二遍
  const missing = fakeCtx({
    args: ["--model", "tg/nope"],
    defaultModel: DEFAULT_MODEL,
  });
  const missingAssembly = await assemble({
    ctx: missing.ctx,
    renderer: createFakeRenderer(),
  });
  try {
    assert.deepEqual(missing.recorded.created[0]?.agentOptions, {
      provider: "tg",
      model: "nope",
      reasoningEffort: "low",
    });
    assert.deepEqual(missing.agent.model.selections, [
      { provider: "tg", model: "nope" },
    ]);
    await settle();
    assert.equal(missing.agent.model.selections.length, 1);
    assert.ok(
      missingAssembly.app.state.local.some((line) =>
        line.text.includes(
          'startup model: model "nope" not found for provider "tg"; keeping tg/nope from the command line',
        ),
      ),
    );
    assert.ok(
      !missing.recorded.warns.some((line) =>
        line.includes("model-route-empty"),
      ),
    );
  } finally {
    missingAssembly.dispose({ exit: false });
  }
});

test("assemble：启动参数不足以构成完整路由时告警并按无路由处理", async () => {
  const { ctx, recorded, agent } = fakeCtx({
    args: ["--provider", "ustc"],
    defaultModel: undefined,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  try {
    assert.deepEqual(recorded.created[0]?.agentOptions, {});
    assert.ok(
      recorded.warns.some((line) =>
        line.includes("启动参数未构成完整模型路由"),
      ),
      "合并后仍缺 provider / model → 告警",
    );
    await settle();
    assert.deepEqual(agent.model.selections, []);
    assert.ok(
      assembly.app.state.local.some((line) =>
        line.text.includes("startup model: no current model route"),
      ),
    );
  } finally {
    assembly.dispose({ exit: false });
  }
});

test("App.applyStartupModel：目录校验成功写宿主并回显状态行与 notice", async () => {
  const { app, agent } = createTestApp({
    llm: fakeLlm().read,
    agentModel: DEFAULT_MODEL,
  });
  try {
    await app.applyStartupModel({ model: "tg/ds4f:max" });
    assert.deepEqual(agent.model.selections.at(-1), {
      provider: "tg",
      model: "ds4f",
      reasoningEffort: "max",
    });
    assert.equal(app.state.systemStatus.model, "tg/ds4f:max");
    assert.equal(app.state.systemStatus.modelThinking, "max");
    assert.ok(
      app.state.local.some((line) =>
        line.text.includes("current model -> tg/ds4f:max"),
      ),
    );
  } finally {
    app.dispose({ exit: false });
  }
});

test("App.applyStartupModel：--provider 保留记录选择的 model / effort", async () => {
  const { app, agent } = createTestApp({
    llm: fakeLlm().read,
    agentModel: DEFAULT_MODEL,
  });
  try {
    await app.applyStartupModel({ provider: "ustc" });
    assert.deepEqual(agent.model.selections, [
      { provider: "ustc", model: "ds41f", reasoningEffort: "low" },
    ]);
    assert.equal(app.state.systemStatus.model, "ustc/ds41f:low");
  } finally {
    app.dispose({ exit: false });
  }
});

test("App.applyStartupModel：effort 未命中回退最低等级", async () => {
  const { app, agent } = createTestApp({
    llm: fakeLlm().read,
    agentModel: DEFAULT_MODEL,
  });
  try {
    await app.applyStartupModel({ effort: "nope" });
    assert.deepEqual(agent.model.selections, [
      { provider: "tg", model: "ds41f", reasoningEffort: "low" },
    ]);
    assert.equal(app.state.systemStatus.model, "tg/ds41f:low");
    assert.ok(
      app.state.local.some((line) =>
        line.text.includes(
          'startup effort "nope" not available for tg/ds41f; using low',
        ),
      ),
    );
  } finally {
    app.dispose({ exit: false });
  }
});

test("App.applyStartupModel：非法 --model / 目录缺失 / 无当前路由只告警不改宿主", async () => {
  const cases: {
    args: StartupModelApplyArgs;
    expect: string;
    agentModel?: FakeModelSelection | undefined;
    withLlm?: boolean;
  }[] = [
    {
      args: { model: "p:" },
      expect: 'startup model: invalid --model "p:"',
      agentModel: DEFAULT_MODEL,
    },
    {
      args: { model: "bad/nope" },
      expect:
        'startup model: provider "bad" not found; keeping bad/nope from the command line',
      agentModel: DEFAULT_MODEL,
    },
    {
      args: { model: "tg/ds41f" },
      expect: "startup model: no current model route",
      agentModel: undefined,
      withLlm: false,
    },
  ];
  for (const item of cases) {
    const { app, agent } = createTestApp({
      ...(item.withLlm === false ? {} : { llm: fakeLlm().read }),
      ...(item.agentModel === undefined ? {} : { agentModel: item.agentModel }),
    });
    try {
      await app.applyStartupModel(item.args);
      assert.deepEqual(agent.model.selections, [], item.expect);
      assert.ok(
        app.state.local.some((line) => line.text.includes(item.expect)),
        `提示应含：${item.expect}`,
      );
    } finally {
      app.dispose({ exit: false });
    }
  }
});
