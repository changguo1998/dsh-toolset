/**
 * 任务 8 用例：`coagent` 工具登记与三 action 分派。
 *
 * 判据: 经 `ctx.get("cTool")` 桩登记, 只交自持结构类型; `spawn` / `list` / `kill` 各自分派,
 * 失败回结构化回执（不抛给模型）; cTool 缺面只告警一次, 不阻断服务面。口径见 `PLAN.md`
 * 第 2 节第 7 条与第 4 节第 2 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { KillTarget, SpawnOptions, SpawnReceipt } from "../src/index.ts";
import type { SpawnRecord } from "../src/registry.ts";
import { SpawnRegistry } from "../src/registry.ts";
import {
  COAGENT,
  COAGENT_ACTIONS,
  buildCoagentTool,
  registerCoagent,
  renderRecords,
  type CoagentDeps,
  type CoagentTool,
} from "../src/tool.ts";

/** 假工具登记面: 收集登记声明, 回一个注销函数。 */
function makeCtx(
  options: {
    withTool?: boolean;
    registerThrows?: boolean;
    handle?: boolean;
  } = {},
): {
  ctx: Record<string, unknown>;
  registered: CoagentTool[];
  disposed: number;
} {
  const registered: CoagentTool[] = [];
  const state = { disposed: 0 };
  const registrar = {
    register(tool: CoagentTool): unknown {
      if (options.registerThrows === true) throw new Error("c-tool: 拒绝登记");
      registered.push(tool);
      const dispose = (): void => {
        state.disposed += 1;
      };
      return options.handle === true ? { name: tool.name, dispose } : dispose;
    },
  };
  const ctx: Record<string, unknown> = {
    get: (key: string): unknown =>
      options.withTool === false
        ? undefined
        : key === "cTool"
          ? registrar
          : undefined,
  };
  return {
    ctx,
    registered,
    get disposed(): number {
      return state.disposed;
    },
  };
}

/** 造工具依赖桩（记录入参, 可按需失败）。 */
function makeDeps(
  options: {
    records?: readonly SpawnRecord[];
    spawnFails?: boolean;
    killFails?: boolean;
  } = {},
): {
  deps: CoagentDeps;
  spawnCalls: Array<SpawnOptions | undefined>;
  killCalls: Array<KillTarget | undefined>;
} {
  const spawnCalls: Array<SpawnOptions | undefined> = [];
  const killCalls: Array<KillTarget | undefined> = [];
  const deps: CoagentDeps = {
    async spawn(input?: SpawnOptions): Promise<SpawnReceipt> {
      spawnCalls.push(input);
      if (options.spawnFails === true) {
        throw new Error(
          "c-spawn: herdr CLI 不可解析（无 herdrBinPath、无 HERDR_BIN_PATH、PATH 里也没有 herdr）; 拉起与退出都不可用（fail-closed）",
        );
      }
      return { tabId: "tab-1", pid: 99 };
    },
    async kill(target?: KillTarget): Promise<void> {
      killCalls.push(target);
      if (options.killFails === true) {
        throw new Error("c-spawn: 反查不到目标会话（sessionId=s-404）");
      }
    },
    records(): readonly SpawnRecord[] {
      return options.records ?? [];
    },
  };
  return { deps, spawnCalls, killCalls };
}

