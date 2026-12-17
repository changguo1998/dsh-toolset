/**
 * c-flow 验收链用例: 机械 / 语义 / skipped 三条路径与阶段记录十字段。
 *
 * 覆盖: 机械验收判退出码 0（审批 `never`）、非 0 打回、缺 `cRun` 回阻塞、声明机械却无命令;
 *   语义验收按「通过」/「不通过」/其余三种判词分流, 带 `acceptCommand` 时先跑证据命令
 *   （非 0 / 抛错直接打回, 缺 `cRun` 回阻塞, 输出写进提示词与阶段记录）; 回执推理块不参与
 *   判词; 无命令且非语义记 `skipped`; 阶段记录字段齐全与输出摘要取尾部。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EVIDENCE_MAX_CHARS,
  EMPTY_STAGE_NAME,
  FAIL_WORD,
  PASS_WORD,
  acceptNode,
  clipEvidence,
  stageNameOf,
  stageRecord,
  summarize,
} from "../src/accept.ts";
import type { AcceptDeps } from "../src/accept.ts";
import { resolveConfig } from "../src/config.ts";
import type { FlowNode } from "../src/types.ts";
import { FakeRun, FakeSubagents } from "./fake-host.ts";

const CONFIG = resolveConfig();
const PARENT = { name: "root-agent" };

/** 造一个节点（缺省机械验收）。 */
function node(patch: Partial<FlowNode> = {}): FlowNode {
  return {
    id: "root/a1",
    parentId: "root",
    order: 1,
    goal: "把存续层写完",
    plan: ["写 store.ts"],
    acceptCommand: "npm run check",
    acceptKind: "mechanical",
    backend: { kind: "command" },
    stage: { name: "execute", order: 5, readonly: false },
    status: "pending",
    retries: 0,
    createdAt: 1000,
    ...patch,
  };
}

/** 造一份验收依赖。 */
function deps(patch: Partial<AcceptDeps> = {}): AcceptDeps {
  return {
    run: new FakeRun(),
    hosts: { subagents: undefined, workflowEngine: undefined },
    parent: PARENT,
    config: CONFIG,
    seq: 7,
    at: 2000,
    ...patch,
  };
}

/** 取第一次子代理拉起的提示词正文。 */
function promptOf(subagents: FakeSubagents): string {
  const spec = subagents.activations[0]?.input as {
    prompt?: ReadonlyArray<{ type: string; text: string }>;
  };
  return spec.prompt?.map((block) => block.text).join("\n") ?? "";
}

test("机械验收: 退出码 0 判 passed, 记录十字段齐全", async () => {
  const run = new FakeRun();
  run.setResult("check", { stdout: "全绿", stderr: "", code: 0 });
  const outcome = await acceptNode(node(), deps({ run }));
  assert.equal(outcome.kind, "passed");
  assert.deepEqual(run.calls, [
    {
      script: "npm run check",
      language: "bash",
      approval: "never",
      timeoutMs: 60000,
    },
  ]);
  assert.deepEqual(outcome.record, {
    seq: 7,
    nodeId: "root/a1",
    stage: "execute",
    result: "passed",
    command: "npm run check",
    code: 0,
    stdoutSummary: "全绿",
    stderrSummary: "",
    at: 2000,
    retries: 0,
  });
});

test("机械验收: 非 0 退出码打回, 记录 failed 并带原因", async () => {
  const run = new FakeRun();
  run.setResult("check", { stdout: "输出尾部", stderr: "语法错误", code: 1 });
  const outcome = await acceptNode(node(), deps({ run }));
  assert.equal(outcome.kind, "retry");
  assert.equal(outcome.record.result, "failed");
  assert.equal(outcome.record.code, 1);
  assert.equal(outcome.record.stderrSummary, "语法错误");
  assert.match(outcome.kind === "retry" ? outcome.reason : "", /退出码 1/u);
});

test("机械验收: 缺 cRun 回 blocked, 不判通过", async () => {
  const outcome = await acceptNode(node(), deps({ run: undefined }));
  assert.equal(outcome.kind, "blocked");
  assert.equal(outcome.record.result, "blocked");
  assert.match(
    outcome.kind === "blocked" ? outcome.reason : "",
    /cRun 不可用/u,
  );
});

