/**
 * 用例：配置归一。
 *
 * 判据: 四个配置键的缺省值; 非法值回退缺省并告警（同一键只告警一次）; 键空间前缀自动补
 *   尾部 `/`; `sessionId` 只做去空白。口径见 `PLAN.md` 第 2 节第 2 条与第 7 节第 1 至 3 项。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_KEY_PREFIX,
  DEFAULT_MAX_MESSAGE_CHARS,
  DEFAULT_POLL_INTERVAL_MS,
  resolveConfig,
} from "../src/config.ts";

test("缺省值: 拉取 5 秒、正文 8000、前缀 c-channel/inbox/、不钉会话", () => {
  const resolved = resolveConfig();
  assert.equal(resolved.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS);
  assert.equal(resolved.pollIntervalMs, 5000);
  assert.equal(resolved.maxMessageChars, DEFAULT_MAX_MESSAGE_CHARS);
  assert.equal(resolved.maxMessageChars, 8000);
  assert.equal(resolved.keyPrefix, DEFAULT_KEY_PREFIX);
  assert.equal(resolved.sessionId, undefined);
});

test("合法值原样保留: 前缀补尾部斜杠、sessionId 去空白", () => {
  const resolved = resolveConfig({
    sessionId: "  s-root  ",
    pollIntervalMs: 1000,
    maxMessageChars: 200,
    keyPrefix: "test/inbox",
  });
  assert.equal(resolved.sessionId, "s-root");
  assert.equal(resolved.pollIntervalMs, 1000);
  assert.equal(resolved.maxMessageChars, 200);
  assert.equal(resolved.keyPrefix, "test/inbox/");
});

test("非法值回退缺省: 每个键只告警一次", () => {
  const warnings: string[] = [];
  const resolved = resolveConfig(
    {
      pollIntervalMs: -1,
      maxMessageChars: Number.NaN,
      keyPrefix: "   ",
    },
    (message) => warnings.push(message),
  );
  assert.equal(resolved.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS);
  assert.equal(resolved.maxMessageChars, DEFAULT_MAX_MESSAGE_CHARS);
  assert.equal(resolved.keyPrefix, DEFAULT_KEY_PREFIX);
  assert.equal(warnings.length, 3);
  for (const warning of warnings) {
    assert.match(warning, /^\[c-channel\] warn: 配置项/u);
  }
  // 同一个坏值不重复告警（传同一对象再归一一次, 上面已建新表; 这里只验文案唯一性）。
  assert.equal(new Set(warnings).size, 3);
});

test("非对象配置按空配置处理", () => {
  const resolved = resolveConfig(
    null as unknown as Parameters<typeof resolveConfig>[0],
    () => undefined,
  );
  assert.equal(resolved.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS);
});

test("非整数正数按四舍五入后的正整数接受", () => {
  const resolved = resolveConfig({
    pollIntervalMs: 2500.4,
    maxMessageChars: 99.6,
  });
  assert.equal(resolved.pollIntervalMs, 2500);
  assert.equal(resolved.maxMessageChars, 100);
});
