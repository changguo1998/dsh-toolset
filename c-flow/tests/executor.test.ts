/**
 * c-flow 执行后端用例: command / subagent / workflow 三类分派与缺面结果。
 *
 * 覆盖: command 走 `cRun.exec` 且审批为 `never`、退出码判成功失败、抛错按运行失败;
 *   subagent 走 `startActivation` 并等结束; workflow 走 `start` 等 `result` 后 `dispose`;
 *   宿主结果非 `completed` 按运行失败（带 stopReason 与 error / diagnostic, 缺失回落回执文本）;
 *   workflow 成功摘要取 `value`（无该字段回落回执文本）; 缺面与取不到 `parent` 一律
 *   `blocked`; 回执文本的三种形态都能读出。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveConfig } from "../src/config.ts";
import { runBackend } from "../src/executor.ts";
import type { ExecOutcome } from "../src/executor.ts";
import {
  awaitActivation,
  isSideSession,
  isSubagentSession,
  readHostFaces,
  readParent,
  readResultText,
  sessionIdOf,
} from "../src/hosts.ts";
import type { FlowNode } from "../src/types.ts";
import { FakeRun, FakeSubagents, FakeWorkflow } from "./fake-host.ts";

const CONFIG = resolveConfig();

/** 造一个后端为 command 的节点。 */
function commandNode(script?: string): FlowNode {
  return {
    id: "root/a1",
    parentId: "root",
    order: 1,
    goal: "跑一遍检查",
    plan: [],
    acceptKind: "skipped",
    backend:
      script === undefined ? { kind: "command" } : { kind: "command", script },
    status: "pending",
    retries: 0,
    createdAt: 1000,
  };
}

/** 造一个 subagent 后端节点。 */
function subagentNode(): FlowNode {
  return {
    ...commandNode(),
    goal: "让子代理读一遍代码",
    backend: { kind: "subagent", prompt: "读 src 目录并给结论" },
  };
}

/** 造一个 workflow 后端节点。 */
function workflowNode(script = "return 1;"): FlowNode {
  return {
    ...commandNode(),
    goal: "跑一次 workflow",
    backend: { kind: "workflow", script },
  };
}

const PARENT = { name: "root-agent" };

/** 用给定假 workflow 跑一次 workflow 后端（新用例复用）。 */
async function runWorkflowNode(workflow: FakeWorkflow): Promise<ExecOutcome> {
  return await runBackend(workflowNode(), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: workflow },
    parent: PARENT,
    config: CONFIG,
  });
}

test("command 后端: 经 cRun.exec, 审批 never, 超时取配置", async () => {
  const run = new FakeRun();
  const outcome = await runBackend(commandNode("npm run check"), {
    run,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: { ...CONFIG, commandTimeoutMs: 1234 },
  });
  assert.deepEqual(outcome, { kind: "done", summary: "" });
  assert.deepEqual(run.calls, [
    {
      script: "npm run check",
      language: "bash",
      approval: "never",
      timeoutMs: 1234,
    },
  ]);
});

