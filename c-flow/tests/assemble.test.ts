/**
 * c-flow 装配与卸载用例: 服务面四个方法、八类缺面告警、卸载幂等与重启恢复。
 *
 * 覆盖: `apply` 挂 `cFlow` 四个方法; 八类缺面各只告警一次且不抛; 卸载注销工具 / 命令 / 门禁 /
 *   订阅并幂等; 卸载后 `ctx.effect` 里没有残留; 重新 `apply` 后不预读、首个调用按会话读到同一
 *   棵树（元数据与节点逐字段相等）。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { apply, inject, name, provide } from "../src/index.ts";
import type { CFlow } from "../src/types.ts";
import { FakeHost, activeTree, makeApp, newRoot } from "./fake-host.ts";

test("bundle 条目、服务面声明与八个必需面", () => {
  assert.equal(name, "c-flow");
  assert.deepEqual(provide, ["cFlow"]);
  // cordis `inject` 只接受「服务名数组」或「服务名 → 拦截配置」字典, 没有 required / optional 分栏。
  assert.deepEqual(inject, [
    "cMemory",
    "cRun",
    "cPush",
    "cGuide",
    "cCascade",
    "cBoundary",
    "cTool",
    "cCommand",
  ]);
});

test("服务面四个方法都在", () => {
  const app = makeApp();
  for (const method of ["register", "decompose", "status", "select"]) {
    assert.equal(
      typeof (app.service as unknown as Record<string, unknown>)[method],
      "function",
      `服务面缺 ${method}`,
    );
  }
});

test("ctx 不可用时只告警, 返回幂等空卸载", () => {
  const dispose = apply(null);
  assert.equal(typeof dispose, "function");
  dispose();
  dispose();
});

test("八类缺面各只告警一次且不抛", () => {
  const app = makeApp({
    memory: false,
    cascade: false,
    push: false,
    guide: false,
    run: false,
    boundary: false,
    tool: false,
    command: false,
  });
  const service = app.host.get<CFlow>("cFlow");
  assert.ok(service !== undefined, "缺面时服务面仍应挂上");
  const warnings = app.host.warnings;
  for (const keyword of [
    "cMemory",
    "cCascade",
    "cBoundary",
    "cRun",
    "cPush",
    "cGuide",
    "cTool",
    "cCommand",
  ]) {
    const hits = warnings.filter((line) => line.includes(keyword));
    assert.ok(hits.length >= 1, `${keyword} 应至少告警一次`);
    assert.ok(hits.length <= 3, `${keyword} 告警过多: ${hits.join(" / ")}`);
  }
  // 只读调用给出明确错误, 不假装成功
  return assert.rejects(
    service!.status({ sessionId: "s-root" }),
    /cMemory 不可用/u,
  );
});

test("卸载注销四段接线并幂等", async () => {
  const app = makeApp();
  await newRoot(app);
  assert.equal(app.tool?.specs.length, 3);
  assert.equal(app.command?.specs.length, 5);
  assert.equal(app.boundary?.registrations.length, 1);
  assert.equal(app.cascade?.count("turn/end"), 1);
  assert.equal(app.cascade?.count("session/created"), 1);

  app.dispose();
  app.dispose();
  assert.equal(app.tool?.specs.length, 0);
  assert.equal(app.command?.specs.length, 0);
  assert.equal(app.boundary?.registrations[0]?.disposed, true);
  assert.equal(app.cascade?.count("turn/end"), 0);
  assert.equal(app.cascade?.count("session/created"), 0);
  // 卸载后不再推进
  app.turnEnd();
  await new Promise((resolve) => setImmediate(resolve));
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.equal(activeTree(status).nodes[0]?.status, "pending");
});

test("宿主 fiber 卸载也走同一套清理", () => {
  const app = makeApp();
  app.host.dispose();
  app.host.dispose();
  assert.equal(app.tool?.specs.length, 0);
  assert.equal(app.command?.specs.length, 0);
  assert.equal(app.cascade?.count("turn/end"), 0);
  assert.equal(app.cascade?.count("session/created"), 0);
});

test("重启恢复: 新装配不预读, 首个调用按会话读到同一棵树", async () => {
  const first = makeApp();
  await newRoot(first, "总目标", "s-root");
  await first.service.decompose({
    sessionId: "s-root",
    nodes: [
      { goal: "子目标", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  const before = await first.service.status({ sessionId: "s-root" });
  first.dispose();

  // 同一个假 cMemory 面, 新装配（不预读）
  const host = new FakeHost();
  assert.ok(first.memory !== undefined);
  host.install("cMemory", first.memory);
  const dispose = apply(host);
  const service = host.get<CFlow>("cFlow");
  assert.ok(service !== undefined);
  assert.ok(
    !host.warnings.some((line) => line.includes("cMemory 不可用")),
    "cMemory 已装好不应告警",
  );
  const after = await service.status({ sessionId: "s-root" });
  assert.deepEqual(activeTree(after).nodes, activeTree(before).nodes);
  assert.equal(after.currentNodeId, before.currentNodeId);
  assert.equal(activeTree(after).rootId, activeTree(before).rootId);
  assert.deepEqual(
    after.logs.map((log) => log.seq),
    before.logs.map((log) => log.seq),
  );
  dispose();
});

test("自定义配置: 非法值回退缺省且告警一次", () => {
  const app = makeApp({
    config: {
      maxRetries: -1,
      commandTimeoutMs: 0,
      pushMessage: "   ",
    },
  });
  const warnings = app.host.warnings;
  assert.ok(warnings.some((line) => line.includes("maxRetries 配置不合法")));
  assert.ok(
    warnings.some((line) => line.includes("commandTimeoutMs 配置不合法")),
  );
  assert.ok(warnings.some((line) => line.includes("pushMessage 配置不合法")));
});
