/**
 * 用例：装配与卸载（`apply`）。
 *
 * 判据: 声明只有 `name` 与 `inject`（无服务面）; `apply` 登记一个 `c_group` 并把卸载动作挂
 *   `ctx.effect`, 返回幂等卸载函数; 缺 `cTool` 只告警一次、不登记工具; 缺 `cSync` /
 *   `cChannel` 时工具照常登记, 执行写操作回明确错误回执; 极简 ctx 无 `effect` 时把卸载函数
 *   挂到 `cGroupDispose`; 畸形 ctx 只告警不抛。口径见 `PLAN.md` 第 5 节与 `README.md`。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, inject, name } from "../src/index.ts";
import {
  FakeChannel,
  FakeClock,
  FakeToolRegistrar,
  makeCtx,
} from "./helpers/fakes.ts";

/** 造一套可装配的假宿主面。 */
function makeHost(
  options: {
    readonly tool?: boolean;
    readonly sync?: boolean;
    readonly channel?: boolean;
    readonly withEffect?: boolean;
  } = {},
) {
  const channel = new FakeChannel(new FakeClock());
  channel.addTarget("s-a", { alias: "A1" });
  const registrar = new FakeToolRegistrar();
  const services: Record<string, unknown> = {};
  if (options.tool !== false) services["cTool"] = registrar;
  if (options.sync !== false) services["cSync"] = { aliasList: async () => [] };
  if (options.channel !== false) services["cChannel"] = channel;
  const fake = makeCtx({
    services,
    ...(options.withEffect === false ? { withEffect: false } : {}),
  });
  return { ...fake, channel, registrar };
}

test("bundle 声明: 条目名与依赖声明, 无服务面", () => {
  assert.equal(name, "c-group");
  // cordis `inject` 只接受服务名数组（全部就绪才激活）, 不再有 required / optional 分栏。
  assert.deepEqual(inject, ["cSync", "cChannel", "cSpawn", "cTool"]);
});

test("畸形 ctx: 只告警, 不抛, 回可用的卸载函数", () => {
  for (const ctx of [null, undefined, "ctx", 42]) {
    const dispose = apply(ctx);
    assert.equal(typeof dispose, "function");
    assert.doesNotThrow(() => {
      dispose();
      dispose();
    });
  }
});

test("装配: 登记 c_group 与挂卸载, 卸载幂等", async () => {
  const host = makeHost();
  const dispose = apply(host.ctx);
  assert.deepEqual(
    host.registrar.tools.map((tool) => tool.name),
    ["c_group"],
  );
  assert.equal(host.registrar.tools[0]?.source, "c-group");
  assert.equal(host.effects.length, 1, "卸载动作挂到 ctx.effect");

  const created = (await host.registrar.exec("c_group", {
    action: "create",
    group: "g1",
  })) as Record<string, unknown>;
  assert.equal(created["ok"], true);
  assert.match(String(created["text"]), /本进程内有效/u);

  dispose();
  dispose();
  assert.deepEqual(host.registrar.disposed, ["c_group"]);
  assert.doesNotThrow(() => {
    for (const effect of host.effects) effect();
  });
});

test("缺 cTool: 只告警一次、不登记工具, 卸载函数仍可用", () => {
  const host = makeHost({ tool: false });
  const dispose = apply(host.ctx);
  assert.equal(host.registrar.tools.length, 0);
  const warnings = host.logs.filter((line) => /cTool 未就绪/u.test(line));
  assert.equal(warnings.length, 1, "缺 cTool 只告警一次");
  assert.match(
    warnings[0] ?? "",
    /^\[c-group\] warn: cTool 未就绪/u,
    "宿主 logger 下只保留一个 [c-group] 前缀",
  );
  assert.doesNotThrow(() => {
    dispose();
    dispose();
  });
});

test("cTool 拒绝登记: 告警一次, 不抛到宿主", () => {
  const host = makeHost();
  host.registrar.failRegister = true;
  assert.doesNotThrow(() => {
    apply(host.ctx);
  });
  const warnings = host.logs.filter((line) => /c_group 登记失败/u.test(line));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /^\[c-group\] warn: c_group 登记失败/u);
});

test("缺 cSync / cChannel: 工具照常登记, 执行时回明确错误回执", async () => {
  const host = makeHost({ sync: false, channel: false });
  apply(host.ctx);
  assert.deepEqual(
    host.registrar.tools.map((tool) => tool.name),
    ["c_group"],
  );

  const created = (await host.registrar.exec("c_group", {
    action: "create",
    group: "g-local",
  })) as Record<string, unknown>;
  assert.equal(created["ok"], true, "纯内存动作不受缺面影响");

  const added = (await host.registrar.exec("c_group", {
    action: "add-member",
    group: "g-local",
    member: "A1",
  })) as Record<string, unknown>;
  assert.equal(added["ok"], false);
  assert.equal(added["code"], "unavailable");
  assert.match(String(added["error"]), /cChannel 未就绪/u);

  const settled = (await host.registrar.exec("c_group", {
    action: "settle",
    group: "g-local",
  })) as Record<string, unknown>;
  assert.equal(settled["ok"], true, "空组结算不受缺面影响");
});

test("极简 ctx 无 effect: 卸载函数挂到 cGroupDispose", () => {
  const host = makeHost({ withEffect: false });
  const dispose = apply(host.ctx);
  assert.equal(host.props.get("cGroupDispose"), dispose);
  assert.doesNotThrow(() => {
    dispose();
    dispose();
  });
});
