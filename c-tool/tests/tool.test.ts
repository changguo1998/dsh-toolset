import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import {
  QUERY_DESCRIPTION,
  QUERY_PARAMETERS,
  QUERY_TOOL_NAME,
} from "../src/tool.ts";
import type { CTool, ToolRegistration } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 装配: 假 ctx（一个根代理）→ apply → 取服务面。 */
function setup(): { ctx: FakeCtx; service: CTool; dispose: () => void } {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
  const dispose = apply(ctx);
  const service = ctx.get("cTool") as CTool | undefined;
  assert.ok(service, "服务面应挂到 ctx");
  return { ctx, service, dispose };
}

/** 一个非初始工具（照 c-memory 的 `c_memory` 形状）。 */
function memoryTool(): ToolRegistration {
  return {
    name: "c_memory",
    description:
      "记忆读写。action=query 按关键词检索三级条目; action=note 写入条目。",
    shortDescription: "记忆读写:检索、写入、删除",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["query", "note"] },
        keyword: { type: "string" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    execute: async (input: unknown): Promise<unknown> => ({
      ok: true,
      input,
    }),
    source: "c-test",
  };
}

/** 取宿主全局层里某个工具的执行面。 */
function executorOf(
  ctx: FakeCtx,
  name: string,
): (input: unknown, exec?: unknown) => Promise<unknown> {
  const definition = ctx.host.global.get(name);
  assert.ok(definition, `工具 ${name} 应已登记`);
  const execute = definition.execute;
  assert.equal(typeof execute, "function");
  return execute as (input: unknown, exec?: unknown) => Promise<unknown>;
}

/** 模型面投影里找一条。 */
function schemaOf(
  ctx: FakeCtx,
  name: string,
  agentId?: string,
): { name: string; description: string; parameters: unknown } | undefined {
  return ctx.host.schemasOf(agentId).find((schema) => schema.name === name);
}

/** 一个标准执行上下文（callId / agent / 会话 id）。 */
const exec = { callId: "call-1", agent: { session: { id: "s1" } } };

test("c_tool_query 以初始工具登记: 模型面保留完整说明与完整参数 schema", () => {
  const { ctx } = setup();
  const schema = schemaOf(ctx, QUERY_TOOL_NAME);
  assert.ok(schema, "查询工具应在模型面");
  assert.equal(schema.description, QUERY_DESCRIPTION, "初始工具不走短说明");
  assert.deepEqual(schema.parameters, QUERY_PARAMETERS);
  assert.deepEqual(QUERY_PARAMETERS["required"], ["name"]);
  assert.equal(QUERY_PARAMETERS["additionalProperties"], false);
  assert.equal(ctx.host.namesOf().includes(QUERY_TOOL_NAME), true);
});

test("c_tool_query 不进 catalog: 自己不需要揭示", async () => {
  const { ctx } = setup();
  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: QUERY_TOOL_NAME },
    exec,
  )) as { ok: boolean; state: string };
  assert.equal(receipt.ok, false);
  assert.equal(receipt.state, "failed");
});

test("查询命中: 写会话授权并按 owner 投递全文, 门禁随后放行", async () => {
  const { ctx, service } = setup();
  service.register(memoryTool());
  const querySchema = schemaOf(ctx, "c_memory");
  assert.ok(querySchema);
  assert.equal(
    querySchema.description,
    "记忆读写:检索、写入、删除 完整说明与参数 schema 经 c_tool_query 查询。",
    "非初始工具模型面只见短说明",
  );
  assert.deepEqual(
    (querySchema.parameters as Record<string, unknown>)["properties"],
    {},
    "参数为宽松占位",
  );

  // 揭示前: 门禁拦。
  const blocked = ctx.boundary?.judge({
    toolName: "c_memory",
    sessionId: "s1",
  });
  assert.equal(blocked?.verdict, "deny");

  const namesBefore = ctx.host.namesOf("root");
  const rejectedBefore = service.rejectedRegistrations().length;

  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory" },
    exec,
  )) as { ok: boolean; state: string; delivered: boolean; text: string };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.state, "revealed");
  assert.equal(receipt.delivered, true);
  assert.match(receipt.text, /已揭示工具 c_memory/);

  const hold = ctx.memory?.textOf("c-tool:revealed:s1:c_memory");
  assert.ok(hold, "全文应投递到保持位");
  const payload = JSON.parse(hold.split("\n")[1] ?? "{}") as {
    description: string;
    input_schema: unknown;
  };
  assert.equal(
    payload.description,
    "记忆读写。action=query 按关键词检索三级条目; action=note 写入条目。",
    "投递的是全文, 不是短说明",
  );
  assert.deepEqual(payload.input_schema, memoryTool().parameters);

  // 揭示后门禁放行; 揭示只投递全文, 不增删工具（工具名集合与被拒登记条数不变）。
  assert.deepEqual(
    ctx.host.namesOf("root"),
    namesBefore,
    "揭示前后宿主工具名集合一致",
  );
  assert.equal(
    service.rejectedRegistrations().length,
    rejectedBefore,
    "揭示不产生被拒登记",
  );
  assert.equal(
    ctx.boundary?.judge({ toolName: "c_memory", sessionId: "s1" }),
    undefined,
  );
  assert.equal(
    ctx.boundary?.judge({ toolName: "c_memory", sessionId: "s2" })?.verdict,
    "deny",
    "授权按会话区分",
  );
});

