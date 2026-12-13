import assert from "node:assert/strict";
import test from "node:test";

import { Deliverer } from "../src/deliver.ts";
import { createWarnOnce } from "../src/faces.ts";
import {
  captureStderr,
  FakeAgent,
  FakeAgents,
  FakeMemory,
  sourceOfMessage,
  textOfMessage,
} from "./helpers.ts";

/** 造一个投递器(可缺面)。 */
function makeDeliverer(
  faces: {
    agents?: unknown;
    memory?: unknown;
  } = {},
): Deliverer {
  return new Deliverer({
    agents: faces.agents as never,
    memory: faces.memory as never,
    textMaxChars: 100,
    warn: createWarnOnce(),
  });
}

test("followup 投递: 构造宿主 UserMessage 结构子集", () => {
  const agents = new FakeAgents();
  const agent = agents.attach("s1");
  const deliverer = makeDeliverer({ agents });
  deliverer.deliverOnce({
    ruleId: "r1",
    delivery: "followup",
    text: "请先读文档",
    sessionId: "s1",
  });
  assert.equal(agent.count, 1);
  assert.equal(agent.calls[0]?.method, "followup");
  assert.equal(textOfMessage(agent.calls[0]?.message), "请先读文档");
  assert.equal(sourceOfMessage(agent.calls[0]?.message), "c-guide:r1");
  const message = agent.calls[0]?.message as Record<string, unknown>;
  assert.equal(message["role"], "user");
  assert.equal(typeof message["id"], "string");
});

test("steer 投递: 走 agent 的 steer 方法", () => {
  const agents = new FakeAgents();
  const agent = agents.attach("s1");
  const deliverer = makeDeliverer({ agents });
  deliverer.deliverOnce({
    ruleId: "r2",
    delivery: "steer",
    text: "改用 bash 写法",
    sessionId: "s1",
  });
  assert.deepEqual(agent.textsOf("steer"), ["改用 bash 写法"]);
  assert.deepEqual(agent.textsOf("followup"), []);
});

test("事件未带会话 id 只告警一次", () => {
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer({ agents: new FakeAgents() });
    deliverer.deliverOnce({
      ruleId: "r1",
      delivery: "steer",
      text: "x",
      sessionId: undefined,
    });
    deliverer.deliverOnce({
      ruleId: "r1",
      delivery: "steer",
      text: "x",
      sessionId: undefined,
    });
  } finally {
    capture.restore();
  }
  const text = capture.text();
  assert.ok(text.includes("未带会话 id"));
  assert.equal(text.split("未带会话 id").length - 1, 1);
});

test("agents 缺面只告警一次, 不抛错", () => {
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer();
    assert.doesNotThrow(() => {
      deliverer.deliverOnce({
        ruleId: "r1",
        delivery: "steer",
        text: "x",
        sessionId: "s1",
      });
    });
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("一次性投递跳过"));
});

test("会话没有可用 agent 时只告警一次", () => {
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer({ agents: new FakeAgents() });
    deliverer.deliverOnce({
      ruleId: "r1",
      delivery: "steer",
      text: "x",
      sessionId: "s1",
    });
    deliverer.deliverOnce({
      ruleId: "r2",
      delivery: "steer",
      text: "y",
      sessionId: "s1",
    });
  } finally {
    capture.restore();
  }
  const text = capture.text();
  assert.ok(text.includes("没有可用 agent"));
  assert.equal(text.split("没有可用 agent").length - 1, 1);
});

test("两个通道都不可用时回落到保持位清单，不抛错", () => {
  const agents = new FakeAgents();
  agents.agents.set("s1", {} as FakeAgent);
  const memory = new FakeMemory();
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer({ agents, memory });
    assert.doesNotThrow(() => {
      deliverer.deliverOnce({
        ruleId: "r1",
        delivery: "steer",
        text: "x",
        sessionId: "s1",
      });
    });
    assert.match(deliverer.retainText, /x/u, "兜底写进保持位清单");
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("已回落到保持位清单"));
});

test("steer 抛错时回落到 followup，不抛回事件回调", () => {
  const agents = new FakeAgents();
  const agent = new FakeAgent({ throwOn: "steer" });
  agents.attach("s1", agent);
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer({ agents });
    assert.doesNotThrow(() => {
      deliverer.deliverOnce({
        ruleId: "r1",
        delivery: "steer",
        text: "x",
        sessionId: "s1",
      });
    });
  } finally {
    capture.restore();
  }
  assert.deepEqual(agent.textsOf("followup"), ["x"], "回落通道真的投出去了");
  assert.ok(capture.text().includes("agent.followup 投递成功"));
});

test("异步投递异常也被隔离", async () => {
  const agent = {
    steer() {
      return Promise.reject(new Error("inbox 已关"));
    },
  };
  const agents = new FakeAgents();
  agents.agents.set("s1", agent as unknown as FakeAgent);
  const capture = captureStderr();
  try {
    const deliverer = makeDeliverer({ agents });
    deliverer.deliverOnce({
      ruleId: "r1",
      delivery: "steer",
      text: "x",
      sessionId: "s1",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("异步异常"));
});
