import assert from "node:assert/strict";
import test from "node:test";

import { Catalog } from "../src/catalog.ts";
import {
  DEFAULT_INITIAL_TOOLS,
  DEFAULT_PLAIN_WHEN_TOOLS,
  resolveConfig,
} from "../src/config.ts";
import {
  HostSurfaceError,
  installHostSurfaces,
  type HostSurfaces,
} from "../src/host.ts";
import { FakeCtx, FakeHost } from "./fake-ctx.ts";

/** 造一个假宿主: 两个根代理视图（根 + 子代理）+ 三个工具, 其中一个带 `when`。 */
function setupHost(): { ctx: FakeCtx; host: FakeHost } {
  const ctx = new FakeCtx({
    agents: [{ id: "root" }, { id: "sub", subagent: true }],
  });
  const host = ctx.host;
  host.addTool({
    name: "bash",
    description: "执行命令。完整说明里有大量细节\n第二段",
    parameters: { type: "object", properties: { command: { type: "string" } } },
    execute: async (args: unknown) => ({ ran: args }),
  });
  host.addTool({
    name: "read",
    description: "读文件。完整说明里的细节",
    parameters: { type: "object", properties: { path: { type: "string" } } },
    execute: async (args: unknown) => ({ read: args }),
  });
  host.addTool({
    name: "web_search",
    description: "联网检索。条件工具的完整说明",
    parameters: { type: "object", properties: { query: { type: "string" } } },
    execute: async () => "searched",
  });
  host.conditional.add("web_search");
  // rc.4 条件工具由提供方按 Agent 开放; 这里模拟条件成立: 根与子代理都可见。
  host.offer("root", "web_search");
  host.offer("sub", "web_search");
  return { ctx, host };
}

/** 接入一次（默认配置: 无初始名单、无白名单）。 */
function install(
  ctx: FakeCtx,
  options: {
    initialTools?: readonly string[];
    conditionalTools?: readonly string[];
    allowedWhenTools?: readonly string[];
    plainWhenTools?: readonly string[];
    owned?: readonly string[];
    declaredInitial?: readonly string[];
  } = {},
): { surfaces: HostSurfaces; catalog: Catalog; warns: string[] } {
  const catalog = new Catalog();
  const warns: string[] = [];
  const surfaces = installHostSurfaces({
    ctx,
    tools: ctx.host.tools,
    catalog,
    config: resolveConfig({ initialTools: [], plainWhenTools: [], ...options }),
    owned: new Set(options.owned ?? []),
    declaredInitial: new Set(options.declaredInitial ?? []),
    warnOnce: (key, message) => {
      if (warns.some((line) => line.startsWith(`${key}:`))) return;
      warns.push(`${key}:${message}`);
    },
    warn: (message) => warns.push(`warn:${message}`),
  });
  return { surfaces, catalog, warns };
}

test("根代理视图: 非初始工具换成短说明与宽松占位, 子代理沿用宿主原定义", () => {
  const { ctx } = setupHost();
  const beforeRoot = ctx.host.schemasOf("root");
  const beforeSub = ctx.host.schemasOf("sub");
  const { surfaces } = install(ctx);

  const bashRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "bash");
  assert.ok(bashRoot);
  assert.equal(
    bashRoot.description,
    "执行命令。完整说明里有大量细节 完整说明与参数 schema 经 c_tool_query 查询。",
  );
  assert.deepEqual(bashRoot.parameters, {
    type: "object",
    properties: {},
    additionalProperties: true,
    description: "完整参数 schema 经 c_tool_query 查询",
  });

  assert.deepEqual(
    ctx.host.schemasOf("sub"),
    beforeSub,
    "子代理不接管（影子注册只做根代理）",
  );
  assert.notDeepEqual(ctx.host.schemasOf("root"), beforeRoot);
  assert.deepEqual([...surfaces.managed].sort(), ["bash", "read"]);
  assert.deepEqual([...surfaces.targets], ["root"]);
});