test("机械验收: 声明机械却没有验收命令按打回处理", async () => {
  const outcome = await acceptNode(node({ acceptCommand: undefined }), deps());
  assert.equal(outcome.kind, "retry");
  assert.match(outcome.kind === "retry" ? outcome.reason : "", /没有验收命令/u);
});

test("机械验收: 命令执行抛错按打回处理", async () => {
  const run = new FakeRun();
  run.setError("check", new Error("解释器缺失"));
  const outcome = await acceptNode(node(), deps({ run }));
  assert.equal(outcome.kind, "retry");
  assert.match(outcome.kind === "retry" ? outcome.reason : "", /抛错/u);
});

test("语义验收: 回执含「通过」判 passed, 指令含目标与验收标准", async () => {
  const subagents = new FakeSubagents();
  subagents.text = `${PASS_WORD}：结构清晰`;
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: undefined,
      acceptCriteria: "存续键与写顺序都对",
    }),
    deps({ hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "passed");
  assert.equal(outcome.record.result, "passed");
  assert.match(outcome.record.stdoutSummary, /结构清晰/u);
  const spec = subagents.activations[0]?.input as {
    prompt?: ReadonlyArray<{ type: string; text: string }>;
    provider?: string;
    delivery?: string;
  };
  const prompt = spec.prompt?.map((block) => block.text).join("\n") ?? "";
  assert.match(prompt, /把存续层写完/u);
  assert.match(prompt, /存续键与写顺序都对/u);
  // 宿主契约要求 provider / delivery 显式给（缺 provider 时宿主按 undefined 解析会抛 NO_PROVIDER）
  assert.equal(spec.provider, "spawn");
  assert.equal(spec.delivery, "caller");
});

test("阶段记录: 无阶段归属的节点写占位名而不是节点 id", () => {
  const record = stageRecord(
    node({ acceptKind: "skipped", stage: undefined }),
    // 只用 at / seq 两个字段，其余面给缺省
    deps({ hosts: { subagents: undefined, workflowEngine: undefined } }),
    "skipped",
    {},
  );
  assert.equal(record.stage, EMPTY_STAGE_NAME);
  assert.notEqual(record.stage, "root/a1");
});

