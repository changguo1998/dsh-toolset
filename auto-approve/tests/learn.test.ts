/**
 * 学习层端到端用例（bundle 装配 + 判定阶梯 + 回填）。
 *
 * 走 `createBundle` 的真实接线：假宿主（`createFakeHost`）、假 `cPath` / `cMemory` / `llm`
 * 与假 `sessionQuery`；手控 `flush()` 结算合并窗口与回填，不依赖真实时间。
 */

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { AUDIT_FILE_NAME } from "../src/audit.ts";
import { resolveConfig } from "../src/config.ts";
import {
  decide,
  decideDeterministic,
  type DecisionContext,
} from "../src/decide.ts";
import { FingerprintStore } from "../src/fingerprint.ts";
import { createBundle } from "../src/index.ts";
import { FormStore } from "../src/learn-rules.ts";
import type { SessionEventLike } from "../src/sessions.ts";
import {
  createFakeCCommand,
  createFakeCMemory,
  createFakeCPath,
  createFakeHost,
  createFakeLlm,
  reviewChunks,
  tempDir,
} from "./fakes.ts";

/** 读本包会话审计行（只取判定来源相关字段）。 */
function readAudit(
  root: string,
  sessionId: string,
): { source?: string; ruleId?: string; toolName?: string }[] {
  try {
    return readFileSync(join(root, sessionId, AUDIT_FILE_NAME), "utf8")
      .trim()
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { source?: string; ruleId?: string });
  } catch {
    return [];
  }
}

/** 一条学习审阅回答（批量形态）。 */
function learnAnswer(ids: readonly string[]): string {
  return JSON.stringify({
    results: ids.map((id) => ({ id, allow: true, risk: "low" })),
  });
}

test("01 学习入口（bundle 端到端）：人工放行学一次 → 同形不同值走形态层且不再弹面板", async () => {
  const root = tempDir();
  const llm = createFakeLlm(reviewChunks(learnAnswer(["0"])));
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    cCommand: createFakeCCommand(),
    llm,
  });
  const warnings: string[] = [];
  const bundle = createBundle(
    host,
    resolveConfig({ review: { provider: "p", model: "m" } }),
    (message) => warnings.push(message),
  );
  const panel = { calls: 0 };
  host.on("approval/request", async () => {
    panel.calls += 1;
    return "allowed-once";
  });
  const session = { id: "s1", header: { cwd: "/w" } };
  const emit = (event: SessionEventLike): void => {
    host.emit("session/event", session, event);
  };
  const preExecute = async (
    callId: string,
    command: string,
  ): Promise<unknown> =>
    await host.waterfall(
      "tools/pre-execute",
      { name: "bash", callId, arguments: { command }, agent: { session } },
      () => ({ kind: "allow" }),
    );
  const ask = async (callId: string): Promise<unknown> =>
    await host.waterfall(
      "approval/request",
      { toolName: "bash", callId, agent: { session } },
      async () => "unavailable",
    );

  // 第一次：未命中任何层 → 交人工面板放行
  await preExecute("c1", 'git commit -m "a"');
  emit({
    type: "approval/asked",
    data: { id: "a1", toolName: "bash", callId: "c1" },
  });
  assert.equal(await ask("c1"), "allowed-once");
  assert.equal(panel.calls, 1);
  emit({
    type: "approval/decided",
    data: { id: "a1", outcome: "allowed-once" },
  });
  await bundle.learn.flush();

  const forms = bundle.service.forms("s1");
  assert.equal(forms.length, 1);
  assert.equal(forms[0]?.form, "git commit -m <msg>");
  assert.equal(forms[0]?.source, "manual");
  assert.equal(bundle.service.status().forms, 1);
  assert.equal(bundle.service.status().learnEnabled, true);
  assert.equal(llm.calls.length, 1, "一次学习只发一次审阅请求");
  const call = llm.calls[0];
  assert.equal(call?.provider, "p");
  assert.equal(call?.model, "m");
  assert.equal(call?.purpose, "auto-approve");
  assert.equal(call?.sessionId, "s1");
  assert.match(call?.system ?? "", /^LEARN_POLICY/);
  assert.match(
    JSON.stringify(call?.messages ?? []),
    /LEARN_CANDIDATES/,
    "学习审阅消息只含候选与上下文",
  );

  // 第二次：同形不同值 → 形态层命中，面板不再被调用
  await preExecute("c2", 'git commit -m"b"');
  assert.equal(await ask("c2"), "allowed-once");
  assert.equal(panel.calls, 1, "形态层命中，未落面板");
  const rows = readAudit(root, "s1");
  const last = rows[rows.length - 1];
  assert.equal(last?.source, "fingerprint");
  assert.equal(last?.ruleId, "fingerprint:form");
  assert.equal(
    warnings.some((line) => line.includes("学习")),
    false,
    warnings.join("\n"),
  );
  bundle.dispose();
});

