import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { BoundaryContext, CBoundary, JudgeResult } from "../src/index.ts";
import { FakeCtx, type FakeLoggerMode } from "./fake-ctx.ts";

/** 假会话与假 agent（`agent.session` 结构面）。 */
const session = { id: "s1" };
function agentOf(target: unknown = session): { session: unknown } {
  return { session: target };
}

/** 装配: 假 ctx → apply → 取服务面。 */
function setup(): { ctx: FakeCtx; service: CBoundary; dispose: () => void } {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  const service = ctx.get("cBoundary") as CBoundary | undefined;
  assert.ok(service, "服务面应挂到 ctx");
  return { ctx, service, dispose };
}

/** 捕获 `process.stderr.write` 输出（锁死告警是否写 stderr 与兜底行格式）。 */
function captureStderr(run: () => void): string {
  const chunks: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    return true;
  }) as typeof process.stderr.write;
  try {
    run();
  } finally {
    process.stderr.write = original;
  }
  return chunks.join("");
}

/** 缺 `ctx.on` 的装配（四个面都不可用, 恰好触发四条告警）。 */
function applyWithoutOn(loggerMode?: FakeLoggerMode): {
  ctx: FakeCtx;
  dispose: () => void;
  stderr: string;
} {
  const ctx = new FakeCtx({
    withOn: false,
    ...(loggerMode === undefined ? {} : { loggerMode }),
  });
  let dispose = (): void => {};
  const stderr = captureStderr(() => {
    dispose = apply(ctx);
  });
  return { ctx, dispose, stderr };
}

/** 登记一个终端应答者（验证 `next()` 是否被交到下一应答者）。 */
function terminal(
  ctx: FakeCtx,
  event: string,
  result: unknown,
): { calls: string[] } {
  const calls: string[] = [];
  ctx.on(event, () => {
    calls.push(event);
    return result;
  });
  return { calls };
}

test("订阅姿态: 四个面都订阅, 审批与两个工具钩子置前", () => {
  const { ctx } = setup();
  assert.equal(ctx.handlersOf("session/event").length, 1);
  for (const event of [
    "approval/request",
    "tools/pre-execute",
    "tools/post-execute",
  ]) {
    const entries = ctx.handlersOf(event);
    assert.equal(entries.length, 1, `${event} 应有一条订阅`);
    assert.equal(entries[0]?.prepend, true, `${event} 应置前注册`);
  }
  assert.equal(ctx.handlersOf("session/event")[0]?.prepend, false);
});

test("审批时能取到原始工具参数, 且判别链先于界面应答者", async () => {
  const { ctx, service } = setup();
  const order: string[] = [];
  let seen: BoundaryContext | undefined;
  service.register({
    id: "TUI:observe",
    use: "observe",
    stage: "approval",
    callback: (context) => {
      order.push("observer");
      seen = context;
    },
  });
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: (context) => {
      order.push("judge");
      seen = context;
      return { verdict: "allow" };
    },
  });
  const answers = terminal(ctx, "approval/request", "allowed-once");
  // 先来一条 tool/call, 再来不带参数的审批请求（审批请求本身不带参数, 靠上下文回查）
  await ctx.emit("session/event", session, {
    type: "tool/call",
    data: { callId: "c1", name: "bash", arguments: "rm -rf build" },
  });
  const outcome = await ctx.waterfall("approval/request", {
    id: "ap-1",
    agent: agentOf(),
    toolName: "bash",
    callId: "c1",
    reason: "删除目录",
  });
  assert.equal(outcome, "allowed-once");
  assert.deepEqual(order, ["observer", "judge"]);
  assert.equal(answers.calls.length, 1);
  assert.ok(seen);
  assert.equal(seen.stage, "approval");
  assert.equal(seen.toolName, "bash");
  assert.equal(seen.arguments, "rm -rf build");
  assert.equal(seen.summary, "bash rm -rf build");
  assert.equal(seen.sessionId, "s1");
  assert.deepEqual(seen.approval, {
    id: "ap-1",
    reason: "删除目录",
    toolName: "bash",
    callId: "c1",
  });
});

