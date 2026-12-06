import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { FreezeState, FROZEN_REASON, REJECTED_LIMIT } from "../src/freeze.ts";
import type { CTool, ToolRegistration } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 装配: 假 ctx（一个根代理）→ apply → 取服务面。 */
function setup(): {
  ctx: FakeCtx;
  service: CTool;
  dispose: () => void;
} {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
  const dispose = apply(ctx);
  const service = ctx.get("cTool") as CTool | undefined;
  assert.ok(service, "服务面应挂到 ctx");
  return { ctx, service, dispose };
}

/** 造一份登记声明。 */
function registrationOf(name: string): ToolRegistration {
  return {
    name,
    description: `${name} 的完整说明`,
    parameters: { type: "object", properties: {}, additionalProperties: true },
    execute: async (): Promise<unknown> => "ok",
    source: "c-test",
  };
}

/** 直接调用宿主全局层里某个工具的执行面（绕过模型面, 用例专用）。 */
async function callTool(
  ctx: FakeCtx,
  name: string,
  args: unknown,
  exec?: unknown,
): Promise<unknown> {
  const definition = ctx.host.global.get(name);
  assert.ok(definition, `工具 ${name} 应已登记进宿主全局层`);
  const execute = definition.execute;
  assert.equal(typeof execute, "function", `工具 ${name} 应有执行面`);
  return await (
    execute as (input: unknown, hostExec?: unknown) => Promise<unknown>
  )(args, exec);
}

test("冻结前登记成功: 进 catalog 与宿主全局层, 撤销后恢复", () => {
  const { ctx, service } = setup();
  const handle = service.register(registrationOf("c_before"));
  assert.equal(handle.name, "c_before");
  assert.ok(
    ctx.host.namesOf().includes("c_before"),
    "冻结前登记应出现在宿主工具名集合里",
  );
  handle.dispose();
  assert.equal(ctx.host.namesOf().includes("c_before"), false, "注销即移除");
  assert.deepEqual(service.rejectedRegistrations(), []);
});

test("首条 user/message 之前不冻结: 其它事件不触发", async () => {
  const { ctx, service } = setup();
  await ctx.emitSessionEvent({ id: "s1" }, { type: "assistant/message" });
  await ctx.emitSessionEvent({ id: "s1" }, { type: "step/start" });
  const handle = service.register(registrationOf("c_still-ok"));
  assert.ok(ctx.host.namesOf().includes("c_still-ok"));
  assert.deepEqual(service.rejectedRegistrations(), []);
  handle.dispose();
});

test("冻结后登记: 忽略 + 告警恰一次 + 可 dispose 空句柄 + 写一条被拒登记", async () => {
  const { ctx, service } = setup();
  const before = service.register(registrationOf("c_early"));
  const namesBefore = ctx.host.namesOf();
  const logsBefore = ctx.logs.length;

  await ctx.emitSessionEvent({ id: "s1" }, { type: "user/message" });

  const at = Date.now();
  const handle = service.register(registrationOf("c_late"));
  assert.equal(handle.name, "c_late", "空句柄回显尝试登记的工具名");
  assert.deepEqual(ctx.host.namesOf(), namesBefore, "宿主工具名集合不变");
  assert.equal(ctx.logs.length, logsBefore + 1, "告警恰一条");

  const rejected = service.rejectedRegistrations();
  assert.equal(rejected.length, 1);
  const record = rejected[0];
  assert.equal(record?.name, "c_late");
  assert.equal(record?.source, "c-test");
  assert.equal(record?.reason, FROZEN_REASON);
  assert.equal(typeof record?.at, "number");
  assert.ok((record?.at ?? 0) >= at, "记录时刻不早于拒绝时刻");

  // 空句柄 dispose 无副作用: 再登记仍是空句柄, 工具面与被拒记录只按次数增加。
  handle.dispose();
  const again = service.register(registrationOf("c_later"));
  again.dispose();
  assert.deepEqual(ctx.host.namesOf(), namesBefore);
  assert.equal(
    service.rejectedRegistrations().length,
    2,
    "每次尝试写一条被拒登记",
  );
  assert.equal(ctx.logs.length, logsBefore + 1, "第二次尝试不再告警");

  before.dispose();
  assert.deepEqual(
    ctx.host.namesOf(),
    namesBefore.filter((name) => name !== "c_early"),
  );
});

test("冻结后登记不入 catalog: 揭示查不到被拒的工具, 冻结前的工具仍可揭示", async () => {
  const { ctx, service } = setup();
  service.register(registrationOf("c_early"));
  await ctx.emitSessionEvent({ id: "s1" }, { type: "user/message" });
  service.register(registrationOf("c_late"));

  const exec = { callId: "c1", agent: { session: { id: "s1" } } };
  const rejectedReceipt = (await callTool(
    ctx,
    "c_tool_query",
    { name: "c_late" },
    exec,
  )) as {
    ok: boolean;
    error?: string;
  };
  assert.equal(rejectedReceipt.ok, false, "被拒登记的工具不在 catalog 里");
  assert.match(rejectedReceipt.error ?? "", /catalog 里没有工具 c_late/);

  const accepted = (await callTool(
    ctx,
    "c_tool_query",
    { name: "c_early" },
    exec,
  )) as {
    ok: boolean;
    state?: string;
  };
  assert.equal(accepted.ok, true);
  assert.equal(accepted.state, "revealed");
});

test("冻结态与上限: 超过 REJECTED_LIMIT 丢最早的记录", async () => {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
  const dispose = apply(ctx);
  await ctx.emitSessionEvent({ id: "s1" }, { type: "user/message" });
  const service = ctx.get("cTool") as CTool;
  for (let index = 0; index < REJECTED_LIMIT + 3; index += 1)
    service.register(registrationOf(`c_late_${index}`));
  const rejected = service.rejectedRegistrations();
  assert.equal(rejected.length, REJECTED_LIMIT);
  assert.equal(rejected[0]?.name, "c_late_3");
  assert.equal(rejected.at(-1)?.name, `c_late_${REJECTED_LIMIT + 2}`);
  dispose();
});

test("FreezeState 单元: 幂等冻结、字段快照、清空保留冻结态", () => {
  const freeze = new FreezeState();
  assert.equal(freeze.frozen, false);
  assert.equal(freeze.freeze("s1", 1000), true);
  assert.equal(freeze.freeze("s2", 2000), false);
  assert.equal(freeze.frozen, true);
  assert.equal(freeze.frozenAt, 1000);
  assert.equal(freeze.frozenBy, "s1");
  freeze.reject({ name: "x", source: "s", reason: "r", at: 7 });
  const snapshot = freeze.rejected();
  assert.deepEqual(snapshot, [{ name: "x", source: "s", at: 7, reason: "r" }]);
  (snapshot[0] as { name: string }).name = "改副本";
  assert.equal(freeze.rejected()[0]?.name, "x", "返回副本");
  freeze.clear();
  assert.deepEqual(freeze.rejected(), []);
  assert.equal(freeze.frozen, true, "清空记录不解除冻结");
});
