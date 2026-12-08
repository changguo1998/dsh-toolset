import assert from "node:assert/strict";
import test from "node:test";

import {
  attachCommand,
  attachToHost,
  buildDefinition,
  buildHint,
  createDiagnostics,
  resolveHostCommands,
} from "../src/host.ts";
import type { HostCommandDefinition, HostCommands } from "../src/host.ts";
import { normalizeCommandSpec } from "../src/spec.ts";

const handler = async () => ({ kind: "success" as const });

/** 假宿主命令表：捕获登记的定义与注销次数。 */
function fakeHost(): {
  host: HostCommands;
  captured: HostCommandDefinition[];
  disposals: () => number;
} {
  const captured: HostCommandDefinition[] = [];
  let disposals = 0;
  const host: HostCommands = {
    register(definition) {
      captured.push(definition);
      return () => {
        disposals += 1;
      };
    },
  };
  return { host, captured, disposals: () => disposals };
}

/** 等本包的宿主命令登记跑完（登记排到下一轮宏任务, 见 c-command/src/host.ts）。 */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** 捕获告警的实现。 */
function captureDiagnostics(): {
  diagnostics: ReturnType<typeof createDiagnostics>;
  lines: string[];
} {
  const lines: string[] = [];
  const diagnostics = createDiagnostics("c-command", (line) => {
    lines.push(line);
  });
  return { diagnostics, lines };
}

test("input.hint 由参数表与子命令树投影成一行", () => {
  const search = normalizeCommandSpec({
    name: "search",
    description: "检索",
    params: [
      { name: "keyword", type: "string", required: true },
      { name: "level", type: "string", enum: ["G", "P", "S"], flag: true },
      { name: "limit", type: "number", flag: true, hint: "n" },
    ],
    execute: handler,
  });
  assert.equal(
    buildHint(search),
    "search <keyword> [--level G|P|S] [--limit <n>]",
  );

  const withSubcommands = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    subcommands: [
      { name: "search", description: "检索", execute: handler },
      { name: "show", description: "查看", execute: handler },
    ],
  });
  assert.equal(buildHint(withSubcommands), "memory <search|show>");

  const booleanFlag = normalizeCommandSpec({
    name: "push",
    description: "自主推进",
    params: [{ name: "dry-run", type: "boolean", flag: true }],
    execute: handler,
  });
  assert.equal(buildHint(booleanFlag), "push [--dry-run]");

  const noExtra = normalizeCommandSpec({
    name: "task",
    description: "任务树",
    execute: handler,
  });
  assert.equal(buildHint(noExtra), "task");
});

test("宿主定义含 definitionId / name / description / input.hint / recordInput 与附件标志", () => {
  const spec = normalizeCommandSpec({
    name: "guide",
    description: "规则清单",
    execute: handler,
    definitionId: "c-guide:guide",
    attachments: true,
    recordInput: false,
  });
  const definition = buildDefinition(spec, handler);
  assert.equal(definition.definitionId, "c-guide:guide");
  assert.equal(definition.name, "guide");
  assert.equal(definition.description, "规则清单");
  assert.deepEqual(definition.input, { hint: "guide", attachments: true });
  assert.equal(definition.recordInput, false);
  assert.equal(definition.handler, handler);

  const plain = buildDefinition(
    normalizeCommandSpec({
      name: "task",
      description: "任务树",
      execute: handler,
    }),
    handler,
  );
  assert.deepEqual(plain.input, { hint: "task" });
  assert.equal("recordInput" in plain, false);
});

test("登记进假宿主命令表一次，注销调用宿主 disposer 一次且二次注销不抛错", async () => {
  const { host, captured, disposals } = fakeHost();
  const { diagnostics } = captureDiagnostics();
  const spec = normalizeCommandSpec({
    name: "lived-sessions",
    description: "在线会话",
    execute: handler,
  });
  const dispose = attachCommand({ spec, commands: host, diagnostics, handler });
  await settle();
  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.name, "lived-sessions");
  dispose();
  dispose();
  assert.equal(disposals(), 1);
});

