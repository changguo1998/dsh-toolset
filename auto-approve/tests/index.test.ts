/**
 * 宿主装配用例（`auto-approve/src/index.ts`）。
 *
 * 判据（b4/c2/d2）：
 * - 路由：`lastRoute` 取会话 id（显式或 agents 第一个会话）、观测路由优先、`requestHeader()`
 *   次之、旧式 `events` 逆序回退；字段不全 / 会话取不到 / agents 缺席 → undefined；
 *   不为路由调用 `readEvents()`；`sessions.get` 缺席或抛错回落 agents。
 * - `activeSessionId`：只认带会话 id 的 agent；无 list / 非数组 / 抛错 → undefined。
 * - 状态：`statusOf` 快照（二期：`forms` 取形态表总数、`learnEnabled` 随配置 / 运行态 /
 *   学习开关联动；默认 rules 下启用），模式 / LLM / 名单 / 指纹计数与 `audit` 原样；
 *   5 / 6 参可省略保持兼容，传入 forms / learner 时按新语义计数。
 * - 挂载：`apply` 在缺 `provide` / 缺 `logger` / `on` 返回非函数时仍能挂载与卸载；三个监听器
 *   各注册一次；`provide` 后 `ctx.get("autoApprove")` 取到同一份 service；`cCommand` 登记与撤销；
 *   诊断逐条 warn、`provide` 抛错只 warn；日志出口抛错回落 stderr；卸载时单个 disposer 抛错不
 *   影响其余并记录「撤销监听器失败」。
 * - `createBundle`：服务面 `status()` / `recent()` / `fingerprints()` / `forms()` / `setMode`；
 *   二期学习层句柄 `learn` 与形态表接线；`cPath` / `cMemory` / `cCommand` 假件接线；启动后
 *   `approval/request` 监听器绑定。
 *
 * 边界：不验证端到端裁定矩阵（b4/c4 负责），只在 bundle 用例里做一次只读裁定探针。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  activeSessionId,
  apply,
  createBundle,
  createLearner,
  createWarner,
  FormStore,
  lastRoute,
  statusOf,
  type Config,
} from "../src/index.ts";
import { CallTable } from "../src/calls.ts";
import { COMMAND_NAME, type CommandSpecLike } from "../src/command.ts";
import { resolveConfig } from "../src/config.ts";
import { FingerprintStore } from "../src/fingerprint.ts";
import { SessionObserver } from "../src/sessions.ts";
import type { AuditHealth, AutoApproveService } from "../src/types.ts";
import {
  createFakeCCommand,
  createFakeCMemory,
  createFakeCPath,
  createFakeHost,
  createTestRuntime,
  flush,
  tempDir,
} from "./fakes.ts";

/** 临时接管 stderr，收集写入文本（同步场景用）。 */
function captureStderr(run: () => void): string {
  const written: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    run();
  } finally {
    process.stderr.write = original;
  }
  return written.join("");
}

/** 一条 `request/header` 会话事件。 */
function headerEvent(
  provider: string,
  model: string,
): {
  type: string;
  data: unknown;
} {
  return {
    type: "request/header",
    data: { header: { config: { provider, model } } },
  };
}

// ---------------------------------------------------------------------------
// lastRoute
// ---------------------------------------------------------------------------

test("lastRoute：无会话 id 时取 agents 里的第一个会话，从 requestHeader() 取路由", () => {
  const host = createFakeHost({
    agents: {
      list: () => [
        { id: "a0" },
        {
          id: "a1",
          session: {
            id: "s1",
            requestHeader: () => ({
              config: { provider: "deepseek", model: "deepseek-chat" },
            }),
          },
        },
      ],
    },
  });
  assert.deepEqual(lastRoute(host, new SessionObserver()), {
    provider: "deepseek",
    model: "deepseek-chat",
  });
});

test("lastRoute：观测路由优先于会话 requestHeader；sessions.get 命中时走 requestHeader", () => {
  const host = createFakeHost({
    sessions: {
      get: (id: string) =>
        id === "s1"
          ? {
              requestHeader: () => ({
                config: { provider: "header", model: "header-model" },
              }),
            }
          : undefined,
    },
  });
  const sessions = new SessionObserver();
  assert.deepEqual(lastRoute(host, sessions, "s1"), {
    provider: "header",
    model: "header-model",
  });
  sessions.observe("s1", {
    type: "request/header",
    data: { header: { config: { provider: "seen", model: "seen-model" } } },
  });
  assert.deepEqual(lastRoute(host, sessions, "s1"), {
    provider: "seen",
    model: "seen-model",
  });
});

