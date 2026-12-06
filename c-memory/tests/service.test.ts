/**
 * 装配与释放用例（`c-memory/src/index.ts` 的 `apply` 与 `CMemoryService`）。
 *
 * 判据（`c-memory/PLAN.md` 第 2 节第 9 条、第 6 节第 1、3、5 条与 `TASKS.md` 第 10 项）：
 * - `apply` 注册服务面（含无 `provide` 时的属性挂载退路），工具与命令各登记一次；
 * - 三段装配齐全：运行时上下文快照（段名 / order / required）、两条工具、一条命令；
 * - 服务面端到端：三级写读、检索、保持位 memorize / recall 与渲染；
 * - 释放：摘订阅（快照卸载函数被调）、摘工具与命令、关闭库句柄、清保持位，且幂等；
 * - `ctx.effect` 的卸载回调同样触发释放；`enabled: false` 只关注入；
 * - 缺面与异常只告警，`apply` 不抛错。
 *
 * 边界：假 ctx / 假 systemPrompt / 假 cTool / 假 cCommand / 假 cPath，真实库文件落临时目录。
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import {
  apply,
  CMemoryService,
  DEFAULT_SEARCH_LIMIT,
  name,
  provide,
  resolveConfig,
} from "../src/index.ts";
import type { CMemory } from "../src/index.ts";
import type { RetainContextSpec } from "../src/context.ts";
import type { ToolRegistrationLike } from "../src/tools.ts";
import type { CommandSpecLike } from "../src/command.ts";
import { fakeCPath, withTempDir } from "./helpers.ts";

/** 假 systemPrompt：收集 `context()` 声明。 */
function fakePrompt(): {
  specs: RetainContextSpec[];
  disposed: boolean;
  context(spec: RetainContextSpec): () => void;
} {
  const state = {
    specs: [] as RetainContextSpec[],
    disposed: false,
    context(spec: RetainContextSpec): () => void {
      state.specs.push(spec);
      return () => {
        state.disposed = true;
      };
    },
  };
  return state;
}

/** 假 cTool：收集登记。 */
function fakeTool(): {
  registrations: ToolRegistrationLike[];
  disposed: string[];
  register(registration: ToolRegistrationLike): {
    name: string;
    dispose(): void;
  };
} {
  const state = {
    registrations: [] as ToolRegistrationLike[],
    disposed: [] as string[],
    register(registration: ToolRegistrationLike) {
      state.registrations.push(registration);
      return {
        name: registration.name,
        dispose: () => {
          state.disposed.push(registration.name);
        },
      };
    },
  };
  return state;
}

/** 假 cCommand：收集登记。 */
function fakeCommand(): {
  specs: CommandSpecLike[];
  disposed: number;
  register(spec: CommandSpecLike): () => void;
} {
  const state = {
    specs: [] as CommandSpecLike[],
    disposed: 0,
    register(spec: CommandSpecLike): () => void {
      state.specs.push(spec);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        state.disposed += 1;
      };
    },
  };
  return state;
}

/** 假 cCascade：只为验证降级路径订阅。 */
function fakeCascade(): {
  events: string[];
  subscribe(
    event: "agent/pre-step" | "compaction/end",
    kind: "notify" | "hook",
    callback: (...args: unknown[]) => unknown,
  ): () => void;
} {
  const state = {
    events: [] as string[],
    subscribe(
      event: "agent/pre-step" | "compaction/end",
      _kind: "notify" | "hook",
      _callback: (...args: unknown[]) => unknown,
    ): () => void {
      state.events.push(event);
      return () => {};
    },
  };
  return state;
}

/** 假插件 ctx：`get` 读服务表、`provide` 写服务表、`effect` 存卸载回调。 */
interface FakeCtx {
  readonly services: Map<string, unknown>;
  readonly effects: Array<() => () => void>;
  get(name: string): unknown;
  provide(name: string, value: unknown): void;
  effect(execute: () => () => void): void;
}

/** 造假 ctx；`provide: false` 时不装 provide（走属性挂载退路）。 */
function fakeCtx(
  services: Record<string, unknown>,
  options?: { provide?: boolean; effect?: boolean },
): FakeCtx {
  const table = new Map<string, unknown>(Object.entries(services));
  const ctx: FakeCtx = {
    services: table,
    effects: [],
    get(serviceName: string) {
      return table.get(serviceName);
    },
    provide(serviceName: string, value: unknown) {
      table.set(serviceName, value);
    },
    effect(execute: () => () => void) {
      ctx.effects.push(execute);
    },
  };
  if (options?.provide === false) {
    delete (ctx as { provide?: unknown }).provide;
  }
  if (options?.effect === false) {
    delete (ctx as { effect?: unknown }).effect;
  }
  return ctx;
}

