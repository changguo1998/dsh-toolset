import assert from "node:assert/strict";
import test from "node:test";

import { sectionsStructure } from "../src/normalize/sections.ts";
import type { StructureNode } from "../src/index.ts";
import { fixtureTree, parseText } from "./helpers.ts";

/** 按名字找节点（先序）。 */
function find(
  nodes: readonly StructureNode[],
  name: string,
): StructureNode | undefined {
  for (const node of nodes) {
    if (node.name === name) return node;
    const nested = find(node.children, name);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** 收集某类节点（先序）。 */
function collect(
  nodes: readonly StructureNode[],
  kind: string,
): StructureNode[] {
  const out: StructureNode[] = [];
  for (const node of nodes) {
    if (node.kind === kind) out.push(node);
    out.push(...collect(node.children, kind));
  }
  return out;
}

test("标题层级与嵌套关系正确", () => {
  const { tree, text } = fixtureTree("sample.md", "md");
  const nodes = sectionsStructure(tree, text);
  assert.equal(nodes.length, 1);
  const root = nodes[0];
  assert.equal(root?.kind, "section");
  assert.equal(root?.name, "样本标题");
  assert.equal(root?.level, 1);
  assert.equal(root?.range.startLine, 1);
  const level2 = find(nodes, "二级标题");
  assert.equal(level2?.level, 2);
  assert.equal(level2?.range.startLine, 5);
  // 二级节到下一个同级标题（第 18 行）前一行，尾部空行不计
  assert.equal(level2?.range.endLine, 16);
  const level3 = find(nodes, "三级标题");
  assert.equal(level3?.level, 3);
  assert.equal(level3?.range.startLine, 14);
  assert.equal(level3?.range.endLine, 16);
  assert.deepEqual(
    nodes[0]?.children
      .filter((child) => child.kind === "section")
      .map((child) => child.name),
    ["二级标题", "第二个二级标题"],
  );
});

test("代码块带语言标记与行范围", () => {
  const { tree, text } = fixtureTree("sample.md", "md");
  const nodes = sectionsStructure(tree, text);
  const codes = collect(nodes, "code");
  assert.equal(codes.length, 1);
  assert.equal(codes[0]?.lang, "ts");
  assert.equal(codes[0]?.range.startLine, 7);
  assert.equal(codes[0]?.range.endLine, 9);
});

test("链接按行内扫描补齐并挂到所在节", () => {
  const { tree, text } = fixtureTree("sample.md", "md");
  const nodes = sectionsStructure(tree, text);
  const links = collect(nodes, "link");
  assert.equal(links.length, 2);
  assert.deepEqual(
    links.map((link) => link.href),
    ["https://example.com/doc", "./sample.json"],
  );
  assert.equal(links[0]?.range.startLine, 3);
  assert.equal(links[0]?.name, "链接");
});

test("围栏代码块里的链接不被当成链接", () => {
  const text = "# 标题\n\n```\n[a](b.md)\n```\n\n正文 [c](d.md)\n";
  const nodes = sectionsStructure(parseText(text, "md"), text);
  const links = collect(nodes, "link");
  assert.deepEqual(
    links.map((link) => link.href),
    ["d.md"],
  );
});

test("空文档回空树", () => {
  assert.deepEqual(sectionsStructure(parseText("", "md"), ""), []);
  assert.deepEqual(sectionsStructure({}, "# x\n"), []);
});