test("lastRoute：旧式 events 回退（逆序取最近完整 request/header），requestHeader 抛错时回退", () => {
  const host = createFakeHost({
    sessions: {
      get: () => ({
        events: [
          headerEvent("old", "old-model"),
          { type: "tool/call", data: {} },
          headerEvent("new", "new-model"),
        ],
      }),
    },
  });
  assert.deepEqual(lastRoute(host, new SessionObserver(), "s1"), {
    provider: "new",
    model: "new-model",
  });

  // 最近一条字段不全 → 继续向前找
  const partial = createFakeHost({
    sessions: {
      get: () => ({
        events: [
          headerEvent("ok", "ok-model"),
          {
            type: "request/header",
            data: { header: { config: { provider: "only-provider" } } },
          },
          { type: "request/header", data: { header: { config: {} } } },
          { type: "request/header", data: {} },
        ],
      }),
    },
  });
  assert.deepEqual(lastRoute(partial, new SessionObserver(), "s1"), {
    provider: "ok",
    model: "ok-model",
  });

  // requestHeader 抛错 → 回退 events
  const throwing = createFakeHost({
    sessions: {
      get: () => ({
        requestHeader: () => {
          throw new Error("header 不可读");
        },
        events: [headerEvent("fallback", "m")],
      }),
    },
  });
  assert.deepEqual(lastRoute(throwing, new SessionObserver(), "s1"), {
    provider: "fallback",
    model: "m",
  });
});

test("lastRoute：请求头字段不全 / 空字段 / 会话取不到 / agents 缺席 → undefined", () => {
  const incomplete = createFakeHost({
    agents: { list: () => [] },
    sessions: {
      get: () => ({
        requestHeader: () => ({ config: { provider: "p" } }),
        events: [
          { type: "request/header", data: { header: { config: {} } } },
          { type: "request/header", data: {} },
        ],
      }),
    },
  });
  assert.equal(lastRoute(incomplete, new SessionObserver(), "s1"), undefined);

  // requestHeader 两字段非空才返回
  const emptyField = createFakeHost({
    sessions: {
      get: () => ({
        requestHeader: () => ({ config: { provider: "", model: "m" } }),
      }),
    },
  });
  assert.equal(lastRoute(emptyField, new SessionObserver(), "s1"), undefined);

  // 会话取不到
  const missing = createFakeHost({
    agents: { list: () => [] },
    sessions: { get: () => undefined },
  });
  assert.equal(lastRoute(missing, new SessionObserver(), "s9"), undefined);

  // 无会话 id 且 agents 缺席
  assert.equal(lastRoute(createFakeHost(), new SessionObserver()), undefined);

  // agents.list 抛错
  const hostile = createFakeHost({
    agents: {
      list: () => {
        throw new Error("agents 不可用");
      },
    },
  });
  assert.equal(lastRoute(hostile, new SessionObserver()), undefined);
});

test("lastRoute：sessions.get 缺席或抛错时回落 agents 的会话对象；形状不符的 agent.session 忽略", () => {
  const host = createFakeHost({
    agents: {
      list: () => [
        {
          id: "a0",
          session: { id: "s1", events: [headerEvent("from-events", "m")] },
        },
      ],
    },
  });
  assert.deepEqual(lastRoute(host, new SessionObserver(), "s1"), {
    provider: "from-events",
    model: "m",
  });

  const throwingGet = createFakeHost({
    sessions: {
      get: () => {
        throw new Error("get 失败");
      },
    },
    agents: {
      list: () => [
        {
          id: "a0",
          session: {
            id: "s1",
            requestHeader: () => ({
              config: { provider: "from-agent", model: "m2" },
            }),
          },
        },
      ],
    },
  });
  assert.deepEqual(lastRoute(throwingGet, new SessionObserver(), "s1"), {
    provider: "from-agent",
    model: "m2",
  });

  // agents 里的会话对象形状不符（无任何读面）→ undefined
  const badShape = createFakeHost({
    agents: { list: () => [{ id: "a0", session: { id: "s1" } }] },
  });
  assert.equal(lastRoute(badShape, new SessionObserver(), "s1"), undefined);
});