/** 造一套带全装配面的 ctx（可选关掉某些面）。 */
function fullCtx(input: {
  readonly base: string;
  readonly prompt?: unknown;
  readonly tool?: unknown;
  readonly command?: unknown;
  readonly cascade?: unknown;
  readonly cPath?: unknown;
}): FakeCtx {
  return fakeCtx({
    ...(input.cPath === undefined ? {} : { cPath: input.cPath }),
    ...(input.prompt === undefined ? {} : { systemPrompt: input.prompt }),
    ...(input.tool === undefined ? {} : { cTool: input.tool }),
    ...(input.command === undefined ? {} : { cCommand: input.command }),
    ...(input.cascade === undefined ? {} : { cCascade: input.cascade }),
  });
}

test("bundle 元信息与配置归一", () => {
  assert.equal(name, "c-memory");
  assert.deepEqual(provide, ["cMemory"]);
  assert.deepEqual(resolveConfig(undefined), {
    root: undefined,
    limit: DEFAULT_SEARCH_LIMIT,
    injectMaxChars: 4000,
    enabled: true,
  });
  assert.deepEqual(
    resolveConfig({
      root: "/tmp/r",
      limit: 5.9,
      injectMaxChars: 10,
      enabled: false,
    }),
    { root: "/tmp/r", limit: 5, injectMaxChars: 10, enabled: false },
  );
  assert.equal(resolveConfig({ limit: -1 }).limit, DEFAULT_SEARCH_LIMIT);
  assert.equal(resolveConfig({ root: "" }).root, undefined);
});

test("apply：服务面注册 + 快照段 + 两工具 + 一命令", async () => {
  await withTempDir(async (base) => {
    const prompt = fakePrompt();
    const tool = fakeTool();
    const command = fakeCommand();
    const cPath = fakeCPath(join(base, "sessions"), {
      s1: { cwd: join(base, "repo") },
    });
    const ctx = fullCtx({
      base,
      prompt,
      tool,
      command,
      cPath,
    });
    const dispose = apply(ctx, { root: join(base, "memory") });
    try {
      const memory = ctx.get("cMemory") as CMemory | undefined;
      assert.ok(memory !== undefined, '服务面应挂到 ctx.get("cMemory")');
      // 快照段
      assert.equal(prompt.specs.length, 1);
      const spec = prompt.specs[0];
      assert.ok(spec !== undefined);
      assert.equal(spec.name, "c-memory:retain");
      assert.equal(spec.order, 130);
      assert.equal(spec.required, true);
      assert.equal(spec.text(), "", "尚无保持位时段正文为空串");
      // 工具与命令
      assert.deepEqual(
        tool.registrations.map((item) => item.name),
        ["c_memory", "c_memory_retain"],
      );
      assert.deepEqual(
        command.specs.map((item) => item.name),
        ["memory"],
      );
      // 端到端：三级写读 + 检索 + 保持位
      await memory.write({
        level: "G",
        category: "c",
        key: "k",
        text: "全局正文",
      });
      await memory.write({
        level: "S",
        category: "c",
        key: "k",
        text: "会话正文",
        sessionId: "s1",
      });
      const entries = await memory.read(["G", "S"], undefined, "s1");
      assert.deepEqual(
        entries.map((entry) => [entry.level, entry.text]),
        [
          ["G", "全局正文"],
          ["S", "会话正文"],
        ],
      );
      const hits = await memory.search("正文", {
        levels: ["G", "S"],
        sessionId: "s1",
      });
      assert.equal(hits.length, 2);
      await memory.memorize("owner-a", "保持正文");
      assert.deepEqual(await memory.recall(), [
        {
          owner: "owner-a",
          text: "保持正文",
          updatedAt: (await memory.recall())[0]?.updatedAt,
        },
      ]);
      assert.equal(
        spec.text(),
        [
          "[c-memory] 跨压缩保持项（1 条；本会话内一直有效）：",
          "1. owner-a",
          "   保持正文",
        ].join("\n"),
      );
    } finally {
      dispose();
    }
    // 释放：快照卸载、工具与命令摘除
    assert.equal(prompt.disposed, true);
    assert.deepEqual(tool.disposed, ["c_memory", "c_memory_retain"]);
    assert.equal(command.disposed, 1);
  });
});

test("释放：关闭库句柄、清保持位，且幂等", async () => {
  await withTempDir(async (base) => {
    const prompt = fakePrompt();
    const cPath = fakeCPath(join(base, "sessions"), {
      s1: { cwd: join(base, "repo") },
    });
    const ctx = fullCtx({
      base,
      prompt,
      tool: fakeTool(),
      command: fakeCommand(),
      cPath,
    });
    const dispose = apply(ctx, { root: join(base, "memory") });
    const service = ctx.get("cMemory") as CMemoryService;
    await service.write({ level: "G", category: "c", key: "k", text: "正文" });
    await service.memorize("owner-a", "保持正文");
    assert.equal(service.openCount, 1);
    dispose();
    assert.equal(service.openCount, 0);
    assert.deepEqual(await service.recall(), []);
    dispose();
    assert.equal(service.openCount, 0);
  });
});

