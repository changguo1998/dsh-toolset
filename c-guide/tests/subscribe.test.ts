import assert from "node:assert/strict";
import test from "node:test";

import { createWarnOnce } from "../src/faces.ts";
import { GuideSubscriptions, NODE_EVENTS } from "../src/subscribe.ts";
import type { CCascade } from "@dsh-toolset/c-cascade";
import { captureStderr, FakeCascade } from "./helpers.ts";

test("节点到事件的对应表与 5.5 事件名表一致", () => {
  assert.deepEqual(NODE_EVENTS["user-message"], ["user/message"]);
  assert.deepEqual(NODE_EVENTS["assistant-text"], ["assistant/message"]);
  assert.deepEqual(NODE_EVENTS["tool-call"], ["tool/call"]);
  assert.deepEqual(NODE_EVENTS["tool-result"], ["tool/result"]);
  assert.deepEqual(NODE_EVENTS.boundary, [
    "session/created",
    "turn/start",
    "step/start",
    "step/end",
  ]);
});

test("只为用到的节点订阅对应事件", () => {
  const cascade = new FakeCascade();
  const calls: string[] = [];
  const subs = new GuideSubscriptions(
    cascade,
    (node, event) => calls.push(`${node}:${event}`),
    createWarnOnce(),
  );
  subs.refresh(["user-message"]);
  assert.deepEqual(subs.activeEvents, ["user/message"]);
  assert.equal(cascade.activeCount, 1);

  cascade.emit(
    "user/message",
    { id: "s1" },
    { type: "user/message", data: {} },
  );
  assert.deepEqual(calls, ["user-message:user/message"]);
  subs.dispose();
});

test("边界节点挂 4 个事件", () => {
  const cascade = new FakeCascade();
  const subs = new GuideSubscriptions(cascade, () => {}, createWarnOnce());
  subs.refresh(["boundary"]);
  assert.equal(subs.activeCount, 4);
  assert.deepEqual([...subs.activeEvents].sort(), [
    "session/created",
    "step/end",
    "step/start",
    "turn/start",
  ]);
  subs.dispose();
});

test("节点不再被用到时摘掉订阅, 重复刷新不重复订阅", () => {
  const cascade = new FakeCascade();
  const subs = new GuideSubscriptions(cascade, () => {}, createWarnOnce());
  subs.refresh(["user-message", "tool-call"]);
  assert.equal(subs.activeCount, 2);
  subs.refresh(["user-message", "tool-call"]);
  assert.equal(cascade.activeCount, 2);
  subs.refresh(["user-message"]);
  assert.deepEqual(subs.activeEvents, ["user/message"]);
  subs.refresh([]);
  assert.equal(subs.activeCount, 0);
  assert.equal(cascade.activeCount, 0);
});

test("卸载逐个注销且幂等", () => {
  const cascade = new FakeCascade();
  const subs = new GuideSubscriptions(cascade, () => {}, createWarnOnce());
  subs.refresh(["boundary", "user-message"]);
  assert.equal(cascade.activeCount, 5);
  subs.dispose();
  assert.equal(cascade.activeCount, 0);
  subs.dispose();
  assert.equal(subs.activeCount, 0);
});

test("cCascade 缺面时不订阅也不抛错", () => {
  const subs = new GuideSubscriptions(undefined, () => {}, createWarnOnce());
  subs.refresh(["boundary"]);
  assert.equal(subs.activeCount, 0);
  subs.dispose();
});

test("订阅失败只告警一次并跳过该事件", () => {
  const failing: CCascade = {
    subscribe() {
      throw new Error("通道不可用");
    },
  };
  const capture = captureStderr();
  try {
    const subs = new GuideSubscriptions(failing, () => {}, createWarnOnce());
    subs.refresh(["user-message"]);
    subs.refresh(["user-message"]);
    assert.equal(subs.activeCount, 0);
    subs.dispose();
  } finally {
    capture.restore();
  }
  const text = capture.text();
  assert.ok(text.includes("订阅失败"));
  assert.equal(text.split("订阅失败").length - 1, 1, "同一事件只告警一次");
});

test("回调异常被隔离, 不抛回宿主", () => {
  const cascade = new FakeCascade();
  const capture = captureStderr();
  try {
    const subs = new GuideSubscriptions(
      cascade,
      () => {
        throw new Error("判定炸了");
      },
      createWarnOnce(),
    );
    subs.refresh(["user-message"]);
    assert.doesNotThrow(() => {
      cascade.emit("user/message", { id: "s1" }, { type: "user/message" });
    });
    subs.dispose();
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("已隔离"));
});
