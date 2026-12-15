/**
 * 用例：模型面工具 `c_channel`（登记声明与三 action 分派）。
 *
 * 判据: 登记声明含 `name: "c_channel"` / `initial: false` / 三 action 枚举; send 回消息 id,
 *   inbox 一次全取, lookup 回在线目标; 未知动作与缺参数回结构化失败（不抛给模型）;
 *   服务面失败原样变成 `c-channel:` 起头的 error 文案; cTool 缺面告警一次并回 `missing`;
 *   注销函数摘掉登记。口径见 `IMPLEMENTATION.md` 5.0.2 第 5 条与 `PLAN.md` 第 1 节。
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { CChannelMessage } from "../src/types.ts";
import {
  CHANNEL_ACTIONS,
  CHANNEL_PARAMETERS,
  CHANNEL_TOOL,
  buildChannelTool,
  registerChannelTool,
  renderInbox,
} from "../src/tool.ts";
import { FakeToolRegistrar } from "./helpers/fakes.ts";

/** 造工具依赖桩（记录调用）。 */
function makeDeps(options: { failSend?: boolean; failReceive?: boolean } = {}) {
  const calls: Array<Record<string, unknown>> = [];
  const messages: readonly CChannelMessage[] = [
    {
      id: "m-1",
      from: "s-peer",
      to: "s-root",
      text: "你好",
      at: 1_700_000_000_000,
    },
  ];
  const deps = {
    async send(input: { target: string; text: string; replyTo?: string }) {
      calls.push({ kind: "send", ...input });
      if (options.failSend === true) {
        throw new Error("c-channel: 目标「A1」不在线");
      }
      return "m-new";
    },
    async receive() {
      calls.push({ kind: "receive" });
      if (options.failReceive === true)
        throw new Error("c-channel: cSync 未就绪");
      return messages;
    },
    async lookup(target: string) {
      calls.push({ kind: "lookup", target });
      return target === "A1"
        ? { sessionId: "s-2", alias: "A1", online: true }
        : undefined;
    },
  };
  return { deps, calls, messages };
}

test("登记声明: 名称、三 action、非初始工具与短说明", async () => {
  const registrar = new FakeToolRegistrar();
  const { deps } = makeDeps();
  const outcome = registerChannelTool(registrar, deps, () => undefined);
  assert.equal(outcome.registered, true);
  const tool = registrar.tools[0];
  assert.equal(tool?.name, CHANNEL_TOOL);
  assert.equal(tool?.name, "c_channel");
  assert.equal(tool?.initial, false);
  assert.equal(typeof tool?.shortDescription, "string");
  assert.match(tool?.description ?? "", /只和根会话交流/u);
  const schema = CHANNEL_PARAMETERS as {
    properties: { action: { enum: string[] } };
    required: string[];
  };
  assert.deepEqual(schema.properties.action.enum, [...CHANNEL_ACTIONS]);
  assert.deepEqual(schema.required, ["action"]);
});

test("send: 转服务面并回消息 id", async () => {
  const { deps, calls } = makeDeps();
  const tool = buildChannelTool(deps);
  const result = (await tool.execute({
    action: "send",
    target: "A1",
    text: "你好",
    replyTo: "m-0",
  })) as Record<string, unknown>;
  assert.equal(result["ok"], true);
  assert.equal(result["messageId"], "m-new");
  assert.deepEqual(calls, [
    { kind: "send", target: "A1", text: "你好", replyTo: "m-0" },
  ]);
});

test("inbox: 一次全取, 回消息列表与渲染文本", async () => {
  const { deps, calls } = makeDeps();
  const tool = buildChannelTool(deps);
  const result = (await tool.execute({ action: "inbox" })) as Record<
    string,
    unknown
  >;
  assert.equal(result["ok"], true);
  assert.equal(result["action"], "inbox");
  assert.equal((result["messages"] as unknown[]).length, 1);
  assert.match(String(result["text"]), /共 1 条/u);
  assert.deepEqual(calls, [{ kind: "receive" }]);
});