test("ctx.effect 的卸载回调触发释放", async () => {
  await withTempDir(async (base) => {
    const prompt = fakePrompt();
    const tool = fakeTool();
    const ctx = fullCtx({ base, prompt, tool, command: fakeCommand() });
    apply(ctx, { root: join(base, "memory") });
    assert.equal(ctx.effects.length, 1);
    const runEffect = ctx.effects[0];
    assert.ok(runEffect !== undefined);
    const uninstall = runEffect();
    uninstall();
    assert.equal(prompt.disposed, true);
    assert.deepEqual(tool.disposed, ["c_memory", "c_memory_retain"]);
  });
});

test("无 provide：退回直接属性挂载", async () => {
  await withTempDir(async (base) => {
    const ctx = fakeCtx({}, { provide: false });
    const dispose = apply(ctx, { root: join(base, "memory") });
    try {
      const mounted = (ctx as unknown as Record<string, unknown>)["cMemory"];
      assert.ok(mounted !== undefined, "应退回属性挂载");
    } finally {
      dispose();
    }
  });
});

test("enabled: false：不注册快照段，工具与命令照常", async () => {
  await withTempDir(async (base) => {
    const prompt = fakePrompt();
    const tool = fakeTool();
    const ctx = fullCtx({ base, prompt, tool, command: fakeCommand() });
    const dispose = apply(ctx, { root: join(base, "memory"), enabled: false });
    try {
      assert.equal(prompt.specs.length, 0);
      assert.equal(tool.registrations.length, 2);
    } finally {
      dispose();
    }
  });
});

test("缺 systemPrompt 但给了 cCascade：降级订阅两事件", async () => {
  await withTempDir(async (base) => {
    const cascade = fakeCascade();
    const ctx = fullCtx({
      base,
      cascade,
      tool: fakeTool(),
      command: fakeCommand(),
    });
    const dispose = apply(ctx, { root: join(base, "memory") });
    try {
      assert.deepEqual(cascade.events, ["agent/pre-step", "compaction/end"]);
    } finally {
      dispose();
    }
  });
});

test("缺全部服务面：apply 不抛错，服务面仍可用（G 级）", async () => {
  await withTempDir(async (base) => {
    const ctx = fakeCtx({});
    const dispose = apply(ctx, { root: join(base, "memory") });
    try {
      const memory = ctx.get("cMemory") as CMemory | undefined;
      assert.ok(memory !== undefined);
      const entry = await memory.write({
        level: "G",
        category: "c",
        key: "k",
        text: "正文",
      });
      assert.equal(entry.level, "G");
      await assert.rejects(
        memory.read(["S"], undefined, "s1"),
        /cPath 服务不可用/,
      );
      // 保持位不依赖注入面
      await memory.memorize("owner-a", "保持正文");
      assert.equal((await memory.recall()).length, 1);
    } finally {
      dispose();
    }
  });
});

test("服务面失败语义：无 cPath 时 P / S 抛明示例外，G 照常", async () => {
  await withTempDir(async (base) => {
    const ctx = fakeCtx({});
    const service = new CMemoryService(ctx, { root: join(base, "memory") });
    try {
      await service.write({
        level: "G",
        category: "c",
        key: "k",
        text: "正文",
      });
      assert.equal((await service.read(["G"])).length, 1);
      await assert.rejects(
        service.write({
          level: "P",
          category: "c",
          key: "k",
          text: "正文",
          sessionId: "s1",
        }),
        /cPath 服务不可用/,
      );
      await assert.rejects(
        service.read(["S"], undefined, "s1"),
        /cPath 服务不可用/,
      );
    } finally {
      service.close();
    }
  });
});

test("renderRetain：保持位多包按所有者排序渲染", async () => {
  await withTempDir(async (base) => {
    const ctx = fakeCtx({});
    const service = new CMemoryService(ctx, {
      root: join(base, "memory"),
      injectMaxChars: 5,
    });
    try {
      await service.memorize("b", "1234567890");
      await service.memorize("a", "短");
      assert.equal(
        service.renderRetain(),
        [
          "[c-memory] 跨压缩保持项（2 条；本会话内一直有效）：",
          "1. a",
          "   短",
          "2. b",
          "   12345…",
        ].join("\n"),
      );
    } finally {
      service.close();
    }
  });
});