test("条件工具: 白名单外的被一次性静态移出, 根代理视图看不到", () => {
  const { ctx } = setupHost();
  const { surfaces } = install(ctx, { conditionalTools: ["web_search"] });
  assert.deepEqual([...surfaces.denied], ["web_search"]);
  assert.equal(
    ctx.host.namesOf("root").includes("web_search"),
    false,
    "白名单外的条件工具应移出根代理模型面",
  );
  assert.equal(
    ctx.host.namesOf("sub").includes("web_search"),
    true,
    "子代理不动",
  );
});

test("条件工具: 豁免名单按普通工具处理; 白名单保留宿主原样", () => {
  const exempt = setupHost();
  install(exempt.ctx, {
    conditionalTools: ["web_search"],
    plainWhenTools: ["web_search"],
  });
  const webRoot = exempt.ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "web_search");
  assert.ok(webRoot);
  assert.match(
    webRoot.description,
    /完整说明与参数 schema 经 c_tool_query 查询/,
    "豁免后走短说明",
  );

  const kept = setupHost();
  const { surfaces } = install(kept.ctx, {
    conditionalTools: ["web_search"],
    allowedWhenTools: ["web_search"],
  });
  assert.deepEqual([...surfaces.denied], []);
  const keptRoot = kept.ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "web_search");
  assert.equal(
    keptRoot?.description,
    "联网检索。条件工具的完整说明",
    "白名单内的条件工具保留宿主原样",
  );
});

test("catalog 收编全文: 非初始工具收进 catalog, 条件工具与初始工具不收", () => {
  const { ctx } = setupHost();
  const { catalog } = install(ctx, { initialTools: ["read"] });
  assert.deepEqual([...catalog.names()].sort(), ["bash"]);
  const bash = catalog.get("bash");
  assert.equal(bash?.description, "执行命令。完整说明里有大量细节\n第二段");
  assert.equal(bash?.source, "host");
  assert.equal(bash?.initial, false);
  assert.deepEqual(bash?.parameters, {
    type: "object",
    properties: { command: { type: "string" } },
  });
});

test("初始名单: 通配展开后保留完整定义, 未命中的模式告警一次", () => {
  const { ctx } = setupHost();
  const { surfaces, warns } = install(ctx, {
    initialTools: ["ba*", "nomatch_*"],
  });
  assert.deepEqual([...surfaces.initial].sort(), ["bash"]);
  const bashRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "bash");
  assert.equal(
    bashRoot?.description,
    "执行命令。完整说明里有大量细节\n第二段",
    "初始工具保留完整说明",
  );
  assert.match(warns.join(" | "), /initialTools 未命中任何工具: nomatch_\*/);
});

test("初始名单含白名单外条件工具: 按静态移出处理并告警一次", () => {
  const { ctx } = setupHost();
  const { surfaces, warns } = install(ctx, { initialTools: ["web_search"] });
  assert.equal(surfaces.initial.has("web_search"), false);
  assert.match(warns.join(" | "), /含白名单外条件工具: web_search/);
  assert.equal(ctx.host.namesOf("root").includes("web_search"), false);
});