test("callId 缺失且唯一匹配时按回退取原始参数", async () => {
  const { ctx, service } = setup();
  let seen: BoundaryContext | undefined;
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: (context) => {
      seen = context;
      return undefined;
    },
  });
  terminal(ctx, "approval/request", "rejected");
  await ctx.emit("session/event", session, {
    type: "tool/call",
    data: { callId: "c1", name: "bash", arguments: "ls -la" },
  });
  await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
    reason: "无 callId",
  });
  assert.ok(seen);
  assert.equal(seen.callId, "c1");
  assert.equal(seen.arguments, "ls -la");
});

test("callId 缺失且多候选: 不猜, 只带审批请求字段并告警一次", async () => {
  const { ctx, service } = setup();
  let seen: BoundaryContext | undefined;
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: (context) => {
      seen = context;
      return undefined;
    },
  });
  terminal(ctx, "approval/request", "rejected");
  await ctx.emit("session/event", session, {
    type: "tool/call",
    data: { callId: "c1", name: "bash", arguments: "ls" },
  });
  await ctx.emit("session/event", session, {
    type: "tool/call",
    data: { callId: "c2", name: "bash", arguments: "rm -rf /" },
  });
  await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
  });
  await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
  });
  assert.ok(seen);
  assert.equal(seen.arguments, undefined);
  assert.equal(seen.callId, undefined);
  assert.equal(
    ctx.logs.filter((line) => line.includes("不做猜测")).length,
    1,
    "多候选告警只报一次",
  );
});

test("审批取消: signal 已中断即返回 cancelled, 不调观察者 / 判别者 / next", async () => {
  const { ctx, service } = setup();
  let called = 0;
  service.register({
    id: "TUI:observe",
    use: "observe",
    stage: "approval",
    callback: () => {
      called += 1;
    },
  });
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => {
      called += 1;
      return { verdict: "deny", reason: "不该跑到这里" };
    },
  });
  const answers = terminal(ctx, "approval/request", "allowed-once");
  const outcome = await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
    signal: { aborted: true },
  });
  assert.equal(outcome, "cancelled");
  assert.equal(called, 0);
  assert.equal(answers.calls.length, 0);
});

test("审批取消: 判定期间中断, 返回 cancelled 且不再交下一应答者", async () => {
  const { ctx, service } = setup();
  const signal = {
    aborted: false,
  };
  let called = 0;
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => {
      called += 1;
      signal.aborted = true;
      return { verdict: "allow" };
    },
  });
  const answers = terminal(ctx, "approval/request", "allowed-once");
  const outcome = await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
    callId: "c1",
    signal,
  });
  assert.equal(called, 1);
  assert.equal(outcome, "cancelled");
  assert.equal(answers.calls.length, 0);
});

test("审批时任一拦即 rejected, 不交下一应答者", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => ({ verdict: "deny", reason: "静态名单禁止" }),
  });
  const answers = terminal(ctx, "approval/request", "allowed-once");
  const outcome = await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
    callId: "c1",
  });
  assert.equal(outcome, "rejected");
  assert.equal(answers.calls.length, 0);
});

test("审批时全放行交下一应答者, 面板不被绕过", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-flow:gate",
    stage: "approval",
    callback: () => ({ verdict: "review", reason: "留给面板" }),
  });
  const answers = terminal(ctx, "approval/request", "allowed-once");
  const outcome = await ctx.waterfall("approval/request", {
    agent: agentOf(),
    toolName: "bash",
    callId: "c1",
  });
  assert.equal(answers.calls.length, 1);
  assert.equal(outcome, "allowed-once");
});

test("执行前: 拦即拒, 返回宿主拒绝回执", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "deny", reason: "命中静态名单" }),
  });
  const answers = terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "rm -rf build",
    callId: "c1",
    agent: agentOf(),
  });
  assert.deepEqual(decision, { kind: "deny", reason: "命中静态名单" });
  assert.equal(answers.calls.length, 0);
});

test("执行前: 放与无判别者交 next(), 工具照常执行", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "allow" }),
  });
  const answers = terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
    agent: agentOf(),
  });
  assert.deepEqual(decision, { kind: "accept" });
  assert.equal(answers.calls.length, 1);
});

test("执行前送审: 末位判别者送审经宿主审批服务, 一次性放行后继续执行", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "review", reason: "阶段需确认" }),
  });
  const answers = terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
    agent: agentOf(),
  });
  assert.deepEqual(decision, { kind: "accept" });
  assert.equal(answers.calls.length, 1);
  assert.equal(ctx.approvalRequests.length, 1);
  assert.deepEqual(ctx.approvalRequests[0], {
    agent: agentOf(),
    toolName: "bash",
    callId: "c1",
    reason: "阶段需确认",
  });
});

