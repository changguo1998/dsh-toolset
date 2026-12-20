// TUI/tests/host-events-injection.test.ts — 插件注入的 user/message 上屏通道
//
// 覆盖：宿主 `user/message` 若来自插件注入（`source.kind` 为 `rule-engine` /
// `session-channel` / `c-guide:<规则 id>`），归一为 `rule-injection` 事件交给提示行显示；
// 人工输入（`source.kind === "user"`）仍静默（本地回显覆盖，不重复上屏）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { HostEventNormalizer } from "../src/app/adapter/host-events.ts";
import { isInjectionKind } from "../src/app/adapter/normalize.ts";

/** 造一个 `user/message` 事件。 */
const userMessage = (kind: string, seq: number): unknown => ({
  type: "user/message",
  seq,
  time: 1000,
  data: {
    id: `msg-${seq}`,
    role: "user",
    content: [{ type: "text", text: "进入节点 root：验收" }],
    source: { kind },
  },
});

test("注入类 user/message 归一为 rule-injection（会显示）", () => {
  let seq = 10;
  for (const kind of [
    "rule-engine",
    "session-channel",
    "c-guide:c-flow:step",
  ]) {
    const normalizer = new HostEventNormalizer();
    const events = normalizer.onSessionEvent(
      { id: "s1" },
      userMessage(kind, seq++),
    ) as { type: string; text?: string }[];
    assert.equal(events.length, 1, kind);
    assert.equal(events[0]?.type, "rule-injection", kind);
    assert.match(events[0]?.text ?? "", /进入节点 root/u);
  }
});

test("人工输入的 user/message 仍静默（本地回显覆盖）", () => {
  const normalizer = new HostEventNormalizer();
  const events = normalizer.onSessionEvent(
    { id: "s1" },
    userMessage("user", 11),
  );
  assert.deepEqual(events, []);
});

/** 造一条宿主 time-context 注入（`source.kind === "time-context"`，正文带 system-reminder 外框）。 */
const timeContextData = (id: string): Record<string, unknown> => {
  const text =
    "Time sampled while preparing turn 1, step 1: 2026-12-20 09:00:00";
  return {
    id,
    role: "user",
    content: [
      { type: "text", text: `<system-reminder>\n${text}\n</system-reminder>` },
    ],
    source: {
      kind: "time-context",
      form: "snapshot",
      sections: [{ name: "time-context", text }],
    },
  };
};

test("time-context 注入折叠为一行 notice（不露外框、不按规则注入、同 id 去重）", () => {
  const normalizer = new HostEventNormalizer();
  const data = timeContextData("tc-1");
  const events = normalizer.onSessionEvent(
    { id: "s1" },
    { type: "user/message", seq: 20, time: 1000, data },
  ) as { type: string; text?: string; tone?: string }[];
  assert.deepEqual(events, [
    { type: "notice", text: "时间上下文已更新", tone: "log", seq: 20 },
  ]);
  // 同一 id 经 spliced 再来 → 去重，不重复出提示行
  assert.deepEqual(
    normalizer.onSessionEvent(
      { id: "s1" },
      {
        type: "agent/inbox/spliced",
        seq: 21,
        time: 1001,
        data: { inserted: [data] },
      },
    ),
    [],
  );
});

test("isInjectionKind：精确名与 `前缀:` 两种形态", () => {
  assert.equal(isInjectionKind("rule-engine"), true);
  assert.equal(isInjectionKind("c-guide:c-flow:step"), true);
  assert.equal(isInjectionKind("c-guide"), true);
  assert.equal(isInjectionKind("user"), false);
});
