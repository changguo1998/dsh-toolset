/**
 * `memory` 命令用例（`c-memory/src/command.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 5 条与 `TASKS.md` 第 9 项）：
 * - 假 cCommand 收集声明：命令名 `memory` 与 `search` / `show` / `delete` 三子命令，
 *   参数带 `--level` / `--category` / `--limit` / `--key` 的 flag 与枚举；
 * - 三子命令 execute 只调服务面并给回执文案（命中行、0 条、删除数量）；
 * - 缺 `cCommand` 面与登记抛错只告警一次；摘除幂等。
 *
 * 边界：假 cCommand 面 + 桩服务面，不碰磁盘、不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMemoryCommand,
  registerMemoryCommand,
  type CommandSpecLike,
  type RouteInputLike,
} from "../src/command.ts";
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

/** 桩服务面：记录调用，检索固定回一条命中、读固定回零条、删固定回 2 条。 */
function stubMemory(options?: {
  readonly hits?: readonly SearchHit[];
  readonly entries?: readonly MemoryEntry[];
}): { memory: CMemory; calls: Call[] } {
  const calls: Call[] = [];
  const memory: CMemory = {
    async read(
      levels: readonly MemoryLevel[],
      category?: string,
      sessionId?: string,
    ): Promise<readonly MemoryEntry[]> {
      calls.push({ method: "read", args: [levels, category, sessionId] });
      return options?.entries ?? [];
    },
    async search(
      keyword: string,
      searchOptions?: MemorySearchOptions,
    ): Promise<readonly SearchHit[]> {
      calls.push({ method: "search", args: [keyword, searchOptions] });
      return (
        options?.hits ?? [
          {
            level: "G",
            category: "风格",
            key: "k",
            text: "第一条正文\n第二行",
            updatedAt: 1,
            score: 5,
          },
        ]
      );
    },
    async recall(): Promise<readonly RetainedMemory[]> {
      calls.push({ method: "recall", args: [] });
      return [];
    },
    async write(input: MemoryWriteInput): Promise<MemoryEntry> {
      calls.push({ method: "write", args: [input] });
      return { ...input, updatedAt: 1 };
    },
    async delete(input: MemoryDeleteInput): Promise<number> {
      calls.push({ method: "delete", args: [input] });
      return 2;
    },
    async memorize(owner: string, text: string): Promise<void> {
      calls.push({ method: "memorize", args: [owner, text] });
    },
  };
  return { memory, calls };
}

/** 造命令入参（c-command `RouteInput` 的形状子集）。 */
function route(
  path: readonly string[],
  params: Record<string, string | number | boolean>,
): RouteInputLike {
  return {
    path,
    params,
    rawInput: [path.join(" "), JSON.stringify(params)].join(" "),
    attachments: [],
  };
}

/** 取某个子命令的声明。 */
function subcommand(spec: CommandSpecLike, name: string): CommandSpecLike {
  const found = (spec.subcommands ?? []).find((item) => item.name === name);
  assert.ok(found !== undefined, `应有子命令 ${name}`);
  return found;
}

/** 假 cCommand：收集声明并给注销函数。 */
function fakeCommandFace(throwOnRegister = false): {
  specs: CommandSpecLike[];
  disposeCount: number;
  register(spec: CommandSpecLike): () => void;
} {
  const face = {
    specs: [] as CommandSpecLike[],
    disposeCount: 0,
    register(spec: CommandSpecLike): () => void {
      if (throwOnRegister) throw new Error("命令表已满");
      face.specs.push(spec);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        face.disposeCount += 1;
      };
    },
  };
  return face;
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

/** 告警记录器（同一 key 只记一次）。 */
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

test("声明：memory 命令与三个子命令、参数 flag 与枚举", () => {
  const { memory } = stubMemory();
  const spec = buildMemoryCommand(memory);
  assert.equal(spec.name, "memory");
  assert.equal(spec.definitionId, "c-memory:memory");
  assert.ok(spec.description.length > 0);
  assert.deepEqual(
    (spec.subcommands ?? []).map((item) => item.name),
    ["search", "show", "delete"],
  );
  const search = subcommand(spec, "search");
  assert.deepEqual(
    search.params?.map((param) => [
      param.name,
      param.type,
      param.flag === true,
      param.required === true,
    ]),
    [
      ["keyword", "string", false, true],
      ["level", "string", true, false],
      ["category", "string", true, false],
      ["limit", "number", true, false],
    ],
  );
  assert.deepEqual(
    search.params?.find((param) => param.name === "level")?.enum,
    ["G", "P", "S"],
  );
  const show = subcommand(spec, "show");
  assert.deepEqual(
    show.params?.map((param) => [param.name, param.required === true]),
    [
      ["level", true],
      ["category", false],
    ],
  );
  const del = subcommand(spec, "delete");
  assert.deepEqual(
    del.params?.map((param) => [param.name, param.required === true]),
    [
      ["level", true],
      ["category", true],
      ["key", false],
    ],
  );
});

