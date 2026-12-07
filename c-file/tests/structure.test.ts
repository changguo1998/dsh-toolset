/**
 * `c_file_structure` 用例（`c-file/src/structure.ts` 与工具接线）。
 *
 * 判据: 三种 kind 都能回结构 —— symbols / sections 原样映射 c-parse 节点并带位置与文本;
 *   outline 压成两层（第三层折叠为省略标记、文件级容器不进大纲）并按 200 条截断; 参数非法、
 *   路径缺失、缺解析面各回对应错误回执。
 *
 * 边界: 解析面用假件（不起宿主、不读真语法树）; 真实文件只用来做存在性检查。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type {
  ErrorReceipt,
  ParseNode,
  StructureReceipt,
} from "../src/types.ts";
import {
  captureStderr,
  FakeCtx,
  FakeParse,
  FakeToolFace,
  makeTmpDir,
  removeTmp,
  writeTmpFile,
} from "./face.ts";

/** 造一个结构节点。 */
function node(
  kind: string,
  name: string | undefined,
  startLine: number,
  endLine: number,
  children: readonly ParseNode[] = [],
): ParseNode {
  return {
    kind,
    range: { startLine, startCol: 1, endLine, endCol: 2 },
    children,
    ...(name === undefined ? {} : { name }),
  };
}

/** 用例用的符号树：函数 alpha、类 Beta（内含方法 run、run 内有变量 tmp）。 */
const SYMBOLS: readonly ParseNode[] = [
  node("function", "alpha", 1, 3),
  node("class", "Beta", 5, 9, [
    node("method", "run", 6, 8, [node("variable", "tmp", 7, 7)]),
  ]),
];

/** 用例用的节树：标题 A 下挂标题 B 与代码块。 */
const SECTIONS: readonly ParseNode[] = [
  {
    kind: "section",
    name: "A",
    level: 1,
    range: { startLine: 1, startCol: 1, endLine: 6, endCol: 1 },
    children: [
      {
        kind: "section",
        name: "B",
        level: 2,
        range: { startLine: 3, startCol: 1, endLine: 5, endCol: 1 },
        children: [],
      },
      {
        kind: "code",
        lang: "ts",
        range: { startLine: 6, startCol: 1, endLine: 6, endCol: 2 },
        children: [],
      },
    ],
  },
];

/** 建 ctx + 假件并登记三个工具。 */
function setup(parse: FakeParse): {
  ctx: FakeCtx;
  face: FakeToolFace;
  tool: (name: string) => {
    execute(input: unknown, context?: unknown): Promise<unknown>;
  };
  dispose: () => void;
} {
  const face = new FakeToolFace();
  const ctx = new FakeCtx({ cTool: face, cParse: parse });
  const dispose = apply(ctx);
  return {
    ctx,
    face,
    tool: (name: string) => {
      const registration = face.get(name);
      assert.ok(registration, `工具 ${name} 未登记`);
      return registration;
    },
    dispose,
  };
}

test("kind=symbols: 节点带位置、紧凑文本与嵌套子节点", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "sample.ts", "const alpha = 1;\n");
  const parse = new FakeParse({
    structure: (input) => ({
      language: "ts",
      kind: input.kind,
      nodes: SYMBOLS,
    }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const receipt = (await wired.tool("c_file_structure").execute({
    path: file,
    kind: "symbols",
  })) as StructureReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.kind, "symbols");
  assert.equal(receipt.language, "ts");
  assert.equal(receipt.count, 4);
  assert.equal(receipt.truncated, false);
  assert.equal(receipt.nodes.length, 2);
  const first = receipt.nodes[0];
  assert.ok(first);
  assert.equal(first.kind, "function");
  assert.equal(first.name, "alpha");
  assert.deepEqual(first.location, {
    path: file,
    start: { line: 1, column: 1 },
    end: { line: 3, column: 2 },
  });
  assert.equal(first.text, `${file}:1-3`);
  const beta = receipt.nodes[1];
  assert.ok(beta);
  const method = beta.children?.[0];
  assert.ok(method);
  assert.equal(method.name, "run");
  assert.equal(method.children?.[0]?.name, "tmp");
  assert.equal(parse.structureCalls[0]?.kind, "symbols");
});