test("command 后端: 非 0 退出码按运行失败, 带退出码", async () => {
  const run = new FakeRun();
  run.setResult("fail", { stdout: "输出", stderr: "出错", code: 2 });
  const outcome = await runBackend(commandNode("fail"), {
    run,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "failed");
  assert.equal(outcome.kind === "failed" ? outcome.code : undefined, 2);
  assert.match(outcome.kind === "failed" ? outcome.summary : "", /退出码 2/u);
});

test("command 后端: 超时按运行失败并标超时", async () => {
  const run = new FakeRun();
  run.setResult("slow", { code: 124, timedOut: true, stderr: "" });
  const outcome = await runBackend(commandNode("slow"), {
    run,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.match(outcome.kind === "failed" ? outcome.summary : "", /超时/u);
});

test("command 后端: 抛错按运行失败; 无脚本即无事可做", async () => {
  const run = new FakeRun();
  run.setError("boom", new Error("解释器缺失"));
  const failed = await runBackend(commandNode("boom"), {
    run,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.equal(failed.kind, "failed");
  assert.match(failed.kind === "failed" ? failed.summary : "", /抛错/u);
  const idle = await runBackend(commandNode(), {
    run,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.deepEqual(idle, { kind: "done", summary: "（无命令）" });
  assert.equal(run.calls.length, 1);
});

test("command 后端: cRun 缺面回 blocked 且回明确原因", async () => {
  const outcome: ExecOutcome = await runBackend(commandNode("true"), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "blocked");
  assert.match(
    outcome.kind === "blocked" ? outcome.reason : "",
    /cRun 不可用/u,
  );
});

test("subagent 后端: 经 startActivation 拉起并等结束", async () => {
  const subagents = new FakeSubagents();
  subagents.text = "读完了，没有写面调用";
  const outcome = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.deepEqual(outcome, {
    kind: "done",
    summary: "读完了，没有写面调用",
  });
  const spec = subagents.activations[0]?.input as {
    provider?: string;
    label?: string;
    prompt?: ReadonlyArray<{ type: string; text: string }>;
    parent?: unknown;
    signal?: unknown;
    delivery?: string;
  };
  assert.equal(spec.provider, "spawn", "provider 取配置缺省");
  assert.equal(spec.label, "c-flow 执行 root/a1");
  assert.deepEqual(spec.prompt, [
    { type: "text", text: "读 src 目录并给结论" },
  ]);
  assert.equal(spec.parent, PARENT);
  assert.equal(spec.delivery, "caller");
  assert.ok(spec.signal instanceof AbortSignal, "signal 必须是 AbortSignal");
});

test("subagent 后端: 缺面与取不到 parent 都回 blocked", async () => {
  const noFace = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.equal(noFace.kind, "blocked");
  assert.match(
    noFace.kind === "blocked" ? noFace.reason : "",
    /subagents 面未挂载/u,
  );
  const noParent = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents: new FakeSubagents(), workflowEngine: undefined },
    parent: undefined,
    config: CONFIG,
  });
  assert.equal(noParent.kind, "blocked");
  assert.match(noParent.kind === "blocked" ? noParent.reason : "", /父 agent/u);
});

test("subagent 后端: 拉起抛错按运行失败", async () => {
  const subagents = new FakeSubagents();
  subagents.throwOnStart = new Error("provider 未注册");
  const outcome = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "failed");
  assert.match(
    outcome.kind === "failed" ? outcome.summary : "",
    /subagent 执行抛错/u,
  );
});

test("subagent 后端: stopReason=completed 的宿主结果按成功取正文", async () => {
  const subagents = new FakeSubagents();
  subagents.resultShape = {
    output: [{ type: "text", text: "读完了，结论：通过" }],
    stopReason: "completed",
  };
  const outcome = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.deepEqual(outcome, {
    kind: "done",
    summary: "读完了，结论：通过",
  });
});

test("subagent 后端: 非 completed 按运行失败, 摘要带 stopReason 与 diagnostic", async () => {
  const subagents = new FakeSubagents();
  subagents.resultShape = {
    output: [{ type: "text", text: "只写了一半" }],
    stopReason: "error",
    diagnostic: "child failed: provider timeout",
  };
  const outcome = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "failed");
  const summary = outcome.kind === "failed" ? outcome.summary : "";
  assert.match(summary, /subagent 执行失败/u);
  assert.match(summary, /stopReason=error/u);
  assert.match(summary, /diagnostic=child failed: provider timeout/u);
});

test("subagent 后端: 非 completed 缺 diagnostic 时回落部分回执", async () => {
  const subagents = new FakeSubagents();
  subagents.resultShape = {
    output: [{ type: "text", text: "只写了一半" }],
    stopReason: "aborted",
  };
  const outcome = await runBackend(subagentNode(), {
    run: undefined,
    hosts: { subagents, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "failed");
  const summary = outcome.kind === "failed" ? outcome.summary : "";
  assert.match(summary, /stopReason=aborted/u);
  assert.match(summary, /回执=只写了一半/u);
});

test("workflow 后端: 等 result 后 dispose", async () => {
  const workflow = new FakeWorkflow();
  workflow.value = "workflow 干完了";
  const outcome = await runBackend(workflowNode("return 2;"), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: workflow },
    parent: PARENT,
    config: CONFIG,
  });
  assert.deepEqual(outcome, { kind: "done", summary: "workflow 干完了" });
  assert.equal(workflow.runs.length, 1);
  const input = workflow.runs[0]?.input as Record<string, unknown>;
  assert.equal(input["script"], "return 2;");
  assert.deepEqual(input["parent"], PARENT);
  assert.ok(
    input["meta"] !== null && typeof input["meta"] === "object",
    "meta 必填",
  );
  assert.equal(workflow.runs[0]?.disposed, true);
});

test("workflow 后端: 缺面、取不到 parent、缺 script 都回 blocked", async () => {
  const noFace = await runBackend(workflowNode(), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
  });
  assert.match(
    noFace.kind === "blocked" ? noFace.reason : "",
    /workflowEngine 面未挂载/u,
  );
  const noParent = await runBackend(workflowNode(), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: new FakeWorkflow() },
    parent: undefined,
    config: CONFIG,
  });
  assert.equal(noParent.kind, "blocked");
  const noScript = await runBackend(workflowNode("   "), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: new FakeWorkflow() },
    parent: PARENT,
    config: CONFIG,
  });
  assert.match(
    noScript.kind === "blocked" ? noScript.reason : "",
    /缺 script/u,
  );
});