test("search 子命令：回执列出命中，参数转成检索选项", async () => {
  const { memory, calls } = stubMemory();
  const spec = buildMemoryCommand(memory);
  const execute = subcommand(spec, "search").execute;
  assert.ok(execute !== undefined);
  const receipt = await execute(
    route(["search"], {
      keyword: "kw",
      level: "P",
      category: "风格",
      limit: 3,
    }),
  );
  assert.ok(receipt !== undefined);
  assert.equal(receipt.kind, "success");
  assert.match(
    receipt.kind === "success" ? (receipt.text ?? "") : "",
    /找到 1 条（按得分降序）/,
  );
  assert.match(
    receipt.kind === "success" ? (receipt.text ?? "") : "",
    /1\. \[G\] 风格\/k 得分 5/,
  );
  assert.deepEqual(calls[0], {
    method: "search",
    args: ["kw", { levels: ["P"], category: "风格", limit: 3 }],
  });
});

test("search 子命令：零命中回执", async () => {
  const { memory } = stubMemory({ hits: [] });
  const spec = buildMemoryCommand(memory);
  const execute = subcommand(spec, "search").execute;
  assert.ok(execute !== undefined);
  const receipt = await execute(route(["search"], { keyword: "空词" }));
  assert.deepEqual(receipt, {
    kind: "success",
    text: "没有命中「空词」的条目",
  });
});

test("show 子命令：按等级读并给 0 条与有内容两种回执", async () => {
  const empty = stubMemory();
  const emptySpec = buildMemoryCommand(empty.memory);
  const emptyExecute = subcommand(emptySpec, "show").execute;
  assert.ok(emptyExecute !== undefined);
  assert.deepEqual(await emptyExecute(route(["show"], { level: "G" })), {
    kind: "success",
    text: "G 级全部条目：0 条",
  });
  assert.deepEqual(empty.calls[0], {
    method: "read",
    args: [["G"], undefined, undefined],
  });

  const filled = stubMemory({
    entries: [
      {
        level: "P",
        category: "风格",
        key: "k1",
        text: "项目约定",
        updatedAt: 1,
      },
    ],
  });
  const filledSpec = buildMemoryCommand(filled.memory);
  const filledExecute = subcommand(filledSpec, "show").execute;
  assert.ok(filledExecute !== undefined);
  const receipt = await filledExecute(
    route(["show"], { level: "P", category: "风格" }),
  );
  assert.ok(receipt !== undefined && receipt.kind === "success");
  assert.equal(
    receipt.kind === "success" ? receipt.text : "",
    "P 级分类「风格」：1 条\n1. [P] 风格/k1\n   项目约定",
  );
  assert.deepEqual(filled.calls[0], {
    method: "read",
    args: [["P"], "风格", undefined],
  });
});

test("delete 子命令：按键与按分类两种回执", async () => {
  const { memory, calls } = stubMemory();
  const spec = buildMemoryCommand(memory);
  const execute = subcommand(spec, "delete").execute;
  assert.ok(execute !== undefined);
  assert.deepEqual(
    await execute(route(["delete"], { level: "G", category: "c", key: "k" })),
    {
      kind: "success",
      text: "已删除 2 条（G 级，分类「c」，键 k）",
    },
  );
  assert.deepEqual(calls[0], {
    method: "delete",
    args: [{ level: "G", category: "c", key: "k" }],
  });
  assert.deepEqual(
    await execute(route(["delete"], { level: "S", category: "c" })),
    {
      kind: "success",
      text: "已删除 2 条（S 级，分类「c」，整个分类）",
    },
  );
  assert.deepEqual(calls[1], {
    method: "delete",
    args: [{ level: "S", category: "c" }],
  });
});

test("execute 防御：缺必填参数与非法等级抛明示例外", async () => {
  const { memory } = stubMemory();
  const spec = buildMemoryCommand(memory);
  const search = subcommand(spec, "search").execute;
  const show = subcommand(spec, "show").execute;
  assert.ok(search !== undefined);
  assert.ok(show !== undefined);
  await assert.rejects(async () => {
    await search(route(["search"], {}));
  }, /缺少参数 keyword/);
  await assert.rejects(async () => {
    await show(route(["show"], { level: "X" }));
  }, /等级只接受 G \/ P \/ S/);
});

test("登记：缺 cCommand 面只告警一次", () => {
  const { memory } = stubMemory();
  const log = warnLog();
  const dispose = registerMemoryCommand({
    ctx: fakeCtx({}),
    memory,
    warn: log.warn,
  });
  assert.equal(log.messages.length, 1);
  assert.match(log.messages[0] ?? "", /cCommand 服务面不可用/);
  dispose();
});

test("登记：登记抛错只告警一次并记未登记", () => {
  const { memory } = stubMemory();
  const log = warnLog();
  const face = fakeCommandFace(true);
  const dispose = registerMemoryCommand({
    ctx: fakeCtx({ cCommand: face }),
    memory,
    warn: log.warn,
  });
  assert.equal(log.messages.length, 1);
  assert.match(log.messages[0] ?? "", /memory 命令登记失败/);
  assert.equal(face.specs.length, 0);
  dispose();
});

test("登记与摘除：登记一条，摘除幂等", () => {
  const { memory } = stubMemory();
  const face = fakeCommandFace();
  const dispose = registerMemoryCommand({
    ctx: fakeCtx({ cCommand: face }),
    memory,
    warn: warnLog().warn,
  });
  assert.deepEqual(
    face.specs.map((spec) => spec.name),
    ["memory"],
  );
  dispose();
  dispose();
  assert.equal(face.disposeCount, 1);
});