test("lastRoute：不为路由调用 readEvents()（保持同步）", () => {
  let calls = 0;
  const host = createFakeHost({
    sessions: {
      get: () => ({
        readEvents: async () => {
          calls += 1;
          return [headerEvent("async", "m")];
        },
      }),
    },
  });
  assert.equal(lastRoute(host, new SessionObserver(), "s1"), undefined);
  assert.equal(calls, 0);
});

// ---------------------------------------------------------------------------
// activeSessionId
// ---------------------------------------------------------------------------

test("activeSessionId：只认带会话 id 的 agent；无 list / 非数组 / 抛错 → undefined", () => {
  const withSession = createFakeHost({
    agents: {
      list: () => [
        { id: "a0", session: {} },
        { id: "a1", session: { id: "s1" } },
        { id: "a2", session: { id: "s2" } },
      ],
    },
  });
  assert.equal(activeSessionId(withSession), "s1");
  assert.equal(activeSessionId(createFakeHost()), undefined);
  assert.equal(
    activeSessionId(createFakeHost({ agents: { list: () => "不是数组" } })),
    undefined,
  );
  assert.equal(
    activeSessionId(
      createFakeHost({
        agents: {
          list: () => {
            throw new Error("list 失败");
          },
        },
      }),
    ),
    undefined,
  );
  assert.equal(
    activeSessionId(createFakeHost({ agents: { list: () => [] } })),
    undefined,
  );
  assert.equal(activeSessionId(createFakeHost({ agents: {} })), undefined);
});

// ---------------------------------------------------------------------------
// statusOf
// ---------------------------------------------------------------------------

test("statusOf：默认 rules 下 learnEnabled 为 true；off 时 enabled / llmEnabled / learnEnabled 为 false", () => {
  const config = resolveConfig({ learnFromManual: true });
  const { runtime, audit } = createTestRuntime({ config });
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const health: AuditHealth = audit.health();
  const initial = statusOf(config, runtime, health, fingerprints);
  assert.equal(initial.enabled, true);
  assert.equal(initial.mode, "rules");
  assert.equal(initial.llmEnabled, false);
  assert.equal(initial.learnEnabled, true, "默认配置 + rules 下学习层启用");
  assert.equal(initial.forms, 0);
  assert.equal(initial.audit, health, "audit 原样透传");

  runtime.mode = "off";
  const off = statusOf(config, runtime, audit.health(), fingerprints);
  assert.equal(off.enabled, false);
  assert.equal(off.mode, "off");
  assert.equal(off.llmEnabled, false);
  assert.equal(off.learnEnabled, false, "运行态 off 时学习不启用");
  assert.equal(off.forms, 0);
  runtime.dispose();
});

test("statusOf：配置 enabled: false 时 enabled 为 false（不误报已启用）", () => {
  const config = resolveConfig({ enabled: false });
  const { runtime, audit } = createTestRuntime({ config });
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const status = statusOf(config, runtime, audit.health(), fingerprints);
  assert.equal(status.enabled, false);
  assert.equal(status.mode, "rules");
  assert.equal(status.llmEnabled, false);
  assert.equal(status.learnEnabled, false, "配置总开关关闭时学习不启用");
  runtime.dispose();
});

test("statusOf：rules+llm 时 llmEnabled 为 true；名单 / 指纹计数进快照", () => {
  const config = resolveConfig({
    mode: "rules+llm",
    readonlyTools: ["read", "grep", "glob"],
    allow: {
      commands: { bash: ["^git status\\b", "^git diff\\b"] },
      paths: { read: ["^/var/log/"] },
    },
    deny: { tools: ["mcp__*"], escalation: { to: ["danger-full-access"] } },
    escalation: { allow: [] },
  });
  const { runtime, audit } = createTestRuntime({ config });
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  fingerprints.approve("s1", "hash-a", "read");
  fingerprints.approve("s2", "hash-b", "bash");
  const health: AuditHealth = audit.health();
  const status = statusOf(config, runtime, health, fingerprints);
  assert.equal(status.enabled, true);
  assert.equal(status.mode, "rules+llm");
  assert.equal(status.configuredMode, "rules+llm");
  assert.equal(status.llmEnabled, true);
  assert.equal(status.llmRoute, "session");
  assert.equal(status.readonlyTools, 3);
  assert.equal(status.allowRules, 3);
  assert.equal(status.denyRules, 2);
  assert.equal(status.upgradeRules, 0);
  assert.equal(status.fingerprints, 2);
  assert.equal(status.forms, 0);
  assert.equal(status.learnEnabled, true);
  assert.equal(status.audit, health);

  // review.provider + review.model 同时给出时路由标签为覆盖值
  const overridden = resolveConfig({
    mode: "rules+llm",
    review: { provider: "deepseek", model: "deepseek-chat" },
  });
  assert.equal(
    statusOf(overridden, runtime, health, fingerprints).llmRoute,
    "deepseek/deepseek-chat",
  );

  // review.enabled: false 时 llmEnabled 为 false
  const reviewOff = resolveConfig({
    mode: "rules+llm",
    review: { enabled: false },
  });
  assert.equal(
    statusOf(reviewOff, runtime, health, fingerprints).llmEnabled,
    false,
  );

  // 运行态切回 rules：llmEnabled 随运行态模式回落
  runtime.mode = "rules";
  assert.equal(
    statusOf(config, runtime, health, fingerprints).llmEnabled,
    false,
  );
  runtime.dispose();
});

