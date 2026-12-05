import assert from "node:assert/strict";
import test from "node:test";

import { detectLanguageFromInput, normalizeLanguage } from "../src/detect.ts";

test("按扩展名识别七种方言", () => {
  const cases: Array<[string, string]> = [
    ["/tmp/a.ts", "ts"],
    ["/tmp/a.tsx", "ts"],
    ["/tmp/a.js", "js"],
    ["/tmp/a.mjs", "js"],
    ["/tmp/a.py", "py"],
    ["/tmp/a.md", "md"],
    ["/tmp/a.json", "json"],
    ["/tmp/a.yaml", "yaml"],
    ["/tmp/a.yml", "yaml"],
    ["/tmp/a.sh", "shell"],
  ];
  for (const [path, language] of cases) {
    const detected = detectLanguageFromInput({ path });
    assert.equal(detected.language, language, path);
    assert.ok(detected.confidence >= 0.9, `${path} 置信度不足`);
  }
});

test("按 shebang 识别", () => {
  assert.equal(
    detectLanguageFromInput({ text: "#!/bin/bash\nset -e\n" }).language,
    "shell",
  );
  assert.equal(
    detectLanguageFromInput({ text: "#!/usr/bin/env python3\nprint(1)\n" })
      .language,
    "py",
  );
  assert.equal(
    detectLanguageFromInput({ text: "#!/usr/bin/env node\nconsole.log(1);\n" })
      .language,
    "js",
  );
});

test("按内容嗅探识别", () => {
  assert.equal(detectLanguageFromInput({ text: '{"a": 1}' }).language, "json");
  assert.equal(
    detectLanguageFromInput({ text: "name: demo\nport: 8080\n" }).language,
    "yaml",
  );
  assert.equal(
    detectLanguageFromInput({ text: "# 标题\n\n正文\n" }).language,
    "md",
  );
  assert.equal(
    detectLanguageFromInput({ text: "def run(x):\n    return x\n" }).language,
    "py",
  );
  assert.equal(
    detectLanguageFromInput({ text: "interface A {\n  a: string;\n}\n" })
      .language,
    "ts",
  );
  assert.equal(
    detectLanguageFromInput({ text: "const f = () => 1;\n" }).language,
    "js",
  );
  assert.equal(
    detectLanguageFromInput({ text: "set -euo pipefail\necho hi\n" }).language,
    "shell",
  );
});

test("识别不出时回 unknown 且置信度为 0", () => {
  const detected = detectLanguageFromInput({
    text: "这是一段没有语言特征的文字",
  });
  assert.equal(detected.language, "unknown");
  assert.equal(detected.confidence, 0);
});

test("无扩展名时用文本补判", () => {
  assert.equal(
    detectLanguageFromInput({
      path: "/tmp/Makefile-ish",
      text: "def f(x):\n    return x\n",
    }).language,
    "py",
  );
  assert.equal(
    detectLanguageFromInput({ path: "/tmp/data" }).language,
    "unknown",
  );
});

test("扩展名与内容冲突时以扩展名为准", () => {
  assert.equal(
    detectLanguageFromInput({ path: "/tmp/a.py", text: '{"a": 1}' }).language,
    "py",
  );
});

test("语言名别名归一", () => {
  assert.equal(normalizeLanguage("TypeScript"), "ts");
  assert.equal(normalizeLanguage("python"), "py");
  assert.equal(normalizeLanguage("Bash"), "shell");
  assert.equal(normalizeLanguage("yml"), "yaml");
  assert.equal(normalizeLanguage("markdown"), "md");
  assert.equal(normalizeLanguage("cobol"), "unknown");
});