test("缺省名单: web_* 同属初始与豁免则保留完整定义; bash 非初始走短说明", () => {
  const { ctx } = setupHost();
  const { surfaces, warns } = install(ctx, {
    initialTools: DEFAULT_INITIAL_TOOLS,
    plainWhenTools: DEFAULT_PLAIN_WHEN_TOOLS,
  });
  assert.equal(
    surfaces.denied.has("web_search"),
    false,
    "web_search 在豁免名单, 不被静态移出",
  );
  assert.equal(
    surfaces.denied.has("exit_plan_mode"),
    true,
    "plan-mode 工具默认静态移出（本仓完全不使用宿主 plan-mode 工具）",
  );
  assert.equal(
    surfaces.denied.has("document_render"),
    true,
    "未挂载的显式条件工具也预先 deny",
  );
  assert.equal(surfaces.initial.has("read"), true);
  assert.equal(surfaces.initial.has("web_search"), true);
  assert.equal(surfaces.initial.has("bash"), false);
  assert.equal(surfaces.managed.has("bash"), true);
  assert.equal(surfaces.managed.has("web_search"), false);
  const webRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "web_search");
  assert.equal(
    webRoot?.description,
    "联网检索。条件工具的完整说明",
    "初始的 web_search 保留完整说明",
  );
  const bashRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "bash");
  assert.match(
    bashRoot?.description ?? "",
    /完整说明与参数 schema 经 c_tool_query 查询/,
    "bash 不在初始名单, 换成短说明",
  );
  assert.equal(
    warns.some((line) => line.includes("initialTools 未命中")),
    false,
    "缺省初始名单都是精确名: 暂未可见也不告警",
  );
});

test("本包登记与显式初始的名字跳过影子; 影子执行面转交原回调", async () => {
  const { ctx } = setupHost();
  const { surfaces } = install(ctx, {
    owned: ["read"],
    declaredInitial: ["bash"],
  });
  assert.deepEqual([...surfaces.managed], []);
  assert.equal(
    ctx.host.schemasOf("root").find((schema) => schema.name === "bash")
      ?.description,
    "执行命令。完整说明里有大量细节\n第二段",
  );
  const readRoot = ctx.host
    .schemasOf("root")
    .find((schema) => schema.name === "read");
  assert.equal(
    readRoot?.description,
    "读文件。完整说明里的细节",
    "已登记工具不重复包装",
  );
});

test("影子严格校验: 派发前按完整 schema 校验, 合规时转交原执行回调", async () => {
  const { ctx } = setupHost();
  install(ctx);
  const shadow = ctx.host.agentTools("root").get("read");
  assert.ok(shadow, "根代理作用域应有 read 的影子");
  const execute = shadow.execute as (
    args: unknown,
    exec?: unknown,
  ) => Promise<unknown>;
  assert.deepEqual(await execute({ path: "/tmp/x" }), {
    read: { path: "/tmp/x" },
  });
  await assert.rejects(
    () => execute({ path: 7 }),
    (error: unknown) =>
      (error as { code?: string }).code === "TOOL_INVALID_ARGUMENTS",
  );
});

test("撤销影子: 根代理视图与接管前逐名一致, catalog 收编条目一并移除", () => {
  const { ctx } = setupHost();
  const before = ctx.host.schemasOf("root");
  const { surfaces, catalog } = install(ctx);
  assert.equal(catalog.size, 2);
  surfaces.dispose();
  assert.deepEqual(ctx.host.schemasOf("root"), before);
  assert.equal(catalog.size, 0);
  assert.deepEqual([...surfaces.managed], []);
});

test("自检失败: getAll 缺失时抛 HostSurfaceError 且不落任何登记", () => {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
  const catalog = new Catalog();
  assert.throws(
    () =>
      installHostSurfaces({
        ctx,
        tools: { register: () => () => {} },
        catalog,
        config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
        owned: new Set(),
        declaredInitial: new Set(),
        warnOnce: () => {},
        warn: () => {},
      }),
    (error: unknown) => {
      assert.equal(error instanceof HostSurfaceError, true);
      assert.equal((error as HostSurfaceError).phase, "self-check");
      return true;
    },
  );
  assert.equal(catalog.size, 0);
  assert.deepEqual(ctx.host.schemasOf("root"), []);
});