test("语义验收: 空回执时把 stopReason / diagnostic 写进原因与记录", async () => {
  const subagents = new FakeSubagents();
  subagents.text = "";
  subagents.resultShape = {
    stopReason: "error",
    diagnostic: "child failed: provider timeout",
    output: [],
  };
  const outcome = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps({ hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "blocked");
  const reason = outcome.kind === "blocked" ? outcome.reason : "";
  assert.match(reason, /stopReason=error/u);
  assert.match(reason, /output=0 块/u);
  assert.match(reason, /diagnostic=child failed/u);
  assert.match(outcome.record.stderrSummary, /provider timeout/u);
});

test("语义验收: 宿主三层等待链（Promise → 激活对象 → result）能读出正文", async () => {
  const subagents = new FakeSubagents();
  // 假宿主返回 Promise.resolve({ result: Promise.resolve(...) })，即宿主的真实形态
  subagents.resultShape = {
    stopReason: "completed",
    output: [{ type: "text", text: "通过：规划清单可执行" }],
  };
  const outcome = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps({ hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "passed");
  assert.match(outcome.record.stdoutSummary, /规划清单可执行/u);
});

test("语义验收: 含「不通过」判打回（先判否定词）", async () => {
  const subagents = new FakeSubagents();
  subagents.text = `${FAIL_WORD}：缺回滚日志`;
  const outcome = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps({ hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "retry");
  assert.equal(outcome.record.result, "failed");
  assert.match(outcome.kind === "retry" ? outcome.reason : "", /缺回滚日志/u);
});

test("语义验收: 结论解析不出判 blocked", async () => {
  const subagents = new FakeSubagents();
  subagents.text = "看起来还行吧";
  const outcome = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps({ hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "blocked");
  assert.equal(outcome.record.result, "blocked");
  assert.match(outcome.kind === "blocked" ? outcome.reason : "", /解析不出/u);
});

test("语义验收: 缺面与抛错都回 blocked", async () => {
  const noFace = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps(),
  );
  assert.equal(noFace.kind, "blocked");
  const throwing = new FakeSubagents();
  throwing.throwOnStart = new Error("provider 未注册");
  const failed = await acceptNode(
    node({ acceptKind: "semantic", acceptCommand: undefined }),
    deps({ hosts: { subagents: throwing, workflowEngine: undefined } }),
  );
  assert.equal(failed.kind, "blocked");
  assert.match(failed.kind === "blocked" ? failed.reason : "", /子代理抛错/u);
});

test("语义验收: 带 acceptCommand 时先跑证据命令, 输出写进提示词与阶段记录", async () => {
  const run = new FakeRun();
  run.setResult("evidence-check", {
    stdout: "检查输出 A",
    stderr: "提醒 B",
    code: 0,
  });
  const subagents = new FakeSubagents();
  subagents.text = `${PASS_WORD}：证据齐全`;
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check --flag",
      acceptCriteria: "仓库文件与证据都满足",
    }),
    deps({ run, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "passed");
  assert.equal(outcome.record.result, "passed");
  assert.equal(outcome.record.command, "evidence-check --flag");
  assert.equal(outcome.record.code, 0);
  assert.match(outcome.record.stdoutSummary, /检查输出 A/u);
  assert.match(outcome.record.stdoutSummary, /证据齐全/u);
  assert.equal(outcome.record.stderrSummary, "提醒 B");
  assert.deepEqual(run.calls, [
    {
      script: "evidence-check --flag",
      language: "bash",
      approval: "never",
      timeoutMs: 60000,
    },
  ]);
  const prompt = promptOf(subagents);
  assert.match(prompt, /evidence-check --flag/u);
  assert.match(prompt, /验收命令已执行，退出码 0/u);
  assert.match(prompt, /检查输出 A/u);
  assert.match(prompt, /提醒 B/u);
  assert.match(prompt, /仓库文件与证据都满足/u);
  assert.match(prompt, /无法核验时回「不通过」/u);
});

test("语义验收: 证据命令非 0 直接打回, 不启动子代理", async () => {
  const run = new FakeRun();
  run.setResult("evidence-check", {
    stdout: "部分输出",
    stderr: "证据缺失",
    code: 2,
    timedOut: true,
  });
  const subagents = new FakeSubagents();
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check",
      acceptCriteria: "证据齐全",
    }),
    deps({ run, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "retry");
  assert.equal(subagents.activations.length, 0);
  assert.equal(outcome.record.result, "failed");
  assert.equal(outcome.record.command, "evidence-check");
  assert.equal(outcome.record.code, 2);
  assert.equal(outcome.record.stdoutSummary, "部分输出");
  assert.equal(outcome.record.stderrSummary, "证据缺失");
  assert.match(
    outcome.kind === "retry" ? outcome.reason : "",
    /验收证据命令退出码 2（超时）: 证据缺失/u,
  );
});

test("语义验收: 证据命令抛错按打回处理, 不启动子代理", async () => {
  const run = new FakeRun();
  run.setError("evidence-check", new Error("解释器缺失"));
  const subagents = new FakeSubagents();
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check",
      acceptCriteria: "证据齐全",
    }),
    deps({ run, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "retry");
  assert.equal(subagents.activations.length, 0);
  assert.equal(outcome.record.result, "failed");
  assert.equal(outcome.record.command, "evidence-check");
  assert.equal(outcome.record.code, undefined);
  assert.match(
    outcome.kind === "retry" ? outcome.reason : "",
    /验收证据命令执行抛错: Error: 解释器缺失/u,
  );
});

test("语义验收: 带证据命令但缺 cRun 回 blocked, 不启动子代理", async () => {
  const subagents = new FakeSubagents();
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check",
      acceptCriteria: "证据齐全",
    }),
    deps({ run: undefined, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "blocked");
  assert.equal(subagents.activations.length, 0);
  assert.equal(outcome.record.result, "blocked");
  assert.equal(outcome.record.command, "evidence-check");
  assert.match(
    outcome.kind === "blocked" ? outcome.reason : "",
    /cRun 不可用.*验收证据命令/u,
  );
});

