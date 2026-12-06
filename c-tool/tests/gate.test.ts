import assert from "node:assert/strict";
import test from "node:test";

import {
  buildJudge,
  GATE_ID,
  installGate,
  unrevealedReason,
} from "../src/gate.ts";
import { FakeBoundary } from "./fake-ctx.ts";

/** 受管集合: `c_memory` 受管, `bash` 初始（不受管）, `c_hidden` 已静态移出。 */
function judgeOf(
  revealed: readonly string[] = [],
  sessionId: string | undefined = "s1",
): { judge: (context: unknown) => unknown; boundary: FakeBoundary } {
  const boundary = new FakeBoundary();
  const managed = new Set(["c_memory", "coagent"]);
  installGate({
    boundary,
    isManaged: (toolName) => managed.has(toolName),
    isRevealed: (session, toolName) =>
      session === sessionId && revealed.includes(toolName),
  });
  const registration = boundary.registrations[0];
  assert.ok(registration, "门禁应注册进 cBoundary");
  return {
    judge: (context: unknown) => registration.callback(context as never),
    boundary,
  };
}

test("门禁注册形态: id 为 c-tool:unrevealed, 用途 judge, 时机 pre-execute", () => {
  const { boundary } = judgeOf();
  const registration = boundary.registrations[0];
  assert.equal(registration?.id, GATE_ID);
  assert.equal(registration?.id, "c-tool:unrevealed");
  assert.equal(registration?.use, "judge");
  assert.equal(registration?.stage, "pre-execute");
  assert.equal(boundary.registrations.length, 1);
});

test("受管且未揭示: 回拦与固定原因", () => {
  const { judge } = judgeOf();
  const verdict = judge({ toolName: "c_memory", sessionId: "s1" }) as {
    verdict: string;
    reason: string;
  };
  assert.deepEqual(verdict, {
    verdict: "deny",
    reason: unrevealedReason("c_memory"),
  });
  assert.match(verdict.reason, /c_memory 未在当前会话揭示/);
  assert.match(verdict.reason, /c_tool_query/);
});

test("已揭示: 弃权回 undefined", () => {
  const { judge } = judgeOf(["c_memory"]);
  assert.equal(judge({ toolName: "c_memory", sessionId: "s1" }), undefined);
});

test("其它会话揭示不影响本会话: 仍拦", () => {
  const { judge } = judgeOf(["c_memory"], "s1");
  assert.equal(
    (judge({ toolName: "c_memory", sessionId: "s2" }) as { verdict: string })
      .verdict,
    "deny",
  );
});

test("初始工具与静态移出工具不在受管集合: 弃权", () => {
  const { judge } = judgeOf();
  assert.equal(judge({ toolName: "bash", sessionId: "s1" }), undefined);
  assert.equal(judge({ toolName: "c_hidden", sessionId: "s1" }), undefined);
});

test("上下文不合法: 无工具名弃权; 缺会话 id 按未揭示拦（fail-closed）", () => {
  const { judge } = judgeOf();
  assert.equal(judge({ sessionId: "s1" }), undefined);
  assert.equal(judge({ toolName: "", sessionId: "s1" }), undefined);
  assert.equal(judge(undefined as unknown), undefined);
  const verdict = judge({ toolName: "c_memory" }) as { verdict: string };
  assert.equal(verdict.verdict, "deny");
});

test("注销即摘除; 重复注销幂等; 注册抛错原样抛出", () => {
  const boundary = new FakeBoundary();
  const dispose = installGate({
    boundary,
    isManaged: () => true,
    isRevealed: () => false,
  });
  assert.equal(boundary.registrations.length, 1);
  dispose();
  dispose();
  assert.equal(boundary.registrations.length, 0);

  const failing = new FakeBoundary();
  failing.failRegister = true;
  assert.throws(
    () =>
      installGate({
        boundary: failing,
        isManaged: () => true,
        isRevealed: () => false,
      }),
    /cBoundary\.register 拒绝/,
  );
});

test("buildJudge 只做判定: 不依赖 cBoundary, 可直接单测", () => {
  const judge = buildJudge({
    isManaged: (toolName) => toolName === "x",
    isRevealed: () => false,
  });
  assert.deepEqual(judge({ toolName: "x", sessionId: "s" }), {
    verdict: "deny",
    reason: unrevealedReason("x"),
  });
  assert.equal(judge({ toolName: "y", sessionId: "s" }), undefined);
});
