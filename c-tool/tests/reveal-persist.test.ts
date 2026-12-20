/**
 * 批 5-b 用例：揭示授权落 S 级、重启后读回。
 *
 * 判据（用户 2026-12-14 裁定「已授权工具列表在退出时记录到 S 级, 重启后加载」）:
 * - 揭示成功即把该会话已揭示的工具名写进 cMemory S 级（分类 `c-tool` / 键
 *   `revealed-tools`，正文是工具名 JSON 数组）：宿主异常退出不发 `session/disposed`
 *   时也不丢授权（2026-12-14 真机复现后补，方案「揭示成功即写 S 级」）；
 * - 重复查询不重复写；
 * - 会话释放（`session/disposed`）时再写一次，卸载时同样写一次；
 * - S 级写入异步拒绝（如会话释放后 cPath 解析目录失败）只告警一次，不产生未处理拒绝；
 * - 重新装配后首见该会话时从 S 级读回，授权集合恢复（重启不必重新揭示）；
 * - 读回授权后按当前 catalog 补投揭示全文（catalog 未就绪时按会话挂起，admit 后补投）；
 * - 当前未提供的已授权工具聚合告警一次，并从进程内授权集与 S 级清单移除；
 * - cMemory 缺写口 / 读口时只告警一次，进程内授权照常。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { GRANT_CATEGORY, GRANT_KEY, RevealGrants } from "../src/reveal.ts";
import {
  grantNamesOf,
  loadGrants,
  persistGrants,
  redeliverGrants,
} from "../src/reveal.ts";
import { Catalog } from "../src/catalog.ts";
import { FakeCtx, FakeMemory } from "./fake-ctx.ts";

/** 等宏任务与微任务清空（异步读回与补投落地）。 */
const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve));
};

