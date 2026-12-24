import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { apply, createBundle, inject, name, provide } from "../src/index.ts";

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as {
  name?: string;
  dsh?: { bundle?: { patch?: string } };
  engines?: { node?: string };
  scripts?: Record<string, string>;
};

test("bundle 契约：id / 服务面 / inject / bundle 声明齐备", () => {
  assert.equal(name, "auto-approve");
  assert.deepEqual(provide, ["autoApprove"]);
  assert.deepEqual(inject, ["approval", "tools"]);
  assert.equal(manifest.name, "@dsh-toolset/auto-approve");
  assert.equal(manifest.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(manifest.engines?.node, "^24.22.3 || >=26.13.1");
  assert.equal(manifest.scripts?.test, "node --test 'tests/*.test.ts'");
});

test("cordis.patch.yml 只插入 auto-approve 条目", () => {
  const patch = readFileSync(
    new URL("../cordis.patch.yml", import.meta.url),
    "utf8",
  );
  assert.match(patch, /^- insert:/m);
  assert.match(patch, /id: auto-approve/m);
  assert.match(patch, /name: '@dsh-toolset\/auto-approve'/m);
});

test("apply 返回幂等 disposer；createBundle 返回可释放句柄", () => {
  const dispose = apply({});
  assert.equal(typeof dispose, "function");
  dispose();
  dispose();
  const bundle = createBundle({});
  assert.equal(typeof bundle.dispose, "function");
  bundle.dispose();
});
