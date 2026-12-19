/**
 * 同批联调: c-memory 的 `c_memory` / `c_memory_retain` 与 c-spawn 的 `coagent` 按真实签名
 * 经 `cTool.register` 登记（TASKS 第 12 项）。
 *
 * 边界: 本包不 import 其他包（PLAN 第 2 节第 6 条的跨包口径）, 故用例按对方的登记声明与
 *   执行入参形状复刻真实签名 —— `execute(input)` 里 `input.arguments` 是工具参数,
 *   `input.sessionId` 是 c-tool 透传的会话 id, `c_memory_retain` 的 hold / release 经
 *   `ctx.get("cMemory").memorize` 落 C 级保持位。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { QUERY_TOOL_NAME } from "../src/tool.ts";
import type { CTool, ToolRegistration } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** c-memory `c_memory` 的参数 schema（与 `c-memory/src/tools.ts` 同形）。 */
const MEMORY_PARAMETERS: Record<string, unknown> = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["query", "note", "delete"] },
    keyword: { type: "string" },
    level: { type: "string", enum: ["G", "P", "S"] },
    category: { type: "string" },
    key: { type: "string" },
    text: { type: "string" },
    limit: { type: "number" },
  },
  required: ["action"],
  additionalProperties: false,
};

/** c-memory `c_memory_retain` 的参数 schema。 */
const RETAIN_PARAMETERS: Record<string, unknown> = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["hold", "release"] },
    owner: { type: "string" },
    text: { type: "string" },
  },
  required: ["action", "owner"],
  additionalProperties: false,
};

/** c-spawn `coagent` 的参数 schema（初始工具）。 */
const COAGENT_PARAMETERS: Record<string, unknown> = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["spawn", "list", "kill"] },
    instruction: { type: "string" },
    cwd: { type: "string" },
    sessionId: { type: "string" },
    alias: { type: "string" },
  },
  required: ["action"],
  additionalProperties: false,
};

/** c-memory 的两个工具（真实签名: 参数走 `input.arguments`, 会话 id 走 `input.sessionId`）。 */
function memoryRegistrations(): ToolRegistration[] {
  return [
    {
      name: "c_memory",
      shortDescription: "记忆读写:检索、写入、删除 G / P / S 三级条目",
      description:
        "记忆读写。action=query 按关键词检索 G / P / S 三级条目; action=note 写入条目; action=delete 按键或按分类删除。",
      parameters: MEMORY_PARAMETERS,
      source: "c-memory",
      async execute(input: unknown): Promise<unknown> {
        const params = (input as { arguments?: Record<string, unknown> })
          .arguments;
        const sessionId = (input as { sessionId?: string }).sessionId;
        return { ok: true, action: params?.["action"], sessionId };
      },
    },
    {
      name: "c_memory_retain",
      shortDescription: "上下文保持:登记或撤销 C 级保持项",
      description:
        "上下文保持。action=hold 把正文登记到 C 级保持位; action=release 撤销（等同写空）。",
      parameters: RETAIN_PARAMETERS,
      source: "c-memory",
      async execute(input: unknown): Promise<unknown> {
        const params = (input as { arguments?: Record<string, unknown> })
          .arguments;
        const action = params?.["action"];
        const owner = String(params?.["owner"] ?? "");
        const text = action === "hold" ? String(params?.["text"] ?? "") : "";
        return { ok: true, owner, text };
      },
    },
  ];
}

/** c-spawn 的 `coagent`（初始工具: 保留完整定义）。 */
function coagentRegistration(): ToolRegistration {
  return {
    name: "coagent",
    description:
      "常驻会话管理。action=spawn 拉起常驻会话; action=list 列本会话记录; action=kill 退出常驻会话。",
    shortDescription: "常驻会话管理:拉起、列出、退出",
    parameters: COAGENT_PARAMETERS,
    initial: true,
    source: "c-spawn",
    async execute(input: unknown): Promise<unknown> {
      const params = (input as { arguments?: Record<string, unknown> })
        .arguments;
      return { ok: true, action: params?.["action"] };
    },
  };
}