test("执行前送审: 审批被拒即按拦处理", async () => {
  const { ctx, service } = setup();
  ctx.approvalOutcome = "rejected";
  service.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "review", reason: "阶段需确认" }),
  });
  const answers = terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
    agent: agentOf(),
  });
  assert.equal((decision as { kind?: string }).kind, "deny");
  assert.match(
    (decision as { reason?: string }).reason ?? "",
    /审批未通过（rejected）/,
  );
  assert.equal(answers.calls.length, 0);
});

test("执行前送审: 审批服务缺面时按拦处理并告警一次", async () => {
  const { ctx, service } = setup();
  ctx.services.delete("approval");
  service.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => ({ verdict: "review", reason: "阶段需确认" }),
  });
  terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
    agent: agentOf(),
  });
  assert.equal((decision as { kind?: string }).kind, "deny");
  assert.equal(
    ctx.logs.filter((line) => line.includes("宿主审批服务")).length,
    1,
  );
});

test("执行后: 判定者能看到执行结果, 拦即拦下", async () => {
  const { ctx, service } = setup();
  let seen: BoundaryContext | undefined;
  service.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: (context) => {
      seen = context;
      return { verdict: "deny", reason: "结果不合阶段要求" };
    },
  });
  const answers = terminal(ctx, "tools/post-execute", { kind: "accept" });
  const decision = await ctx.waterfall(
    "tools/post-execute",
    { name: "bash", callId: "c1", agent: agentOf() },
    { value: { exitCode: 0 } },
  );
  assert.deepEqual(decision, {
    kind: "block",
    feedback: [{ type: "text", text: "结果不合阶段要求" }],
  });
  assert.ok(seen);
  assert.equal(seen.stage, "post-execute");
  assert.deepEqual(seen.result, { value: { exitCode: 0 }, error: undefined });
  assert.equal(answers.calls.length, 0);
});

test("执行后: 送审按拦下处理, 返回宿主 block 回执并告警一次", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-flow:gate",
    stage: "post-execute",
    callback: () => ({ verdict: "review", reason: "结果需确认" }),
  });
  const answers = terminal(ctx, "tools/post-execute", { kind: "accept" });
  const decision = await ctx.waterfall(
    "tools/post-execute",
    { name: "bash", callId: "c1", agent: agentOf() },
    { value: { exitCode: 0 } },
  );
  assert.deepEqual(decision, {
    kind: "block",
    feedback: [{ type: "text", text: "结果需确认" }],
  });
  assert.equal(answers.calls.length, 0);
  assert.equal(
    ctx.logs.filter((line) => line.includes("执行后返回送审")).length,
    1,
  );
});

test("执行后: 判别者未给原因时用链兜底文案作为 feedback", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "post-execute",
    callback: () => ({ verdict: "deny" }),
  });
  terminal(ctx, "tools/post-execute", { kind: "accept" });
  const decision = await ctx.waterfall(
    "tools/post-execute",
    { name: "bash", callId: "c1", agent: agentOf() },
    { value: { exitCode: 0 } },
  );
  assert.deepEqual(decision, {
    kind: "block",
    feedback: [
      { type: "text", text: "c-boundary: c-constrain:list 拦下该工具结果" },
    ],
  });
});

test("执行后: 全放才接受, 交 next()", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "post-execute",
    callback: () => ({ verdict: "allow" }),
  });
  const answers = terminal(ctx, "tools/post-execute", { kind: "accept" });
  const decision = await ctx.waterfall(
    "tools/post-execute",
    { name: "bash", callId: "c1", agent: agentOf() },
    { value: { exitCode: 0 } },
  );
  assert.deepEqual(decision, { kind: "accept" });
  assert.equal(answers.calls.length, 1);
});

