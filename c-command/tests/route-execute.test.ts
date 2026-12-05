import assert from "node:assert/strict";
import test from "node:test";

import { dispatchCommand } from "../src/route.ts";
import { normalizeCommandSpec } from "../src/spec.ts";
import type { NormalizedCommand, RouteInput } from "../src/spec.ts";

const input: RouteInput = {
  path: ["search"],
  params: { keyword: "kw" },
  rawInput: " search kw",
  attachments: [],
};

test("无 validate 时直接调 execute，undefined 按 success 处理", async () => {
  let calls = 0;
  const node = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: () => {
      calls += 1;
      return undefined;
    },
  });
  assert.deepEqual(await dispatchCommand(node, input), { kind: "success" });
  assert.equal(calls, 1);
});

test("回调入参原样送达：path / params / rawInput / attachments", async () => {
  let received: RouteInput | undefined;
  const node = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: (given) => {
      received = given;
      return { kind: "success", text: "ok" };
    },
  });
  const attachments = [{ type: "file" }];
  await dispatchCommand(node, { ...input, attachments });
  assert.deepEqual(received, { ...input, attachments });
});

test("validate 通过才调 execute；返回 true 与 undefined 都算通过", async () => {
  let executed = 0;
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => true,
    execute: () => {
      executed += 1;
      return { kind: "success", text: "已执行" };
    },
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "success",
    text: "已执行",
  });
  assert.equal(executed, 1);

  const loose = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => undefined,
    execute: () => ({ kind: "success" }),
  });
  assert.deepEqual(await dispatchCommand(loose, input), { kind: "success" });
});

test("validate 返回 false 时不再调 execute，回默认校验文案", async () => {
  let executed = 0;
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => false,
    execute: () => {
      executed += 1;
      return { kind: "success" };
    },
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "命令校验未通过",
  });
  assert.equal(executed, 0);
});

test("validate 返回文案时原样作为回执文案，且不调 execute", async () => {
  let executed = 0;
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => "须由用户下指令触发",
    execute: () => {
      executed += 1;
      return { kind: "success" };
    },
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "须由用户下指令触发",
  });
  assert.equal(executed, 0);
});

test("validate 返回错误回执时取该回执文案", async () => {
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => ({ kind: "error", text: "节点不存在" }),
    execute: () => ({ kind: "success" }),
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "节点不存在",
  });
});

test("validate 抛异常转错误回执，不冒泡", async () => {
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    validate: () => {
      throw new Error("校验炸了");
    },
    execute: () => ({ kind: "success" }),
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "校验回调异常：校验炸了",
  });
});

test("execute 抛异常转错误回执，不冒泡", async () => {
  const node = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    execute: () => {
      throw new Error("执行炸了");
    },
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "执行回调异常：执行炸了",
  });
});

test("异步回调整样走通：await 后归一", async () => {
  const node = normalizeCommandSpec({
    name: "lived-sessions",
    description: "在线会话",
    execute: async () => ({ kind: "success", text: "2 个会话" }),
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "success",
    text: "2 个会话",
  });
});

test("回调返回不合约定时回错误回执", async () => {
  const cases: readonly unknown[] = [
    "文本",
    42,
    { kind: "success", text: 1 },
    { kind: "error" },
    { kind: "other" },
  ];
  for (const value of cases) {
    const node = normalizeCommandSpec({
      name: "bad",
      description: "不合约定",
      execute: () => value as never,
    });
    const receipt = await dispatchCommand(node, input);
    assert.equal(receipt.kind, "error");
    if (receipt.kind !== "error") return;
    assert.match(receipt.text, /返回不合约定/);
  }
});

test("无执行回调的节点回「命令不支持执行」", async () => {
  const node: NormalizedCommand = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    subcommands: [
      {
        name: "search",
        description: "检索",
        execute: () => ({ kind: "success" }),
      },
    ],
  });
  assert.deepEqual(await dispatchCommand(node, input), {
    kind: "error",
    text: "命令不支持执行：memory",
  });
});

test("成功回执可带 text，错误回执必带 text", async () => {
  const ok = normalizeCommandSpec({
    name: "list",
    description: "列出",
    execute: () => ({ kind: "success", text: "a\nb" }),
  });
  assert.deepEqual(await dispatchCommand(ok, input), {
    kind: "success",
    text: "a\nb",
  });

  const fail = normalizeCommandSpec({
    name: "list",
    description: "列出",
    execute: () => ({ kind: "error", text: "没有数据" }),
  });
  assert.deepEqual(await dispatchCommand(fail, input), {
    kind: "error",
    text: "没有数据",
  });
});
