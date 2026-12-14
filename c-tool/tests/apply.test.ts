import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { GATE_ID } from "../src/gate.ts";
import { QUERY_TOOL_NAME } from "../src/tool.ts";
import type { CTool, ToolRegistration } from "../src/index.ts";
import { FakeCtx, FakeHost } from "./fake-ctx.ts";

/**
 * 机制用例统一给空名单：缺省名单（12 个初始工具 + 6 个条件豁免）另有专门用例覆盖，
 * 否则 `initialTools 未命中任何工具` 之类的告警会串进机制断言。
 */
const EMPTY_LISTS = { initialTools: [], plainWhenTools: [] } as const;

/** 造一个带工具的假宿主 ctx。 */
function makeCtx(
  options: { withBoundary?: boolean; withTools?: boolean } = {},
): FakeCtx {
  const ctx = new FakeCtx({
    agents: [{ id: "root" }, { id: "sub", subagent: true }],
    ...(options.withBoundary === false ? { withBoundary: false } : {}),
    ...(options.withTools === false ? { withTools: false } : {}),
  });
  ctx.host.addTool({
    name: "bash",
    description: "执行命令。完整细节\n第二段",
    parameters: { type: "object", properties: { command: { type: "string" } } },
    execute: async (args: unknown) => ({ ran: args }),
  });
  ctx.host.addTool({
    name: "web_search",
    description: "联网检索。条件工具细节",
    parameters: { type: "object", properties: { query: { type: "string" } } },
    execute: async () => "searched",
  });
  ctx.host.conditional.add("web_search");
  return ctx;
}

/** 一个非初始工具声明。 */
function toolOf(name: string): ToolRegistration {
  return {
    name,
    description: `${name} 的完整说明\n第二行细节`,
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute: async (): Promise<unknown> => `${name}-ok`,
    source: "c-test",
  };
}

test("装配成功: 服务面、门禁与 c_tool_query 就位, 无告警", () => {
  const ctx = makeCtx();
  const before = ctx.host.schemasOf("root");
  const dispose = apply(ctx, EMPTY_LISTS);

  assert.ok(ctx.get("cTool"), "服务面应挂到 ctx");
  assert.equal(ctx.logs.length, 0, `不应告警, 实际: ${ctx.logs.join(" | ")}`);
  assert.deepEqual(
    ctx.boundary?.registrations.map(
      (item) => `${item.id}/${item.use}/${item.stage}`,
    ),
    [`${GATE_ID}/judge/pre-execute`],
  );
  assert.ok(
    ctx.host.namesOf("root").includes(QUERY_TOOL_NAME),
    "查询工具应在根代理模型面",
  );
  assert.equal(ctx.host.namesOf("root").includes("web_search"), false);

  const bashRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "bash");
  assert.match(bashRoot?.description ?? "", /c_tool_query/);
  assert.notDeepEqual(ctx.host.schemasOf("root"), before);
  // 子代理不动: bash / web_search 的呈现与接管前一致（c_tool_query 是本包全局登记, 子代理也见）。
  for (const name of ["bash", "web_search"]) {
    assert.deepEqual(
      ctx.host.schemasOf("sub").find((schema) => schema.name === name),
      before.find((schema) => schema.name === name),
      `子代理的 ${name} 呈现不变`,
    );
  }
  dispose();
});

test("缺 cBoundary: 整体不接管, 只告警一条, 工具面保持宿主默认", () => {
  const ctx = makeCtx({ withBoundary: false });
  const before = ctx.host.schemasOf("root");
  const dispose = apply(ctx, EMPTY_LISTS);
  assert.equal(
    ctx.logs.length,
    1,
    `应恰一条告警, 实际: ${ctx.logs.join(" | ")}`,
  );
  assert.match(ctx.logs[0] ?? "", /cBoundary 服务面不可用/);
  assert.deepEqual(ctx.host.schemasOf("root"), before, "工具面保持默认");

  // 未接管时登记按宿主默认落完整定义。
  const service = ctx.get("cTool") as CTool;
  service.register(toolOf("c_fallback"));
  const schema = ctx.host
    .schemasOf("root")
    .find((item) => item.name === "c_fallback");
  assert.equal(schema?.description, "c_fallback 的完整说明\n第二行细节");
  dispose();
  assert.equal(ctx.host.namesOf("root").includes("c_fallback"), false);
});

test("缺宿主工具服务: 整体不接管, 只告警一条", () => {
  const ctx = makeCtx({ withTools: false });
  const dispose = apply(ctx, EMPTY_LISTS);
  const toolWarnings = ctx.logs.filter((line) => /工具服务不可用/.test(line));
  assert.equal(toolWarnings.length, 1, ctx.logs.join(" | "));
  assert.equal(ctx.boundary?.registrations.length, 0);
  dispose();
});

