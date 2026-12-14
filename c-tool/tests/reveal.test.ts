import assert from "node:assert/strict";
import test from "node:test";

import { Catalog } from "../src/catalog.ts";
import {
  RevealGrants,
  revealOwner,
  revealText,
  revealTool,
  revokeAllRevealed,
  revokeRevealed,
  type MemoryFaceLike,
  type RevealDeps,
} from "../src/reveal.ts";

/** 造一份 catalog: 一个工具, 全文两行, schema 含必填字段。 */
function setup(memory?: MemoryFaceLike | undefined): {
  deps: RevealDeps;
  warns: string[];
  catalog: Catalog;
} {
  const catalog = new Catalog();
  catalog.put({
    name: "c_memory",
    description: "记忆读写:第一行\n第二行有细节",
    parameters: {
      type: "object",
      properties: { action: { type: "string" } },
      required: ["action"],
    },
    shortDescription:
      "记忆读写:第一行 完整说明与参数 schema 经 c_tool_query 查询。",
    initial: false,
    source: "c-memory",
  });
  const warns: string[] = [];
  const deps: RevealDeps = {
    grants: new RevealGrants(),
    catalog,
    memory: () => memory,
    warnOnce: (key, message) => {
      if (warns.some((line) => line.startsWith(`${key}:`))) return;
      warns.push(`${key}:${message}`);
    },
  };
  return { deps, warns, catalog };
}

/** 记一次 memorize 的假 cMemory。 */
function memoryStub(fail = false): MemoryFaceLike & {
  readonly calls: Array<{ owner: string; text: string }>;
} {
  const calls: Array<{ owner: string; text: string }> = [];
  return {
    calls,
    memorize(owner: string, text: string): void {
      if (fail) throw new Error("memorize 失败（用例造）");
      calls.push({ owner, text });
    },
  };
}

test("揭示正文: 一行提示 + description 与 input_schema 的 JSON", () => {
  const { catalog } = setup();
  const entry = catalog.get("c_memory");
  assert.ok(entry);
  const text = revealText("c_memory", entry);
  const lines = text.split("\n");
  assert.match(lines[0] ?? "", /已揭示工具 c_memory/);
  const payload = JSON.parse(lines[1] ?? "{}") as {
    description: string;
    input_schema: Record<string, unknown>;
  };
  assert.equal(payload.description, "记忆读写:第一行\n第二行有细节");
  assert.deepEqual(payload.input_schema, entry.parameters);
});

test("揭示命中: 写会话授权并按 owner 投递全文", () => {
  const memory = memoryStub();
  const { deps } = setup(memory);
  const outcome = revealTool(deps, "s1", "c_memory");
  assert.equal(outcome.ok, true);
  assert.equal(outcome.ok && outcome.state, "revealed");
  assert.equal(outcome.ok && outcome.delivered, true);
  assert.equal(deps.grants.has("s1", "c_memory"), true);
  assert.equal(deps.grants.has("s2", "c_memory"), false, "授权按会话区分");
  assert.equal(memory.calls.length, 1);
  assert.equal(memory.calls[0]?.owner, "c-tool:revealed:s1:c_memory");
  assert.match(memory.calls[0]?.text ?? "", /input_schema/);
  assert.equal(revealOwner("s1", "c_memory"), "c-tool:revealed:s1:c_memory");
});

test("重复查询只回已揭示, 不重复投递", () => {
  const memory = memoryStub();
  const { deps } = setup(memory);
  revealTool(deps, "s1", "c_memory");
  const second = revealTool(deps, "s1", "c_memory");
  assert.equal(second.ok && second.state, "already-revealed");
  assert.equal(second.ok && second.delivered, false);
  assert.equal(memory.calls.length, 1, "保持位只投递一次");
});

