/**
 * `c_run` 工具登记与执行体用例(5.0.2 第 13 条)。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { RunExecInput, RunExecResult } from "../src/index.ts";
import {
  parseToolInput,
  readToolFace,
  registerRunTool,
  runToolDeclaration,
  TOOL_NAME,
  TOOL_PARAMETERS,
  type RunToolReceipt,
} from "../src/tool.ts";
import { FakeCtx, FakeTool } from "./fake-ctx.ts";
import { makeWarnLog } from "./helpers.ts";

/** 宿主 agent 桩（审批面按 agent.session 判会话与策略）。 */
const AGENT = { session: { id: "s-tool" } };

/** 造一个固定回执的执行体。 */
function deps(options: {
  result?: RunExecResult;
  error?: string;
  seen?: RunExecInput[];
  sessions?: Array<string | undefined>;
}) {
  return {
    exec: async (input: RunExecInput): Promise<RunExecResult> => {
      options.seen?.push(input);
      if (options.error !== undefined) throw new Error(options.error);
      return (
        options.result ?? {
          stdout: "out",
          stderr: "",
          code: 0,
        }
      );
    },
    noteSession: (sessionId: string | undefined) => {
      options.sessions?.push(sessionId);
    },
  };
}

test("工具声明字段与参数面", () => {
  const declaration = runToolDeclaration(deps({}));
  assert.equal(declaration.name, TOOL_NAME);
  assert.equal(declaration.name, "c_run");
  assert.equal(declaration.source, "c-run");
  assert.equal(declaration.initial, true, "c_run 登记声明为初始工具");
  assert.equal(typeof declaration.execute, "function");
  assert.equal(typeof declaration.shortDescription, "string");
  const parameters = TOOL_PARAMETERS as {
    required: readonly string[];
    properties: Record<string, unknown>;
  };
  assert.deepEqual(parameters.required, ["language", "script"]);
  for (const key of [
    "language",
    "script",
    "cwd",
    "approval",
    "env",
    "timeoutMs",
  ]) {
    assert.ok(key in parameters.properties, `参数面缺 ${key}`);
  }
});

test("成功回执带 ok 与三样输出", async () => {
  const declaration = runToolDeclaration(
    deps({
      result: {
        stdout: "out",
        stderr: "err",
        code: 7,
        timedOut: true,
        overflowPath: "/tmp/x",
        truncated: true,
      },
    }),
  );
  const receipt = (await declaration.execute({
    script: "echo hi",
    language: "bash",
  })) as RunToolReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.stdout, "out");
  assert.equal(receipt.stderr, "err");
  assert.equal(receipt.code, 7);
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.timedOut, true);
  assert.equal(receipt.overflowPath, "/tmp/x");
});

test("执行抛错转结构化回执, 不抛给模型", async () => {
  const declaration = runToolDeclaration(
    deps({ error: "c-run: 审批未通过(rejected)" }),
  );
  const receipt = (await declaration.execute({
    script: "echo hi",
    language: "bash",
  })) as RunToolReceipt;
  assert.equal(receipt.ok, false);
  assert.match(receipt.ok === false ? receipt.error : "", /审批未通过/);
});

test("缺 language 时不调用 exec, 回结构化错误", async () => {
  const seen: RunExecInput[] = [];
  const declaration = runToolDeclaration(deps({ seen }));
  const receipt = (await declaration.execute({
    script: "echo hi",
  })) as RunToolReceipt;
  assert.equal(receipt.ok, false);
  assert.match(
    receipt.ok === false ? receipt.error : "",
    /c-run: 参数 language 必须指定\(bash \/ python \/ node\)/,
  );
  assert.equal(seen.length, 0);
});

