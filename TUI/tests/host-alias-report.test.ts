// TUI/tests/host-alias-report.test.ts — 会话别名上报面（`cSync.report`）
//
// 口径来源 `docs/new-generation/IMPLEMENTATION.md:534`：别名分配归 c-sync，上报归会话侧。
// 本用例覆盖形状守卫与「缺面 / 抛错静默回 false」的增强项语义。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ALIAS_PREFIX_SUB,
  ALIAS_PREFIX_TUI,
  aliasPrefixOfAgent,
  asAliasReportFace,
  reportSessionAlias,
} from "../src/app/adapter/host-alias.ts";

test("形状守卫: 缺 report 或非对象一律 undefined", () => {
  assert.equal(asAliasReportFace(undefined), undefined);
  assert.equal(asAliasReportFace(null), undefined);
  assert.equal(asAliasReportFace("cSync"), undefined);
  assert.equal(asAliasReportFace({}), undefined);
  const face = { report: (): void => {} };
  assert.equal(asAliasReportFace(face), face);
});

test("上报成功: 用会话 id 调一次 report 并回 true", async () => {
  const calls: string[] = [];
  const face = {
    report: (sessionId: string): void => {
      calls.push(sessionId);
    },
  };
  assert.equal(await reportSessionAlias(face, "s-1"), true);
  assert.deepEqual(calls, ["s-1"]);
});

test("带前缀上报: report 收到 { prefix }", async () => {
  const calls: Array<{ id: string; prefix?: string | undefined }> = [];
  const face = {
    report: (sessionId: string, options?: { prefix?: string }): void => {
      calls.push({ id: sessionId, prefix: options?.prefix });
    },
  };
  assert.equal(await reportSessionAlias(face, "s-1", ALIAS_PREFIX_SUB), true);
  assert.deepEqual(calls, [{ id: "s-1", prefix: "sub-" }]);
});

test("前缀按会话头取: 子代理会话 sub-, 其余 tui-", () => {
  assert.equal(
    aliasPrefixOfAgent({
      session: { id: "s", header: { origin: "subagent" } },
    }),
    ALIAS_PREFIX_SUB,
  );
  assert.equal(
    aliasPrefixOfAgent({
      session: { id: "s", header: { delegationDepth: 2 } },
    }),
    ALIAS_PREFIX_SUB,
  );
  assert.equal(aliasPrefixOfAgent({ session: { id: "s" } }), ALIAS_PREFIX_TUI);
  assert.equal(aliasPrefixOfAgent(undefined), ALIAS_PREFIX_TUI);
});

test("缺面 / 空会话 id 不上报", async () => {
  assert.equal(await reportSessionAlias(undefined, "s-1"), false);
  assert.equal(await reportSessionAlias({}, "s-1"), false);
  assert.equal(await reportSessionAlias({ report: (): void => {} }, ""), false);
});

test("report 抛错按增强项吞掉, 回 false", async () => {
  const face = {
    report: (): never => {
      throw new Error("redis 不可用");
    },
  };
  assert.equal(await reportSessionAlias(face, "s-1"), false);
});