test("门禁注册失败: 整体不接管, 只告警一条, 已装影子回退", () => {
  const ctx = makeCtx();
  assert.ok(ctx.boundary);
  ctx.boundary.failRegister = true;
  const before = ctx.host.schemasOf("root");
  const dispose = apply(ctx, EMPTY_LISTS);
  assert.equal(
    ctx.logs.length,
    1,
    `应恰一条告警, 实际: ${ctx.logs.join(" | ")}`,
  );
  assert.match(ctx.logs[0] ?? "", /宿主工具面接入失败/);
  assert.deepEqual(ctx.host.schemasOf("root"), before, "影子已回退");
  dispose();
});

test("残留失败: 整体不接管, 只告警一条, 静态移出已回退", () => {
  const ctx = makeCtx();
  ctx.host.leakDeny = true;
  const before = ctx.host.schemasOf("root");
  const dispose = apply(ctx, EMPTY_LISTS);
  assert.equal(
    ctx.logs.length,
    1,
    `应恰一条告警, 实际: ${ctx.logs.join(" | ")}`,
  );
  assert.match(ctx.logs[0] ?? "", /仍有残留: web_search/);
  assert.deepEqual(ctx.host.schemasOf("root"), before);
  assert.equal(ctx.host.layers.get("root")?.deny.size, 0, "静态移出已撤销");
  assert.equal(ctx.boundary?.registrations.length, 0);
  dispose();
});

test("卸载恢复原状: 工具面回到接管前, 门禁摘除, 登记工具移除", () => {
  const ctx = makeCtx();
  const before = ctx.host.schemasOf("root");
  const dispose = apply(ctx, EMPTY_LISTS);
  const service = ctx.get("cTool") as CTool;
  service.register(toolOf("c_extra"));
  assert.ok(ctx.host.namesOf("root").includes("c_extra"));
  dispose();
  assert.deepEqual(ctx.host.schemasOf("root"), before);
  assert.equal(ctx.boundary?.registrations.length, 0);
  assert.equal(ctx.host.namesOf("root").includes("c_extra"), false);
});

test("卸载后登记按冻结口径忽略（服务面已失效）", () => {
  const ctx = makeCtx();
  const dispose = apply(ctx, EMPTY_LISTS);
  const service = ctx.get("cTool") as CTool;
  dispose();
  const handle = service.register(toolOf("c_after"));
  handle.dispose();
  assert.equal(ctx.host.namesOf("root").includes("c_after"), false);
  assert.equal(service.rejectedRegistrations().length, 1);
});

test("配置: enabled=false 不挂服务面; scope=all 照常接管且不再告警未实现", () => {
  const disabled = makeCtx();
  apply(disabled, { enabled: false });
  assert.equal(disabled.get("cTool"), undefined);
  assert.equal(disabled.boundary?.registrations.length, 0);

  const scoped = makeCtx();
  const dispose = apply(scoped, { scope: "all" });
  assert.equal(
    scoped.logs.filter((line) => /scope=all 尚未实现/.test(line)).length,
    0,
    "scope=all 已实现，不再告警",
  );
  assert.equal(scoped.boundary?.registrations.length, 1);
  dispose();
});

test("配置非法: 回退缺省并逐项告警一次", () => {
  const ctx = makeCtx();
  const dispose = apply(ctx, {
    scope: "wide",
    initialTools: "bash",
    plainWhenTools: [1, "web_search"],
  } as unknown as Parameters<typeof apply>[1]);
  const text = ctx.logs.join(" | ");
  assert.match(text, /scope 只能是 root \/ all/);
  assert.match(text, /initialTools 不是数组/);
  assert.match(text, /plainWhenTools 含非法项/);
  assert.equal(
    ctx.logs.filter((line) => /scope 只能是 root/.test(line)).length,
    1,
    "同一原因不重复告警",
  );
  dispose();
});

test("缺 ctx.on: 冻结不生效但登记面与门禁照常, 告警一次", () => {
  const ctx = makeCtx();
  Object.defineProperty(ctx, "on", { value: undefined });
  const dispose = apply(ctx, EMPTY_LISTS);
  assert.equal(
    ctx.logs.filter((line) => /ctx\.on 不可用/.test(line)).length,
    1,
  );
  assert.equal(ctx.boundary?.registrations.length, 1);
  dispose();
});

test("事件订阅: 首条 user/message 后服务面拒绝登记", async () => {
  const ctx = makeCtx();
  const dispose = apply(ctx, EMPTY_LISTS);
  const service = ctx.get("cTool") as CTool;
  const seen: FakeHost = ctx.host;
  await ctx.emitSessionEvent({ id: "s1" }, { type: "user/message" });
  const handle = service.register(toolOf("c_late"));
  handle.dispose();
  assert.equal(seen.namesOf("root").includes("c_late"), false);
  assert.equal(service.rejectedRegistrations().length, 1);
  dispose();
});