test("未命中 catalog: 回失败且不写授权", () => {
  const memory = memoryStub();
  const { deps } = setup(memory);
  const outcome = revealTool(deps, "s1", "c_unknown");
  assert.equal(outcome.ok, false);
  assert.equal(outcome.ok === false && outcome.name, "c_unknown");
  assert.match(
    outcome.ok === false ? outcome.reason : "",
    /catalog 里没有工具 c_unknown/,
  );
  assert.equal(deps.grants.has("s1", "c_unknown"), false);
  assert.equal(memory.calls.length, 0);
});

test("查初始工具: 回「无需揭示」而不是「catalog 里没有」", () => {
  const memory = memoryStub();
  const { deps } = setup(memory);
  const withInitial: RevealDeps = {
    ...deps,
    isInitial: (name) => name === "c_channel",
  };
  const outcome = revealTool(withInitial, "s1", "c_channel");
  assert.equal(outcome.ok, false);
  assert.match(
    outcome.ok === false ? outcome.reason : "",
    /c_channel 是初始工具/,
  );
  assert.doesNotMatch(
    outcome.ok === false ? outcome.reason : "",
    /catalog 里没有工具/,
  );
  assert.equal(withInitial.grants.has("s1", "c_channel"), false);
  assert.equal(memory.calls.length, 0);
});

test("cMemory 缺席: 投递与落盘各告警一次, 授权照写不阻断", () => {
  const { deps, warns } = setup(undefined);
  const first = revealTool(deps, "s1", "c_memory");
  assert.equal(first.ok && first.state, "revealed");
  assert.equal(first.ok && first.delivered, false);
  assert.equal(deps.grants.has("s1", "c_memory"), true, "授权不被缺面阻断");
  revealTool(deps, "s2", "c_memory");
  assert.equal(
    warns.length,
    2,
    "缺投递面与缺 S 级写口各告警一次, 不随会话重复",
  );
  assert.match(warns[0] ?? "", /cMemory 服务面不可用/);
  assert.match(warns[1] ?? "", /cMemory 无 S 级写口/);
});

test("cMemory 投递抛错: 授权照写, 投递与落盘各告警一次", () => {
  const { deps, warns } = setup(memoryStub(true));
  const outcome = revealTool(deps, "s1", "c_memory");
  assert.equal(outcome.ok && outcome.delivered, false);
  assert.equal(deps.grants.has("s1", "c_memory"), true);
  assert.equal(warns.length, 2);
  assert.match(warns[0] ?? "", /cMemory 投递失败/);
  assert.match(warns[1] ?? "", /cMemory 无 S 级写口/);
});

test("撤销揭示: 保持位写空; 卸载时全部撤销", () => {
  const memory = memoryStub();
  const { deps } = setup(memory);
  revealTool(deps, "s1", "c_memory");
  revokeRevealed(deps, "s1", "c_memory");
  assert.deepEqual(memory.calls.at(-1), {
    owner: "c-tool:revealed:s1:c_memory",
    text: "",
  });

  const memory2 = memoryStub();
  const second = setup(memory2);
  revealTool(second.deps, "s1", "c_memory");
  revealTool(second.deps, "s2", "c_memory");
  revokeAllRevealed(second.deps);
  const emptied = memory2.calls.filter((call) => call.text === "");
  assert.deepEqual(emptied.map((call) => call.owner).sort(), [
    "c-tool:revealed:s1:c_memory",
    "c-tool:revealed:s2:c_memory",
  ]);
});

test("授权集只增不减: 重复写入不改变集合, 清会话只清该会话", () => {
  const grants = new RevealGrants();
  assert.equal(grants.grant("s1", "a"), true);
  assert.equal(grants.grant("s1", "a"), false);
  assert.equal(grants.grant("s1", "b"), true);
  assert.deepEqual(grants.names("s1"), ["a", "b"]);
  grants.grant("s2", "a");
  grants.clearSession("s1");
  assert.deepEqual(grants.names("s1"), []);
  assert.deepEqual(grants.names("s2"), ["a"]);
  assert.deepEqual(grants.names(undefined), []);
  assert.equal(grants.has(undefined, "a"), false);
});
