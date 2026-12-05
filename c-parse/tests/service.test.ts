import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { CParse, CommandWord, StructureNode } from "../src/index.ts";
import { fixturePath } from "./helpers.ts";

/** 用 `provide` 形态挂一个服务实例并取回来。 */
function makeService(config?: { cacheLimit?: number }): CParse {
  const mounted: Record<string, unknown> = {};
  const ctx = {
    provide(name: string, service: unknown): void {
      mounted[name] = service;
    },
  };
  apply(ctx, config);
  const service = mounted["cParse"] as CParse | undefined;
  assert.ok(service !== undefined, "服务面未挂上");
  return service;
}

test("detectLanguage：按文本识别", async () => {
  const service = makeService();
  const detected = await service.detectLanguage({ text: "# 标题\n\n正文\n" });
  assert.equal(detected.language, "md");
  assert.ok(detected.confidence > 0 && detected.confidence <= 1);
});

test("detectLanguage：按路径识别，显式方言优先", async () => {
  const service = makeService();
  assert.equal(
    (await service.detectLanguage({ path: fixturePath("sample.py") })).language,
    "py",
  );
  assert.equal(
    (await service.detectLanguage({ text: "x", language: "TypeScript" }))
      .language,
    "ts",
  );
});

test("detectLanguage：路径与文本都缺时报错", async () => {
  const service = makeService();
  await assert.rejects(() => service.detectLanguage({}), /需要 path 或 text/);
});

test("structure：七种方言样本都返回非空结构与稳定语言", async () => {
  const service = makeService();
  const cases: Array<[string, string]> = [
    ["sample.ts", "ts"],
    ["sample.js", "js"],
    ["sample.py", "py"],
    ["sample.md", "md"],
    ["sample.json", "json"],
    ["sample.yaml", "yaml"],
    ["sample.sh", "shell"],
  ];
  for (const [name, language] of cases) {
    const result = await service.structure({ path: fixturePath(name) });
    assert.equal(result.language, language, name);
    assert.ok(result.nodes.length > 0, `${name} 结构为空`);
    assert.equal(result.reason, undefined, name);
  }
});

test("structure：命令行种类给词段与命令位", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "foo bar baz",
    kind: "commandline",
  });
  assert.equal(result.kind, "commandline");
  if (result.kind !== "commandline") return;
  assert.deepEqual(
    result.nodes.map((word: CommandWord) => word.value),
    ["foo", "bar", "baz"],
  );
  assert.deepEqual(result.commands, [{ word: 0, depth: 0, source: "top" }]);
  assert.equal(result.language, "shell");
});

test("structure：命令行空文本回空词段不抛错", async () => {
  const service = makeService();
  const result = await service.structure({ text: "", kind: "commandline" });
  if (result.kind !== "commandline") throw new Error("种类不符");
  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.commands, []);
});

test("structure：识别不出的文本回 unknown 与空结构", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "这是一段没有语言特征的文字",
  });
  if (result.kind === "commandline") throw new Error("种类不符");
  assert.equal(result.language, "unknown");
  assert.deepEqual(result.nodes, []);
  assert.equal(result.reason, "unknown-language");
});

test("structure：空文本回空结构并标 empty-input", async () => {
  const service = makeService();
  const result = await service.structure({ text: "   ", language: "ts" });
  if (result.kind === "commandline") throw new Error("种类不符");
  assert.deepEqual(result.nodes, []);
  assert.equal(result.reason, "empty-input");
});

test("structure：语法带错时回空结构并标 parse-error", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "function ( { const = ;",
    language: "js",
  });
  if (result.kind === "commandline") throw new Error("种类不符");
  assert.deepEqual(result.nodes, []);
  assert.equal(result.reason, "parse-error");
});

test("structure：路径与文本都缺时报错", async () => {
  const service = makeService();
  await assert.rejects(() => service.structure({}), /需要 path 或 text/);
});

test("structure：路径读不到时回空结构并标 read-error", async () => {
  const service = makeService();
  const result = await service.structure({
    path: "/nonexistent-dir/c-parse/x.ts",
  });
  if (result.kind === "commandline") throw new Error("种类不符");
  assert.deepEqual(result.nodes, []);
  assert.equal(result.reason, "read-error");
  // 扩展名判据不需要读文件，语言仍给 ts
  assert.equal(result.language, "ts");
});

test("detectLanguage：路径读不到时退回扩展名判据", async () => {
  const service = makeService();
  const detected = await service.detectLanguage({
    path: "/nonexistent-dir/c-parse/x.py",
  });
  assert.equal(detected.language, "py");
});

test("structure：指定 kind 生效", async () => {
  const service = makeService();
  const symbols = await service.structure({
    path: fixturePath("sample.md"),
    kind: "symbols",
  });
  if (symbols.kind === "commandline") throw new Error("种类不符");
  // md 树在 symbols 种类下没有声明可取，回空数组但不抛错
  assert.deepEqual(symbols.nodes, []);
  const sections = await service.structure({
    path: fixturePath("sample.md"),
    kind: "sections",
  });
  if (sections.kind === "commandline") throw new Error("种类不符");
  assert.ok(sections.nodes.length > 0);
});

test("extractTargets：给出位置与角色", async () => {
  const service = makeService();
  const result = await service.extractTargets({
    path: fixturePath("sample.ts"),
    symbol: "readFileSync",
  });
  assert.equal(result.language, "ts");
  assert.equal(result.targets.length, 2);
  assert.deepEqual(
    result.targets.map((target) => `${target.role}@${target.range.startLine}`),
    ["reference@1", "call@9"],
  );
  assert.equal(result.targets[0]?.path, fixturePath("sample.ts"));
});

test("extractTargets：查不到时回空数组", async () => {
  const service = makeService();
  const result = await service.extractTargets({
    path: fixturePath("sample.ts"),
    symbol: "nope",
  });
  assert.deepEqual(result.targets, []);
  assert.equal(result.reason, undefined);
});

test("extractTargets：unknown 语言回空目标并标原因", async () => {
  const service = makeService();
  const result = await service.extractTargets({
    text: "只是一段普通文字",
    symbol: "x",
  });
  assert.equal(result.language, "unknown");
  assert.deepEqual(result.targets, []);
  assert.equal(result.reason, "unknown-language");
});

test("structure：符号树节点只带规范字段", async () => {
  const service = makeService();
  const result = await service.structure({ path: fixturePath("sample.ts") });
  if (result.kind === "commandline") throw new Error("种类不符");
  const node = result.nodes[0] as StructureNode;
  assert.ok(
    [
      "function",
      "class",
      "interface",
      "variable",
      "method",
      "type",
      "enum",
    ].includes(node.kind),
  );
  assert.deepEqual(
    Object.keys(node).sort(),
    ["children", "kind", "name", "range"].sort(),
  );
});

test("apply：无 provide 时退回属性挂载", () => {
  const ctx: Record<string, unknown> = {};
  apply(ctx);
  assert.ok(ctx["cParse"] !== undefined);
});

test("apply：ctx 非法时告警且不抛错", () => {
  const chunks: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    apply(null);
  } finally {
    process.stderr.write = original;
  }
  assert.ok(chunks.join("").includes("c-parse"));
});