test("statusOf：传入 forms / learner 时按形态表计数与学习开关联动（5 / 6 参兼容）", () => {
  const config = resolveConfig({ mode: "rules+llm" });
  const { runtime, audit } = createTestRuntime({ config });
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const health: AuditHealth = audit.health();
  const forms = new FormStore(config.formCapacity);
  forms.add("s1", "git status", "bash", "manual");
  forms.add("s2", "npm test", "bash", "manual");
  const learner = createLearner({
    config,
    calls: new CallTable(config.callTableCapacity),
    sessions: new SessionObserver(),
    forms,
    fingerprints,
    isActive: () => true,
    warn: () => {},
  });

  // 5 参：只传 forms，learner 省略时按启用计
  const five = statusOf(config, runtime, health, fingerprints, forms);
  assert.equal(five.forms, 2, "forms 取形态表总数（全部会话）");
  assert.equal(five.learnEnabled, true);

  // 6 参：learner 开关生效；learn off 不隐藏已有形态
  assert.equal(
    statusOf(config, runtime, health, fingerprints, forms, learner)
      .learnEnabled,
    true,
  );
  learner.setEnabled(false);
  const off = statusOf(config, runtime, health, fingerprints, forms, learner);
  assert.equal(off.learnEnabled, false, "learn off 后 status 同步关闭");
  assert.equal(off.forms, 2);
  learner.setEnabled(true);

  // learnFromManual: false 整条学习路径关闭，但已有形态仍计数
  const noLearn = resolveConfig({ mode: "rules+llm", learnFromManual: false });
  const manualOff = statusOf(
    noLearn,
    runtime,
    health,
    fingerprints,
    forms,
    learner,
  );
  assert.equal(manualOff.learnEnabled, false);
  assert.equal(manualOff.forms, 2);

  // 运行态 off / 配置总开关关闭 → 不启用
  runtime.mode = "off";
  assert.equal(
    statusOf(config, runtime, health, fingerprints, forms, learner)
      .learnEnabled,
    false,
  );
  runtime.mode = "rules+llm";
  const disabled = resolveConfig({ enabled: false });
  assert.equal(
    statusOf(disabled, runtime, health, fingerprints, forms, learner)
      .learnEnabled,
    false,
  );

  learner.dispose();
  runtime.dispose();
});

// ---------------------------------------------------------------------------
// createWarner
// ---------------------------------------------------------------------------

test("createWarner：宿主 logger 经 info 输出；缺 logger / info 抛错时回落 stderr", () => {
  const host = createFakeHost();
  createWarner(host)("配置已回落");
  assert.deepEqual(host.logs, ["[auto-approve] warn: 配置已回落"]);

  const stderr = captureStderr(() => {
    createWarner({})("缺日志出口");
    createWarner({
      logger() {
        return {
          info() {
            throw new Error("info 不可用");
          },
        };
      },
    })("写入失败");
  });
  assert.match(stderr, /\[auto-approve\] warn: 缺日志出口/);
  assert.match(stderr, /\[auto-approve\] warn: 写入失败/);
});

// ---------------------------------------------------------------------------
// apply
// ---------------------------------------------------------------------------

