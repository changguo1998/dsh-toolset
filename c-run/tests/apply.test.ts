/**
 * 装配与卸载用例(PLAN 第 3 节第 12 步)。
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { apply, name, provide, type CRun } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";
import { HAS_BASH, makeTempDir, removeTempDir } from "./helpers.ts";

test("apply 挂服务面、登记工具、注册判别并挂 ctx.effect", () => {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.equal(name, "c-run");
  assert.deepEqual(provide, ["cRun"]);

  const service = ctx.services.get("cRun");
  assert.ok(service !== undefined);
  assert.equal(typeof (service as CRun).exec, "function");

  assert.equal(ctx.tool?.registrations.length, 1);
  assert.equal(ctx.tool?.registrations[0]?.name, "c_run");
  assert.equal(ctx.boundary?.registrations.length, 1);
  assert.equal(ctx.boundary?.registrations[0]?.id, "c-run:interpreter");
  assert.equal(ctx.effects.length, 1);
  dispose();
});

test("卸载幂等: 注销工具与判别, 二次调用无副作用", () => {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  dispose();
  assert.equal(ctx.tool?.registrations.length, 0);
  assert.equal(ctx.boundary?.registrations.length, 0);
  dispose();
  assert.equal(ctx.tool?.registrations.length, 0);
  assert.equal(ctx.boundary?.registrations.length, 0);
});

test("ctx.effect 上的撤销函数同样幂等", () => {
  const ctx = new FakeCtx();
  apply(ctx);
  const effect = ctx.effects[0];
  assert.ok(effect !== undefined);
  effect();
  effect();
  assert.equal(ctx.tool?.registrations.length, 0);
  assert.equal(ctx.boundary?.registrations.length, 0);
});

test("极简 ctx: 属性挂载服务面并暴露 cRunDispose", () => {
  const ctx = new FakeCtx({ withProvide: false, withEffect: false });
  const dispose = apply(ctx);
  const record = ctx as unknown as Record<string, unknown>;
  assert.equal(typeof (record["cRun"] as CRun | undefined)?.exec, "function");
  assert.equal(typeof record["cRunDispose"], "function");
  dispose();
});

test(
  "缺 cTool 与 cBoundary 时只告警, 服务面照常可用",
  { skip: !HAS_BASH },
  async () => {
    const ctx = new FakeCtx({ withTool: false, withBoundary: false });
    const dispose = apply(ctx);
    const service = ctx.services.get("cRun") as CRun;
    const result = await service.exec({
      script: "echo still-works",
      language: "bash",
      approval: "never",
    });
    assert.equal(result.stdout.trim(), "still-works");
    const logs = ctx.logs.join("\n");
    assert.match(logs, /cTool 不可用/);
    assert.match(logs, /cBoundary 不可用/);
    dispose();
  },
);

test("畸形 ctx 只告警并返回卸载函数", () => {
  const dispose = apply(null);
  assert.equal(typeof dispose, "function");
  dispose();
});

test("配置非法时回退缺省并告警, 装配继续", () => {
  const ctx = new FakeCtx();
  const dispose = apply(ctx, { approval: "always" as unknown as "never" });
  assert.equal(ctx.services.has("cRun"), true);
  assert.ok(ctx.logs.some((line) => line.includes("approval")));
  dispose();
});

test("apply 传入配置生效(ask 缺省)", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const dispose = apply(ctx, { approval: "ask" });
  const service = ctx.services.get("cRun") as CRun;
  const result = await service.exec({
    script: "echo configured",
    language: "bash",
    agent: { session: { id: "s-ask" } },
  });
  assert.equal(result.stdout.trim(), "configured");
  assert.equal(ctx.approval?.requests.length, 1);
  dispose();
});

test("工具执行经服务面并把异常转结构化回执", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  const tool = ctx.tool?.registrations[0];
  assert.ok(tool !== undefined);
  const ok = (await tool.execute(
    { script: "echo tool-face", language: "bash", approval: "never" },
    { sessionId: "s-9" },
  )) as { ok?: boolean; stdout?: string };
  assert.equal(ok.ok, true);
  assert.equal(ok.stdout?.trim(), "tool-face");

  if (ctx.approval !== undefined) ctx.approval.outcome = "rejected";
  const failed = (await tool.execute({
    script: "echo x",
    language: "bash",
    approval: "ask",
    agent: { session: { id: "s-ask" } },
  })) as { ok?: boolean; error?: string };
  assert.equal(failed.ok, false);
  assert.match(failed.error ?? "", /审批未通过/);
  dispose();
});

test("会话 id 经工具面记下, 溢写落会话目录", { skip: !HAS_BASH }, async () => {
  const sessionRoot = makeTempDir();
  try {
    const ctx = new FakeCtx({ sessionRoot });
    const dispose = apply(ctx, { maxOutputChars: 10 });
    const tool = ctx.tool?.registrations[0];
    assert.ok(tool !== undefined);
    const receipt = (await tool.execute(
      {
        script:
          "i=0; while [ $i -lt 5 ]; do printf 'qqqqqqqqqq'; i=$((i+1)); done",
        language: "bash",
        approval: "never",
      },
      { sessionId: "sess-7" },
    )) as { overflowPath?: string };
    assert.ok(receipt.overflowPath !== undefined);
    assert.ok(receipt.overflowPath.includes(join("sess-7", "c-run", "tmp")));
    dispose();
  } finally {
    removeTempDir(sessionRoot);
  }
});
