/**
 * 批 8-a 用例：只读阶段按「只读命令白名单」放行只读类命令。
 *
 * 判据（BACKLOG「c-flow: 只读阶段逐步放开只读类命令」）:
 * - 白名单为空（缺省）：只读阶段照旧整体拦 `bash` / `c_run`；
 * - 白名单非空：命令简单（无 `;` `|` `&` 重定向 命令替换 等）且首词在名单内 → 放行；
 * - 组合写法、写命令、名单外命令、空命令 → 仍拦；
 * - 写类工具（`write` / `edit` 等）不受白名单影响，一直拦。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { isReadonlyCommand, judgeStage, scriptOf } from "../src/gate.ts";
import type { FlowNode } from "../src/types.ts";

const READONLY_NODE: FlowNode = {
  id: "root/a1",
  parentId: "root",
  order: 1,
  goal: "只读阶段",
  plan: [],
  acceptKind: "skipped",
  backend: { kind: "command" },
  stage: { name: "plan", order: 1, readonly: true },
  status: "pending",
  retries: 0,
  createdAt: 1000,
};

const ALLOW = ["ls", "cat", "grep", "git", "rg", "wc", "head", "tail"];

test("白名单为空：bash / c_run 照旧整体拦", () => {
  for (const tool of ["bash", "c_run"]) {
    const verdict = judgeStage(READONLY_NODE, tool, { command: "ls" }, []);
    assert.equal(verdict?.verdict, "deny", `${tool} 应被拦`);
  }
});

test("白名单命中且命令简单：放行 bash 与 c_run", () => {
  assert.equal(
    judgeStage(READONLY_NODE, "bash", { command: "ls -la" }, ALLOW),
    undefined,
  );
  assert.equal(
    judgeStage(READONLY_NODE, "c_run", { script: "grep -n foo a.md" }, ALLOW),
    undefined,
  );
  // 前导环境变量赋值不影响首词判定
  assert.equal(
    judgeStage(READONLY_NODE, "bash", { command: "FOO=1 ls" }, ALLOW),
    undefined,
  );
});

test("组合写法与写命令仍拦", () => {
  for (const command of [
    "ls; rm -rf /tmp/x",
    "ls | sh",
    "ls && rm a",
    "cat a > b",
    "echo $(rm -rf /tmp/y)",
    "rm -rf /tmp/x",
    "curl http://x",
    "",
  ]) {
    const verdict = judgeStage(READONLY_NODE, "bash", { command }, ALLOW);
    assert.equal(verdict?.verdict, "deny", `应拦: ${command}`);
  }
});

test("写类工具不受白名单影响", () => {
  const verdict = judgeStage(READONLY_NODE, "write", { command: "ls" }, ALLOW);
  assert.equal(verdict?.verdict, "deny");
});

test("isReadonlyCommand 与 scriptOf 的边界", () => {
  assert.equal(isReadonlyCommand("ls", []), false);
  assert.equal(isReadonlyCommand("   ", ALLOW), false);
  assert.equal(isReadonlyCommand("'ls' -la", ALLOW), true);
  assert.equal(scriptOf({ script: "x" }), "x");
  assert.equal(scriptOf({ command: "y", script: "x" }), "y");
  assert.equal(scriptOf({}), "");
});