test("apply：三个监听器各注册一次、provide 同一份 service、cCommand 登记与撤销、启动日志", () => {
  const root = tempDir();
  const cCommand = createFakeCCommand();
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    cCommand,
  });
  const dispose = apply(host);
  assert.equal(host.count("session/event"), 1);
  assert.equal(host.count("tools/pre-execute"), 1);
  assert.equal(host.count("approval/request"), 1);

  const service = host.get("autoApprove") as AutoApproveService | undefined;
  assert.ok(service !== undefined);
  assert.equal(host.provided.get("autoApprove"), service);
  assert.equal(service.status().mode, "rules");
  assert.equal(service.status().enabled, true);
  service.setMode("off");
  assert.equal(service.status().enabled, false);
  service.setMode("rules");

  assert.equal(cCommand.specs.length, 1);
  assert.equal(cCommand.specs[0]?.name, COMMAND_NAME);
  assert.equal(cCommand.registerOptions[0]?.ctx, host);
  assert.deepEqual(
    (cCommand.specs[0]?.subcommands ?? []).map((item) => item.name),
    ["status", "mode", "on", "off", "log", "clear-fingerprints", "learn"],
  );

  assert.deepEqual(host.logs, [
    "auto-approve mounted: mode=rules readonly=9 allow=0 deny=0 upgrade=1 llm=off learn=on forms=0 audit.session=ok audit.project=ok",
  ]);

  dispose();
  assert.equal(host.count("session/event"), 0);
  assert.equal(host.count("tools/pre-execute"), 0);
  assert.equal(host.count("approval/request"), 0);
  assert.deepEqual(cCommand.disposed, [COMMAND_NAME]);
  dispose();
  assert.deepEqual(cCommand.disposed, [COMMAND_NAME], "二次 dispose 幂等");
});

test("apply：cCommand 缺席时经 warn 一次且不影响监听器与卸载", () => {
  const root = tempDir();
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
  });
  const dispose = apply(host);
  assert.equal(host.count("session/event"), 1);
  assert.equal(host.count("tools/pre-execute"), 1);
  assert.equal(host.count("approval/request"), 1);
  const warnings = host.logs.filter((line) =>
    line.startsWith("[auto-approve] warn:"),
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cCommand/);
  assert.ok(host.get("autoApprove") !== undefined);
  dispose();
  assert.equal(host.count("approval/request"), 0);
});

test("apply：rules+llm 启动日志带 LLM 路由标签，学习记 on", () => {
  const host = createFakeHost({
    cPath: createFakeCPath(tempDir()),
    cMemory: createFakeCMemory(),
    cCommand: createFakeCCommand(),
  });
  const dispose = apply(host, {
    mode: "rules+llm",
    review: { provider: "deepseek", model: "deepseek-chat" },
  });
  assert.deepEqual(host.logs, [
    "auto-approve mounted: mode=rules+llm readonly=9 allow=0 deny=0 upgrade=1 llm=deepseek/deepseek-chat learn=on forms=0 audit.session=ok audit.project=ok",
  ]);
  const service = host.get("autoApprove") as AutoApproveService | undefined;
  assert.equal(service?.status().llmEnabled, true);
  assert.equal(service?.status().llmRoute, "deepseek/deepseek-chat");
  dispose();
});

test("apply：mode off / enabled false / learnFromManual false 时启动日志学习记 off", () => {
  const cases: Config[] = [
    { mode: "off" },
    { enabled: false },
    { learnFromManual: false },
  ];
  for (const config of cases) {
    const host = createFakeHost({
      cPath: createFakeCPath(tempDir()),
      cMemory: createFakeCMemory(),
      cCommand: createFakeCCommand(),
    });
    const dispose = apply(host, config);
    const startup = host.logs.find((line) =>
      line.startsWith("auto-approve mounted:"),
    );
    assert.ok(startup !== undefined, "缺少启动日志");
    assert.match(startup, /learn=off forms=0/);
    const service = host.get("autoApprove") as AutoApproveService | undefined;
    assert.equal(service?.status().learnEnabled, false);
    assert.equal(service?.status().forms, 0);
    dispose();
  }
});

test("apply：无 provide / 无 logger / on 返回非函数时仍能挂载与卸载", () => {
  const listeners = new Map<string, Array<(...args: never[]) => unknown>>();
  const host = {
    on(event: string, listener: (...args: never[]) => unknown): unknown {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return undefined;
    },
  };
  const stderr = captureStderr(() => {
    const dispose = apply(host);
    assert.equal(listeners.get("session/event")?.length, 1);
    assert.equal(listeners.get("tools/pre-execute")?.length, 1);
    assert.equal(listeners.get("approval/request")?.length, 1);
    assert.doesNotThrow(() => dispose());
    assert.doesNotThrow(() => dispose());
    // ctx.on 缺失或非函数：跳过绑定，挂载与卸载照常
    assert.doesNotThrow(() => {
      const offMissing = apply({});
      offMissing();
    });
    assert.doesNotThrow(() => {
      const offNonFunction = apply({ on: "not-a-function" });
      offNonFunction();
    });
  });
  assert.match(stderr, /auto-approve mounted: mode=rules/);
  assert.match(stderr, /\[auto-approve\] warn: /);
  assert.equal(
    listeners.get("tools/pre-execute")?.length,
    1,
    "宿主未返回 disposer 时撤销交由宿主，本插件不重复登记",
  );
});