test("执行前钩子订阅失败: fail-open, 工具照常执行, list() 报告判别面不可用", async () => {
  const ctx = new FakeCtx();
  ctx.failOn.add("tools/pre-execute");
  const dispose = apply(ctx);
  const service = ctx.get("cBoundary") as CBoundary;
  assert.equal(
    ctx.logs.filter((line) => line.includes("tools/pre-execute 订阅失败"))
      .length,
    1,
  );
  service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "deny", reason: "不该生效" }),
  });
  // 装配已完成, 撤销"造错"开关, 让终端应答者能正常订阅
  ctx.failOn.clear();
  const answers = terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
  });
  assert.deepEqual(decision, { kind: "accept" });
  assert.equal(answers.calls.length, 1);
  const unavailable = (await service.list()).filter(
    (item) => item.kind === "face-unavailable",
  );
  assert.deepEqual(unavailable, [
    {
      kind: "face-unavailable",
      face: "pre-execute",
      stage: "pre-execute",
      reason: "Error: 订阅 tools/pre-execute 失败（用例造）",
    },
  ]);
  dispose();
});

test("ctx.on 不可用: 服务面仍可用, list() 报告四个面都不可用", async () => {
  const ctx = new FakeCtx({ withOn: false });
  const dispose = apply(ctx);
  const service = ctx.get("cBoundary") as CBoundary | undefined;
  assert.ok(service);
  const unavailable = (await service.list()).filter(
    (item) => item.kind === "face-unavailable",
  );
  assert.deepEqual(
    unavailable.map((item) => item.face),
    ["context", "approval", "pre-execute", "post-execute"],
  );
  assert.equal(
    ctx.logs.filter((line) => line.includes("ctx.on 不可用")).length,
    4,
  );
  // 服务面照常可注册
  const remove = service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => ({ verdict: "deny", reason: "x" }),
  });
  remove();
  dispose();
});

test("list 投影经服务面: 注册项在前, 观察者顺序为空", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-flow:gate",
    stage: "pre-execute",
    callback: () => undefined,
  });
  service.register({
    id: "c-tool:hidden",
    stage: "pre-execute",
    callback: () => undefined,
  });
  service.register({
    id: "TUI:observe",
    use: "observe",
    stage: "pre-execute",
    callback: () => undefined,
  });
  assert.deepEqual(await service.list(), [
    {
      kind: "registration",
      id: "c-tool:hidden",
      owner: "c-tool",
      use: "judge",
      stage: "pre-execute",
      order: 1,
    },
    {
      kind: "registration",
      id: "c-flow:gate",
      owner: "c-flow",
      use: "judge",
      stage: "pre-execute",
      order: 2,
    },
    {
      kind: "registration",
      id: "TUI:observe",
      owner: "TUI",
      use: "observe",
      stage: "pre-execute",
      order: null,
    },
  ]);
  assert.deepEqual(ctx.logs, []);
});

test("注销即从链上摘除, 之后不再回调", async () => {
  const { ctx, service } = setup();
  const results: JudgeResult[] = [];
  const remove = service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => {
      results.push({ verdict: "deny", reason: "已注销前的旧注册" });
      return { verdict: "deny", reason: "已注销前的旧注册" };
    },
  });
  terminal(ctx, "tools/pre-execute", { kind: "accept" });
  remove();
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "ls",
    callId: "c1",
  });
  assert.deepEqual(decision, { kind: "accept" });
  assert.deepEqual(results, []);
});

test("多方同时命中: 按位次表执行, 原因取先注册者", async () => {
  const { ctx, service } = setup();
  const called: string[] = [];
  // 故意按 c-flow → c-run → c-tool 的倒序登记, 执行顺序仍按位次表
  for (const owner of ["c-flow", "c-run", "c-tool"]) {
    service.register({
      id: `${owner}:judge`,
      stage: "pre-execute",
      callback: () => {
        called.push(owner);
        return { verdict: "deny", reason: `${owner} 命中` };
      },
    });
  }
  terminal(ctx, "tools/pre-execute", { kind: "accept" });
  const decision = await ctx.waterfall("tools/pre-execute", {
    name: "bash",
    arguments: "python3 x.py",
    callId: "c1",
    agent: agentOf(),
  });
  assert.deepEqual(called, ["c-tool"]);
  assert.deepEqual(decision, { kind: "deny", reason: "c-tool 命中" });
});