test("lookup: 回在线目标; 解析不到回 null 而不是失败", async () => {
  const { deps } = makeDeps();
  const tool = buildChannelTool(deps);
  const found = (await tool.execute({
    action: "lookup",
    target: "A1",
  })) as Record<string, unknown>;
  assert.equal(found["ok"], true);
  assert.deepEqual(found["resolved"], {
    sessionId: "s-2",
    alias: "A1",
    online: true,
  });
  assert.match(String(found["text"]), /在线/u);
  const missing = (await tool.execute({
    action: "lookup",
    target: "nobody",
  })) as Record<string, unknown>;
  assert.equal(missing["ok"], true);
  assert.equal(missing["resolved"], null);
});

test("未知动作与缺参数: 结构化失败, 不抛", async () => {
  const { deps } = makeDeps();
  const tool = buildChannelTool(deps);
  const unknown = (await tool.execute({ action: "broadcast" })) as Record<
    string,
    unknown
  >;
  assert.equal(unknown["ok"], false);
  assert.match(String(unknown["error"]), /未知动作/u);
  assert.match(String(unknown["next"]), /send/u);

  const noTarget = (await tool.execute({
    action: "send",
    text: "喂",
  })) as Record<string, unknown>;
  assert.equal(noTarget["ok"], false);
  assert.match(String(noTarget["error"]), /需要目标与正文/u);

  const badText = (await tool.execute({
    action: "send",
    target: "A1",
    text: 42,
  })) as Record<string, unknown>;
  assert.equal(badText["ok"], false);
  assert.match(String(badText["error"]), /必须是字符串/u);

  const noLookupTarget = (await tool.execute({ action: "lookup" })) as Record<
    string,
    unknown
  >;
  assert.equal(noLookupTarget["ok"], false);
  assert.match(String(noLookupTarget["error"]), /需要目标/u);
});

test("服务面失败: 原样转成 c-channel: 起头的 error 文案", async () => {
  const { deps } = makeDeps({ failSend: true, failReceive: true });
  const tool = buildChannelTool(deps);
  const sent = (await tool.execute({
    action: "send",
    target: "A1",
    text: "喂",
  })) as Record<string, unknown>;
  assert.equal(sent["ok"], false);
  assert.match(String(sent["error"]), /^c-channel: 目标「A1」不在线/u);
  assert.match(String(sent["next"]), /不排队/u);

  const inbox = (await tool.execute({ action: "inbox" })) as Record<
    string,
    unknown
  >;
  assert.equal(inbox["ok"], false);
  assert.match(String(inbox["error"]), /^c-channel: cSync 未就绪/u);
});

test("cTool 缺面: 告警一次并回 missing; 有面时注销摘掉登记", () => {
  const warnings: string[] = [];
  const missing = registerChannelTool(undefined, makeDeps().deps, (message) =>
    warnings.push(message),
  );
  assert.equal(missing.registered, false);
  assert.equal(missing.reason, "missing");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cTool 未就绪/u);

  const registrar = new FakeToolRegistrar();
  const outcome = registerChannelTool(
    registrar,
    makeDeps().deps,
    () => undefined,
  );
  assert.equal(outcome.registered, true);
  if (outcome.registered) outcome.dispose();
  assert.deepEqual(registrar.disposed, [CHANNEL_TOOL]);
});

test("登记抛错: 回 failed 并告警", () => {
  const warnings: string[] = [];
  const registrar = new FakeToolRegistrar();
  registrar.failRegister = true;
  const outcome = registerChannelTool(registrar, makeDeps().deps, (message) =>
    warnings.push(message),
  );
  assert.equal(outcome.registered, false);
  assert.equal(outcome.reason, "failed");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /c_channel 登记失败/u);
});

test("空收件箱渲染为固定文案", () => {
  assert.equal(renderInbox([]), "收件箱为空");
});

test("入参包装: cTool 派发的 {arguments} 执行上下文里也能取到 action", async () => {
  // 真机契约（2026-12-10 修）：register 的执行体收到的是 { arguments, callId, agent, … }，
  // 只读裸对象会把整份参数读成空，表现为「未知动作 undefined」。
  const { deps } = makeDeps();
  const tool = buildChannelTool(deps);
  const result = (await tool.execute({
    arguments: { action: "inbox" },
    callId: "call-1",
  })) as Record<string, unknown>;
  assert.equal(result["ok"], true);
  assert.equal(result["action"], "inbox");
});
