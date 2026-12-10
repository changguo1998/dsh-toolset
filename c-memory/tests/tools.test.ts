/**
 * 两个模型工具用例（`c-memory/src/tools.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 5 条与 `TASKS.md` 第 8 项）：
 * - 假 cTool 收集两条登记声明（`c_memory` / `c_memory_retain`），参数 schema 带 action 枚举；
 * - `c_memory` 的 query / note / delete 与 `c_memory_retain` 的 hold / release 分派到服务面；
 * - 参数既可从 `arguments` 包裹取，也可直接给；会话 id 透传给服务面；
 * - 非法 action 与缺必填参数抛明示例外；缺 cTool 面与登记抛错只告警一次。
 *
 * 边界：假 cTool 面 + 桩服务面，不碰磁盘、不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMemoryTools,
  registerMemoryTools,
  type ToolRegistrationLike,
} from "../src/tools.ts";
import type {
  CMemory,
  MemoryDeleteInput,
  MemoryEntry,
  MemoryLevel,
  MemorySearchOptions,
  MemoryWriteInput,
  RetainedMemory,
  SearchHit,
} from "../src/types.ts";

/** 一次服务面调用记录。 */
interface Call {
  readonly method: string;
  readonly args: readonly unknown[];
}

/** 桩服务面：记录调用并给可用返回值。 */
function stubMemory(): { memory: CMemory; calls: Call[] } {
  const calls: Call[] = [];
  const held = new Map<string, RetainedMemory>();
  const memory: CMemory = {
    async read(
      levels: readonly MemoryLevel[],
      category?: string,
      sessionId?: string,
    ): Promise<readonly MemoryEntry[]> {
      calls.push({ method: "read", args: [levels, category, sessionId] });
      return [];
    },
    async search(
      keyword: string,
      options?: MemorySearchOptions,
    ): Promise<readonly SearchHit[]> {
      calls.push({ method: "search", args: [keyword, options] });
      return [
        {
          level: "G",
          category: "c",
          key: "k",
          text: "命中正文",
          updatedAt: 1,
          score: 3,
        },
      ];
    },
    async recall(): Promise<readonly RetainedMemory[]> {
      calls.push({ method: "recall", args: [] });
      return [...held.values()];
    },
    async write(input: MemoryWriteInput): Promise<MemoryEntry> {
      calls.push({ method: "write", args: [input] });
      return { ...input, updatedAt: 42 };
    },
    async delete(input: MemoryDeleteInput): Promise<number> {
      calls.push({ method: "delete", args: [input] });
      return 2;
    },
    async memorize(owner: string, text: string): Promise<void> {
      calls.push({ method: "memorize", args: [owner, text] });
      if (text.trim().length === 0) held.delete(owner);
      else held.set(owner, { owner, text, updatedAt: 7 });
    },
  };
  return { memory, calls };
}

/** 假 cTool：收集登记并给句柄。 */
function fakeToolFace(throwOnRegister = false): {
  registrations: ToolRegistrationLike[];
  disposed: string[];
  register(registration: ToolRegistrationLike): {
    name: string;
    dispose(): void;
  };
} {
  const registrations: ToolRegistrationLike[] = [];
  const disposed: string[] = [];
  return {
    registrations,
    disposed,
    register(registration) {
      if (throwOnRegister) throw new Error("登记面已冻结");
      registrations.push(registration);
      return {
        name: registration.name,
        dispose: () => {
          disposed.push(registration.name);
        },
      };
    },
  };
}

/** 造插件 ctx。 */
function fakeCtx(services: Record<string, unknown>): {
  get(name: string): unknown;
} {
  return {
    get(name: string) {
      return services[name];
    },
  };
}

/** 造告警记录器（同一 key 只记一次）。 */
function warnLog(): {
  messages: string[];
  warn: (key: string, message: string) => void;
} {
  const messages: string[] = [];
  const seen = new Set<string>();
  return {
    messages,
    warn: (key: string, message: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      messages.push(message);
    },
  };
}

/** 取某个工具的执行回调。 */
function executeOf(
  memory: CMemory,
  toolName: "c_memory" | "c_memory_retain",
): (input: unknown) => Promise<unknown> {
  const registration = buildMemoryTools(memory).find(
    (item) => item.name === toolName,
  );
  assert.ok(registration !== undefined);
  return registration.execute;
}

test("登记声明：两个工具、名称与参数 schema", () => {
  const { memory } = stubMemory();
  const tools = buildMemoryTools(memory);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["c_memory", "c_memory_retain"],
  );
  const memoryParams = tools[0]?.parameters as {
    properties: Record<string, { enum?: readonly string[] }>;
    required: readonly string[];
  };
  assert.deepEqual(memoryParams.required, ["action"]);
  assert.deepEqual(memoryParams.properties["action"]?.enum, [
    "query",
    "note",
    "delete",
  ]);
  assert.deepEqual(memoryParams.properties["level"]?.enum, ["G", "P", "S"]);
  const retainParams = tools[1]?.parameters as {
    properties: Record<string, { enum?: readonly string[] }>;
    required: readonly string[];
  };
  assert.deepEqual(retainParams.required, ["action", "owner"]);
  assert.deepEqual(retainParams.properties["action"]?.enum, [
    "hold",
    "release",
  ]);
  for (const tool of tools) {
    assert.ok((tool.shortDescription ?? "").length > 0);
    assert.ok(tool.description.length > 0);
  }
});