test("workflow 后端: start 抛错按运行失败", async () => {
  const workflow = new FakeWorkflow();
  workflow.throwOnStart = new Error("引擎未就绪");
  const outcome = await runBackend(workflowNode(), {
    run: undefined,
    hosts: { subagents: undefined, workflowEngine: workflow },
    parent: PARENT,
    config: CONFIG,
  });
  assert.equal(outcome.kind, "failed");
  assert.match(outcome.kind === "failed" ? outcome.summary : "", /workflow/u);
});

test("workflow 后端: 成功摘要取 value（字符串原样、其他 JSON、null 记无返回值）", async () => {
  const workflow = new FakeWorkflow();
  workflow.value = "字符串回执";
  assert.deepEqual(await runWorkflowNode(workflow), {
    kind: "done",
    summary: "字符串回执",
  });
  workflow.value = { passed: 3, items: ["a", "b"] };
  assert.deepEqual(await runWorkflowNode(workflow), {
    kind: "done",
    summary: '{"passed":3,"items":["a","b"]}',
  });
  workflow.value = 0;
  assert.deepEqual(await runWorkflowNode(workflow), {
    kind: "done",
    summary: "0",
  });
  workflow.value = null;
  assert.deepEqual(await runWorkflowNode(workflow), {
    kind: "done",
    summary: "（无返回值）",
  });
});

test("workflow 后端: 无 value 字段时回落回执文本", async () => {
  const workflow = new FakeWorkflow();
  workflow.withValue = false;
  workflow.text = "旧回执：workflow 干完了";
  assert.deepEqual(await runWorkflowNode(workflow), {
    kind: "done",
    summary: "旧回执：workflow 干完了",
  });
});

test("workflow 后端: stopReason=error / cancelled 按运行失败并带 error 摘要", async () => {
  const errorFlow = new FakeWorkflow();
  errorFlow.stopReason = "error";
  errorFlow.error = "脚本抛出异常: boom";
  const failed = await runWorkflowNode(errorFlow);
  assert.equal(failed.kind, "failed");
  const summary = failed.kind === "failed" ? failed.summary : "";
  assert.match(summary, /workflow 执行失败/u);
  assert.match(summary, /stopReason=error/u);
  assert.match(summary, /error=脚本抛出异常: boom/u);
  assert.equal(errorFlow.runs[0]?.disposed, true, "失败也释放运行体");

  const cancelledFlow = new FakeWorkflow();
  cancelledFlow.stopReason = "cancelled";
  cancelledFlow.error = "运行被调用方取消";
  const cancelled = await runWorkflowNode(cancelledFlow);
  assert.equal(cancelled.kind, "failed");
  const cancelledSummary = cancelled.kind === "failed" ? cancelled.summary : "";
  assert.match(cancelledSummary, /stopReason=cancelled/u);
  assert.match(cancelledSummary, /error=运行被调用方取消/u);
});

test("workflow 后端: 非正常结束缺 error 时回落回执文本", async () => {
  const workflow = new FakeWorkflow();
  workflow.stopReason = "error";
  workflow.withValue = false;
  workflow.text = "只跑出这一段";
  const outcome = await runWorkflowNode(workflow);
  assert.equal(outcome.kind, "failed");
  const summary = outcome.kind === "failed" ? outcome.summary : "";
  assert.match(summary, /stopReason=error/u);
  assert.match(summary, /回执=只跑出这一段/u);
});

test("宿主面读取: 缺面回 undefined, 方法缺失也回 undefined", () => {
  const host = {
    get(name: string) {
      if (name === "subagents") return { startActivation: () => undefined };
      if (name === "workflowEngine") return { unrelated: true };
      return undefined;
    },
  };
  const faces = readHostFaces(host);
  assert.ok(faces.subagents !== undefined);
  assert.equal(faces.workflowEngine, undefined);
  assert.deepEqual(readHostFaces(undefined), {
    subagents: undefined,
    workflowEngine: undefined,
  });
});

