/**
 * 用例：根会话解析（钉住、单顶层、排除子代理与 side、保留 rewind、多顶层告警、面缺失）。
 *
 * 判据: 配置钉住即用; 否则取顶层会话（`origin: "subagent"` / `"side"` 与 `delegationDepth > 0` 排除,
 *   `rewind` 保留）; 全部候选被排除时回 `undefined`, 不回落到被排除会话;
 *   多个顶层取创建最早的一个并告警一次; 宿主 `sessions` 缺面回 `undefined` 并告警一次;
 *   登记表为空回 `undefined`（不猜）。口径见 `PLAN.md` 第 7 节定稿结论第 4 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createWarnOnce } from "../src/faces.ts";
import { isTopLevel, pickRootSession, sessionIdOf } from "../src/session.ts";
import {
  FakeSessions,
  childSession,
  rewindSession,
  sideSession,
  topSession,
} from "./helpers/fakes.ts";

/** 造带计数的告警。 */
function makeWarn() {
  const messages: string[] = [];
  const once = createWarnOnce((message) => messages.push(message));
  return { once, messages };
}

test("钉住的会话 id 优先于宿主登记表", () => {
  const { once } = makeWarn();
  const sessions = new FakeSessions({ "s-1": topSession("s-1") });
  assert.equal(pickRootSession(sessions, "s-pinned", once), "s-pinned");
  assert.equal(pickRootSession(undefined, "s-pinned", once), "s-pinned");
});

test("单顶层会话即根会话", () => {
  const { once, messages } = makeWarn();
  const sessions = new FakeSessions({ "s-1": topSession("s-1") });
  assert.equal(pickRootSession(sessions, undefined, once), "s-1");
  assert.deepEqual(messages, []);
});

test("子代理会话不参与, 顶层会话优先", () => {
  const { once } = makeWarn();
  const sessions = new FakeSessions({
    "s-child": childSession("s-child", 1),
    "s-root": topSession("s-root", 9),
  });
  assert.equal(pickRootSession(sessions, undefined, once), "s-root");
});

test("delegationDepth 大于 0 的会话不算顶层", () => {
  assert.equal(
    isTopLevel({ id: "x", header: { id: "x", delegationDepth: 2 } }),
    false,
  );
  assert.equal(isTopLevel({ id: "x", header: { id: "x" } }), true);
  assert.equal(isTopLevel({ id: "x" }), true);
});

test("side 会话不算顶层，rewind 保持普通会话", () => {
  assert.equal(isTopLevel(sideSession("s-side")), false);
  assert.equal(isTopLevel(rewindSession("s-rewind")), true);
  assert.equal(isTopLevel(childSession("s-child")), false);
});

test("side 会话不参与候选（创建更早也不抢占），rewind 仍是普通候选", () => {
  const { once, messages } = makeWarn();
  const sessions = new FakeSessions({
    "s-side": sideSession("s-side", 1),
    "s-root": topSession("s-root", 9),
  });
  assert.equal(pickRootSession(sessions, undefined, once), "s-root");
  assert.deepEqual(messages, [], "side 被排除不算多顶层");

  const rewindOnly = new FakeSessions({
    "s-rewind": rewindSession("s-rewind", 5),
  });
  assert.equal(pickRootSession(rewindOnly, undefined, once), "s-rewind");
});

test("全部候选为 side / 子代理: 回 undefined，不回落到被排除会话", () => {
  const { once } = makeWarn();
  const sessions = new FakeSessions({
    "s-side": sideSession("s-side", 1),
    "s-child": childSession("s-child", 2),
  });
  assert.equal(pickRootSession(sessions, undefined, once), undefined);
});

test("多个顶层会话: 取创建最早的并告警一次", () => {
  const { once, messages } = makeWarn();
  const sessions = new FakeSessions({
    "s-late": topSession("s-late", 20),
    "s-early": topSession("s-early", 10),
  });
  assert.equal(pickRootSession(sessions, undefined, once), "s-early");
  assert.equal(messages.length, 1);
  assert.match(messages[0] ?? "", /个顶层会话/u);
  // 再解析一次不重复告警（同一键去重）。
  assert.equal(pickRootSession(sessions, undefined, once), "s-early");
  assert.equal(messages.length, 1);
});

test("宿主 sessions 缺面: 回 undefined 并告警一次", () => {
  const { once, messages } = makeWarn();
  assert.equal(pickRootSession(undefined, undefined, once), undefined);
  assert.equal(pickRootSession(undefined, undefined, once), undefined);
  assert.equal(messages.length, 1);
  assert.match(messages[0] ?? "", /宿主 sessions 未就绪/u);
});

test("登记表为空: 回 undefined（不猜会话）", () => {
  const { once } = makeWarn();
  assert.equal(pickRootSession(new FakeSessions(), undefined, once), undefined);
});

test("会话 id 取 header.id 优先, 再取顶层 id", () => {
  assert.equal(sessionIdOf({ id: "outer", header: { id: "inner" } }), "inner");
  assert.equal(sessionIdOf({ id: "outer" }), "outer");
  assert.equal(sessionIdOf({}), undefined);
});
