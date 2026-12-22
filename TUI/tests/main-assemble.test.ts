// TUI/tests/main-assemble.test.ts — 插件入口装配（注入式假 ctx）
//
// 覆盖：假 ctx 上取 agents / cmdlineArgs / cBoundary、拉起会话、注册订阅、ctx.effect 卸载；
// `--resume` 走 agents.resume；缺 agents 时 apply 只告警不抛错。

import { test } from "node:test";
import assert from "node:assert/strict";
import { apply, assemble, inject, resolveModelRoute } from "../src/main.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

// 隔离宿主环境里的 herdr 握手变量：本文件不测 herdr 上报，避免在 herdr 面板内跑测时外发状态
for (const key of ["HERDR_ENV", "HERDR_SOCKET_PATH", "HERDR_PANE_ID"]) {
  delete process.env[key];
}

interface Recorded {
  created: unknown[];
  resumed: unknown[];
  listeners: Map<string, ((...args: unknown[]) => unknown)[]>;
  effects: (() => void)[];
}

function fakeCtx(options: {
  withAgents?: boolean;
  args?: string[];
  effect?: boolean;
}): { ctx: unknown; recorded: Recorded } {
  const agent = createFakeAgent("session-fake");
  const recorded: Recorded = {
    created: [],
    resumed: [],
    listeners: new Map(),
    effects: [],
  };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => options.args ?? [] },
    cBoundary: { register: () => () => {} },
  };
  if (options.withAgents !== false) {
    services["agents"] = {
      create: (input: unknown) => {
        recorded.created.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
      resume: (input: unknown) => {
        recorded.resumed.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
    };
  }
  const ctx = {
    get: (name: string) => services[name],
    on: (name: string, listener: (...args: unknown[]) => unknown) => {
      const list = recorded.listeners.get(name) ?? [];
      list.push(listener);
      recorded.listeners.set(name, list);
      return () => {};
    },
    effect: (execute: () => () => void) => {
      recorded.effects.push(execute());
    },
    logger: () => ({ warn: () => {} }),
  };
  return { ctx, recorded };
}

test("装配：建会话、注册四类宿主事件、登记 ctx.effect 卸载", async () => {
  const { ctx, recorded } = fakeCtx({});
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.created.length, 1);
  assert.ok(recorded.listeners.has("session/event"));
  assert.ok(recorded.listeners.has("agent/assistant-stream"));
  assert.ok(recorded.listeners.has("agent/status"));
  assert.ok(recorded.listeners.has("approval/request"));
  assert.equal(assembly.app.state.activeSessionId, "session-fake");
  assembly.dispose({ exit: false });
});

test("--resume <id> 走 agents.resume，不再新建会话", async () => {
  const { ctx, recorded } = fakeCtx({ args: ["--resume", "old-session"] });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 1);
  assert.deepEqual(recorded.resumed[0], {
    resumeSessionId: "old-session",
    agentOptions: {},
  });
  assert.equal(recorded.created.length, 0);
  assembly.dispose({ exit: false });
});

test("装配后宿主事件流能到达 App（session/event → 状态）", async () => {
  const { ctx, recorded } = fakeCtx({});
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  const listeners = recorded.listeners.get("session/event") ?? [];
  // 两条：App 中继（受「单活跃会话过滤」）+ 自动会话标题的提交记账（不过滤，见 title-provider.ts）
  assert.equal(listeners.length, 2);
  for (const listener of listeners) {
    listener(
      { id: "session-fake" },
      {
        type: "session/title",
        seq: 1,
        time: 1,
        data: { title: "来自宿主" },
      },
    );
  }
  assert.equal(assembly.app.state.sessionTitle, "来自宿主");
  assembly.dispose({ exit: false });
});

test("apply：正常装配后登记卸载钩子，不抛错", async () => {
  const { ctx, recorded } = fakeCtx({});
  await apply(ctx);
  assert.equal(recorded.effects.length, 1);
  // 卸载钩子幂等可调
  recorded.effects[0]?.();
  recorded.effects[0]?.();
});

test("apply：缺 agents.create 时只告警，不抛错", async () => {
  const { ctx } = fakeCtx({ withAgents: false });
  await apply(ctx);
});

test("apply：ctx 不合法时只告警", async () => {
  await apply(null);
});

test("agents 工厂未就绪：有界重试后装配成功", async () => {
  const agent = createFakeAgent("session-retry");
  let calls = 0;
  const ctx = {
    get: (name: string) =>
      name === "agents"
        ? {
            create: () => {
              calls += 1;
              return calls <= 2
                ? Promise.reject(
                    new Error(
                      "no agent factory registered (load an agent-loop plugin)",
                    ),
                  )
                : Promise.resolve({ agent });
            },
          }
        : undefined,
    on: () => () => {},
    effect: () => {},
    logger: () => ({ warn: () => {} }),
  };
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(calls, 3);
  assert.equal(assembly.app.state.activeSessionId, "session-retry");
  assembly.dispose({ exit: false });
});

test("apply：装配失败时直写 stderr（宿主 boot 期不输出 logger 的 warn）", async () => {
  const chunks: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await apply({
      get: () => undefined,
      on: () => () => {},
      effect: () => {},
      logger: () => ({ warn: () => {} }),
    });
  } finally {
    process.stderr.write = original;
  }
  assert.ok(chunks.some((chunk) => chunk.includes("[tui] warn: 装配失败")));
});