test("apply：日志出口抛错时退回 stderr；单个 disposer 抛错不影响其余并记录撤销失败", () => {
  const listeners = new Map<string, Array<(...args: never[]) => unknown>>();
  const host = {
    on(event: string, listener: (...args: never[]) => unknown): () => void {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return () => {
        if (event === "approval/request") throw new Error("撤销失败");
        const current = listeners.get(event) ?? [];
        const index = current.indexOf(listener);
        if (index >= 0) current.splice(index, 1);
      };
    },
    logger() {
      throw new Error("logger 不可用");
    },
  };
  const stderr = captureStderr(() => {
    const dispose = apply(host);
    dispose();
    dispose();
  });
  assert.match(stderr, /auto-approve mounted: mode=rules/);
  assert.match(stderr, /撤销监听器失败/);
  assert.equal(
    (stderr.match(/撤销监听器失败/g) ?? []).length,
    1,
    "二次 dispose 不重复告警",
  );
  assert.equal(listeners.get("tools/pre-execute")?.length, 0);
  assert.equal(listeners.get("session/event")?.length, 0);
  assert.equal(
    listeners.get("approval/request")?.length,
    1,
    "抛错的 disposer 不影响其余",
  );

  // logger 可取但 info 抛错 → 同样回落 stderr
  const stderrInfo = captureStderr(() => {
    const host2 = {
      on(): () => void {
        return () => {};
      },
      logger() {
        return {
          info() {
            throw new Error("info 不可用");
          },
        };
      },
    };
    apply(host2)();
  });
  assert.match(stderrInfo, /auto-approve mounted: mode=rules/);
});

test("apply：诊断逐条 warn；provide 抛错时只 warn 不打断挂载", () => {
  const root = tempDir();
  const cCommand = createFakeCCommand();
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    cCommand,
  });
  const dispose = apply(host, {
    mode: "bogus",
    learnFromManual: "yes",
  } as unknown as Config);
  const warnings = host.logs.filter((line) =>
    line.startsWith("[auto-approve] warn:"),
  );
  assert.equal(warnings.length, 2, "每条诊断各一条告警");
  assert.match(warnings[0] ?? "", /mode 非法/);
  assert.match(warnings[1] ?? "", /learnFromManual/);
  assert.ok(
    host.logs.some((line) => /auto-approve mounted: mode=rules/.test(line)),
  );
  dispose();

  const host2 = createFakeHost({
    cPath: createFakeCPath(tempDir()),
    cMemory: createFakeCMemory(),
    cCommand: createFakeCCommand(),
  });
  host2.provide = () => {
    throw new Error("provide 不可用");
  };
  const dispose2 = apply(host2);
  assert.ok(
    host2.logs.some((line) =>
      /\[auto-approve\] warn: 挂载 autoApprove 服务面失败/.test(line),
    ),
  );
  assert.ok(
    host2.logs.some((line) => /auto-approve mounted: mode=rules/.test(line)),
  );
  assert.equal(host2.count("approval/request"), 1);
  assert.doesNotThrow(() => dispose2());
  assert.equal(host2.count("approval/request"), 0);
});

// ---------------------------------------------------------------------------
// createBundle
// ---------------------------------------------------------------------------

