import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { apply, parseCacheStats } from "../src/index.ts";
import type { CParse } from "../src/index.ts";
import { fixturePath } from "./helpers.ts";

/** 用 `provide` 形态挂服务并取回实例。 */
function makeService(config?: { cacheLimit?: number }): CParse {
  const mounted: Record<string, unknown> = {};
  apply(
    {
      provide(name: string, service: unknown): void {
        mounted[name] = service;
      },
    },
    config,
  );
  const service = mounted["cParse"] as CParse | undefined;
  assert.ok(service !== undefined, "服务面未挂上");
  return service;
}

test("缺省缓存上限为 200", () => {
  makeService();
  assert.equal(parseCacheStats().limit, 200);
});

test("cacheLimit 由配置传入缓存层", () => {
  makeService({ cacheLimit: 2 });
  assert.equal(parseCacheStats().limit, 2);
});

test("超限按淘汰序丢最旧", async () => {
  const service = makeService({ cacheLimit: 2 });
  await service.structure({ path: fixturePath("sample.ts") });
  await service.structure({ path: fixturePath("sample.js") });
  await service.structure({ path: fixturePath("sample.py") });
  assert.equal(parseCacheStats().size, 2);
});

test("同一文件重复解析命中缓存", async () => {
  const service = makeService({ cacheLimit: 5 });
  const first = await service.structure({ path: fixturePath("sample.ts") });
  const sizeAfterFirst = parseCacheStats().size;
  const second = await service.structure({ path: fixturePath("sample.ts") });
  assert.equal(parseCacheStats().size, sizeAfterFirst);
  assert.deepEqual(second, first);
});

test("文件改写后重新解析", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c-parse-config-"));
  try {
    const file = join(dir, "a.ts");
    writeFileSync(file, "export function alpha(): number {\n  return 1;\n}\n");
    const service = makeService({ cacheLimit: 5 });
    const first = await service.structure({ path: file });
    // 改写后 size 变化（同尺寸同时间戳的原地改写按 PLAN 第 5 节第 5 条不做保证）
    writeFileSync(
      file,
      "export function betaLonger(): number {\n  return 2;\n}\n",
    );
    const second = await service.structure({ path: file });
    if (first.kind === "commandline" || second.kind === "commandline")
      throw new Error("种类不符");
    assert.deepEqual(
      first.nodes.map((node) => node.name),
      ["alpha"],
    );
    assert.deepEqual(
      second.nodes.map((node) => node.name),
      ["betaLonger"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("文本入参不入缓存", async () => {
  const service = makeService({ cacheLimit: 5 });
  await service.structure({
    text: "export function a(): void {}\n",
    language: "ts",
  });
  await service.structure({
    text: "export function b(): void {}\n",
    language: "ts",
  });
  assert.equal(parseCacheStats().size, 0);
});

test("cacheLimit 为 0 时不缓存", async () => {
  const service = makeService({ cacheLimit: 0 });
  await service.structure({ path: fixturePath("sample.ts") });
  assert.equal(parseCacheStats().size, 0);
});
