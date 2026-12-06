import assert from "node:assert/strict";
import test from "node:test";

import { Catalog } from "../src/catalog.ts";
import type { CatalogEntry } from "../src/types.ts";

/** 造一条 catalog 条目。 */
function entryOf(
  name: string,
  overrides: Partial<CatalogEntry> = {},
): CatalogEntry {
  return {
    name,
    description: `${name} 的完整说明\n第二行`,
    parameters: {
      type: "object",
      properties: { action: { type: "string" } },
      required: ["action"],
    },
    shortDescription: `${name} 短说明`,
    initial: false,
    source: "c-memory",
    ...overrides,
  };
}

test("catalog 按名存取: 全文、完整 schema、短说明、初始标记、来源与可用条件都在", () => {
  const catalog = new Catalog();
  const available = (): boolean => true;
  catalog.put(entryOf("c_memory", { available }));
  const entry = catalog.get("c_memory");
  assert.ok(entry, "条目应能按名取回");
  assert.equal(entry.description, "c_memory 的完整说明\n第二行");
  assert.deepEqual(entry.parameters, {
    type: "object",
    properties: { action: { type: "string" } },
    required: ["action"],
  });
  assert.equal(entry.shortDescription, "c_memory 短说明");
  assert.equal(entry.initial, false);
  assert.equal(entry.source, "c-memory");
  assert.equal(entry.available, available, "可用条件按函数引用原样保存");
  assert.deepEqual(catalog.names(), ["c_memory"]);
  assert.equal(catalog.size, 1);
});

test("catalog 存取深拷贝: 改返回副本不影响 catalog", () => {
  const catalog = new Catalog();
  catalog.put(entryOf("c_memory"));
  const first = catalog.get("c_memory");
  assert.ok(first);
  (first.parameters as { properties: Record<string, unknown> }).properties[
    "payload"
  ] = {
    type: "string",
  };
  Object.assign(first, { description: "被改过的说明" });
  const second = catalog.get("c_memory");
  assert.ok(second);
  assert.equal(second.description, "c_memory 的完整说明\n第二行");
  assert.deepEqual(
    (second.parameters as { properties: Record<string, unknown> }).properties,
    { action: { type: "string" } },
  );
});

test("catalog 写入时深拷贝: 改源条目不污染已存条目", () => {
  const catalog = new Catalog();
  const source = entryOf("coagent");
  catalog.put(source);
  Object.assign(source, { description: "改过" });
  (source.parameters as { required: string[] }).required.push("其它");
  const stored = catalog.get("coagent");
  assert.ok(stored);
  assert.equal(stored.description, "coagent 的完整说明\n第二行");
  assert.deepEqual((stored.parameters as { required: string[] }).required, [
    "action",
  ]);
});

test("同名重复写入按后者替换; 注销即移除; 未登记取回 undefined", () => {
  const catalog = new Catalog();
  catalog.put(entryOf("c_memory"));
  catalog.put(
    entryOf("c_memory", { description: "新的全文", source: "c-tool" }),
  );
  assert.equal(catalog.get("c_memory")?.description, "新的全文");
  assert.equal(catalog.get("c_memory")?.source, "c-tool");
  assert.equal(catalog.size, 1);

  assert.equal(catalog.remove("c_memory"), true);
  assert.equal(catalog.get("c_memory"), undefined);
  assert.equal(catalog.remove("c_memory"), false);
  assert.deepEqual(catalog.entries(), []);
});

test("entries() 按登记顺序返回副本; clear() 清空", () => {
  const catalog = new Catalog();
  catalog.put(entryOf("b"));
  catalog.put(entryOf("a"));
  assert.deepEqual(
    catalog.entries().map((entry) => entry.name),
    ["b", "a"],
  );
  const copies = catalog.entries();
  Object.assign(copies[0]!, { description: "改副本" });
  assert.equal(catalog.get("b")?.description, "b 的完整说明\n第二行");
  catalog.clear();
  assert.equal(catalog.size, 0);
  assert.deepEqual(catalog.names(), []);
});