test("createBundle：服务面 / 监听器 / cPath / cMemory / cCommand 接线与 setMode", async () => {
  const root = tempDir();
  const cPath = createFakeCPath(root);
  const cMemory = createFakeCMemory();
  const cCommand = createFakeCCommand();
  const host = createFakeHost({ cPath, cMemory, cCommand });
  const bundle = createBundle(host);

  assert.equal(
    typeof bundle.learn.flush,
    "function",
    "二期 bundle 含学习层句柄",
  );
  assert.equal(typeof bundle.learn.observe, "function");
  assert.equal(typeof bundle.learn.setEnabled, "function");
  assert.equal(typeof bundle.learn.dispose, "function");
  assert.equal(host.count("session/event"), 1);
  assert.equal(host.count("tools/pre-execute"), 1);
  assert.equal(host.count("approval/request"), 1);

  const initial = bundle.service.status();
  assert.equal(initial.enabled, true);
  assert.equal(initial.mode, "rules");
  assert.equal(initial.configuredMode, "rules");
  assert.equal(initial.llmEnabled, false);
  assert.equal(initial.llmRoute, "session");
  assert.equal(initial.readonlyTools, 9);
  assert.equal(initial.allowRules, 0);
  assert.equal(initial.denyRules, 0);
  assert.equal(initial.upgradeRules, 1);
  assert.equal(initial.fingerprints, 0);
  assert.equal(initial.forms, 0);
  assert.equal(initial.learnEnabled, true);
  assert.equal(initial.audit.sessionWritable, true);
  assert.equal(initial.audit.projectWritable, true);
  assert.deepEqual(bundle.service.recent(), []);
  assert.deepEqual(bundle.service.recent(5), []);
  assert.deepEqual(bundle.service.fingerprints(), []);
  assert.deepEqual(bundle.service.forms(), []);
  assert.deepEqual(bundle.service.forms("s1"), []);

  // 一次只读裁定探针：审计 recent、指纹表与 cMemory 项目那份均经装配面接通
  const result = await bundle.runtime.evaluate(
    {
      call: {
        callId: "c1",
        name: "read",
        arguments: {},
        sessionId: "s1",
        cwd: "/w",
      },
      cwd: "/w",
      history: [],
      projectInstructions: [],
    },
    true,
  );
  assert.equal(result.decision.outcome, "allowed-once");
  await flush();
  assert.equal(bundle.service.recent().length, 1);
  assert.equal(bundle.service.recent(1)[0]?.source, "readonly");
  assert.equal(bundle.service.fingerprints().length, 1);
  assert.equal(bundle.service.status().fingerprints, 1);
  assert.equal(cPath.calls.includes("s1"), true);
  assert.equal(cMemory.writes.length, 1);

  // 命令面 clear-fingerprints 闭包接的是同一份指纹表
  const spec = cCommand.specs[0];
  assert.ok(spec !== undefined);
  const clear = spec.subcommands?.find(
    (subcommand) => subcommand.name === "clear-fingerprints",
  );
  if (clear?.execute === undefined) {
    throw new Error("缺少 clear-fingerprints 子命令");
  }
  const receipt = await clear.execute({
    path: [COMMAND_NAME, "clear-fingerprints"],
    params: {},
    rawInput: "",
    attachments: [],
  });
  assert.deepEqual(receipt, {
    kind: "success",
    text: "auto-approve: 已清空 1 条会话指纹",
  });
  assert.equal(bundle.service.fingerprints().length, 0);
  assert.equal(bundle.service.status().fingerprints, 0);

  // 命令面 learn 闭包接的是同一份形态表与学习开关（无 agents 时会话范围 = 全部会话）
  const learnNode = spec.subcommands?.find((item) => item.name === "learn");
  assert.ok(learnNode?.execute !== undefined, "命令树含 learn 子命令");
  const learnChild = (name: string): CommandSpecLike => {
    const found = learnNode.subcommands?.find((item) => item.name === name);
    assert.ok(found?.execute !== undefined, `learn 应有子命令 ${name}`);
    return found;
  };
  assert.deepEqual(
    await learnNode.execute({
      path: [COMMAND_NAME, "learn"],
      params: {},
      rawInput: "",
      attachments: [],
    }),
    { kind: "success", text: "auto-approve: 全部会话没有学来的形态" },
  );
  assert.deepEqual(
    await learnChild("off").execute!({
      path: [COMMAND_NAME, "learn", "off"],
      params: {},
      rawInput: "",
      attachments: [],
    }),
    {
      kind: "success",
      text: "auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）",
    },
  );
  assert.equal(bundle.learn.isEnabled(), false);
  assert.equal(bundle.service.status().learnEnabled, false);
  assert.deepEqual(
    await learnChild("on").execute!({
      path: [COMMAND_NAME, "learn", "on"],
      params: {},
      rawInput: "",
      attachments: [],
    }),
    { kind: "success", text: "auto-approve: 学习已开启（人工放行照常入表）" },
  );
  assert.equal(bundle.learn.isEnabled(), true);
  assert.equal(bundle.service.status().learnEnabled, true);
  assert.deepEqual(
    await learnChild("clear").execute!({
      path: [COMMAND_NAME, "learn", "clear"],
      params: {},
      rawInput: "",
      attachments: [],
    }),
    {
      kind: "success",
      text: "auto-approve: 已清空 0 条学来的形态（全部会话；不影响运行时裁定与精确指纹）",
    },
  );

  // setMode 生效（只改进程运行态）
  bundle.service.setMode("off");
  assert.equal(bundle.runtime.mode, "off");
  assert.equal(bundle.service.status().enabled, false);
  assert.equal(bundle.service.status().llmEnabled, false);
  assert.equal(bundle.service.status().learnEnabled, false);
  bundle.service.setMode("rules+llm");
  assert.equal(bundle.service.status().llmEnabled, true);
  assert.equal(bundle.service.status().llmRoute, "session");
  assert.equal(bundle.service.status().learnEnabled, true);

  // 卸载：监听器摘除、cCommand disposer 调用、二次幂等
  bundle.dispose();
  assert.equal(host.count("session/event"), 0);
  assert.equal(host.count("tools/pre-execute"), 0);
  assert.equal(host.count("approval/request"), 0);
  assert.deepEqual(cCommand.disposed, [COMMAND_NAME]);
  bundle.dispose();
  assert.deepEqual(cCommand.disposed, [COMMAND_NAME]);
});