test("登记: 名 coagent, 参数面三 action, 非初始工具", () => {
  const fake = makeCtx();
  const outcome = registerCoagent(fake.ctx, makeDeps().deps, () => undefined);
  assert.equal(outcome.registered, true);
  assert.equal(fake.registered.length, 1);

  const tool = fake.registered[0];
  assert.equal(tool?.name, COAGENT);
  assert.equal(COAGENT, "coagent");
  assert.equal(tool?.initial, false);
  assert.match(tool?.shortDescription ?? "", /常驻会话/u);
  assert.match(tool?.description ?? "", /unclaimed/u);

  const parameters = tool?.parameters as {
    type: string;
    required: string[];
    properties: Record<string, { enum?: string[] }>;
  };
  assert.equal(parameters.type, "object");
  assert.deepEqual(parameters.required, ["action"]);
  assert.deepEqual(parameters.properties["action"]?.enum, [
    "spawn",
    "list",
    "kill",
  ]);
  for (const key of [
    "prompt",
    "cwd",
    "model",
    "permission",
    "sessionId",
    "alias",
    "tabId",
  ]) {
    assert.ok(key in parameters.properties, `参数面缺 ${key}`);
  }
  assert.deepEqual([...COAGENT_ACTIONS], ["spawn", "list", "kill"]);

  if (outcome.registered) {
    outcome.dispose();
    assert.equal(fake.disposed, 1);
  }
});

test("登记: 回执是 `{ dispose }` 句柄时也能注销", () => {
  const fake = makeCtx({ handle: true });
  const outcome = registerCoagent(fake.ctx, makeDeps().deps, () => undefined);
  assert.equal(outcome.registered, true);
  if (outcome.registered) {
    outcome.dispose();
    assert.equal(fake.disposed, 1);
  }
});

test("登记: cTool 缺面只告警, 不抛错", () => {
  const warnings: string[] = [];
  const outcome = registerCoagent(
    makeCtx({ withTool: false }).ctx,
    makeDeps().deps,
    (message) => warnings.push(message),
  );
  assert.deepEqual(outcome, { registered: false, reason: "missing" });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cTool 未就绪/u);
});

test("登记: 登记调用抛错时回 failed 并告警", () => {
  const warnings: string[] = [];
  const outcome = registerCoagent(
    makeCtx({ registerThrows: true }).ctx,
    makeDeps().deps,
    (message) => warnings.push(message),
  );
  assert.deepEqual(outcome, { registered: false, reason: "failed" });
  assert.match(warnings[0] ?? "", /coagent 登记失败/u);
});

test("入参包装: cTool 派发的 {arguments} 执行上下文里也能取到 action", async () => {
  // 真机契约（2026-12-10 修）：register 的执行体收到的是 { arguments, callId, agent, … }，
  // 只读裸对象会把整份参数读成空，表现为「未知动作 undefined」。
  const tool = buildCoagentTool(makeDeps().deps);
  const result = (await tool.execute({
    arguments: { action: "list" },
    callId: "call-1",
  })) as { ok: boolean; action: string };
  assert.equal(result.ok, true);
  assert.equal(result.action, "list");
});

test("spawn 动作: 透传首条指令 / cwd / 模型 / 权限, 回执带 tab id 与 pid", async () => {
  const stub = makeDeps();
  const tool = buildCoagentTool(stub.deps);
  const result = (await tool.execute({
    action: "spawn",
    prompt: "看一下改动",
    cwd: "/tmp/work",
    model: "deepseek-flash",
    permission: "ask",
  })) as { ok: boolean; tabId: string; pid: number; text: string };
  assert.equal(result.ok, true);
  assert.equal(result.tabId, "tab-1");
  assert.equal(result.pid, 99);
  assert.match(result.text, /就绪由子会话经 cSync 上报/u);
  assert.deepEqual(stub.spawnCalls, [
    {
      prompt: "看一下改动",
      cwd: "/tmp/work",
      model: "deepseek-flash",
      permission: "ask",
    },
  ]);
});

test("spawn 动作: 失败回结构化回执, 不抛错且文案以 c-spawn: 起头", async () => {
  const tool = buildCoagentTool(makeDeps({ spawnFails: true }).deps);
  const result = (await tool.execute({ action: "spawn" })) as {
    ok: boolean;
    error: string;
    next: string;
  };
  assert.equal(result.ok, false);
  assert.match(result.error, /^c-spawn: /u);
  assert.match(result.error, /fail-closed/u);
  assert.match(result.next, /不退化/u);
});

