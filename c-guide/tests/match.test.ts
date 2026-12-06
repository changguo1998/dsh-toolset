import assert from "node:assert/strict";
import test from "node:test";

import { payloadText, ruleMatches, textOfBlocks } from "../src/match.ts";

test("消息载荷: 取文本块拼接, 非文本块忽略", () => {
  const payload = {
    role: "user",
    content: [
      { type: "text", text: "第一段" },
      { type: "image", url: "file:///tmp/a.png" },
      { type: "text", text: "第二段" },
    ],
  };
  assert.equal(payloadText("user-message", payload), "第一段\n第二段");
  assert.equal(textOfBlocks(payload.content), "第一段\n第二段");
});

test("消息载荷: 无文本块回 undefined", () => {
  const payload = { content: [{ type: "image" }] };
  assert.equal(payloadText("assistant-text", payload), undefined);
  assert.equal(payloadText("user-message", { role: "user" }), undefined);
});

test("工具调用载荷: 工具名加参数原文", () => {
  const payload = {
    toolName: "read_file",
    arguments: { path: "docs/GLOSSARY.md" },
  };
  const text = payloadText("tool-call", payload);
  assert.ok(text !== undefined);
  assert.ok(text.includes("read_file"));
  assert.ok(text.includes("docs/GLOSSARY.md"));
});

test("工具调用载荷: 参数名兼容 input 与字符串参数", () => {
  const fromInput = payloadText("tool-call", { name: "grep", input: "needle" });
  assert.equal(fromInput, "grep needle");
  const onlyName = payloadText("tool-call", { tool: "ls" });
  assert.equal(onlyName, "ls");
});

test("工具结果载荷: 文本块优先, 其次结果字段", () => {
  const withBlocks = payloadText("tool-result", {
    content: [{ type: "text", text: "退出码 0" }],
  });
  assert.equal(withBlocks, "退出码 0");
  const withResult = payloadText("tool-result", { result: { code: 0 } });
  assert.equal(withResult, '{"code":0}');
  const withOutput = payloadText("tool-result", { output: "done" });
  assert.equal(withOutput, "done");
});

test("边界节点不看文本, 一律回空串", () => {
  assert.equal(payloadText("boundary", { turn: 1 }), "");
  assert.equal(payloadText("boundary", undefined), "");
});

test("匹配: 大小写不敏感的子串包含", () => {
  assert.equal(ruleMatches(["error"], "An ERROR happened"), true);
  assert.equal(ruleMatches(["读文件"], "请读文件内容"), true);
  assert.equal(ruleMatches(["missing"], "请读文件内容"), false);
});

test("匹配: 多条之间为或", () => {
  assert.equal(ruleMatches(["alpha", "beta"], "只有 beta 在场"), true);
  assert.equal(ruleMatches(["alpha", "beta"], "都没有"), false);
  assert.equal(ruleMatches([], "任意文本"), false);
});
