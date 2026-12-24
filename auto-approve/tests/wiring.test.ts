/**
 * 接线与契约用例（仓库级，只读文件）。
 *
 * 判据（b4/c2/d2）：
 * - bundle 契约：`name` / `inject` / `provide` / `index.ts` 导出 `apply` 与 `type { Config }`。
 * - R3 反向验证：`src/*.ts` 去注释后不调用 `guard`（`inspectCommand` / `get("guard")` /
 *   `provide("guard")`），`inject` 不含 `guard`。
 * - `cordis.patch.yml` 只插入 `auto-approve` 条目、不带默认 config；缺省值由
 *   `resolveConfig(undefined)` 给出（`enabled: true`、`mode: "rules"`）。
 * - 接线三处：根 `package.json` 委托并行入口；`scripts/test-parallel.sh` 的 `default_pkgs`
 *   与 `scripts/install.sh` 的 `canonical_pkgs` 均含 `auto-approve` 且两清单同序。
 * - `package.json`：包名 / 入口 / `dsh.bundle.patch`。
 *
 * 边界：不启动宿主、不运行构建；只校验静态契约与脚本清单。
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { inject, name, provide } from "../src/index.ts";
import { resolveConfig } from "../src/config.ts";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function sourceFiles(): string[] {
  const dir = join(packageRoot, "src");
  return readdirSync(dir)
    .filter((file) => file.endsWith(".ts"))
    .map((file) => join(dir, file));
}

/** 去掉注释（只扫代码本体；注释里会出现「不调用 guard」这类说明）。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("bundle 契约：name / inject / provide / Config / apply 导出齐备", () => {
  assert.equal(name, "auto-approve");
  assert.deepEqual(inject, ["approval", "tools"]);
  assert.deepEqual(provide, ["autoApprove"]);
  const entry = readFileSync(join(packageRoot, "src", "index.ts"), "utf8");
  assert.match(entry, /export function apply/);
  assert.match(entry, /export type \{ Config \}/);
});

test("R3 反向验证：代码里没有 guard 服务调用（不依赖 security-guard）", () => {
  const forbidden = [
    /inspectCommand/,
    /get\(\s*["']guard["']\s*\)/,
    /provide\(\s*["']guard["']\s*\)/,
  ];
  for (const file of sourceFiles()) {
    const text = stripComments(readFileSync(file, "utf8"));
    for (const pattern of forbidden) {
      assert.equal(pattern.test(text), false, `${file} 命中 ${pattern}`);
    }
  }
  assert.equal(inject.includes("guard"), false);
});

test("cordis.patch.yml：只插入 auto-approve 条目、不带默认 config；缺省由 resolveConfig 给出", () => {
  const patch = readFileSync(join(packageRoot, "cordis.patch.yml"), "utf8");
  const body = patch
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.match(body, /^- insert:\s*$/m);
  assert.match(body, /^\s+- id: auto-approve\s*$/m);
  assert.match(body, /^\s+name: '@dsh-toolset\/auto-approve'\s*$/m);
  assert.equal((body.match(/- id:/g) ?? []).length, 1, "只插入一条");
  assert.equal(/\benabled:/.test(body), false, "不写 enabled 配置行");
  assert.equal(/\bmode:/.test(body), false, "不写 mode 配置行");
  assert.equal(/\bconfig:/.test(body), false, "不写 config 段");
  const defaults = resolveConfig(undefined);
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.mode, "rules");
});

test("接线三处：根 check/build 委托并行入口、default_pkgs 与 canonical_pkgs 均含本包且同序", () => {
  const root = readJson<{ scripts: Record<string, string> }>(
    join(repoRoot, "package.json"),
  );
  // 根 check / build 不逐包写串行链，包清单只在 test-parallel.sh 的 default_pkgs 维护。
  assert.match(
    root.scripts["check"] ?? "",
    /TEST_SCRIPT=check sh scripts\/test-parallel\.sh/,
  );
  assert.match(
    root.scripts["build"] ?? "",
    /TEST_SCRIPT=build sh scripts\/test-parallel\.sh/,
  );
  const parallel = readFileSync(
    join(repoRoot, "scripts", "test-parallel.sh"),
    "utf8",
  );
  const defaultPkgs = /default_pkgs="([^"]+)"/.exec(parallel)?.[1] ?? "";
  const defaultList = defaultPkgs.split(/\s+/);
  assert.equal(defaultList.includes("auto-approve"), true);
  const install = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8");
  const canonical = /canonical_pkgs="([^"]+)"/.exec(install)?.[1] ?? "";
  const canonicalList = canonical.split(/\s+/);
  assert.equal(canonicalList.includes("auto-approve"), true);
  assert.equal(canonical, defaultPkgs, "两处清单同序");
  // 加载顺序：排 c-group 之后、TUI 之前（approval/request 普通注册，靠装载顺序排在面板前）
  assert.equal(
    canonicalList.indexOf("c-group") < canonicalList.indexOf("auto-approve") &&
      canonicalList.indexOf("auto-approve") < canonicalList.indexOf("TUI"),
    true,
  );
});

test("package.json：dsh.bundle 声明与入口", () => {
  const pkg = readJson<{
    name: string;
    main: string;
    dsh?: { bundle?: { patch?: string } };
  }>(join(packageRoot, "package.json"));
  assert.equal(pkg.name, "@dsh-toolset/auto-approve");
  assert.equal(pkg.main, "dist/src/index.js");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
});
