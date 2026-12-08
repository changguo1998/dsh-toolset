import assert from "node:assert/strict";
import test from "node:test";

import type { HostCommandDefinition } from "../src/host.ts";
import { apply, CCommandService } from "../src/index.ts";
import type { CCommand, CommandSpec, RouteInput } from "../src/index.ts";
import { Catalog } from "../src/catalog.ts";

/** 假宿主 ctx：provide / get / commands 三面，捕获登记的定义与注销次数。 */
function fakeCtx(
  options: { readonly host?: boolean; readonly provide?: boolean } = {},
): {
  ctx: Record<string, unknown>;
  services: Map<string, unknown>;
  captured: HostCommandDefinition[];
  disposals: () => number;
} {
  const services = new Map<string, unknown>();
  const captured: HostCommandDefinition[] = [];
  let disposals = 0;
  const ctx: Record<string, unknown> = {
    get(name: string) {
      return services.get(name);
    },
  };
  if (options.provide !== false) {
    ctx["provide"] = (serviceName: string, service: unknown) => {
      services.set(serviceName, service);
    };
  }
  if (options.host !== false) {
    // 宿主服务只挂在 services 表里（经 ctx.get 取）: cordis 的 ctx 不会把未 inject 的
    // 服务暴露成裸属性, 假 ctx 也照此模拟。
    services.set("commands", {
      register(definition: HostCommandDefinition) {
        captured.push(definition);
        return () => {
          disposals += 1;
        };
      },
    });
  }
  return { ctx, services, captured, disposals: () => disposals };
}

/** 等本包的宿主命令登记跑完: 登记排到下一轮宏任务, 让宿主的命令插件先登记（见 c-command/src/host.ts）。 */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** 假解析器：按空白切词（仅测试注入，产品代码不回退到自带分词）。 */
function fakeParser(): {
  structure(input: { text: string; kind: string }): Promise<unknown>;
} {
  return {
    async structure(input) {
      const words =
        input.text.trim().length === 0 ? [] : input.text.trim().split(/\s+/);
      return {
        language: "shell",
        kind: "commandline",
        nodes: words.map((word) => ({ value: word, quoted: false })),
        commands:
          words.length === 0 ? [] : [{ word: 0, depth: 0, source: "top" }],
      };
    },
  };
}

/** 临时接管 stderr，收集本包告警。 */
function captureStderr<T>(
  run: () => Promise<T>,
): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return run()
    .then((result) => ({ result, lines }))
    .finally(() => {
      process.stderr.write = original;
    });
}

/** 三级命令树：memory → search → deep（最深处带位置参数 keyword）。 */
function threeLevelSpec(onExecute: (input: RouteInput) => void): CommandSpec {
  return {
    name: "memory",
    description: "多级记忆",
    subcommands: [
      {
        name: "search",
        description: "检索",
        subcommands: [
          {
            name: "deep",
            description: "深层检索",
            params: [{ name: "keyword", type: "string", required: true }],
            execute: (input) => {
              onExecute(input);
              return {
                kind: "success",
                text: `命中 ${String(input.params["keyword"])}`,
              };
            },
          },
        ],
      },
    ],
  };
}

test("apply 经 provide 挂服务面；无 provide 时退回属性挂载", () => {
  const wired = fakeCtx();
  apply(wired.ctx);
  assert.equal(
    (wired.ctx["get"] as (name: string) => unknown)("cCommand") instanceof
      CCommandService,
    true,
  );

  const bare: Record<string, unknown> = {};
  apply(bare);
  assert.equal(bare["cCommand"] instanceof CCommandService, true);

  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    apply(null);
  } finally {
    process.stderr.write = original;
  }
  assert.match(lines[0] ?? "", /ctx 无 provide/);
});