test("重复查询: 只回已揭示, 不重复投递", async () => {
  const { ctx, service } = setup();
  service.register(memoryTool());
  await executorOf(ctx, QUERY_TOOL_NAME)({ name: "c_memory" }, exec);
  const callsAfterFirst = ctx.memory?.calls.length ?? 0;
  const second = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory" },
    exec,
  )) as { ok: boolean; state: string; delivered: boolean };
  assert.equal(second.ok, true);
  assert.equal(second.state, "already-revealed");
  assert.equal(second.delivered, false);
  assert.equal(ctx.memory?.calls.length, callsAfterFirst, "保持位不再投递");
});

test("未命中的工具名: 回明确失败, 不写授权", async () => {
  const { ctx } = setup();
  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_nope" },
    exec,
  )) as { ok: boolean; state: string; error: string; text: string };
  assert.equal(receipt.ok, false);
  assert.equal(receipt.state, "failed");
  assert.match(receipt.error, /catalog 里没有工具 c_nope/);
  assert.match(receipt.text, /查询失败: c-tool: catalog 里没有工具 c_nope/);
  assert.equal(ctx.memory?.calls.length, 0);
  assert.equal(
    ctx.boundary?.judge({ toolName: "c_nope", sessionId: "s1" }),
    undefined,
    "未登记的名字与门禁无关",
  );
});

test("参数严格校验: 缺 name 或类型不对时抛结构化错误, 不写授权", async () => {
  const { ctx } = setup();
  await assert.rejects(
    () => executorOf(ctx, QUERY_TOOL_NAME)({}, exec),
    (error: unknown) =>
      (error as { code?: string }).code === "TOOL_INVALID_ARGUMENTS",
  );
  await assert.rejects(
    () => executorOf(ctx, QUERY_TOOL_NAME)({ name: 7 }, exec),
    (error: unknown) =>
      (error as { code?: string }).code === "TOOL_INVALID_ARGUMENTS",
  );
  assert.equal(ctx.memory?.calls.length, 0);
});

test("缺会话 id: 回明确失败（揭示按会话记录, 不能写授权）", async () => {
  const { ctx, service } = setup();
  service.register(memoryTool());
  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory" },
    { callId: "call-1" },
  )) as { ok: boolean; error: string };
  assert.equal(receipt.ok, false);
  assert.match(receipt.error, /无法确定会话 id/);
  assert.equal(ctx.memory?.calls.length, 0);
});

test("cMemory 缺席: 揭示仍未失败, 只标 delivered=false", async () => {
  const ctx = new FakeCtx({ agents: [{ id: "root" }], withMemory: false });
  const dispose = apply(ctx);
  const service = ctx.get("cTool") as CTool;
  service.register(memoryTool());
  const receipt = (await executorOf(ctx, QUERY_TOOL_NAME)(
    { name: "c_memory" },
    exec,
  )) as { ok: boolean; delivered: boolean; text: string };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.delivered, false);
  assert.match(receipt.text, /cMemory 不可用/);
  assert.equal(
    ctx.boundary?.judge({ toolName: "c_memory", sessionId: "s1" }),
    undefined,
    "授权照写, 门禁放行",
  );
  dispose();
});