test("c_memory query：分派到 search，参数与会话 id 透传", async () => {
  const { memory, calls } = stubMemory();
  const execute = executeOf(memory, "c_memory");
  const result = (await execute({
    arguments: {
      action: "query",
      keyword: "kw",
      levels: ["G", "P"],
      category: "c",
      limit: 5,
    },
    sessionId: "s1",
  })) as {
    ok: boolean;
    action: string;
    keyword: string;
    hits: readonly SearchHit[];
  };
  assert.equal(result.ok, true);
  assert.equal(result.action, "query");
  assert.equal(result.keyword, "kw");
  assert.equal(result.hits.length, 1);
  const call = calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.method, "search");
  assert.deepEqual(call.args, [
    "kw",
    { levels: ["G", "P"], category: "c", limit: 5, sessionId: "s1" },
  ]);
});

test("c_memory note：分派到 write，参数直接给也可", async () => {
  const { memory, calls } = stubMemory();
  const execute = executeOf(memory, "c_memory");
  const result = (await execute({
    action: "note",
    level: "S",
    category: "c",
    key: "k",
    text: "正文",
    sessionId: "s1",
  })) as { ok: boolean; action: string; entry: MemoryEntry };
  assert.equal(result.ok, true);
  assert.equal(result.action, "note");
  assert.equal(result.entry.updatedAt, 42);
  const call = calls[0];
  assert.equal(call?.method, "write");
  assert.deepEqual(call?.args, [
    {
      level: "S",
      category: "c",
      key: "k",
      text: "正文",
      sessionId: "s1",
    },
  ]);
});

test("c_memory delete：带键与不带键两种入参", async () => {
  const { memory, calls } = stubMemory();
  const execute = executeOf(memory, "c_memory");
  const one = (await execute({
    arguments: { action: "delete", level: "G", category: "c", key: "k" },
  })) as { ok: boolean; deleted: number };
  assert.equal(one.ok, true);
  assert.equal(one.deleted, 2);
  assert.deepEqual(calls[0]?.args, [{ level: "G", category: "c", key: "k" }]);
  await execute({
    arguments: { action: "delete", level: "P", category: "c" },
    sessionId: "s1",
  });
  assert.deepEqual(calls[1]?.args, [
    { level: "P", category: "c", sessionId: "s1" },
  ]);
});

test("c_memory_retain hold / release：分派到 memorize 并回状态", async () => {
  const { memory, calls } = stubMemory();
  const execute = executeOf(memory, "c_memory_retain");
  const hold = (await execute({
    arguments: { action: "hold", owner: "o1", text: "保持正文" },
  })) as {
    ok: boolean;
    state: { owner: string; held: boolean; updatedAt: number };
  };
  assert.equal(hold.ok, true);
  assert.deepEqual(hold.state, { owner: "o1", held: true, updatedAt: 7 });
  assert.deepEqual(calls[0], {
    method: "memorize",
    args: ["o1", "保持正文"],
  });

  const release = (await execute({
    arguments: { action: "release", owner: "o1" },
  })) as {
    ok: boolean;
    state: { owner: string; held: boolean; updatedAt: number };
  };
  assert.equal(release.ok, true);
  assert.deepEqual(release.state, { owner: "o1", held: false, updatedAt: 0 });
  assert.deepEqual(calls[2], { method: "memorize", args: ["o1", ""] });
});

test("失败语义：非法 action 与缺必填参数抛明示例外", async () => {
  const { memory } = stubMemory();
  const memoryExecute = executeOf(memory, "c_memory");
  const retainExecute = executeOf(memory, "c_memory_retain");
  await assert.rejects(
    memoryExecute({ action: "lookup" }),
    /action 只接受 query \/ note \/ delete/,
  );
  await assert.rejects(
    memoryExecute({ action: "query" }),
    /action=query 需要非空参数 keyword/,
  );
  await assert.rejects(
    memoryExecute({
      action: "note",
      level: "X",
      category: "c",
      key: "k",
      text: "t",
    }),
    /等级只接受 G \/ P \/ S/,
  );
  await assert.rejects(
    retainExecute({ action: "drop", owner: "o" }),
    /action 只接受 hold \/ release/,
  );
  await assert.rejects(
    retainExecute({ action: "hold" }),
    /c_memory_retain 需要非空参数 owner/,
  );
});

test("登记：缺 cTool 面只告警一次，不抛错", () => {
  const { memory } = stubMemory();
  const log = warnLog();
  const dispose = registerMemoryTools({
    ctx: fakeCtx({}),
    memory,
    warn: log.warn,
  });
  assert.equal(log.messages.length, 1);
  assert.match(log.messages[0] ?? "", /cTool 服务面不可用/);
  dispose();
});

test("登记：登记抛错只告警一次并记未登记", () => {
  const { memory } = stubMemory();
  const log = warnLog();
  const face = fakeToolFace(true);
  const dispose = registerMemoryTools({
    ctx: fakeCtx({ cTool: face }),
    memory,
    warn: log.warn,
  });
  assert.equal(log.messages.length, 1);
  assert.match(log.messages[0] ?? "", /工具 c_memory 登记失败/);
  assert.equal(face.registrations.length, 0);
  dispose();
});

test("登记与摘除：两条都登记，dispose 摘掉两个句柄", () => {
  const { memory } = stubMemory();
  const face = fakeToolFace();
  const dispose = registerMemoryTools({
    ctx: fakeCtx({ cTool: face }),
    memory,
    warn: warnLog().warn,
  });
  assert.deepEqual(
    face.registrations.map((item) => item.name),
    ["c_memory", "c_memory_retain"],
  );
  dispose();
  dispose(); // 幂等
  assert.deepEqual(face.disposed, ["c_memory", "c_memory_retain"]);
});
