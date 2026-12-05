/**
 * 通道映射表用例（TASKS 任务 2）：18 个事件都查到通道，表外名字与类别不符在注册期被拒绝。
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  CascadeChannelError,
  CHANNEL_SPECS,
  EVENT_NAMES,
  FAMILY_EVENTS,
  isCascadeEventName,
  lookupChannel,
} from "../src/channels.ts";
import type { CascadeEventName } from "../src/types.ts";
import { captureStderr, makeCascade } from "./fake-host.ts";

test("18 个事件名各查到一条通道规格", () => {
  assert.equal(CHANNEL_SPECS.length, 18);
  assert.equal(new Set(EVENT_NAMES).size, 18);
  for (const name of EVENT_NAMES) {
    assert.equal(isCascadeEventName(name), true);
    const declared = CHANNEL_SPECS.find((spec) => spec.event === name);
    assert.ok(declared !== undefined);
    const spec = lookupChannel(name, declared.kind);
    assert.equal(spec.event, name);
    assert.equal(spec.kind, declared.kind);
  }
});

test("hook 类四个事件按 hook 查到 waterfall 通道", () => {
  const hookNames = [
    "agent/pre-step",
    "approval/request",
    "tools/pre-execute",
    "tools/post-execute",
  ] as const;
  for (const name of hookNames) {
    const spec = lookupChannel(name, "hook");
    assert.equal(spec.kind, "hook");
    assert.equal(spec.source, "waterfall");
    assert.equal(spec.channel, name);
  }
  assert.equal(CHANNEL_SPECS.filter((spec) => spec.kind === "hook").length, 4);
});

test("两条 context 事件与 12 条会话事件分别落到对应宿主通道", () => {
  const context = CHANNEL_SPECS.filter((spec) => spec.source === "context");
  assert.deepEqual(
    context.map((spec) => spec.channel),
    ["session/created", "session/disposed"],
  );

  const sessionEvents = CHANNEL_SPECS.filter(
    (spec) => spec.source === "session-event",
  );
  assert.equal(sessionEvents.length, 12);
  for (const spec of sessionEvents) {
    assert.equal(spec.channel, "session/event");
    assert.equal(spec.matchType, spec.event);
    assert.equal(spec.argCount, 2);
  }
  for (const spec of context) assert.equal(spec.argCount, 1);
});

test("六族集合覆盖全部 18 个事件且互不重复", () => {
  const families = Object.values(FAMILY_EVENTS).flat();
  assert.equal(families.length, 18);
  assert.equal(new Set(families).size, 18);
  assert.deepEqual([...families].sort(), [...EVENT_NAMES].sort());
  for (const spec of CHANNEL_SPECS) {
    assert.equal(FAMILY_EVENTS[spec.family].includes(spec.event), true);
  }
});

test("表外事件名在查表期被拒绝", () => {
  assert.throws(
    () => lookupChannel("no/such", "notify"),
    (error: unknown) => error instanceof CascadeChannelError,
  );
  assert.throws(() => lookupChannel("session/created", "hook"), {
    name: "CascadeChannelError",
  });
});

test("类别不符在查表期被拒绝", () => {
  assert.throws(() => lookupChannel("agent/pre-step", "notify"), /类别是 hook/);
  assert.throws(() => lookupChannel("turn/start", "hook"), /类别是 notify/);
});

test("服务面注册期拒绝表外事件名，且同一原因只告警一次", () => {
  const { cascade } = makeCascade();
  const capture = captureStderr();
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.throws(() =>
        cascade.subscribe(
          "no/such" as CascadeEventName,
          "notify",
          () => undefined,
        ),
      );
    }
    assert.throws(() =>
      cascade.subscribe("agent/pre-step", "notify", () => undefined),
    );
  } finally {
    capture.restore();
  }
  const warnings = capture.lines.filter((line) => line.includes("warn"));
  assert.equal(warnings.length, 2);
  assert.equal(warnings[0]?.includes("no/such"), true);
  assert.equal(warnings[1]?.includes("agent/pre-step"), true);
});