test("16 learn off 后人工放行不再学习；已有形态仍生效；learn on 恢复", async () => {
  const root = tempDir();
  const llm = createFakeLlm(() => reviewChunks(learnAnswer(["0"])));
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    llm,
  });
  const warnings: string[] = [];
  const bundle = createBundle(
    host,
    resolveConfig({ review: { provider: "p", model: "m" } }),
    (message) => warnings.push(message),
  );
  const panel = { calls: 0 };
  host.on("approval/request", async () => {
    panel.calls += 1;
    return "allowed-once";
  });
  const session = { id: "s1", header: { cwd: "/w" } };
  const emit = (event: SessionEventLike): void => {
    host.emit("session/event", session, event);
  };
  const preExecute = async (
    callId: string,
    command: string,
  ): Promise<unknown> =>
    await host.waterfall(
      "tools/pre-execute",
      { name: "bash", callId, arguments: { command }, agent: { session } },
      () => ({ kind: "allow" }),
    );
  const ask = async (callId: string): Promise<unknown> =>
    await host.waterfall(
      "approval/request",
      { toolName: "bash", callId, agent: { session } },
      async () => "unavailable",
    );
  const manual = async (
    callId: string,
    askId: string,
    command: string,
  ): Promise<void> => {
    await preExecute(callId, command);
    emit({
      type: "approval/asked",
      data: { id: askId, toolName: "bash", callId },
    });
    await ask(callId);
    emit({
      type: "approval/decided",
      data: { id: askId, outcome: "allowed-once" },
    });
    await bundle.learn.flush();
  };

  await manual("c1", "a1", 'git commit -m "a"');
  assert.equal(bundle.service.forms("s1").length, 1);
  assert.equal(panel.calls, 1);

  bundle.learn.setEnabled(false);
  assert.equal(bundle.learn.isEnabled(), false);
  await manual("c2", "a2", "echo hello");
  assert.equal(bundle.service.forms("s1").length, 1, "learn off 不学新形态");
  assert.equal(panel.calls, 2, "新命令仍走人工面板");

  // 已有形态在 learn off 时仍生效
  await preExecute("c3", 'git commit -m "b"');
  assert.equal(await ask("c3"), "allowed-once");
  assert.equal(panel.calls, 2, "已有形态仍覆盖");

  bundle.learn.setEnabled(true);
  await manual("c4", "a4", "echo hello");
  assert.equal(bundle.service.forms("s1").length, 2, "learn on 恢复学习");
  assert.equal(panel.calls, 3);
  bundle.dispose();
});

test("判定：精确指纹优先于形态层；形态未命中继续走后续层；空命令 / 切分失败不命中", async () => {
  const config = resolveConfig({ allow: { commands: { bash: ["^ls\\b"] } } });
  const forms = new FormStore(config.formCapacity);
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const context: DecisionContext = {
    config,
    fingerprints,
    audit: { sessionUsable: () => true },
    forms,
    warn: () => {},
  };
  const input = (callId: string, command: string) => ({
    call: {
      callId,
      name: "bash",
      arguments: { command },
      sessionId: "s1",
      cwd: "/w",
    },
    cwd: "/w",
    history: [],
    projectInstructions: [],
  });
  // 形态层未命中 → 命令白名单兜底
  forms.add("s1", "git push origin <v>", "bash", "manual");
  assert.equal(
    decideDeterministic(context, input("c1", "ls"))?.decision.outcome,
    "allowed-once",
  );
  assert.equal(
    decideDeterministic(context, input("c2", "git push origin dev"))?.decision
      .ruleId,
    "fingerprint:form",
  );
  // 精确指纹优先（同一调用第二次判定）
  const first = decideDeterministic(
    context,
    input("c3", "git push origin dev"),
  );
  assert.ok(first?.fingerprintHash);
  fingerprints.approve("s1", first.fingerprintHash, "bash");
  assert.match(
    decideDeterministic(context, input("c4", "git push origin dev"))?.decision
      .ruleId ?? "",
    /^fingerprint:[0-9a-f]{16}$/,
    "精确指纹层先于形态层",
  );
  // 空命令 / 引号不配对 → 不命中形态层
  assert.equal(
    decideDeterministic(context, input("c5", "   "))?.decision.ruleId,
    undefined,
  );
  assert.equal(
    decideDeterministic(context, input("c6", 'git push origin "abc'))?.decision
      .ruleId,
    undefined,
  );
  // 形态层不参与非命令类工具
  assert.equal(
    decideDeterministic(context, {
      ...input("c7", "x"),
      call: {
        callId: "c7",
        name: "write",
        arguments: { file_path: "git push origin dev" },
        sessionId: "s1",
      },
    })?.decision.ruleId,
    undefined,
  );
  // learnFromManual: false → 形态层整体不启用
  const off: DecisionContext = {
    ...context,
    config: { ...config, learnFromManual: false },
  };
  assert.equal(
    decideDeterministic(off, input("c8", "git push origin feature"))?.decision
      .ruleId,
    undefined,
  );
  // enabled: false → 不裁定
  const disabled: DecisionContext = {
    ...context,
    config: { ...config, enabled: false },
  };
  assert.equal(
    (await decide(disabled, input("c9", "git push origin dev"))).decision
      .outcome,
    "next",
  );
});

