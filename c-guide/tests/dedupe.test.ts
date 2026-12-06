import assert from "node:assert/strict";
import test from "node:test";

import {
  DeliveryGate,
  deliveryKey,
  NO_TURN,
  sessionIdOf,
  turnOf,
} from "../src/dedupe.ts";
import type { GateRule } from "../src/dedupe.ts";

/** 基础规则(缺省频控)。 */
function rule(overrides: Partial<GateRule> = {}): GateRule {
  return {
    id: "r1",
    delivery: "steer",
    text: "提醒内容",
    ...overrides,
  };
}

test("合并键取「投递方式 + NUL + 正文」", () => {
  const key = deliveryKey("steer", "正文");
  assert.equal(key, "steer\u0000正文");
  assert.notEqual(
    deliveryKey("steer", "正文"),
    deliveryKey("followup", "正文"),
  );
  assert.notEqual(
    deliveryKey("steer", "正文"),
    deliveryKey("steer", "别的正文"),
  );
});

test("回合定位: 带号码的事件覆盖, 不带号码的事件沿用", () => {
  const gate = new DeliveryGate();
  assert.equal(gate.currentTurn("s1"), NO_TURN);
  assert.equal(gate.observeTurn("s1", 3), 3);
  assert.equal(gate.currentTurn("s1"), 3);
  assert.equal(gate.observeTurn("s1", undefined), 3);
  assert.equal(gate.observeTurn("s1", 4), 4);
});

test("缺省频控: 同一回合同一正文同方式只投一次", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", 1);
  const target = rule();
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
  gate.observeTurn("s1", 2);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
});

test("首个真实回合号并入无回合桶, 不清计数", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", undefined);
  const target = rule();
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.observeTurn("s1", 1), 1);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
  gate.observeTurn("s2", 1);
  gate.observeTurn("s2", 2);
  assert.equal(gate.shouldDeliver(target, "s2"), true);
});

test("timesPerTurn 生效: 每回合最多 n 次", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", 1);
  const target = rule({ timesPerTurn: 2 });
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
  gate.observeTurn("s1", 2);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
});

test("turnsPerTime 生效: 每隔 n 个回合才投一次", () => {
  const gate = new DeliveryGate();
  const target = rule({ turnsPerTime: 2 });
  gate.observeTurn("s1", 1);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  gate.observeTurn("s1", 2);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
  gate.observeTurn("s1", 3);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  gate.observeTurn("s1", 4);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
});

test("无回合号时 turnsPerTime 退化为整个会话只投一次", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", undefined);
  const target = rule({ turnsPerTime: 3 });
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
});

test("去重跨规则合并: 两条规则同正文同方式只投一次", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", 1);
  assert.equal(gate.shouldDeliver(rule({ id: "a" }), "s1"), true);
  assert.equal(gate.shouldDeliver(rule({ id: "b" }), "s1"), false);
  // 不同方式各投一次
  assert.equal(
    gate.shouldDeliver(rule({ id: "c", delivery: "followup" }), "s1"),
    true,
  );
});

test("不同会话的计数互相独立", () => {
  const gate = new DeliveryGate();
  const target = rule();
  gate.observeTurn("s1", 1);
  gate.observeTurn("s2", 1);
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  assert.equal(gate.shouldDeliver(target, "s2"), true);
  assert.equal(gate.shouldDeliver(target, "s1"), false);
});

test("forget 摘掉规则的回合记录", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", 1);
  const target = rule({ turnsPerTime: 5 });
  assert.equal(gate.shouldDeliver(target, "s1"), true);
  // 摘掉记录后再判定立即可投; 换 id 的另一条规则记录独立
  gate.forget(target.id);
  gate.observeTurn("s1", 2);
  assert.equal(gate.shouldDeliver(rule({ turnsPerTime: 5 }), "s1"), true);
  assert.equal(
    gate.shouldDeliver(
      rule({ id: "other", text: "另一段正文", turnsPerTime: 5 }),
      "s1",
    ),
    true,
  );
});

test("clear 清空全部会话分区", () => {
  const gate = new DeliveryGate();
  gate.observeTurn("s1", 1);
  assert.equal(gate.shouldDeliver(rule(), "s1"), true);
  gate.clear();
  assert.equal(gate.currentTurn("s1"), NO_TURN);
  gate.observeTurn("s1", 1);
  assert.equal(gate.shouldDeliver(rule(), "s1"), true);
});

test("会话 id 与会话对象抽取", () => {
  assert.equal(sessionIdOf({ id: "s1" }), "s1");
  assert.equal(sessionIdOf({ sessionId: "s2" }), "s2");
  assert.equal(sessionIdOf({ session: { id: "s3" } }), "s3");
  assert.equal(sessionIdOf(undefined), undefined);
});

test("回合号抽取: turn / turnIndex / 嵌套 data", () => {
  assert.equal(turnOf({ turn: 2 }), 2);
  assert.equal(turnOf({ turnIndex: 5 }), 5);
  assert.equal(turnOf({ data: { turn: 1 } }), 1);
  assert.equal(turnOf({ turn: -1 }), undefined);
  assert.equal(turnOf("turn"), undefined);
});