/** 装配: 假 ctx（根代理 + 子代理）→ apply。 */
function setup(options: { withBoundary?: boolean } = {}): {
  ctx: FakeCtx;
  service: CTool;
  dispose: () => void;
} {
  const ctx = new FakeCtx({
    agents: [{ id: "root" }, { id: "sub", subagent: true }],
    ...(options.withBoundary === false ? { withBoundary: false } : {}),
  });
  const dispose = apply(ctx);
  const service = ctx.get("cTool") as CTool | undefined;
  assert.ok(service, "服务面应挂到 ctx");
  return { ctx, service, dispose };
}

/** 取宿主全局层里某个工具的执行面。 */
function executorOf(
  ctx: FakeCtx,
  name: string,
): (input: unknown, exec?: unknown) => Promise<unknown> {
  const definition = ctx.host.global.get(name);
  assert.ok(definition, `工具 ${name} 应已登记`);
  return definition.execute as (
    input: unknown,
    exec?: unknown,
  ) => Promise<unknown>;
}

/** 一个标准执行上下文。 */
const exec = { callId: "call-1", agent: { session: { id: "s1" } } };

test("三个工具经登记入口进模型面: 非初始收短, 初始保留完整定义", () => {
  const { ctx, service } = setup();
  for (const registration of memoryRegistrations())
    service.register(registration);
  service.register(coagentRegistration());

  const root = ctx.host.schemasOf("root");
  const memory = root.find((schema) => schema.name === "c_memory");
  assert.match(memory?.description ?? "", /^记忆读写:检索、写入、删除/);
  assert.match(memory?.description ?? "", /c_tool_query/);
  assert.deepEqual(
    (memory?.parameters as Record<string, unknown>)["properties"],
    {},
    "非初始工具的参数为宽松占位",
  );

  const coagent = root.find((schema) => schema.name === "coagent");
  assert.equal(
    coagent?.description,
    "常驻会话管理。action=spawn 拉起常驻会话; action=list 列本会话记录; action=kill 退出常驻会话。",
    "初始工具保留完整说明",
  );
  assert.deepEqual(coagent?.parameters, COAGENT_PARAMETERS);

  // 子代理不动: 两个 c-memory 工具在子代理视图里仍是全局登记后的同一份（本包只做根代理影子）。
  const subMemory = ctx.host
    .schemasOf("sub")
    .find((schema) => schema.name === "c_memory");
  assert.equal(subMemory?.description, memory?.description);
});

test("揭示前门禁拦受管工具; 初始工具与查询工具不受门禁", async () => {
  const { ctx, service } = setup();
  for (const registration of memoryRegistrations())
    service.register(registration);
  service.register(coagentRegistration());

  assert.deepEqual(
    ctx.boundary?.judge({ toolName: "c_memory", sessionId: "s1" }),
    {
      verdict: "deny",
      reason:
        "tool c_memory 未在当前会话揭示, 请先经 c_tool_query 查询后再调用",
    },
  );
  assert.equal(
    ctx.boundary?.judge({ toolName: "coagent", sessionId: "s1" }),
    undefined,
    "初始工具不拦",
  );
  assert.equal(
    ctx.boundary?.judge({ toolName: QUERY_TOOL_NAME, sessionId: "s1" }),
    undefined,
    "查询工具是初始工具, 不拦",
  );

  // 调用仍被门禁外的宿主面拒绝前, 严格校验照样生效。
  const memory = executorOf(ctx, "c_memory");
  await assert.rejects(
    () => memory({}, exec),
    (error: unknown) =>
      (error as { code?: string }).code === "TOOL_INVALID_ARGUMENTS",
  );
});