test("静态移出失败: restrict 抛错时抛 HostSurfaceError, 已登记影子回退", () => {
  const { ctx } = setupHost();
  ctx.host.failRestrict = true;
  const before = ctx.host.schemasOf("root");
  const catalog = new Catalog();
  assert.throws(
    () =>
      installHostSurfaces({
        ctx,
        tools: ctx.host.tools,
        catalog,
        config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
        owned: new Set(),
        declaredInitial: new Set(),
        warnOnce: () => {},
        warn: () => {},
      }),
    (error: unknown) => {
      assert.equal((error as HostSurfaceError).phase, "deny");
      return true;
    },
  );
  assert.deepEqual(ctx.host.schemasOf("root"), before);
  assert.equal(catalog.size, 0);
});

test("残留失败: 静态移出后模型面仍残留同名工具时整体回退", () => {
  const { ctx } = setupHost();
  ctx.host.leakDeny = true;
  const before = ctx.host.schemasOf("root");
  const catalog = new Catalog();
  assert.throws(
    () =>
      installHostSurfaces({
        ctx,
        tools: ctx.host.tools,
        catalog,
        config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
        owned: new Set(),
        declaredInitial: new Set(),
        warnOnce: () => {},
        warn: () => {},
      }),
    (error: unknown) => {
      assert.equal((error as HostSurfaceError).phase, "residual");
      assert.match((error as Error).message, /仍有残留: web_search/);
      return true;
    },
  );
  assert.deepEqual(ctx.host.schemasOf("root"), before);
  assert.equal(catalog.size, 0);
});

test("根未就绪: getAll 抛 TOOL_REGISTRY_UNAVAILABLE 时抛 phase=root（供接线层延迟重试）", () => {
  const { ctx } = setupHost();
  ctx.host.rootReady = false;
  const catalog = new Catalog();
  assert.throws(
    () =>
      installHostSurfaces({
        ctx,
        tools: ctx.host.tools,
        catalog,
        config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
        owned: new Set(),
        declaredInitial: new Set(),
        warnOnce: () => {},
        warn: () => {},
      }),
    (error: unknown) => {
      assert.equal(error instanceof HostSurfaceError, true);
      assert.equal((error as HostSurfaceError).phase, "root");
      return true;
    },
  );
  assert.equal(catalog.size, 0);
});

test("PTC 根: getAll 仅返回 run_code 时抛 phase=ptc（不接管 PTC 工具面）", () => {
  const { ctx } = setupHost();
  ctx.host.ptcRoot = true;
  const catalog = new Catalog();
  assert.throws(
    () =>
      installHostSurfaces({
        ctx,
        tools: ctx.host.tools,
        catalog,
        config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
        owned: new Set(),
        declaredInitial: new Set(),
        warnOnce: () => {},
        warn: () => {},
      }),
    (error: unknown) => {
      assert.equal(error instanceof HostSurfaceError, true);
      assert.equal((error as HostSurfaceError).phase, "ptc");
      return true;
    },
  );
  assert.equal(catalog.size, 0);
});

test("影子注册失败仍纳管（宁多拦不绕过门禁）, 只告警一次", () => {
  const ctx = new FakeCtx({ agents: [{ id: "root" }] });
  ctx.host.addTool({
    name: "bash",
    description: "执行命令。细节",
    parameters: {},
  });
  // 影子注册在 agent 作用域: 让 agent 层的 first shadow 抛错。
  const agentTools = ctx.host.agentTools("root");
  agentTools.register({
    name: "bash",
    description: "占位定义",
    parameters: {},
  });
  const catalog = new Catalog();
  const warns: string[] = [];
  const surfaces = installHostSurfaces({
    ctx,
    tools: ctx.host.tools,
    catalog,
    config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
    owned: new Set(),
    declaredInitial: new Set(),
    warnOnce: (key, message) => warns.push(`${key}:${message}`),
    warn: () => {},
  });
  assert.equal(surfaces.managed.has("bash"), true, "影子失败也纳管");
  assert.match(warns.join(" | "), /短定义注册失败/);
});