test("登记抛错时告警一次且注销函数不抛错（只留本包目录）", async () => {
  const { diagnostics, lines } = captureDiagnostics();
  const host: HostCommands = {
    register() {
      throw new Error("宿主炸了");
    },
  };
  const spec = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: handler,
  });
  const dispose = attachCommand({ spec, commands: host, diagnostics, handler });
  await settle();
  dispose();
  assert.equal(lines.length, 1);
  assert.equal(
    lines[0],
    "[c-command] warn: host-register-failed: 登记 memory 失败，只留本包目录：宿主炸了\n",
  );
});

test("register 未返回注销函数时告警一次", async () => {
  const { diagnostics, lines } = captureDiagnostics();
  const host = { register: () => undefined } as unknown as HostCommands;
  const spec = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: handler,
  });
  const dispose = attachCommand({ spec, commands: host, diagnostics, handler });
  await settle();
  dispose();
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /host-register-invalid/);
});

test("ctx.commands 缺失时告警一次并回退，不抛错", () => {
  const { diagnostics, lines } = captureDiagnostics();
  const spec = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: handler,
  });
  const dispose = attachToHost({ ctx: {}, spec, diagnostics, handler });
  dispose();
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /host-unavailable/);
});

test('宿主服务经 ctx.get("commands") 或属性 commands 都能取到', async () => {
  const { host, captured } = fakeHost();
  assert.equal(
    resolveHostCommands({
      get: (key: string) => (key === "commands" ? host : undefined),
    }),
    host,
  );
  assert.equal(resolveHostCommands({ commands: host }), host);
  assert.equal(resolveHostCommands({}), undefined);
  assert.equal(resolveHostCommands({ commands: { register: 1 } }), undefined);

  const { diagnostics } = captureDiagnostics();
  const spec = normalizeCommandSpec({
    name: "task",
    description: "任务树",
    execute: handler,
  });
  const dispose = attachToHost({
    ctx: { get: () => host },
    spec,
    diagnostics,
    handler,
  });
  await settle();
  assert.equal(captured.length, 1);
  dispose();
});

test("warnOnce 同一事由只告警一次，格式带前缀与事由", () => {
  const { diagnostics, lines } = captureDiagnostics();
  diagnostics.warnOnce("parse-unavailable", "命令解析不可用：x");
  diagnostics.warnOnce("parse-unavailable", "命令解析不可用：x");
  diagnostics.warnOnce("host-unavailable", "ctx.commands 缺失");
  assert.deepEqual(lines, [
    "[c-command] warn: parse-unavailable: 命令解析不可用：x\n",
    "[c-command] warn: host-unavailable: ctx.commands 缺失\n",
  ]);
});

test("宿主已登记同名命令: 保留宿主命令, 不覆盖不抛, 只告警一次", async () => {
  const { diagnostics, lines } = captureDiagnostics();
  const { host, captured } = fakeHost();
  // 宿主清单里已有 `permission`（官方 permission-presets 包登记的同名命令）。
  const withList: HostCommands = {
    ...host,
    list: () => [{ name: "permission" }, { name: "compact" }],
  };
  const spec = normalizeCommandSpec({
    name: "permission",
    description: "权限预设面板",
    execute: handler,
  });
  const dispose = attachCommand({
    spec,
    commands: withList,
    diagnostics,
    handler,
  });
  await settle();
  assert.equal(captured.length, 0, "不得覆盖宿主命令");
  assert.equal(lines.length, 1, lines.join(" | "));
  assert.match(lines[0] ?? "", /保留宿主命令/);
  assert.doesNotThrow(() => dispose());
});

test("清单读不到时按报错识别冲突: 同样保留宿主命令, 不记成一般登记失败", async () => {
  const { diagnostics, lines } = captureDiagnostics();
  const host: HostCommands = {
    register() {
      throw new Error('command "permission" is already registered');
    },
  };
  const spec = normalizeCommandSpec({
    name: "permission",
    description: "权限预设面板",
    execute: handler,
  });
  const dispose = attachCommand({ spec, commands: host, diagnostics, handler });
  await settle();
  assert.doesNotThrow(() => dispose());
  assert.equal(lines.length, 1, lines.join(" | "));
  assert.match(
    lines[0] ?? "",
    /host-name-conflict:permission: 命令 permission 已由宿主登记/,
  );
});