test("createBundle：session/event 监听器观测 cwd 与请求头；非字符串 id / 缺失事件忽略", () => {
  const host = createFakeHost({
    cPath: createFakeCPath(tempDir()),
    cMemory: createFakeCMemory(),
    cCommand: createFakeCCommand(),
  });
  const bundle = createBundle(host);
  host.emit(
    "session/event",
    { id: "s1", header: { cwd: "/w" } },
    headerEvent("p", "m"),
  );
  assert.equal(bundle.runtime.sessions.cwdOf("s1"), "/w");
  assert.deepEqual(bundle.runtime.sessions.routeOf("s1"), {
    provider: "p",
    model: "m",
  });
  assert.doesNotThrow(() => {
    host.emit("session/event", { id: 123 }, headerEvent("x", "y"));
    host.emit("session/event", { id: "s2" });
    host.emit("session/event", undefined, headerEvent("x", "y"));
    // 事件非对象时学习层自行忽略（不抛错、不改观测结果）
    host.emit("session/event", { id: "s3" }, "不是对象");
    host.emit("session/event", { id: "s3" }, 42);
  });
  assert.equal(bundle.runtime.sessions.cwdOf("s2"), undefined);
  assert.equal(bundle.runtime.sessions.routeOf("s2"), undefined);
  bundle.dispose();
});

test("createBundle：tools/pre-execute 不提前放行；approval/request 未命中走 next 落人工面板", async () => {
  const root = tempDir();
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    cCommand: createFakeCCommand(),
  });
  const bundle = createBundle(host);

  // 只读类不命中拒绝名单：gate 记录调用后转发 next 的结果（不提前 allow）
  const decision = await host.waterfall(
    "tools/pre-execute",
    { name: "read", arguments: {} },
    () => ({ kind: "allow" }),
  );
  assert.deepEqual(decision, { kind: "allow" });

  // 未命中判据的审批请求：await next() 交给下一位（TUI 人工面板）
  let delegated = 0;
  const outcome = await host.waterfall(
    "approval/request",
    {
      toolName: "bash",
      callId: "c1",
      agent: { id: "a1", session: { id: "s1", header: { cwd: root } } },
    },
    async () => {
      delegated += 1;
      return "rejected";
    },
  );
  assert.equal(outcome, "rejected");
  assert.equal(delegated, 1);
  assert.equal(bundle.service.recent().length, 0);
  bundle.dispose();
});

test("createBundle：传入 resolved 与 warn 时按传入值装配（cPath 缺省时审计降级）", () => {
  const warnings: string[] = [];
  const host = createFakeHost({ cCommand: createFakeCCommand() });
  const config = resolveConfig({ audit: { project: false } });
  const bundle = createBundle(host, config, (message) => {
    warnings.push(message);
  });
  const status = bundle.service.status();
  assert.equal(status.audit.sessionWritable, false);
  assert.equal(status.audit.projectWritable, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cPath/);
  assert.equal(
    host.logs.length,
    0,
    "createBundle 不写启动日志（由 apply 负责）",
  );
  bundle.dispose();
});
