/**
 * 用例：装配与卸载（服务面挂载、工具登记与就绪重试、极简 ctx 兜底、缺面告警、幂等）。
 *
 * 判据: `apply` 经 `ctx.provide` 挂 `cChannel` 并把撤销动作挂 `ctx.effect`; 工具面缺时告警
 *   一次并等 `ready` 再试一次; 极简 ctx（无 `provide` / `effect`）退回属性挂载并暴露
 *   `cChannelDispose`; 装配期缺 cSync 只告警一次、不抛; 撤销两次无副作用。口径见
 *   `PLAN.md` 第 3 节第 9 条与第 4 节第 3 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, inject, name, provide } from "../src/index.ts";
import {
  FakeCSync,
  FakeSessions,
  FakeToolRegistrar,
  makeCtx,
  topSession,
} from "./helpers/fakes.ts";

/** 造一套能让服务面跑起来的假面。 */
function makeHost(options: { sync?: FakeCSync; tool?: boolean } = {}) {
  const sync = options.sync ?? new FakeCSync();
  const sessions = new FakeSessions({ "s-root": topSession("s-root") });
  const registrar = new FakeToolRegistrar();
  const services: Record<string, unknown> = { cSync: sync, sessions };
  if (options.tool !== false) services["cTool"] = registrar;
  const ctx = makeCtx({ services });
  return { ctx, sync, sessions, registrar };
}

const CONFIG = { sessionId: "s-root", keyPrefix: "test/inbox/" };

/** 等异步卸载流程落定（effect 里的卸载是异步的, 只能等一轮宏任务）。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

/** 依次执行全部撤销动作（两遍, 验幂等）。 */
async function disposeAll(
  ctx: ReturnType<typeof makeHost>["ctx"],
): Promise<void> {
  for (const dispose of ctx.effects) dispose();
  await settle();
  for (const dispose of ctx.effects) dispose();
  await settle();
}

test("bundle 声明: 条目名、服务面与依赖声明", () => {
  assert.equal(name, "c-channel");
  assert.deepEqual(provide, ["cChannel"]);
  // cordis `inject` 只接受服务名数组（全部就绪才激活）, 不再有 required / optional 分栏。
  assert.deepEqual(inject, ["cSync", "cTool"]);
});

test("畸形 ctx: 只告警, 不抛错", () => {
  assert.doesNotThrow(() => apply(null));
  assert.doesNotThrow(() => apply("ctx"));
});

test("装配: 服务面挂上 cChannel, 工具登记 c_channel, 撤销动作挂 effect", async () => {
  const { ctx, registrar } = makeHost();
  apply(ctx.ctx, CONFIG);
  assert.ok(ctx.provided.get("cChannel") !== undefined);
  assert.deepEqual(
    registrar.tools.map((tool) => tool.name),
    ["c_channel"],
  );
  assert.equal(ctx.effects.length, 2, "工具注销 + 服务面卸载各一个");

  // 服务面可用: 装完后能直接投递给在线目标。
  const service = ctx.provided.get("cChannel") as {
    send(input: unknown): Promise<string>;
  };
  const peerSync = ctx.services.get("cSync") as FakeCSync;
  peerSync.aliases.push({ alias: "A1", sessionId: "s-peer", online: true });
  const id = await service.send({ target: "A1", text: "装配后投递" });
  assert.equal(typeof id, "string");

  await disposeAll(ctx);
  assert.equal(peerSync.handles.size, 0, "卸载后句柄全部释放");
});

test("工具面晚就位: 告警一次并等 ready 再登记", async () => {
  const { ctx } = makeHost({ tool: false });
  const registrar = new FakeToolRegistrar();
  apply(ctx.ctx, CONFIG);
  assert.equal(registrar.tools.length, 0);
  const warnings = ctx.logs.filter((line) => /cTool 未就绪/u.test(line));
  assert.equal(warnings.length, 1);
  assert.match(
    warnings[0] ?? "",
    /^\[c-channel\] warn: cTool 未就绪/u,
    "宿主 logger 下只保留一个 [c-channel] 前缀",
  );

  ctx.services.set("cTool", registrar);
  ctx.emit("ready");
  assert.deepEqual(
    registrar.tools.map((tool) => tool.name),
    ["c_channel"],
  );
  ctx.emit("ready");
  assert.equal(registrar.tools.length, 1, "重复就绪信号不重复登记");
  await disposeAll(ctx);
});

test("工具面一直缺: 就绪后重试仍缺, 全程只告警一次", async () => {
  const { ctx } = makeHost({ tool: false });
  apply(ctx.ctx, CONFIG);
  ctx.emit("ready");
  ctx.emit("ready");
  assert.equal(ctx.logs.filter((line) => /cTool 未就绪/u.test(line)).length, 1);
  await disposeAll(ctx);
});

test("极简 ctx: 无 provide / effect 时退回属性挂载并暴露 cChannelDispose", async () => {
  const sync = new FakeCSync();
  const sessions = new FakeSessions({ "s-root": topSession("s-root") });
  const registrar = new FakeToolRegistrar();
  const ctx = makeCtx({
    services: { cSync: sync, sessions, cTool: registrar },
    withSignature: { provide: false, effect: false, on: false, logger: false },
  });
  apply(ctx.ctx, CONFIG);
  assert.ok(ctx.props.get("cChannel") !== undefined);
  const dispose = ctx.props.get("cChannelDispose");
  assert.equal(typeof dispose, "function");
  (dispose as () => void)();
  await settle();
  assert.equal(sync.handles.size, 0);
});

test("缺 cSync: 装配期只告警一次, 服务面照常挂上（调用时回明示例外）", async () => {
  const sessions = new FakeSessions({ "s-root": topSession("s-root") });
  const ctx = makeCtx({ services: { sessions } });
  assert.doesNotThrow(() => apply(ctx.ctx, CONFIG));
  const service = ctx.provided.get("cChannel") as {
    send(input: unknown): Promise<string>;
  };
  await assert.rejects(
    service.send({ target: "A1", text: "喂" }),
    (error: unknown) =>
      error instanceof Error && /^c-channel:/u.test(error.message),
  );
  await disposeAll(ctx);
});

test("配置非法: 装配期告警并回退缺省", async () => {
  const { ctx } = makeHost();
  apply(ctx.ctx, {
    pollIntervalMs: -5,
    maxMessageChars: 0,
    keyPrefix: "  ",
  } as never);
  const warnings = ctx.logs.filter((line) => /配置项/u.test(line));
  assert.equal(warnings.length, 3);
  for (const line of warnings) {
    assert.match(
      line,
      /^\[c-channel\] warn: 配置项/u,
      "宿主 logger 下只保留一个 [c-channel] 前缀",
    );
  }
  await disposeAll(ctx);
});

test("启动: 装配后写启动位并起后台拉取", async () => {
  const { ctx, sync } = makeHost();
  apply(ctx.ctx, CONFIG);
  await settle();
  assert.deepEqual(sync.signalOf("test/inbox/s-root"), { epoch: sync.now() });
  assert.equal(sync.clock.pending, 1, "后台拉取的 interval 句柄在");
  await disposeAll(ctx);
  assert.equal(sync.clock.pending, 0);
  assert.equal(sync.handles.size, 0);
});