test("新根代理出现时补做, 子代理不补做; 代理释放时撤掉该作用域登记", () => {
  const { ctx } = setupHost();
  const { surfaces } = install(ctx);
  const late = ctx.host.createAgent({ id: "root2" });
  surfaces.admit(late as never);
  assert.deepEqual(
    ctx.host.agents.get("root2")?.ctx["tools"] === undefined,
    false,
  );
  assert.equal(
    ctx.host.schemasOf("root2").find((schema) => schema.name === "bash")
      ?.description,
    "执行命令。完整说明里有大量细节 完整说明与参数 schema 经 c_tool_query 查询。",
  );

  const sub = ctx.host.createAgent({ id: "sub2", subagent: true });
  surfaces.admit(sub as never);
  assert.equal(
    ctx.host.schemasOf("sub2").find((schema) => schema.name === "bash")
      ?.description,
    "执行命令。完整说明里有大量细节\n第二段",
  );

  surfaces.release("root2");
  assert.equal(
    ctx.host.schemasOf("root2").find((schema) => schema.name === "bash")
      ?.description,
    "执行命令。完整说明里有大量细节\n第二段",
    "释放后该作用域恢复原样",
  );
});

test("无代理时不注册全局影子: 根代理出现后 admit 按作用域重读并收编宿主工具", () => {
  const ctx = new FakeCtx();
  ctx.host.addTool({
    name: "bash",
    description: "执行命令。完整说明里有大量细节\n第二段",
    parameters: { type: "object", properties: { command: { type: "string" } } },
    execute: async () => "ran",
  });
  ctx.host.addTool({
    name: "read",
    description: "读文件。完整说明里的细节",
    parameters: { type: "object", properties: { path: { type: "string" } } },
    execute: async () => "read",
  });
  const beforeGlobal = new Map(ctx.host.global);

  const catalog = new Catalog();
  const warns: string[] = [];
  const surfaces = installHostSurfaces({
    ctx,
    tools: ctx.host.tools,
    catalog,
    config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
    owned: new Set<string>(),
    declaredInitial: new Set<string>(),
    warnOnce: (key, message) => {
      if (warns.some((line) => line.startsWith(`${key}:`))) return;
      warns.push(`${key}:${message}`);
    },
    warn: (message) => warns.push(`warn:${message}`),
  });

  assert.equal(surfaces.managed.size, 0, "无根代理时没有可收编对象");
  assert.equal(catalog.size, 0);
  assert.deepEqual([...surfaces.targets], []);
  assert.equal(warns.length, 0);

  const root = ctx.host.createAgent({ id: "root" });
  surfaces.admit(root as never);
  assert.deepEqual([...surfaces.managed].sort(), ["bash", "read"]);
  assert.deepEqual([...surfaces.targets], ["root"]);
  assert.equal(catalog.has("bash"), true, "按作用域重读后应被收编");
  const shadowed = ctx.host.agentTools("root").get("bash");
  assert.equal(
    shadowed?.description,
    "执行命令。完整说明里有大量细节 完整说明与参数 schema 经 c_tool_query 查询。",
  );
  assert.deepEqual(shadowed?.parameters, {
    type: "object",
    properties: {},
    additionalProperties: true,
    description: "完整参数 schema 经 c_tool_query 查询",
  });
  assert.deepEqual(
    new Map(ctx.host.global),
    beforeGlobal,
    "影子只注册在 agent 作用域, 不污染全局层",
  );
});

test("无根代理且无工具时接管仍成功: 后续登记与查询工具不受影响", () => {
  const ctx = new FakeCtx();
  const catalog = new Catalog();
  const surfaces = installHostSurfaces({
    ctx,
    tools: ctx.host.tools,
    catalog,
    config: resolveConfig({ initialTools: [], plainWhenTools: [] }),
    owned: new Set<string>(),
    declaredInitial: new Set<string>(),
    warnOnce: () => {},
    warn: () => {},
  });
  assert.deepEqual([...surfaces.managed], []);
  assert.deepEqual([...surfaces.targets], []);
  surfaces.dispose();
});