test("会话结构读取: 会话 id、parent 与子代理判定", () => {
  const session = { id: "s-root", agent: PARENT, header: {} };
  assert.equal(sessionIdOf([session]), "s-root");
  assert.equal(sessionIdOf([{ sessionId: "s-2" }]), "s-2");
  assert.equal(sessionIdOf([{}, { sessionId: "s-3" }]), "s-3");
  assert.equal(sessionIdOf([{}]), undefined);
  assert.deepEqual(readParent(session), PARENT);
  assert.equal(readParent({}), undefined);
  assert.equal(isSubagentSession({ header: { origin: "subagent" } }), true);
  assert.equal(isSubagentSession({ header: { delegationDepth: 1 } }), true);
  assert.equal(isSubagentSession({ header: {} }), false);
  assert.equal(isSubagentSession({}), false);
  assert.equal(isSideSession({ header: { origin: "side" } }), true);
  assert.equal(isSideSession({ header: { origin: "rewind" } }), false);
  assert.equal(isSideSession({ header: { origin: "subagent" } }), false);
  assert.equal(isSideSession({ header: {} }), false);
  assert.equal(isSideSession({}), false);
});

test("回执文本归一: 字符串、对象、块数组（跳过推理块）与嵌套 Promise", async () => {
  assert.equal(readResultText("通过"), "通过");
  assert.equal(
    readResultText({ text: "不通过: 有写面调用" }),
    "不通过: 有写面调用",
  );
  assert.equal(readResultText({ message: "结论" }), "结论");
  assert.equal(readResultText({ blocks: [{ text: "一" }, "二"] }), "一\n二");
  // 宿主 SubagentResult 的正文在 output（ContentBlock[]）里：数组与嵌套对象都要展开
  assert.equal(
    readResultText({ output: [{ type: "text", text: "通过" }] }),
    "通过",
  );
  assert.equal(
    readResultText({
      stopReason: "end-turn",
      output: [{ type: "text", text: "不通过：缺回滚日志" }],
    }),
    "不通过：缺回滚日志",
  );
  assert.equal(
    readResultText({ lastAssistantMessage: [{ type: "text", text: "结论" }] }),
    "结论",
  );
  // 推理块不参与回执正文：避免推理里的「不通过」被先判否定词误命中
  assert.equal(
    readResultText({
      output: [
        { type: "reasoning", text: "如果不满足就回不通过；现在证据齐全" },
        { type: "text", text: "通过：证据齐全" },
      ],
    }),
    "通过：证据齐全",
  );
  assert.equal(readResultText({ type: "reasoning", text: "不通过" }), "");
  assert.equal(
    readResultText({
      lastAssistantMessage: [
        { type: "reasoning", text: "不通过" },
        { type: "text", text: "通过" },
      ],
    }),
    "通过",
  );
  assert.equal(readResultText(42), "");
  assert.deepEqual(await awaitActivation("直接文本"), { text: "直接文本" });
  assert.deepEqual(
    await awaitActivation({ result: Promise.resolve({ text: "晚到的结论" }) }),
    { text: "晚到的结论" },
  );
  assert.deepEqual(await awaitActivation(Promise.resolve("promise 文本")), {
    text: "promise 文本",
  });
});

test("等待结果: 带出 workflow 的 error 与 value（保留 null, 缺字段不带）", async () => {
  assert.deepEqual(
    await awaitActivation({ value: null, stopReason: "completed" }),
    { text: "", stopReason: "completed", value: null },
  );
  assert.deepEqual(
    await awaitActivation({ value: { passed: true }, stopReason: "completed" }),
    { text: "", stopReason: "completed", value: { passed: true } },
  );
  assert.deepEqual(
    await awaitActivation({
      stopReason: "error",
      error: "脚本抛出异常",
      value: null,
    }),
    {
      text: "",
      stopReason: "error",
      error: "脚本抛出异常",
      value: null,
    },
  );
  const legacy = await awaitActivation({ text: "旧回执" });
  assert.deepEqual(legacy, { text: "旧回执" });
  assert.equal("value" in legacy, false);
  const ownNull = await awaitActivation({ value: null });
  assert.equal("value" in ownNull, true);
  assert.equal(ownNull.value, null);
});
