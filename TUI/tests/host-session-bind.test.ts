// TUI/tests/host-session-bind.test.ts — 提交通道的 this 绑定与窄化契约
//
// 真机缺陷（2026-12-10）：宿主 Agent 的 followup / steer 是依赖 this 的类方法（内部走
// `this.send` / `this.wakeDriver`）；`asAgentLike` 早先把方法摘成裸函数返回，调用时
// this 变成普通对象，抛 `this.send is not a function`，被 submit 的 catch 吞成 `none`，
// 表现为「提交后无回合、无报错」。本用例把该契约钉住。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asAgentLike,
  buildUserMessage,
  createSubmitter,
} from "../src/app/adapter/host-session.ts";

/** 模拟宿主 Agent：方法依赖 this（与 dsh-agent-loop 的 ReactLoopAgent 同形）。 */
class FakeHostAgent {
  readonly session = { id: "session-bind" };
  readonly sent: { target: string; text: string }[] = [];

  /** followup 内部要调 this.send —— 摘成裸函数就会抛错。 */
  followup(message: { content: { text?: string }[] }): void {
    this.send("next-turn", message);
  }

  steer(message: { content: { text?: string }[] }): void {
    this.send("next-step", message);
  }

  private send(
    target: string,
    message: { content: { text?: string }[] },
  ): void {
    this.sent.push({ target, text: message.content[0]?.text ?? "" });
  }
}

test("asAgentLike：followup 保留宿主 this（不再抛 this.send is not a function）", () => {
  const host = new FakeHostAgent();
  const like = asAgentLike(host);
  assert.ok(like !== undefined);
  like.followup(buildUserMessage("你好"));
  assert.deepEqual(host.sent, [{ target: "next-turn", text: "你好" }]);
});

test("asAgentLike：steer 保留宿主 this", () => {
  const host = new FakeHostAgent();
  const like = asAgentLike(host);
  assert.ok(like !== undefined);
  assert.ok(like.steer !== undefined);
  like.steer(buildUserMessage("插一句"));
  assert.deepEqual(host.sent, [{ target: "next-step", text: "插一句" }]);
});

test("createSubmitter：next-turn 走 followup、next-step 走 steer，均带 this", () => {
  const host = new FakeHostAgent();
  const submitter = createSubmitter(host);
  assert.equal(submitter.sessionId, "session-bind");
  assert.equal(submitter.canSteer(), true);
  assert.equal(submitter.submit("直发"), "followup");
  assert.equal(submitter.submit("插话", "next-step"), "steer");
  assert.deepEqual(host.sent, [
    { target: "next-turn", text: "直发" },
    { target: "next-step", text: "插话" },
  ]);
});

test("createSubmitter：宿主无 steer 时 next-step 降级 followup", () => {
  const calls: string[] = [];
  const submitter = createSubmitter({
    session: { id: "s1" },
    followup: function (
      this: unknown,
      message: { content: { text?: string }[] },
    ) {
      calls.push(message.content[0]?.text ?? "");
    },
  });
  assert.equal(submitter.canSteer(), false);
  assert.equal(submitter.submit("降级", "next-step"), "followup");
  assert.deepEqual(calls, ["降级"]);
});

test("createSubmitter：agent 不成形 / 文本为空都回 none，不抛错", () => {
  assert.equal(createSubmitter(undefined).submit("x"), "none");
  assert.equal(createSubmitter({ session: { id: "s1" } }).submit("x"), "none");
  const host = new FakeHostAgent();
  assert.equal(createSubmitter(host).submit("   "), "none");
});