test("kind=sections: 节树映射并保留层级与语言标记", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "doc.md", "# A\n\n## B\n\n```ts\nx\n```\n");
  const parse = new FakeParse({
    structure: (input) => ({
      language: "md",
      kind: input.kind,
      nodes: SECTIONS,
    }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const receipt = (await wired.tool("c_file_structure").execute({
    path: file,
    kind: "sections",
  })) as StructureReceipt;
  assert.equal(receipt.kind, "sections");
  assert.equal(receipt.count, 3);
  const root = receipt.nodes[0];
  assert.ok(root);
  assert.equal(root.name, "A");
  assert.equal(root.level, 1);
  assert.equal(root.text, `${file}:1-6`);
  const code = root.children?.[1];
  assert.ok(code);
  assert.equal(code.kind, "code");
  assert.equal(code.lang, "ts");
});

test("kind 缺省: 文档取节树、代码取符号树", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const mdFile = writeTmpFile(dir, "doc.md", "# A\n");
  const tsFile = writeTmpFile(dir, "code.ts", "export const a = 1;\n");
  const parse = new FakeParse({
    structure: (input) => ({
      language: input.path?.endsWith(".md") === true ? "md" : "ts",
      kind: input.kind,
      nodes: input.kind === "sections" ? SECTIONS : SYMBOLS,
    }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const docs = (await wired.tool("c_file_structure").execute({
    path: mdFile,
  })) as StructureReceipt;
  assert.equal(docs.kind, "sections");
  const code = (await wired.tool("c_file_structure").execute({
    path: tsFile,
  })) as StructureReceipt;
  assert.equal(code.kind, "symbols");
});

test("kind=outline: 两层大纲, 第三层折叠, 文件级容器不进大纲", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "sample.ts", "const alpha = 1;\n");
  const parse = new FakeParse({
    structure: (input) => ({
      language: "ts",
      kind: input.kind,
      nodes: [node("program", undefined, 1, 20, SYMBOLS)],
    }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const receipt = (await wired.tool("c_file_structure").execute({
    path: file,
    kind: "outline",
  })) as StructureReceipt;
  assert.equal(receipt.kind, "outline");
  assert.deepEqual(receipt.nodes, []);
  const entries = receipt.entries ?? [];
  assert.equal(entries.length, 2);
  assert.equal(receipt.count, 2);
  assert.equal(receipt.truncated, false);
  const alpha = entries[0];
  const beta = entries[1];
  assert.ok(alpha && beta);
  assert.equal(alpha.name, "alpha");
  assert.equal(alpha.level, 1);
  assert.equal(alpha.text, `alpha ${file}:1-3`);
  assert.equal(alpha.children, undefined);
  assert.equal(beta.name, "Beta");
  const method = beta.children?.[0];
  assert.ok(method);
  assert.equal(method.level, 2);
  assert.equal(method.name, "run");
  const folded = method.children?.[0];
  assert.ok(folded);
  assert.equal(folded.kind, "omitted");
  assert.equal(folded.count, 1);
  assert.equal(folded.text.includes("折叠 1 个节点"), true);
  assert.equal(folded.location, undefined);
});

test("outline: 条目超上限置 truncated 与 outline-limit", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "big.ts", "export const a = 1;\n");
  const many: ParseNode[] = [];
  for (let i = 0; i < 250; i += 1)
    many.push(node("function", `f${i}`, i + 1, i + 1));
  const parse = new FakeParse({
    structure: (input) => ({ language: "ts", kind: input.kind, nodes: many }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const receipt = (await wired.tool("c_file_structure").execute({
    path: file,
    kind: "outline",
  })) as StructureReceipt;
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.reason, "outline-limit");
  assert.equal(receipt.entries?.length, 200);
});

test("c-parse 回执带 truncated 时透传截断标记", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "sample.ts", "x\n");
  const parse = new FakeParse({
    structure: () => ({
      language: "ts",
      kind: "symbols",
      nodes: SYMBOLS,
      truncated: true,
    }),
  });
  const wired = setup(parse);
  t.after(() => wired.dispose());

  const receipt = (await wired.tool("c_file_structure").execute({
    path: file,
    kind: "symbols",
  })) as StructureReceipt;
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.reason, "structure-truncated");
});

test("错误路径: 缺 path / kind 非法 / 文件不存在 / 不是文件", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "sample.ts", "x\n");
  const wired = setup(new FakeParse());
  t.after(() => wired.dispose());
  const execute = wired.tool("c_file_structure").execute;

  const noPath = (await execute({})) as ErrorReceipt;
  assert.equal(noPath.ok, false);
  assert.equal(noPath.reason, "invalid-arguments");
  assert.equal(noPath.error.includes("path"), true);

  const badKind = (await execute({
    path: file,
    kind: "commandline",
  })) as ErrorReceipt;
  assert.equal(badKind.ok, false);
  assert.equal(badKind.reason, "invalid-arguments");

  const missing = (await execute({ path: `${dir}/nope.ts` })) as ErrorReceipt;
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, "path-missing");

  const isDir = (await execute({ path: dir })) as ErrorReceipt;
  assert.equal(isDir.ok, false);
  assert.equal(isDir.reason, "path-not-file");
});

test("缺 cParse: 工具照常登记, 执行回明确错误并告警一次", async (t) => {
  const dir = makeTmpDir();
  t.after(() => removeTmp(dir));
  const file = writeTmpFile(dir, "sample.ts", "x\n");
  const face = new FakeToolFace();
  const ctx = new FakeCtx({ cTool: face });
  const capture = captureStderr();
  const dispose = apply(ctx);
  t.after(() => {
    capture.restore();
    dispose();
  });

  const registration = face.get("c_file_structure");
  assert.ok(registration, "缺 cParse 时工具仍应登记");
  const first = (await registration.execute({ path: file })) as ErrorReceipt;
  const second = (await registration.execute({ path: file })) as ErrorReceipt;
  assert.equal(first.ok, false);
  assert.equal(first.reason, "c-parse-unavailable");
  assert.equal(first.error.includes("c-parse"), true);
  assert.equal(second.ok, false);
  const warnings = capture.lines.filter((line) => line.includes("cParse"));
  assert.equal(warnings.length, 1);
});