test("resolveModelRoute：取宿主 agentDefaultModel 的当前选择（含 effort）", () => {
  const ctx = {
    get: (name: string) =>
      name === "agentDefaultModel"
        ? {
            currentSelection: () => ({
              provider: "tg",
              model: "ds41f",
              reasoningEffort: "low",
            }),
          }
        : undefined,
  };
  assert.deepEqual(resolveModelRoute(ctx), {
    provider: "tg",
    model: "ds41f",
    reasoningEffort: "low",
  });
});

test("resolveModelRoute：缺面 / 缺字段 / 抛错都回空对象并告警一次", () => {
  const warnings: string[] = [];
  const warnOnce = (key: string, message: string): void => {
    warnings.push(`${key}:${message}`);
  };
  assert.deepEqual(resolveModelRoute(undefined, warnOnce), {});
  assert.deepEqual(
    resolveModelRoute(
      { get: () => ({ currentSelection: () => ({ provider: "tg" }) }) },
      warnOnce,
    ),
    {},
  );
  assert.deepEqual(
    resolveModelRoute(
      {
        get: () => ({
          currentSelection: () => {
            throw new Error("boom");
          },
        }),
      },
      warnOnce,
    ),
    {},
  );
  assert.equal(warnings.length, 3);
  assert.ok(warnings[0]?.startsWith("model-route-empty:"));
});

test("装配：模型路由经 agentOptions 传给 agents.create（宿主 pre-step 需要它）", async () => {
  const agent = createFakeAgent("session-route");
  const created: unknown[] = [];
  const ctx = {
    get: (name: string) => {
      if (name === "agents") {
        return {
          create: (input: unknown) => {
            created.push(input);
            return Promise.resolve({ agent, dispose: () => Promise.resolve() });
          },
        };
      }
      if (name === "agentDefaultModel") {
        return { currentSelection: () => ({ provider: "tg", model: "ds41f" }) };
      }
      return undefined;
    },
    on: () => () => {},
    effect: () => {},
    logger: () => ({ warn: () => {} }),
  };
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.deepEqual((created[0] as { agentOptions?: unknown }).agentOptions, {
    provider: "tg",
    model: "ds41f",
  });
  assembly.dispose({ exit: false });
});

test("插件注入面含 sessionTitle 与 llm（自动标题依赖）", () => {
  // 宿主标题 helper 内部按属性访问 `ctx.llm`：未注入时 cordis 直接拒绝，标题生成每轮
  // 静默失败（真机上表现为「provider 已注册但从不产出标题」）。`sessionTitle` 用于注册
  // 唯一 provider，两者都不能漏。
  assert.ok(
    inject.includes("sessionTitle"),
    "inject 必须声明 sessionTitle（注册标题 provider 的前置）",
  );
  assert.ok(
    inject.includes("llm"),
    "inject 必须声明 llm（宿主标题 helper 读 ctx.llm）",
  );
});

test("配置默认接线：顶层 theme / messageGutter / notify 缺省 / 审批超时 60s 与显式配置", async () => {
  const { ctx } = fakeCtx({});
  const renderer = createFakeRenderer();
  const assembly = await assemble({
    ctx,
    renderer,
    config: {
      theme: "light",
      messageGutter: 7,
      notify: { enabled: false },
      approvalTimeoutMs: 12_345,
      frameIntervalMs: 0,
    },
  });
  assert.equal(assembly.app.state.themeId, "light", "顶层 theme 生效");
  assert.equal(assembly.app.state.messageGutter, 7, "messageGutter 灌入状态");
  assert.equal(
    assembly.app.state.notifyEnabled,
    false,
    "notify.enabled=false 生效",
  );
  // 审批超时始终传入：倒计时 = now + 12_345（非缺省 60s）
  const before = Date.now();
  assembly.app.applyEvent({ type: "approval", id: "ap1", prompt: "允许?" });
  const deadline = assembly.app.state.approvalDeadline ?? 0;
  assert.ok(
    deadline - before >= 12_000 && deadline - before <= 13_000,
    `审批倒计时按配置 12.345s（实际 ${deadline - before}）`,
  );
  assembly.dispose({ exit: false });
});

test("审批超时未配置时默认 60s（倒计时与裁定同源）", async () => {
  const { ctx } = fakeCtx({});
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  const before = Date.now();
  assembly.app.applyEvent({ type: "approval", id: "ap1", prompt: "允许?" });
  const deadline = assembly.app.state.approvalDeadline ?? 0;
  assert.ok(
    deadline - before >= 59_000 && deadline - before <= 61_000,
    `缺省 60s（实际 ${deadline - before}）`,
  );
  assembly.dispose({ exit: false });
});

test("配置热更新钩子：theme 就地生效、其余键提示需重启、绝不重建 fiber", async () => {
  const { ctx, recorded } = fakeCtx({});
  const renderer = createFakeRenderer();
  const assembly = await assemble({
    ctx,
    renderer,
    config: { theme: "dark", messageGutter: 6 },
  });
  const listeners = recorded.listeners.get("internal/update") ?? [];
  assert.equal(listeners.length, 1, "注册 internal/update 钩子");
  let nextCalls = 0;
  const result = listeners[0]!({ theme: "light", messageGutter: 8 }, () => {
    nextCalls += 1;
    return "restarted";
  });
  assert.equal(result, undefined, "不调 next 且返回 undefined 即否决重启");
  assert.equal(nextCalls, 0, "否决重启");
  assert.equal(assembly.app.state.themeId, "light", "theme 就地切换");
  assert.ok(renderer.themeIds.includes("light"), "渲染器切到 light");
  assert.ok(
    assembly.app.state.local.some(
      (line) =>
        line.text.includes("messageGutter") && line.text.includes("重启"),
    ),
    "非热应用键提示需重启",
  );
  assembly.dispose({ exit: false });
});
