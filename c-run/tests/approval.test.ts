/**
 * 审批分支用例(PLAN 第 5 节、第 7 节第 1 项): never 零调用, ask 仅 allowed-once 放行。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  approvalReason,
  ensureApproved,
  readApprovalFace,
} from "../src/approval.ts";
import { FakeApproval, FakeCtx } from "./fake-ctx.ts";

/** 宿主 agent 桩（审批面按 agent.session 判会话与策略）。 */
const AGENT = { session: { id: "s-approval" } };

test("never 不读审批面、零调用", async () => {
  const face = new FakeApproval();
  await ensureApproved({
    mode: "never",
    face,
    language: "bash",
    script: "echo hi",
  });
  assert.equal(face.requests.length, 0);
});

test("ask 且 allowed-once 放行, 请求带工具名与理由", async () => {
  const face = new FakeApproval();
  await ensureApproved({
    mode: "ask",
    agent: AGENT,
    face,
    language: "python",
    script: "print('hi')\nprint('second')",
  });
  assert.equal(face.requests.length, 1);
  const request = face.requests[0];
  assert.equal(request?.toolName, "c_run");
  assert.match(request?.reason ?? "", /c-run 执行 python 脚本/);
  assert.match(request?.reason ?? "", /print\('hi'\)/);
  assert.ok((request?.reason ?? "").includes("second") === false);
});

test("ask 其余裁定 fail-closed", async () => {
  for (const outcome of ["rejected", "cancelled", "unavailable", 42]) {
    const face = new FakeApproval();
    face.outcome = outcome;
    await assert.rejects(
      ensureApproved({
        mode: "ask",
        agent: AGENT,
        face,
        language: "node",
        script: "console.log(1)",
      }),
      /c-run: 审批未通过/,
    );
  }
});

test("ask 而审批面缺面 fail-closed", async () => {
  await assert.rejects(
    ensureApproved({
      mode: "ask",
      agent: AGENT,
      face: undefined,
      language: "bash",
      script: "echo hi",
    }),
    /c-run: 审批未通过\(unavailable\)/,
  );
});

test("ask 请求抛错 fail-closed 且文案带原因", async () => {
  const face = new FakeApproval();
  face.throwOnRequest = true;
  await assert.rejects(
    ensureApproved({
      mode: "ask",
      agent: AGENT,
      face,
      language: "bash",
      script: "echo hi",
    }),
    /c-run: 审批未通过\(unavailable\)/,
  );
});

test("ask 缺 agent 时 fail-closed，并给可读原因（不再是宿主 TypeError）", async () => {
  const face = new FakeApproval();
  await assert.rejects(
    ensureApproved({ mode: "ask", face, language: "bash", script: "echo hi" }),
    /缺 agent/u,
  );
  assert.equal(face.requests.length, 0);
});

test("ask 请求透传 agent 与 callId", async () => {
  const face = new FakeApproval();
  await ensureApproved({
    mode: "ask",
    face,
    language: "bash",
    script: "echo hi",
    agent: AGENT,
    callId: "call-1",
  });
  const request = face.requests[0] as { agent?: unknown; callId?: string };
  assert.equal(request.agent, AGENT);
  assert.equal(request.callId, "call-1");
});

test("审批理由里脚本首行至多 120 字符", () => {
  const reason = approvalReason("bash", "x".repeat(300));
  assert.ok(reason.length < 200);
  assert.match(reason, /…$/);
});

test('readApprovalFace 读 ctx.get("approval")', () => {
  const ctx = new FakeCtx();
  assert.equal(readApprovalFace(ctx), ctx.approval);
  assert.equal(
    readApprovalFace(new FakeCtx({ withApproval: false })),
    undefined,
  );
  assert.equal(readApprovalFace(null), undefined);
});