test("语义验收: 证据命令成功但子代理判不通过, 记录保留证据输出与结论", async () => {
  const run = new FakeRun();
  run.setResult("evidence-check", { stdout: "检查通过 A", code: 0 });
  const subagents = new FakeSubagents();
  subagents.text = `${FAIL_WORD}：缺回滚日志`;
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check",
      acceptCriteria: "证据与日志齐全",
    }),
    deps({ run, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "retry");
  assert.equal(outcome.record.result, "failed");
  assert.equal(outcome.record.command, "evidence-check");
  assert.equal(outcome.record.code, 0);
  assert.match(outcome.record.stdoutSummary, /检查通过 A/u);
  assert.match(outcome.record.stdoutSummary, /缺回滚日志/u);
  assert.match(
    outcome.kind === "retry" ? outcome.reason : "",
    /语义验收不通过: 不通过：缺回滚日志/u,
  );
});

test("语义验收: 回执推理块含「不通过」、正文「通过」时仍判通过", async () => {
  const run = new FakeRun();
  run.setResult("evidence-check", { stdout: "LIVE-EVIDENCE-7f3a", code: 0 });
  const subagents = new FakeSubagents();
  subagents.resultShape = {
    stopReason: "completed",
    output: [
      {
        type: "reasoning",
        text: "如果验收证据不满足就回不通过；这里标准输出含 LIVE-EVIDENCE-7f3a 且退出码 0",
      },
      { type: "text", text: "通过：证据齐全" },
    ],
  };
  const outcome = await acceptNode(
    node({
      acceptKind: "semantic",
      acceptCommand: "evidence-check",
      acceptCriteria: "验收证据输出包含 LIVE-EVIDENCE-7f3a 且退出码 0",
    }),
    deps({ run, hosts: { subagents, workflowEngine: undefined } }),
  );
  assert.equal(outcome.kind, "passed");
  assert.equal(outcome.record.result, "passed");
  assert.match(outcome.record.stdoutSummary, /LIVE-EVIDENCE-7f3a/u);
  assert.match(outcome.record.stdoutSummary, /通过：证据齐全/u);
  assert.ok(!outcome.record.stdoutSummary.includes("不通过"));
});

test("证据输出裁剪: 短输出原样, 超长保留首尾并标注截断", () => {
  assert.equal(clipEvidence("  短输出  "), "短输出");
  const long = `HEAD${"x".repeat(EVIDENCE_MAX_CHARS * 2)}TAIL`;
  const clipped = clipEvidence(long);
  assert.ok(clipped.startsWith("HEAD"));
  assert.ok(clipped.endsWith("TAIL"));
  assert.match(clipped, /已截断/u);
  assert.match(clipped, new RegExp(`原文 ${long.length} 字符`, "u"));
  assert.ok(clipped.length < EVIDENCE_MAX_CHARS + 100);
});

test("无命令且非语义: 记 skipped 并视为通过", async () => {
  const run = new FakeRun();
  const outcome = await acceptNode(
    node({ acceptKind: "skipped", acceptCommand: undefined }),
    deps({ run }),
  );
  assert.equal(outcome.kind, "skipped");
  assert.equal(outcome.record.result, "skipped");
  assert.equal(outcome.record.command, undefined);
  assert.equal(outcome.record.code, undefined);
  assert.equal(run.calls.length, 0);
});

test("阶段名: 有阶段归属取阶段名, 自由分解取节点 id", () => {
  assert.equal(stageNameOf(node()), "execute");
  assert.equal(stageNameOf(node({ stage: undefined })), "root/a1");
});

test("输出摘要取尾部五行并截断字符", () => {
  assert.equal(summarize("  "), "");
  assert.equal(summarize("一\n二"), "一\n二");
  assert.equal(summarize("1\n2\n3\n4\n5\n6\n7"), "3\n4\n5\n6\n7");
  const long = "x".repeat(700);
  const text = summarize(long);
  assert.equal(text.length, 601);
  assert.ok(text.endsWith("…"));
});

test("阶段记录: 结果与重试次数按入参落", () => {
  const record = stageRecord(
    node({ retries: 3 }),
    deps({ seq: 9, at: 3000 }),
    "failed",
    { command: "npm run check", code: 1, stdout: "o", stderr: "e" },
  );
  assert.equal(record.seq, 9);
  assert.equal(record.retries, 3);
  assert.equal(record.result, "failed");
  assert.equal(record.at, 3000);
  assert.equal(record.stdoutSummary, "o");
  assert.equal(record.stderrSummary, "e");
});
