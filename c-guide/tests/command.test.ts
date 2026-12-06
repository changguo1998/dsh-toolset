import assert from "node:assert/strict";
import test from "node:test";

import { registerGuideCommand, renderRuleList } from "../src/command.ts";
import { createWarnOnce } from "../src/faces.ts";
import type { GuideRuleView } from "../src/types.ts";
import { captureStderr, FakeCommand, FakeCtx } from "./helpers.ts";

/** 造一条规则视图。 */
function view(overrides: Partial<GuideRuleView> = {}): GuideRuleView {
  return {
    id: "r1",
    match: ["hello"],
    nodes: ["user-message"],
    text: "提醒内容",
    delivery: "steer",
    source: "service",
    ...overrides,
  };
}

test("guide 命令声明: 顶层 guide 加 list 子命令, 子命令带回调", () => {
  const command = new FakeCommand();
  const ctx = new FakeCtx({ cCommand: command });
  const stop = registerGuideCommand({
    ctx,
    list: () => [view()],
    warn: createWarnOnce(),
  });
  const spec = command.find("guide");
  assert.ok(spec !== undefined);
  assert.equal(spec.description.length > 0, true);
  assert.equal(spec.execute, undefined);
  assert.equal(spec.subcommands?.length, 1);
  assert.equal(spec.subcommands?.[0]?.name, "list");
  assert.equal(typeof spec.subcommands?.[0]?.execute, "function");
  stop();
});

test("guide list 输出: 列出条数与来源列", () => {
  const command = new FakeCommand();
  const ctx = new FakeCtx({ cCommand: command });
  registerGuideCommand({
    ctx,
    list: () => [
      view({ id: "cfg", source: "config", match: ["a", "b"] }),
      view({ id: "svc", source: "service", timesPerTurn: 2 }),
    ],
    warn: createWarnOnce(),
  });
  const text = command.runList();
  assert.ok(text.includes("已登记注入规则 2 条"));
  assert.ok(text.includes("cfg | 来源 config"));
  assert.ok(text.includes("svc | 来源 service"));
  assert.ok(text.includes("「a」 「b」"));
  assert.ok(text.includes("timesPerTurn=2"));
});

test("guide list 空表文案", () => {
  assert.equal(renderRuleList([]), "[c-guide] 尚未登记注入规则。");
});

test("频控列: turnsPerTime 与缺省口径各自写出", () => {
  const text = renderRuleList([
    view({ id: "a", turnsPerTime: 3 }),
    view({ id: "b" }),
    view({ id: "c", timesPerTurn: 1 }),
  ]);
  assert.ok(text.includes("turnsPerTime=3"));
  assert.ok(text.includes("timesPerTurn=1(缺省)"));
});

test("cCommand 缺面只告警一次并回幂等空函数", () => {
  const capture = captureStderr();
  let stop: () => void = () => {};
  try {
    const ctx = new FakeCtx();
    stop = registerGuideCommand({
      ctx,
      list: () => [],
      warn: createWarnOnce(),
    });
    stop();
    stop();
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("guide 命令未登记"));
  assert.equal(
    capture.text().split("guide 命令未登记").length - 1,
    1,
    "只告警一次",
  );
});

test("注销幂等: 重复调用只注销一次", () => {
  const command = new FakeCommand();
  const ctx = new FakeCtx({ cCommand: command });
  const stop = registerGuideCommand({
    ctx,
    list: () => [],
    warn: createWarnOnce(),
  });
  stop();
  stop();
  assert.deepEqual(command.disposed, ["guide"]);
});

test("命令登记抛错只告警一次, 不阻塞装配", () => {
  const failing = {
    register() {
      throw new Error("命令同名冲突");
    },
  };
  const capture = captureStderr();
  let stop: () => void = () => {};
  try {
    stop = registerGuideCommand({
      ctx: new FakeCtx({ cCommand: failing }),
      list: () => [],
      warn: createWarnOnce(),
    });
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("guide 命令登记失败"));
  assert.doesNotThrow(() => stop());
});
