/**
 * 批 5-a 用例：`scope: "all"` 时子代理作用域一并接管。
 *
 * 判据（`PACKAGES.md` 第 4 节「揭示范围口径」）:
 * - `scope: "root"`（缺省）：只接管根代理，子代理作用域里非初始工具仍是宿主完整说明；
 * - `scope: "all"`：子代理作用域也被接管，模型面说明与根代理一致（都已被精简）；
 * - 初始工具在两种 scope 下都保留完整定义；
 * - 装配后新出现的子代理经 `agent/created` 补做。
 *
 * 边界: 假宿主工具面（`c-tool/tests/fake-ctx.ts`），不起宿主进程。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";

const FULL = "自定义工具。完整说明第二段";
const READ_FULL = "读文件。完整说明第二段";

/** 造一个带根代理与子代理、含一个初始宿主工具（`read`）与一个非初始宿主工具的 ctx。 */
function makeCtx(): FakeCtx {
  const ctx = new FakeCtx({
    agents: [{ id: "root" }, { id: "sub", subagent: true }],
  });
  ctx.host.addTool({
    name: "read",
    description: READ_FULL,
    parameters: { type: "object", properties: { path: { type: "string" } } },
    execute: async () => "ok",
  });
  ctx.host.addTool({
    name: "custom_tool",
    description: FULL,
    parameters: { type: "object", properties: {} },
    execute: async () => "ok",
  });
  return ctx;
}

/** 某作用域里某工具的模型面说明。 */
function descriptionOf(
  ctx: FakeCtx,
  agentId: string | undefined,
  tool: string,
): string | undefined {
  return ctx.host.schemasOf(agentId).find((schema) => schema.name === tool)
    ?.description;
}

test("scope=root（缺省）：只接管根代理，子代理作用域保持完整说明", () => {
  const ctx = makeCtx();
  const dispose = apply(ctx);
  const rootDesc = descriptionOf(ctx, "root", "custom_tool");
  assert.ok(rootDesc !== undefined);
  assert.notEqual(rootDesc, FULL, "根代理被套精简说明");
  assert.equal(descriptionOf(ctx, "sub", "custom_tool"), FULL);
  // 初始工具在根代理作用域保留完整定义
  assert.equal(descriptionOf(ctx, "root", "read"), READ_FULL);
  dispose();
});

test("scope=all：子代理作用域也被接管（与根代理同口径）", () => {
  const ctx = makeCtx();
  const dispose = apply(ctx, { scope: "all" });
  const rootDesc = descriptionOf(ctx, "root", "custom_tool");
  const subDesc = descriptionOf(ctx, "sub", "custom_tool");
  assert.ok(rootDesc !== undefined && subDesc !== undefined);
  assert.notEqual(subDesc, FULL, "子代理也被套精简说明");
  assert.equal(subDesc, rootDesc, "两侧口径一致");
  assert.equal(descriptionOf(ctx, "sub", "read"), READ_FULL);
  dispose();
});

test("scope=all：装配后新出现的子代理经 agent/created 补做（延后到当前宏任务末）", async () => {
  const ctx = makeCtx();
  const dispose = apply(ctx, { scope: "all" });
  const late = ctx.host.createAgent({ id: "sub2", subagent: true });
  assert.equal(descriptionOf(ctx, "sub2", "custom_tool"), FULL);
  for (const entry of ctx.handlers.get("agent/created") ?? []) {
    entry.handler({ agent: late });
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const after = descriptionOf(ctx, "sub2", "custom_tool");
  assert.ok(after !== undefined);
  assert.notEqual(after, FULL, "补做后子代理作用域被接管");
  dispose();
});
