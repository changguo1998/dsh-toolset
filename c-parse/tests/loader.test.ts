import assert from "node:assert/strict";
import test from "node:test";

import { createParser, loadGrammar, resetGrammarCache } from "../src/loader.ts";

const LANGUAGES = ["ts", "js", "py", "md", "json", "yaml", "shell"] as const;

test("七种方言都能取到语法句柄", () => {
  resetGrammarCache();
  for (const language of LANGUAGES) {
    const loaded = createParser(language);
    assert.equal(loaded.ok, true, `${language} 加载失败`);
  }
});

test("同一方言两次取到同一句柄", () => {
  resetGrammarCache();
  const first = createParser("ts");
  const second = createParser("ts");
  assert.equal(first, second);
});

test("缺包时记原因而不抛错", () => {
  const loaded = loadGrammar("ts", () => {
    throw new Error("Cannot find module 'tree-sitter-typescript'");
  });
  assert.equal(loaded.ok, false);
  if (!loaded.ok) assert.match(loaded.reason, /Cannot find module/);
});

test("模块缺语法对象时记原因", () => {
  const loaded = loadGrammar("ts", (id) => {
    if (id === "tree-sitter") return class Parser {};
    return {};
  });
  assert.equal(loaded.ok, false);
  if (!loaded.ok) assert.match(loaded.reason, /未给出语法对象/);
});