test("判定：形态层命中后记原文指纹（下一次走更窄的精确层）", async () => {
  const config = resolveConfig(undefined);
  const forms = new FormStore(config.formCapacity);
  forms.add("s1", "git commit -m <msg>", "bash", "manual");
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const context: DecisionContext = {
    config,
    fingerprints,
    audit: { sessionUsable: () => true },
    forms,
    warn: () => {},
  };
  const call = (callId: string) => ({
    call: {
      callId,
      name: "bash",
      arguments: { command: 'git commit -m "x"' },
      sessionId: "s1",
    },
    cwd: "/w",
    history: [] as [],
    projectInstructions: [] as [],
  });
  const hit = decideDeterministic(context, call("c1"));
  assert.equal(hit?.decision.ruleId, "fingerprint:form");
  const hash = hit?.fingerprintHash;
  assert.ok(hash);
  // 形态层命中后由运行时记原文指纹（`recordApproval`）；这里直接构造同一下次判定
  fingerprints.approve("s1", hash, "bash");
  assert.equal(
    decideDeterministic(context, call("c2"))?.decision.ruleId,
    `fingerprint:${hash}`,
    "下一次完全相同的调用走精确层",
  );
});

test("回填（bundle 端到端）：sessionQuery 事件 + 审计 callId 排除自裁；一次性、只计成功", async () => {
  const root = tempDir();
  const events: SessionEventLike[] = [];
  let seq = 0;
  const pushManual = (index: number, failed = false): void => {
    const callId = `c${index}`;
    const command = `git push origin branch${index}`;
    seq += 1;
    events.push({
      seq,
      type: "approval/asked",
      data: { id: `a${index}`, toolName: "bash", callId },
    });
    events.push({
      seq: seq + 1,
      type: "tool/call",
      data: { callId, name: "bash", arguments: JSON.stringify({ command }) },
    });
    if (!failed) {
      events.push({
        seq: seq + 2,
        type: "tool/result",
        data: { message: { toolCallId: callId, isError: false } },
      });
    }
    events.push({
      seq: seq + 3,
      type: "approval/decided",
      data: { id: `a${index}`, outcome: "allowed-once" },
    });
    seq += 3;
  };
  pushManual(0);
  pushManual(1);
  pushManual(2, true); // 执行失败：不回填
  // 自裁的那条：审计文件里有 callId
  seq += 1;
  events.push({
    seq,
    type: "approval/asked",
    data: { id: "p0", toolName: "bash", callId: "self1" },
  });
  events.push({
    seq: seq + 1,
    type: "tool/call",
    data: {
      callId: "self1",
      name: "bash",
      arguments: JSON.stringify({ command: "echo plugin" }),
    },
  });
  events.push({
    seq: seq + 2,
    type: "tool/result",
    data: { message: { toolCallId: "self1", isError: false } },
  });
  events.push({
    seq: seq + 3,
    type: "approval/decided",
    data: { id: "p0", outcome: "allowed-once" },
  });
  mkdirSync(join(root, "s2"), { recursive: true });
  writeFileSync(
    join(root, "s2", AUDIT_FILE_NAME),
    `${JSON.stringify({ callId: "self1", outcome: "allowed-once" })}\n`,
    "utf8",
  );

  const llm = createFakeLlm(reviewChunks(learnAnswer(["0", "1"])));
  const host = createFakeHost({
    cPath: createFakeCPath(root),
    cMemory: createFakeCMemory(),
    llm,
    sessionQuery: {
      async readSession(sessionId: string) {
        return { events: sessionId === "s2" ? events : [] };
      },
    },
  });
  const warnings: string[] = [];
  const bundle = createBundle(
    host,
    resolveConfig({ review: { provider: "p", model: "m" } }),
    (message) => warnings.push(message),
  );

  assert.equal(await bundle.learn.rehydrate("s2"), 2);
  const forms = bundle.service.forms("s2");
  assert.equal(forms.length, 2);
  assert.deepEqual(
    forms.map((row) => row.form),
    ["git push origin branch0", "git push origin branch1"],
  );
  assert.equal(llm.calls.length, 1, "回填候选合成一次审阅请求");
  assert.match(
    JSON.stringify(llm.calls[0]?.messages ?? []),
    /LEARN_CANDIDATES/,
  );
  assert.equal(await bundle.learn.rehydrate("s2"), 0, "回填只做一次");
  assert.equal(
    warnings.some((line) => line.includes("学习")),
    false,
    warnings.join("\n"),
  );
  bundle.dispose();
});