test("list 动作: 回本会话记录与本机状态, 通道不可用时照常可用", async () => {
  const registry = new SpawnRegistry();
  registry.add({ tabId: "tab-1", paneId: "pane-1", startedAt: 1, pid: 7 });
  registry.markReady("tab-1", { sessionId: "session-1", alias: "w1" });
  registry.add({ tabId: "tab-2", paneId: "pane-2", startedAt: 2 });
  registry.markUnclaimed("tab-2", "就绪超时（120s 内没出现新登记）");
  const records = registry.list();

  const tool = buildCoagentTool(makeDeps({ records, spawnFails: true }).deps);
  const result = (await tool.execute({ action: "list" })) as {
    ok: boolean;
    records: Array<{ tabId: string; state: string }>;
    text: string;
  };
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.records.map((item) => [item.tabId, item.state]),
    [
      ["tab-1", "ready"],
      ["tab-2", "unclaimed"],
    ],
  );
  assert.equal(
    result.text.split("\n")[0],
    "tab\tstate\tsession\talias\tpid\treason",
  );
  assert.match(result.text, /tab-1\tready\tsession-1\tw1\t7\t-/u);
  assert.match(result.text, /tab-2\tunclaimed\t-\t-\t-\t就绪超时/u);
});

test("list 动作: 没记录时给一句话, 不留空输出", () => {
  assert.equal(renderRecords([]), "本会话没有拉起记录");
});

test("kill 动作: 透传会话 id / 别名 / tab id, 失败回结构化回执", async () => {
  const stub = makeDeps();
  const tool = buildCoagentTool(stub.deps);
  const result = (await tool.execute({
    action: "kill",
    sessionId: "session-1",
    alias: "w1",
  })) as { ok: boolean; text: string };
  assert.equal(result.ok, true);
  assert.match(result.text, /已退出并清理登记/u);
  assert.deepEqual(stub.killCalls, [{ sessionId: "session-1", alias: "w1" }]);

  const failing = buildCoagentTool(makeDeps({ killFails: true }).deps);
  const failed = (await failing.execute({
    action: "kill",
    sessionId: "s-404",
  })) as { ok: boolean; error: string };
  assert.equal(failed.ok, false);
  assert.match(failed.error, /反查不到目标会话/u);
});

test("kill 动作: 三路全缺时本地即拒, 不打扰服务面", async () => {
  const stub = makeDeps();
  const tool = buildCoagentTool(stub.deps);
  const result = (await tool.execute({ action: "kill" })) as {
    ok: boolean;
    error: string;
    next: string;
  };
  assert.equal(result.ok, false);
  assert.match(result.error, /需要会话 id \/ 别名 \/ tab id 至少一个/u);
  assert.match(result.next, /先用 list/u);
  assert.deepEqual(stub.killCalls, []);
});

test("未知动作与缺 action: 回可用动作清单", async () => {
  const tool = buildCoagentTool(makeDeps().deps);
  for (const input of [{ action: "close" }, {}, { action: 42 }]) {
    const result = (await tool.execute(input)) as {
      ok: boolean;
      error: string;
      next: string;
    };
    assert.equal(result.ok, false);
    assert.match(result.error, /未知动作/u);
    assert.match(result.error, /spawn \/ list \/ kill/u);
    assert.match(result.next, /action 取 spawn/u);
  }
});

test("参数类型不符: 字符串位给了非字符串即拒, 不落到服务面", async () => {
  const stub = makeDeps();
  const tool = buildCoagentTool(stub.deps);
  const result = (await tool.execute({
    action: "spawn",
    cwd: 42,
  })) as { ok: boolean; error: string };
  assert.equal(result.ok, false);
  assert.match(result.error, /参数非法: cwd 必须是字符串/u);
  assert.deepEqual(stub.spawnCalls, []);
});

test("参数面: 空串与纯空白视为未给（不透传空参数）", async () => {
  const stub = makeDeps();
  const tool = buildCoagentTool(stub.deps);
  await tool.execute({ action: "spawn", cwd: "   ", model: "" });
  assert.deepEqual(stub.spawnCalls, [{}]);
});
