import assert from "node:assert/strict";
import test from "node:test";

import { dataStructure } from "../src/normalize/data.ts";
import type { StructureNode } from "../src/index.ts";
import { fixtureTree } from "./helpers.ts";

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

test("json 样本：对象、数组与标量的键路径", () => {
  const { tree } = fixtureTree("sample.json", "json");
  const nodes = dataStructure(tree);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0]?.kind, "object");
  const server = find(nodes, "server");
  assert.equal(server?.kind, "object");
  assert.equal(server?.path, "server");
  const ports = find(nodes, "ports");
  assert.equal(ports?.kind, "array");
  assert.equal(ports?.path, "server.ports");
  assert.deepEqual(
    ports?.children.map((child) => child.path),
    ["server.ports[0]", "server.ports[1]"],
  );
  assert.deepEqual(
    ports?.children.map((child) => child.value),
    ["8080", "8443"],
  );
  assert.equal(find(nodes, "host")?.value, "127.0.0.1");
  assert.equal(find(nodes, "cert")?.value, "null");
});

test("json 样本：键与值的行范围", () => {
  const { tree } = fixtureTree("sample.json", "json");
  const nodes = dataStructure(tree);
  const name = find(nodes, "name");
  assert.equal(name?.range.startLine, 2);
  assert.equal(name?.range.endLine, 2);
});

test("yaml 样本：键路径与数组项一致", () => {
  const { tree } = fixtureTree("sample.yaml", "yaml");
  const nodes = dataStructure(tree);
  assert.equal(nodes[0]?.kind, "object");
  assert.equal(find(nodes, "host")?.path, "server.host");
  const ports = find(nodes, "ports");
  assert.equal(ports?.kind, "array");
  assert.deepEqual(
    ports?.children.map((child) => child.path),
    ["server.ports[0]", "server.ports[1]"],
  );
  assert.equal(find(nodes, "enabled")?.value, "true");
});

test("数组节点按出现次序给下标名", () => {
  const { tree } = fixtureTree("sample.json", "json");
  const nodes = dataStructure(tree);
  const tags = find(nodes, "tags");
  assert.deepEqual(
    tags?.children.map((child) => child.name),
    ["0", "1"],
  );
});

test("空树回空数组", () => {
  assert.deepEqual(dataStructure({}), []);
});