test("全链：登记 → 词法 → 三级匹配 → 派发，回执与回调入参都到位", async () => {
  const { ctx, services, captured } = fakeCtx();
  services.set("cParse", fakeParser());
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const seen: RouteInput[] = [];
  const dispose = service.register(threeLevelSpec((input) => seen.push(input)));
  await settle();

  assert.equal(captured.length, 1);
  const definition = captured[0];
  assert.equal(definition?.name, "memory");
  assert.equal(definition?.definitionId, "c-command:memory");
  assert.equal(definition?.description, "多级记忆");
  assert.equal(definition?.input.hint, "memory <search>");

  const receipt = await definition?.handler({ rawInput: " search deep kw" });
  assert.deepEqual(receipt, { kind: "success", text: "命中 kw" });
  assert.deepEqual(seen, [
    {
      path: ["search", "deep"],
      params: { keyword: "kw" },
      rawInput: " search deep kw",
      attachments: [],
    },
  ]);

  assert.deepEqual(
    service.completions("memory search").map((node) => node.name),
    ["search"],
  );
  assert.deepEqual(
    service.completions("memory search d").map((node) => node.name),
    ["deep"],
  );
  dispose();
});

test("无 cParse 时回错误回执并只告警一次（不回退简单分词）", async () => {
  const { ctx, captured } = fakeCtx();
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  service.register(threeLevelSpec(() => {}));
  await settle();
  const handler = captured[0]?.handler;
  const { result, lines } = await captureStderr(async () => {
    const first = await handler?.({ rawInput: " search deep kw" });
    const second = await handler?.({ rawInput: " search deep kw" });
    return { first, second };
  });
  assert.deepEqual(result.first, {
    kind: "error",
    text: '命令解析不可用：c-parse 服务缺失（ctx.get("cParse") 为空）',
  });
  assert.deepEqual(result.second, result.first);
  assert.equal(lines.length, 1);
  assert.match(
    lines[0] ?? "",
    /\[c-command\] warn: parse-unavailable: 命令解析不可用：c-parse 服务缺失/,
  );
});

test("注入假解析器后管道与截断提示附在回执文案上", async () => {
  const { ctx, services, captured } = fakeCtx();
  services.set("cParse", {
    structure(input: { text: string }) {
      const words = input.text.trim().split(/\s+/);
      return Promise.resolve({
        language: "shell",
        kind: "commandline",
        nodes: [
          ...words.map((word) => ({ value: word, quoted: false })),
          { value: "orphan", quoted: false },
        ],
        commands: [
          { word: 0, depth: 0, source: "top" },
          { word: words.length, depth: 1, source: "shell" },
        ],
        truncated: true,
      });
    },
  });
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  service.register(threeLevelSpec(() => {}));
  await settle();
  const receipt = await captured[0]?.handler({ rawInput: " search deep kw" });
  assert.equal(receipt?.kind, "success");
  assert.match(
    receipt?.kind === "success" ? (receipt.text ?? "") : "",
    /命中 kw（提示：管道其后 1 段未执行；词段过多已截断，按已得词段路由）/,
  );
});

test("未知子命令回错误回执，不调执行回调", async () => {
  const { ctx, services, captured } = fakeCtx();
  services.set("cParse", fakeParser());
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  let executed = 0;
  service.register(threeLevelSpec(() => (executed += 2)));
  await settle();
  // 无执行回调的中间节点：词段不匹配任何子命令时按「需要子命令」拒绝。
  const middleReceipt = await captured[0]?.handler({ rawInput: " bogus" });
  assert.match(
    middleReceipt?.kind === "error" ? middleReceipt.text : "",
    /需要子命令：memory（可用：search）/,
  );
  assert.equal(executed, 0);

  // 有执行回调的节点：词段既不是子命令也归约不了时按「未知子命令」拒绝。
  service.register({
    name: "switch",
    description: "切换模式",
    execute: () => ({ kind: "success" }),
    subcommands: [
      {
        name: "plan",
        description: "三段",
        execute: () => ({ kind: "success" }),
      },
      {
        name: "pipeline8",
        description: "八段",
        execute: () => ({ kind: "success" }),
      },
    ],
  });
  await settle();
  const rootReceipt = await captured[1]?.handler({ rawInput: " bogus" });
  assert.match(
    rootReceipt?.kind === "error" ? rootReceipt.text : "",
    /未知子命令：bogus（可用：plan, pipeline8）/,
  );
  assert.equal(executed, 0);
});

