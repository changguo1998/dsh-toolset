/**
 * 批 5-b 用例：揭示授权落 S 级、重启后读回。
 *
 * 判据（用户 2026-12-14 裁定「已授权工具列表在退出时记录到 S 级, 重启后加载」）:
 * - 揭示成功即把该会话已揭示的工具名写进 cMemory S 级（分类 `c-tool` / 键
 *   `revealed-tools`，正文是工具名 JSON 数组）：宿主异常退出不发 `session/disposed`
 *   时也不丢授权（2026-12-14 真机复现后补，方案「揭示成功即写 S 级」）；
 * - 重复查询不重复写；
 * - 会话释放（`session/disposed`）时再写一次，卸载时同样写一次；
 * - 重新装配后首见该会话时从 S 级读回，授权集合恢复（重启不必重新揭示）；
 * - cMemory 缺写口 / 读口时只告警一次，进程内授权照常。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { GRANT_CATEGORY, GRANT_KEY, RevealGrants } from "../src/reveal.ts";
import { grantNamesOf, loadGrants, persistGrants } from "../src/reveal.ts";
import { Catalog } from "../src/catalog.ts";
import { FakeCtx, FakeMemory } from "./fake-ctx.ts";

/** 造一个 c-tool ctx（带假 cMemory）。 */
function makeCtx(): FakeCtx {
  const ctx = new FakeCtx();
  ctx.host.addTool({
    name: "bash",
    description: "执行命令。完整说明第二段",
    parameters: { type: "object", properties: { command: { type: "string" } } },
    execute: async () => "ok",
  });
  ctx.host.addTool({
    name: "secret_tool",
    description: "敏感工具。完整说明第二段",
    parameters: { type: "object", properties: {} },
    execute: async () => "ok",
  });
  return ctx;
}

/** 取 S 级正文（该会话）。 */
function sTextOf(memory: FakeMemory | undefined, sessionId: string): unknown {
  if (memory === undefined) return undefined;
  const raw = memory.entries.get(
    FakeMemory.entryKey({
      level: "S",
      category: GRANT_CATEGORY,
      key: GRANT_KEY,
      sessionId,
    }),
  );
  return raw === undefined ? undefined : JSON.parse(raw);
}

test("grantNamesOf：解析工具名清单，形状不符回空", () => {
  assert.deepEqual(
    grantNamesOf([{ text: '["a","b","a"]' }, { text: "不是 JSON" }, "x"]),
    ["a", "b"],
  );
  assert.deepEqual(grantNamesOf(undefined), []);
});

test("persistGrants / loadGrants：写 S 级后能读回", async () => {
  const memory = new FakeMemory();
  const grants = new RevealGrants();
  const deps = {
    grants,
    catalog: new Catalog(),
    memory: () => memory,
    warnOnce: () => undefined,
  };
  grants.grant("sess-1", "secret_tool");
  persistGrants(deps, "sess-1");
  assert.deepEqual(sTextOf(memory, "sess-1"), ["secret_tool"]);

  const restarted = new RevealGrants();
  const loaded = await loadGrants({ ...deps, grants: restarted }, "sess-1");
  assert.equal(loaded, 1);
  assert.equal(restarted.has("sess-1", "secret_tool"), true);
});

test("缺 S 级写口：只告警一次，进程内授权照常", () => {
  const warnings: string[] = [];
  const memory = { memorize: () => undefined } as unknown as FakeMemory;
  const grants = new RevealGrants();
  grants.grant("sess-1", "secret_tool");
  const deps = {
    grants,
    catalog: new Catalog(),
    memory: () => memory,
    warnOnce: (key: string) => warnings.push(key),
  };
  persistGrants(deps, "sess-1");
  persistGrants(deps, "sess-1");
  assert.deepEqual(warnings, ["no-c-memory-write", "no-c-memory-write"]);
  assert.equal(grants.has("sess-1", "secret_tool"), true);
});

test("装配：首次揭示即落盘，不等会话释放", async () => {
  const ctx = makeCtx();
  const dispose = apply(ctx);
  const query = ctx.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  assert.ok(query !== undefined, "c_tool_query 应已登记");
  const receipt = (await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  )) as { state?: string };
  assert.equal(receipt.state, "revealed");
  // 未触发 session/disposed 也已经写进 S 级
  assert.deepEqual(sTextOf(ctx.memory, "sess-1"), ["secret_tool"]);
  dispose();
});

test("装配：重复查询不重复写 S 级", async () => {
  const ctx = makeCtx();
  const dispose = apply(ctx);
  const query = ctx.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  );
  const afterFirst = ctx.memory?.writes.length ?? 0;
  const receipt = (await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  )) as { state?: string };
  assert.equal(receipt.state, "already-revealed");
  assert.equal(ctx.memory?.writes.length, afterFirst, "重复查询不再写 S 级");
  dispose();
});

test("装配：会话释放时落盘，重启后被读回", async () => {
  const first = makeCtx();
  const disposeFirst = apply(first);
  const tool = first.services.get("cTool") as {
    register: (spec: unknown) => () => void;
  };
  assert.ok(tool !== undefined);
  // 直接经服务面揭示：c_tool_query 的判定面
  const query = first.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  assert.ok(query !== undefined, "c_tool_query 应已登记");
  await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  );
  // 触发会话释放
  for (const entry of first.handlers.get("session/disposed") ?? []) {
    entry.handler({ id: "sess-1", header: {} });
  }
  assert.deepEqual(sTextOf(first.memory, "sess-1"), ["secret_tool"]);
  disposeFirst();
  assert.deepEqual(
    sTextOf(first.memory, "sess-1"),
    ["secret_tool"],
    "卸载时再写一次，清单不变",
  );
});

test("重启：首见会话时读回授权（再查同一工具回「已揭示」）", async () => {
  // 第一次：揭示并落盘
  const first = makeCtx();
  const disposeFirst = apply(first);
  const firstQuery = first.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  await firstQuery.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  );
  for (const entry of first.handlers.get("session/disposed") ?? []) {
    entry.handler({ id: "sess-1", header: {} });
  }
  disposeFirst();
  const persisted = first.memory;
  assert.ok(persisted !== undefined);

  // 第二次装配（同一份 S 级库）：首见会话 → 读回授权
  const second = makeCtx();
  if (second.memory !== undefined) {
    for (const [key, text] of persisted.entries)
      second.memory.entries.set(key, text);
  }
  const disposeSecond = apply(second);
  for (const entry of second.handlers.get("session/event") ?? []) {
    await entry.handler({ id: "sess-1", header: {} }, { type: "turn/start" });
  }
  const secondQuery = second.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  const receipt = (await secondQuery.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  )) as { ok?: boolean; state?: string };
  assert.equal(receipt.ok, true);
  assert.equal(
    receipt.state,
    "already-revealed",
    "重启后授权已读回，不必重新揭示",
  );
  disposeSecond();
});