test("注册随 ctx 释放: dispose 事件清空注册表与上下文表", async () => {
  const { ctx, service } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "pre-execute",
    callback: () => undefined,
  });
  await ctx.emit("session/event", session, {
    type: "tool/call",
    data: { callId: "c1", name: "bash", arguments: "ls" },
  });
  await ctx.emit("dispose");
  assert.deepEqual(await service.list(), []);
  // 订阅随 ctx 释放一并注销: 四个面都不再有本包的监听器
  for (const event of [
    "session/event",
    "approval/request",
    "tools/pre-execute",
    "tools/post-execute",
  ]) {
    assert.equal(ctx.handlersOf(event).length, 0, `${event} 应已注销`);
  }
});

test("apply 返回的卸载函数同样清空注册", async () => {
  const { service, dispose } = setup();
  service.register({
    id: "c-constrain:list",
    stage: "approval",
    callback: () => undefined,
  });
  dispose();
  assert.deepEqual(await service.list(), []);
});

test("极简 ctx 无 provide 时退回属性挂载并告警", () => {
  const ctx = new FakeCtx();
  Object.defineProperty(ctx, "provide", { value: undefined });
  apply(ctx);
  const service = (ctx as unknown as { cBoundary?: CBoundary }).cBoundary;
  assert.ok(service);
  assert.equal(
    ctx.logs.filter((line) => line.includes("退回属性挂载")).length,
    1,
  );
  assert.equal(
    ctx.logs.filter((line) => line.includes("服务面注册失败")).length,
    0,
  );
});

test("ctx 不可用时只告警并返回空卸载函数", () => {
  const dispose = apply(null);
  assert.equal(typeof dispose, "function");
  dispose();
});

test("告警出口: 真宿主可调用 logger(scope).warn 优先, 不写 stderr", () => {
  const { ctx, dispose, stderr } = applyWithoutOn("callable");
  assert.deepEqual(ctx.loggerScopes, ["c-boundary"], "scope 用包名");
  assert.equal(ctx.logs.length, 4, "四个缺面各告警一次");
  assert.ok(
    ctx.logs.every(
      (line) =>
        line.startsWith("[c-boundary] ") &&
        !line.startsWith("[c-boundary] [c-boundary]") &&
        line.includes("ctx.on 不可用"),
    ),
    ctx.logs.join(" | "),
  );
  assert.equal(stderr, "", "走宿主 logger 时不写 stderr");
  dispose();
});

test("告警出口: 可调用 logger 工厂抛错或返回无 warn 时回退函数对象 .warn", () => {
  for (const loggerMode of [
    "callable-factory-throws",
    "callable-empty-scoped",
  ] as const) {
    const { ctx, dispose, stderr } = applyWithoutOn(loggerMode);
    assert.equal(ctx.logs.length, 4, `${loggerMode}: 函数对象 .warn 收到告警`);
    assert.ok(ctx.logs.every((line) => line.startsWith("[c-boundary] ")));
    assert.equal(stderr, "", `${loggerMode}: 不写 stderr`);
    dispose();
  }
});

test("告警出口: 对象形态 logger 兼容, 不写 stderr", () => {
  const { ctx, dispose, stderr } = applyWithoutOn();
  assert.equal(ctx.logs.length, 4);
  assert.ok(
    ctx.logs.every(
      (line) =>
        line.startsWith("[c-boundary] ") &&
        !line.startsWith("[c-boundary] [c-boundary]") &&
        line.includes("ctx.on 不可用"),
    ),
  );
  assert.equal(stderr, "", "对象形态 logger 生效时不写 stderr");
  dispose();
});

test("告警出口: 无 logger 回落 stderr, 保留 [c-boundary] 前缀与行格式", () => {
  const { ctx, dispose, stderr } = applyWithoutOn("none");
  assert.deepEqual(ctx.logs, []);
  const lines = stderr.trimEnd().split("\n");
  assert.equal(lines.length, 4);
  assert.ok(
    lines.every(
      (line) =>
        line.startsWith("[c-boundary] warn: ") &&
        line.includes("ctx.on 不可用"),
    ),
    stderr,
  );
  dispose();
});

test("告警出口: logger.warn 抛错时回落 stderr", () => {
  const { ctx, dispose, stderr } = applyWithoutOn("throwing");
  assert.deepEqual(ctx.logs, []);
  const lines = stderr.trimEnd().split("\n");
  assert.equal(lines.length, 4);
  assert.ok(
    lines.every((line) => line.startsWith("[c-boundary] warn: ")),
    stderr,
  );
  dispose();
});
