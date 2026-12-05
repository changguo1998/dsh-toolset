import assert from "node:assert/strict";
import test from "node:test";

import { Catalog } from "../src/catalog.ts";
import { normalizeCommandSpec, SpecError } from "../src/spec.ts";

const noop = () => ({ kind: "success" as const });

const memory = normalizeCommandSpec({
  name: "memory",
  description: "多级记忆",
  execute: noop,
});
const guide = normalizeCommandSpec({
  name: "guide",
  description: "规则清单",
  execute: noop,
});

test("登记后可按名取回，entries 按登记顺序", () => {
  const catalog = new Catalog();
  catalog.add({ name: memory.name, spec: memory });
  catalog.add({ name: guide.name, spec: guide });
  assert.equal(catalog.size, 2);
  assert.equal(catalog.get("memory")?.spec.description, "多级记忆");
  assert.equal(catalog.get("nope"), undefined);
  assert.deepEqual(
    catalog.entries().map((entry) => entry.name),
    ["memory", "guide"],
  );
});

test("同名命令重复登记被拒", () => {
  const catalog = new Catalog();
  catalog.add({ name: memory.name, spec: memory });
  assert.throws(
    () => catalog.add({ name: "memory", spec: memory }),
    (error: unknown) =>
      error instanceof SpecError && /命令已登记：memory/.test(error.message),
  );
  assert.equal(catalog.size, 1);
});

test("删除幂等：删除后 false、再删不抛错", () => {
  const catalog = new Catalog();
  catalog.add({ name: memory.name, spec: memory });
  assert.equal(catalog.remove("memory"), true);
  assert.equal(catalog.remove("memory"), false);
  assert.equal(catalog.has("memory"), false);
  assert.equal(catalog.size, 0);
});

test("目录项可携带宿主注销句柄", () => {
  let calls = 0;
  const catalog = new Catalog();
  catalog.add({
    name: memory.name,
    spec: memory,
    disposeHost: () => {
      calls += 1;
    },
  });
  catalog.get("memory")?.disposeHost?.();
  assert.equal(calls, 1);
});