/** 造一个 c-tool ctx（带假 cMemory）。 */
function makeCtx(): FakeCtx {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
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

test("RevealGrants.remove：命中返回 true，移空后会话不再列出", () => {
  const grants = new RevealGrants();
  grants.grant("sess-1", "a");
  assert.equal(grants.remove("sess-1", "a"), true);
  assert.equal(grants.remove("sess-1", "a"), false);
  assert.equal(grants.remove("missing", "a"), false);
  assert.deepEqual(grants.sessions(), []);
});

test("redeliverGrants：按当前 catalog 补投全文，未提供工具告警并移出清单", () => {
  const memory = new FakeMemory();
  const catalog = new Catalog();
  catalog.put({
    name: "secret_tool",
    description: "敏感工具。完整说明第二段",
    parameters: { type: "object", properties: { x: { type: "string" } } },
    shortDescription:
      "敏感工具。完整说明第二段 完整说明与参数 schema 经 c_tool_query 查询。",
    initial: false,
    source: "host",
  });
  const grants = new RevealGrants();
  grants.grant("sess-1", "secret_tool");
  grants.grant("sess-1", "gone_tool");
  grants.grant("sess-1", "vanished_tool");
  grants.grant("sess-1", "read");
  const warnings: string[] = [];
  const deps = {
    grants,
    catalog,
    memory: () => memory,
    warnOnce: (key: string, message: string) =>
      warnings.push(`${key}:${message}`),
    isInitial: (name: string) => name === "read",
  };

  redeliverGrants(deps, "sess-1");
  const text = memory.textOf("c-tool:revealed:sess-1:secret_tool") ?? "";
  assert.match(text, /已揭示工具 secret_tool/);
  assert.match(text, /完整说明第二段/);
  assert.match(text, /"input_schema"/);
  assert.equal(memory.textOf("c-tool:revealed:sess-1:gone_tool"), undefined);
  assert.equal(
    memory.textOf("c-tool:revealed:sess-1:read"),
    undefined,
    "初始工具不补投",
  );
  assert.equal(
    grants.has("sess-1", "gone_tool"),
    false,
    "未提供工具移出授权集",
  );
  assert.equal(grants.has("sess-1", "vanished_tool"), false);
  assert.equal(grants.has("sess-1", "secret_tool"), true);
  assert.equal(grants.has("sess-1", "read"), true, "初始工具保留授权");
  assert.deepEqual(sTextOf(memory, "sess-1"), ["secret_tool", "read"]);
  assert.equal(warnings.length, 1, "缺条目按会话聚合告警一次");
  assert.match(warnings[0] ?? "", /gone_tool/);
  assert.match(warnings[0] ?? "", /vanished_tool/);
  assert.match(warnings[0] ?? "", /当前未提供/);
  assert.match(warnings[0] ?? "", /授权清单移除/);
});

test("redeliverGrants：投递失败只告警，不移出授权、不写 S 级", () => {
  const memory = new FakeMemory();
  memory.fail = true;
  const catalog = new Catalog();
  catalog.put({
    name: "secret_tool",
    description: "敏感工具。完整说明第二段",
    parameters: { type: "object", properties: {} },
    shortDescription: "敏感工具。完整说明第二段",
    initial: false,
    source: "host",
  });
  const grants = new RevealGrants();
  grants.grant("sess-1", "secret_tool");
  const warnings: string[] = [];
  const deps = {
    grants,
    catalog,
    memory: () => memory,
    warnOnce: (key: string, message: string) =>
      warnings.push(`${key}:${message}`),
  };

  redeliverGrants(deps, "sess-1");
  assert.equal(grants.has("sess-1", "secret_tool"), true, "投递失败不移出授权");
  assert.equal(sTextOf(memory, "sess-1"), undefined, "投递失败不写 S 级");
  assert.equal(memory.writes.length, 0);
  assert.equal(warnings.length, 1, "投递失败只告警一次");
  assert.match(
    warnings[0] ?? "",
    /^no-c-memory:c-tool:revealed:sess-1:secret_tool:/,
  );
  assert.match(warnings[0] ?? "", /投递失败/);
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

test("persistGrants：异步写拒绝只告警一次，不产生未处理拒绝", async () => {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const memory = new FakeMemory();
  memory.write = () =>
    Promise.reject(new Error("cPath.resolve: 会话不在宿主的 sessions 里"));
  const grants = new RevealGrants();
  grants.grant("sess-1", "secret_tool");
  const deps = {
    grants,
    catalog: new Catalog(),
    memory: () => memory,
    warnOnce: (key: string, message: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      warnings.push(`${key}:${message}`);
    },
  };
  persistGrants(deps, "sess-1");
  persistGrants(deps, "sess-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(warnings.length, 1, "同一原因只告警一次");
  assert.match(
    warnings[0] ?? "",
    /^persist-failed:揭示授权写 S 级失败（Error: cPath\.resolve/,
  );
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

test("装配：会话释放时 S 级异步拒绝只告警一次，不产生未处理拒绝", async () => {
  const ctx = makeCtx();
  const memory = ctx.memory;
  assert.ok(memory !== undefined);
  const dispose = apply(ctx);
  const query = ctx.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  assert.ok(query !== undefined, "c_tool_query 应已登记");
  await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  );
  const writesBefore = memory.writes.length;
  // 仿真切换会话：旧会话已从宿主 sessions 移除，c-memory 的 S 级写入经 cPath 解析失败
  memory.write = (input) => {
    memory.writes.push({ ...input });
    return Promise.reject(
      new Error("cPath.resolve: 会话「sess-1」不在宿主的 sessions 里"),
    );
  };
  for (const entry of ctx.handlers.get("session/disposed") ?? []) {
    entry.handler({ id: "sess-1", header: {} });
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(memory.writes.length, writesBefore + 1, "会话释放仍落盘一次");
  const failed = ctx.logs.filter((line) =>
    line.includes("揭示授权写 S 级失败"),
  );
  assert.equal(failed.length, 1, "异步拒绝只告警一次");
  assert.equal(
    failed.some((line) => line.includes("不在宿主的 sessions 里")),
    true,
  );
  // 卸载不再为已清理会话重复落盘，也不抛错
  dispose();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(memory.writes.length, writesBefore + 1);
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

test("重启：首见会话读回授权时补投全文，重复查询仍不重投", async () => {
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
  disposeFirst();
  const persisted = first.memory;
  assert.ok(persisted !== undefined);

  // 第二次装配（新进程）：同一份 S 级库，重启后首见会话即补投全文
  const second = makeCtx();
  for (const [key, text] of persisted.entries)
    second.memory?.entries.set(key, text);
  const disposeSecond = apply(second);
  await second.emitSessionEvent(
    { id: "sess-1", header: {} },
    { type: "turn/start" },
  );
  await flush();
  const hold =
    second.memory?.textOf("c-tool:revealed:sess-1:secret_tool") ?? "";
  assert.match(hold, /已揭示工具 secret_tool/);
  assert.match(hold, /完整说明第二段/);
  assert.match(hold, /"input_schema"/);

  const callsBefore = second.memory?.calls.length ?? 0;
  const secondQuery = second.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  const receipt = (await secondQuery.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  )) as { state?: string };
  assert.equal(receipt.state, "already-revealed");
  assert.equal(second.memory?.calls.length, callsBefore, "重复查询不重复投递");
  disposeSecond();
});

test("重启：缺失的已授权工具告警并移出 S 级清单，仍提供的照常补投", async () => {
  const ctx = makeCtx();
  ctx.memory?.entries.set(
    FakeMemory.entryKey({
      level: "S",
      category: GRANT_CATEGORY,
      key: GRANT_KEY,
      sessionId: "sess-1",
    }),
    JSON.stringify(["secret_tool", "gone_tool"]),
  );
  const dispose = apply(ctx);
  await ctx.emitSessionEvent(
    { id: "sess-1", header: {} },
    { type: "turn/start" },
  );
  await flush();
  const hold = ctx.memory?.textOf("c-tool:revealed:sess-1:secret_tool") ?? "";
  assert.match(hold, /已揭示工具 secret_tool/);
  assert.match(hold, /完整说明第二段/);
  assert.match(hold, /"input_schema"/);
  assert.equal(
    ctx.memory?.textOf("c-tool:revealed:sess-1:gone_tool"),
    undefined,
  );
  assert.deepEqual(sTextOf(ctx.memory, "sess-1"), ["secret_tool"]);
  const warned = ctx.logs.filter((line) => line.includes("gone_tool"));
  assert.equal(warned.length, 1, "缺失工具告警一次");
  assert.match(warned[0] ?? "", /当前未提供/);
  assert.match(warned[0] ?? "", /授权清单移除/);
  const query = ctx.host.global.get("c_tool_query") as {
    execute: (input: unknown, exec: unknown) => Promise<unknown>;
  };
  const receipt = (await query.execute(
    { name: "secret_tool" },
    { agent: { session: { id: "sess-1" } } },
  )) as { state?: string };
  assert.equal(receipt.state, "already-revealed");
  dispose();
});

test("重启：catalog 未就绪时按会话挂起，agent admit 后补投全文", async () => {
  const ctx = new FakeCtx({});
  ctx.host.addTool({
    name: "bash",
    description: "执行命令。完整说明第二段",
    parameters: { type: "object", properties: { command: { type: "string" } } },
    execute: async () => "ok",
  });
  ctx.memory?.entries.set(
    FakeMemory.entryKey({
      level: "S",
      category: GRANT_CATEGORY,
      key: GRANT_KEY,
      sessionId: "sess-1",
    }),
    JSON.stringify(["bash"]),
  );
  const dispose = apply(ctx);
  await ctx.emitSessionEvent(
    { id: "sess-1", header: {} },
    { type: "turn/start" },
  );
  await flush();
  assert.equal(
    ctx.memory?.textOf("c-tool:revealed:sess-1:bash"),
    undefined,
    "catalog 尚未就绪时不投递",
  );

  // 根代理建好后 admit 补做接管并把 bash 收进 catalog → 判定就绪并补投
  const agent = ctx.host.createAgent({ id: "root" });
  await ctx.emit("agent/created", { agent });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await flush();
  const hold = ctx.memory?.textOf("c-tool:revealed:sess-1:bash") ?? "";
  assert.match(hold, /已揭示工具 bash/);
  assert.match(hold, /完整说明第二段/);
  assert.match(hold, /"input_schema"/);
  dispose();
});
