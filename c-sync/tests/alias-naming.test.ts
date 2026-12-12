/**
 * 别名命名规则用例（用户 2026-12-12 裁定）：`<前缀><词表词>`，撞名接随机 4 位 hex 后缀。
 *
 * 覆盖: 词表规模与词形约束; 取词确定性（同会话同词、不同会话可不同）; 前缀按会话类型取
 * （用户会话 `tui-`、子代理会话 `sub-`）; 前缀归一的宽容回退; 撞名后加随机后缀。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  ALIAS_PREFIX_SUB,
  ALIAS_PREFIX_TUI,
  ALIAS_SUFFIX_TRIES,
  ALIAS_WORDS,
  aliasCandidate,
  aliasPrefixFor,
  aliasRandomSuffix,
  aliasSuffixedCandidate,
  aliasWordAt,
} from "../src/alias-words.ts";
import { normalAliasPrefix } from "../src/alias.ts";

test("词表: 规模够大、词形合格、无重复", () => {
  assert.ok(ALIAS_WORDS.length >= 256, `词表仅 ${ALIAS_WORDS.length} 词`);
  const seen = new Set<string>();
  for (const word of ALIAS_WORDS) {
    assert.match(word, /^[A-Za-z]{2,8}$/u, `词形不合格: ${word}`);
    assert.equal(seen.has(word), false, `重复词: ${word}`);
    seen.add(word);
  }
});

test("取词确定性: 同一会话同一 attempt 得同一个词", () => {
  assert.equal(aliasWordAt("sess-a", 0), aliasWordAt("sess-a", 0));
  assert.equal(aliasWordAt("sess-a", 1), aliasWordAt("sess-a", 1));
  assert.ok(ALIAS_WORDS.includes(aliasWordAt("sess-a", 0)));
});

test("纯词名候选 = 前缀 + 词表词", () => {
  assert.equal(
    aliasCandidate(ALIAS_PREFIX_TUI, "sess-a", 0),
    `${ALIAS_PREFIX_TUI}${aliasWordAt("sess-a", 0)}`,
  );
  assert.equal(
    aliasCandidate(ALIAS_PREFIX_SUB, "sess-a", 0),
    `${ALIAS_PREFIX_SUB}${aliasWordAt("sess-a", 0)}`,
  );
});

test("前缀按会话类型取: 子代理会话 sub-, 其余 tui-", () => {
  assert.equal(
    aliasPrefixFor({ header: { origin: "subagent" } }),
    ALIAS_PREFIX_SUB,
  );
  assert.equal(
    aliasPrefixFor({ header: { delegationDepth: 1 } }),
    ALIAS_PREFIX_SUB,
  );
  assert.equal(
    aliasPrefixFor({ header: { delegationDepth: 0 } }),
    ALIAS_PREFIX_TUI,
  );
  assert.equal(aliasPrefixFor({ id: "sess-a" }), ALIAS_PREFIX_TUI);
  assert.equal(aliasPrefixFor(undefined), ALIAS_PREFIX_TUI);
});

test("前缀归一: 缺省 tui-, 非法值回退 tui-", () => {
  assert.equal(normalAliasPrefix(undefined), "tui-");
  assert.equal(normalAliasPrefix("sub"), "sub-");
  assert.equal(normalAliasPrefix("sub-"), "sub-");
  assert.equal(normalAliasPrefix("SUB"), "sub-");
  assert.equal(normalAliasPrefix(""), "tui-");
  assert.equal(normalAliasPrefix("toolong-prefix-xxxx"), "tui-");
  assert.equal(normalAliasPrefix("bad prefix"), "tui-");
});

test("撞名后缀: 4 位小写 hex 且可注入随机源", () => {
  assert.match(aliasRandomSuffix(), /^[0-9a-f]{4}$/u);
  assert.equal(
    aliasSuffixedCandidate("tui-otter", () => Buffer.from([0xab, 0xcd])),
    "tui-otter-abcd",
  );
  assert.equal(ALIAS_SUFFIX_TRIES, 8);
});
