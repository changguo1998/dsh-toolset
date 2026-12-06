/**
 * c-flow 阶段门禁用例: 只读阶段的写面分类与弃权。
 *
 * 覆盖: 内置写类名单五条、条件型两条（`ast_replace` / `md_logic`）、整体拦 `bash` / `c_run`;
 *   非只读阶段、无阶段归属与名单外工具一律弃权; 原因含阶段名与下一步; 注册项 id / 用途 /
 *   时机, 注销幂等、缺面与登记失败各只告警一次。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GATE_ID,
  GATE_STAGE,
  GATE_USE,
  judgeStage,
  registerGate,
} from "../src/gate.ts";
import { createWarner } from "../src/log.ts";
import type { FlowNode } from "../src/types.ts";
import { FakeBoundary, FakeHost } from "./fake-host.ts";

/** 只读阶段的节点。 */
const READONLY_NODE: FlowNode = {
  id: "root/a1",
  parentId: "root",
  order: 1,
  goal: "读完三份文档",
  plan: [],
  acceptKind: "skipped",
  backend: { kind: "command" },
  stage: { name: "plan", order: 1, readonly: true },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

/** 非只读阶段的节点。 */
const WRITABLE_NODE: FlowNode = {
  ...READONLY_NODE,
  stage: { name: "execute", order: 5, readonly: false },
};

test("只读阶段拦内置写类工具五条", () => {
  for (const tool of ["write", "edit", "apply_patch", "patch", "hash_edit"]) {
    const verdict = judgeStage(READONLY_NODE, tool, {});
    assert.equal(verdict?.verdict, "deny", `${tool} 应被拦`);
    assert.match(verdict?.reason ?? "", /当前阶段 plan 只读/u);
    assert.match(verdict?.reason ?? "", /当前节点 root\/a1/u);
    assert.match(verdict?.reason ?? "", /验收通过后进入下一阶段/u);
  }
});

test("条件型两条: ast_replace 的 write 与 md_logic 的 action", () => {
  assert.equal(
    judgeStage(READONLY_NODE, "ast_replace", { write: true })?.verdict,
    "deny",
  );
  assert.equal(
    judgeStage(READONLY_NODE, "ast_replace", { write: false }),
    undefined,
  );
  assert.equal(judgeStage(READONLY_NODE, "ast_replace", {}), undefined);
  assert.equal(
    judgeStage(READONLY_NODE, "md_logic", { action: "replace" })?.verdict,
    "deny",
  );
  assert.equal(
    judgeStage(READONLY_NODE, "md_logic", { action: "outline" }),
    undefined,
  );
});

test("条件型参数也认 arguments 包装", () => {
  assert.equal(
    judgeStage(READONLY_NODE, "ast_replace", { arguments: { write: true } })
      ?.verdict,
    "deny",
  );
  assert.equal(
    judgeStage(READONLY_NODE, "md_logic", { arguments: { action: "replace" } })
      ?.verdict,
    "deny",
  );
});

test("整体拦 bash 与 c_run（不解析命令内容）", () => {
  assert.equal(
    judgeStage(READONLY_NODE, "bash", { script: "ls" })?.verdict,
    "deny",
  );
  assert.equal(
    judgeStage(READONLY_NODE, "c_run", { script: "true" })?.verdict,
    "deny",
  );
});

test("三类弃权: 非只读阶段 / 无阶段归属 / 名单外工具与无节点", () => {
  assert.equal(judgeStage(WRITABLE_NODE, "write", {}), undefined);
  assert.equal(judgeStage(WRITABLE_NODE, "bash", {}), undefined);
  assert.equal(
    judgeStage({ ...READONLY_NODE, stage: undefined }, "write", {}),
    undefined,
  );
  assert.equal(judgeStage(READONLY_NODE, "read", {}), undefined);
  assert.equal(judgeStage(READONLY_NODE, "grep", {}), undefined);
  assert.equal(judgeStage(undefined, "write", {}), undefined);
});

test("登记阶段门禁: id / 用途 / 时机各一次, 注销幂等", async () => {
  const host = new FakeHost();
  const boundary = new FakeBoundary();
  host.install("cBoundary", boundary);
  const dispose = registerGate(host, {
    currentNodeOf: () => READONLY_NODE,
    warner: createWarner(() => {}),
  });
  assert.equal(boundary.registrations.length, 1);
  assert.equal(boundary.registrations[0]?.id, GATE_ID);
  assert.equal(boundary.registrations[0]?.use, GATE_USE);
  assert.equal(boundary.registrations[0]?.stage, GATE_STAGE);
  const verdict = await boundary.judge("write", { path: "a.ts" }, "s-root");
  assert.equal((verdict as { verdict?: string }).verdict, "deny");
  dispose();
  dispose();
  assert.equal(boundary.registrations[0]?.disposed, true);
});

test("门禁按会话现读当前节点: 无树时弃权", async () => {
  const host = new FakeHost();
  const boundary = new FakeBoundary();
  host.install("cBoundary", boundary);
  const warnings: string[] = [];
  registerGate(host, {
    currentNodeOf: () => undefined,
    warner: createWarner((message) => warnings.push(message)),
  });
  const verdict = await boundary.judge("write", {}, "s-root");
  assert.equal(verdict, undefined);
  assert.equal(warnings.length, 0);
});

test("cBoundary 缺面只告警一次且不抛", () => {
  const host = new FakeHost();
  const warnings: string[] = [];
  const warner = createWarner((message) => warnings.push(message));
  const dispose = registerGate(host, {
    currentNodeOf: () => READONLY_NODE,
    warner,
  });
  dispose();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cBoundary 不可用/u);
});

test("登记抛错只告警一次, 返回幂等空注销", async () => {
  const host = new FakeHost();
  const boundary = new FakeBoundary();
  boundary.throwOnRegister = new Error("判别链已冻结");
  host.install("cBoundary", boundary);
  const warnings: string[] = [];
  const dispose = registerGate(host, {
    currentNodeOf: () => READONLY_NODE,
    warner: createWarner((message) => warnings.push(message)),
  });
  dispose();
  dispose();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /阶段门禁登记失败/u);
});