test("注销：宿主 disposer 调用一次、二次注销不抛错、目录清空", async () => {
  const { ctx, captured, disposals } = fakeCtx();
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const dispose = service.register(threeLevelSpec(() => {}));
  await settle();
  assert.equal(captured.length, 1);
  dispose();
  dispose();
  assert.equal(disposals(), 1);
  assert.deepEqual(service.completions(), []);
});

test("登记前就注销: 排队的登记丢弃, 宿主命令表不动", async () => {
  const { ctx, captured, disposals } = fakeCtx();
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const dispose = service.register(threeLevelSpec(() => {}));
  dispose();
  await settle();
  assert.equal(captured.length, 0);
  assert.equal(disposals(), 0);
});

test("同名命令重复登记在注册期被拒，宿主只登记一次", async () => {
  const { ctx, captured } = fakeCtx();
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  service.register(threeLevelSpec(() => {}));
  await settle();
  assert.throws(
    () => service.register(threeLevelSpec(() => {})),
    /命令已登记：memory/,
  );
  assert.equal(captured.length, 1);
});

test("ctx.commands 缺失时 register 不抛错，告警一次且补全仍可用", async () => {
  const { ctx } = fakeCtx({ host: false });
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const { lines } = await captureStderr(async () =>
    service.register(threeLevelSpec(() => {})),
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /host-unavailable/);
  assert.deepEqual(
    service.completions("memory").map((node) => node.name),
    ["memory"],
  );
});

test("真实 c-parse 联调：structure 返回词段后路由一条三级命令", async (context) => {
  const loaded = await import("@dsh-toolset/c-parse").catch(() => undefined);
  if (loaded === undefined) {
    context.skip("c-parse 包不可导入（dist 未构建或依赖未装齐）");
    return;
  }
  const { ctx, captured } = fakeCtx();
  apply(ctx);
  loaded.apply(ctx);
  const parser = (ctx["get"] as (name: string) => unknown)("cParse") as
    { structure(input: unknown): Promise<unknown> } | undefined;
  if (parser === undefined) {
    context.skip("c-parse apply 未挂出 cParse 服务");
    return;
  }
  const probe = await parser
    .structure({ text: "probe", kind: "commandline" })
    .catch((error: unknown) => error);
  if (probe instanceof Error) {
    context.skip(`c-parse 桩期未就绪：${probe.message}`);
    return;
  }
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  let executed = 0;
  service.register(threeLevelSpec(() => (executed += 1)));
  await settle();
  const receipt = await captured[0]?.handler({ rawInput: " search deep kw" });
  assert.equal(receipt?.kind, "success");
  assert.equal(executed, 1);
});

test("回调入参带会话 id：宿主 agent 上有 session.id 时透传", async () => {
  const { ctx, services, captured } = fakeCtx();
  services.set("cParse", fakeParser());
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const seen: RouteInput[] = [];
  service.register(threeLevelSpec((input) => seen.push(input)));
  await settle();
  await captured[0]?.handler({
    rawInput: " search deep kw",
    agent: { session: { id: "s-1" } },
  });
  assert.equal(seen[0]?.sessionId, "s-1");
});

test("回调入参不带会话 id：宿主 agent 缺 session 时省略该字段", async () => {
  const { ctx, services, captured } = fakeCtx();
  services.set("cParse", fakeParser());
  apply(ctx);
  const service = (ctx["get"] as (name: string) => unknown)(
    "cCommand",
  ) as CCommand;
  const seen: RouteInput[] = [];
  service.register(threeLevelSpec((input) => seen.push(input)));
  await settle();
  await captured[0]?.handler({ rawInput: " search deep kw", agent: {} });
  assert.equal("sessionId" in (seen[0] ?? {}), false);
});

test("服务面可注入目录直接构造（补全读口不依赖解析）", () => {
  const { ctx } = fakeCtx();
  const service = new CCommandService(new Catalog(), ctx, {
    warnOnce() {
      // 测试里不需要告警
    },
  });
  assert.deepEqual(service.completions(), []);
});