test("揭示后放行, 执行回调拿到工具参数与透传的会话 id", async () => {
  const { ctx, service } = setup();
  for (const registration of memoryRegistrations())
    service.register(registration);

  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory_retain" },
    exec,
  )) as { ok: boolean; delivered: boolean };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.delivered, true, "全文经 memorize 投递");
  assert.ok(ctx.memory?.textOf("c-tool:revealed:s1:c_memory_retain"));
  assert.equal(
    ctx.boundary?.judge({ toolName: "c_memory_retain", sessionId: "s1" }),
    undefined,
    "揭示后门禁放行",
  );

  const result = (await executorOf(ctx, "c_memory_retain")(
    { action: "hold", owner: "c-memory:test", text: "正文" },
    exec,
  )) as { ok: boolean; owner: string; text: string };
  assert.deepEqual(result, { ok: true, owner: "c-memory:test", text: "正文" });

  // c-memory 侧真实签名: `input.arguments` 是参数, `input.sessionId` 由 c-tool 透传。
  await executorOf(ctx, QUERY_TOOL_NAME)({ name: "c_memory" }, exec);
  const memoryResult = (await executorOf(ctx, "c_memory")(
    { action: "query", keyword: "x" },
    exec,
  )) as { ok: boolean; action: string; sessionId: string };
  assert.equal(memoryResult.action, "query");
  assert.equal(memoryResult.sessionId, "s1", "会话 id 透传给登记方");
});

test("缺 cBoundary: 按不接管处理, 登记回退完整定义", () => {
  const { ctx, service } = setup({ withBoundary: false });
  assert.equal(ctx.logs.length, 1);
  assert.match(ctx.logs[0] ?? "", /cBoundary 服务面不可用/);
  assert.equal(ctx.memory?.calls.length, 0);

  for (const registration of memoryRegistrations())
    service.register(registration);
  const root = ctx.host.schemasOf("root");
  const memory = root.find((schema) => schema.name === "c_memory");
  assert.equal(
    memory?.description,
    "记忆读写。action=query 按关键词检索 G / P / S 三级条目; action=note 写入条目; action=delete 按键或按分类删除。",
    "未接管时不收短",
  );
  assert.deepEqual(memory?.parameters, MEMORY_PARAMETERS);

  // 揭示面在未接管时仍可用（服务面照挂）, 但没有门禁。
  assert.equal((ctx.get("cTool") as CTool).rejectedRegistrations().length, 0);
});

test("登记面结构约定: 同名重复登记后者替换; 可用条件不成立不入 catalog", async () => {
  const { ctx, service } = setup();
  service.register(memoryRegistrations()[0]!);
  const replaced = {
    ...memoryRegistrations()[0]!,
    description: "替换后的全文",
  };
  service.register(replaced);

  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory" },
    exec,
  )) as { ok: boolean };
  assert.equal(receipt.ok, true);
  assert.match(
    ctx.memory?.textOf("c-tool:revealed:s1:c_memory") ?? "",
    /替换后的全文/,
    "catalog 条目按后者替换",
  );

  const handle = service.register({
    ...memoryRegistrations()[1]!,
    available: () => false,
  });
  assert.equal(handle.name, "c_memory_retain");
  const before = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory_retain" },
    exec,
  )) as { ok: boolean };
  assert.equal(before.ok, false, "可用条件不成立时未进 catalog");
  assert.equal(ctx.host.namesOf("root").includes("c_memory_retain"), false);
});

test("c_tool_query 查宿主初始工具: 回「是初始工具」, 静态移出与未登记名仍回 catalog 缺失", async () => {
  const { ctx } = setup();
  const query = executorOf(ctx, QUERY_TOOL_NAME);

  const applyPatch = (await query({ name: "apply_patch" }, exec)) as {
    ok: boolean;
    error?: string;
    text?: string;
  };
  assert.equal(applyPatch.ok, false);
  assert.match(applyPatch.error ?? "", /apply_patch 是初始工具/);
  assert.match(applyPatch.text ?? "", /无需揭示/);

  const read = (await query({ name: "read" }, exec)) as { error?: string };
  assert.match(read.error ?? "", /read 是初始工具/);

  // 被静态移出的条件工具不在初始集内，不能被误判为初始工具。
  const denied = (await query({ name: "exit_plan_mode" }, exec)) as {
    error?: string;
  };
  assert.match(denied.error ?? "", /catalog 里没有工具 exit_plan_mode/);

  const missing = (await query({ name: "no_such_tool" }, exec)) as {
    error?: string;
  };
  assert.match(missing.error ?? "", /catalog 里没有工具 no_such_tool/);
});