test("入参归一: 六项齐全", () => {
  const parsed = parseToolInput({
    script: "echo hi",
    language: "py",
    cwd: "/tmp",
    approval: "ask",
    agent: { session: { id: "s-ask" } },
    env: { A: "1", B: 2 },
    timeoutMs: 5000,
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.input.language, "python");
  assert.equal(parsed.input.cwd, "/tmp");
  assert.equal(parsed.input.approval, "ask");
  assert.deepEqual(parsed.input.env, { A: "1" });
  assert.equal(parsed.input.timeoutMs, 5000);
});

test("入参归一: 非法值按未给处理", () => {
  const parsed = parseToolInput({
    script: "echo hi",
    language: "bash",
    approval: "always",
    cwd: "",
    timeoutMs: "soon",
    env: "PATH=/bin",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.input.language, "bash");
  assert.equal(parsed.input.approval, undefined);
  assert.equal(parsed.input.cwd, undefined);
  assert.equal(parsed.input.timeoutMs, undefined);
  assert.equal(parsed.input.env, undefined);
});

test("入参归一: 缺 script / 缺语言 / 语言不认识回错", () => {
  assert.equal(parseToolInput({}).ok, false);
  assert.equal(parseToolInput({ script: "  " }).ok, false);
  assert.equal(parseToolInput("bad").ok, false);
  const missingLanguage = parseToolInput({ script: "x" });
  assert.equal(missingLanguage.ok, false);
  assert.match(
    missingLanguage.ok === false ? missingLanguage.error : "",
    /参数 language 必须指定/,
  );
  assert.equal(parseToolInput({ script: "x", language: "  " }).ok, false);
  const bad = parseToolInput({ script: "x", language: "ruby" });
  assert.equal(bad.ok, false);
  assert.match(bad.ok === false ? bad.error : "", /不支持的语言/);
});

test("noteSession 收执行上下文的会话 id", async () => {
  const sessions: Array<string | undefined> = [];
  const declaration = runToolDeclaration(deps({ sessions }));
  await declaration.execute(
    { script: "echo hi", language: "bash" },
    { sessionId: "s-1" },
  );
  await declaration.execute({ script: "echo hi", language: "bash" });
  assert.deepEqual(sessions, ["s-1", undefined]);
});

test("执行上下文透传 agent 与 callId, 缺失时不加键", async () => {
  const seen: RunExecInput[] = [];
  const declaration = runToolDeclaration(deps({ seen }));

  await declaration.execute(
    { language: "bash", script: "echo hi" },
    { callId: "call-7", agent: AGENT, sessionId: "s1" },
  );
  assert.equal(seen[0]?.callId, "call-7");
  assert.equal(seen[0]?.agent, AGENT);

  await declaration.execute(
    { language: "bash", script: "echo hi" },
    { agent: AGENT },
  );
  assert.equal(Object.hasOwn(seen[1] ?? {}, "callId"), false);

  await declaration.execute(
    { language: "bash", script: "echo hi" },
    { callId: "call-8" },
  );
  assert.equal(seen[2]?.callId, "call-8");
  assert.equal(Object.hasOwn(seen[2] ?? {}, "agent"), false);

  await declaration.execute({ language: "bash", script: "echo hi" });
  assert.equal(Object.hasOwn(seen[3] ?? {}, "callId"), false);
  assert.equal(Object.hasOwn(seen[3] ?? {}, "agent"), false);
  assert.equal(seen.length, 4);
});

test("登记到假 cTool; 缺面时告警", () => {
  const warns = makeWarnLog();
  const face = new FakeTool();
  const registered = registerRunTool({
    face,
    deps: deps({}),
    warn: warns.warn,
  });
  assert.equal(registered.registered, true);
  assert.equal(face.registrations.length, 1);
  registered.dispose();
  registered.dispose();
  assert.equal(face.registrations.length, 0);

  const missing = registerRunTool({
    face: undefined,
    deps: deps({}),
    warn: warns.warn,
  });
  assert.equal(missing.registered, false);
  assert.equal(warns.lines.length, 1);
});

test("登记抛错时告警并回未注册", () => {
  const warns = makeWarnLog();
  const face = new FakeTool();
  face.failRegister = true;
  const registered = registerRunTool({
    face,
    deps: deps({}),
    warn: warns.warn,
  });
  assert.equal(registered.registered, false);
  assert.equal(warns.lines.length, 1);
});

test('readToolFace 读 ctx.get("cTool")', () => {
  const ctx = new FakeCtx();
  assert.equal(readToolFace(ctx), ctx.tool);
  assert.equal(readToolFace(new FakeCtx({ withTool: false })), undefined);
});

test("入参包装: cTool 派发的 {arguments} 执行上下文里也能取到 script", () => {
  // 真机契约（2026-12-10 修）：register 的执行体收到的是 { arguments, callId, agent, … }，
  // 只读裸对象会把整份参数读成空，表现为「参数 script 必须是非空字符串」。
  const parsed = parseToolInput({
    arguments: { script: "echo ok", language: "bash" },
    callId: "call-1",
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.input.script, "echo ok");
    assert.equal(parsed.input.language, "bash");
  }
});
