#!/usr/bin/env node
// 测试 / 检查 / 构建的包级哈希缓存：计算输入哈希与 dist 摘要，读写缓存记录。
//
// 用法：node scripts/test-cache.mjs <hash|hit|record|clear> <包目录名> <脚本名> [哈希]
//   hash   <包> <脚本>              输出当前输入哈希（失败非零）
//   hit    <包> <脚本> <输入哈希>   命中退出 0；未命中退出 1
//   record <包> <脚本> <输入哈希>   写入记录（build 另记本包 dist 摘要）
//   clear  <包> <脚本>              删除记录
//
// 缓存目录：<仓库根>/node_modules/.cache/test-hash/<包>__<脚本>.json。
// 输入哈希覆盖：本包代码与配置（排除 dist / 文档 / 运行时产物）+ 传递依赖的
// @dsh-toolset 包同口径文件与 dist 摘要 + 根清单与调度脚本 + 脚本原文 + Node 版本与平台；
// test 目标另含本包 dist 摘要（c-path 的宿主用例读自身 dist）。build 命中前另核对
// 本包 dist 摘要与记录一致，缺失或不符按未命中处理。

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCHEMA = 1;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = join(ROOT, "node_modules", ".cache", "test-hash");
const CACHEABLE = new Set(["test", "check", "build"]);

// 根清单与调度脚本：任一变化都使全部包的输入哈希失效。
const ROOT_FILES = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/test-parallel.sh",
  "scripts/test-one.sh",
  "scripts/test-cache.mjs",
  "scripts/pkg-order.sh",
];

// 包内不参与哈希的目录与顶层文件：构建产物、依赖、文档、运行时产物与临时目录。
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "docs",
  ".pi-glla",
  ".git",
  "tmp",
]);
const SKIP_TOP_FILES = new Set([".fff-build-hash"]);

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function readPackageJson(dir) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
}

/** 递归列出目录下参与哈希的文件（posix 相对路径，已排序）。 */
function listFiles(baseDir, rel = "", top = true, out = []) {
  const entries = readdirSync(join(baseDir, rel), { withFileTypes: true });
  for (const entry of entries) {
    const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      listFiles(baseDir, childRel, false, out);
    } else if (entry.isFile()) {
      if (
        top &&
        (SKIP_TOP_FILES.has(entry.name) || entry.name.endsWith(".md"))
      ) {
        continue;
      }
      out.push(childRel);
    }
  }
  return out.sort();
}

/** 按内容计算单个文件摘要；文件缺失记 absent。 */
function fileDigest(absPath) {
  try {
    return sha256(readFileSync(absPath));
  } catch {
    return "absent";
  }
}

/** 包内代码与配置文件的合并摘要（按相对路径 + 内容）。 */
function codeDigest(pkg) {
  const pkgDir = join(ROOT, pkg);
  const hash = createHash("sha256");
  for (const rel of listFiles(pkgDir)) {
    hash.update(rel);
    hash.update("\0");
    hash.update(readFileSync(join(pkgDir, rel)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** 包内 dist 目录的递归摘要；目录不存在记 absent。 */
function distDigest(pkg) {
  const distDir = join(ROOT, pkg, "dist");
  if (!existsSync(distDir)) return "absent";
  const files = [];
  const walk = (rel) => {
    const entries = readdirSync(join(distDir, rel), { withFileTypes: true });
    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(childRel);
      else if (entry.isFile()) files.push(childRel);
    }
  };
  walk("");
  files.sort();
  const hash = createHash("sha256");
  for (const rel of files) {
    hash.update(rel);
    hash.update("\0");
    hash.update(readFileSync(join(distDir, rel)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** 仓库内 @dsh-toolset/* 包名 → 目录名映射。 */
function workspaceMap() {
  const map = new Map();
  for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (
      entry.name === "node_modules" ||
      entry.name === "tmp" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const manifest = join(ROOT, entry.name, "package.json");
    if (!existsSync(manifest)) continue;
    try {
      const name = readPackageJson(join(ROOT, entry.name)).name;
      if (typeof name === "string" && name.startsWith("@dsh-toolset/")) {
        map.set(name, entry.name);
      }
    } catch {
      // 损坏的 package.json 由对应包自己的检查报告，这里跳过。
    }
  }
  return map;
}

/** 包的传递依赖目录（按 dependencies + devDependencies 的 @dsh-toolset/* 闭包）。 */
function dependencyClosure(pkg, names) {
  const seen = new Set();
  const queue = [pkg];
  while (queue.length > 0) {
    const current = queue.shift();
    const manifest = readPackageJson(join(ROOT, current));
    const specs = { ...manifest.dependencies, ...manifest.devDependencies };
    for (const name of Object.keys(specs)) {
      if (!name.startsWith("@dsh-toolset/")) continue;
      const dep = names.get(name);
      if (!dep || dep === pkg || seen.has(dep)) continue;
      seen.add(dep);
      queue.push(dep);
    }
  }
  return [...seen].sort();
}

/** 读取包内目标脚本原文；缺脚本返回 null。 */
function scriptBody(pkg, target) {
  const scripts = readPackageJson(join(ROOT, pkg)).scripts ?? {};
  const body = scripts[target];
  return typeof body === "string" ? body : null;
}

/** 计算包的输入哈希；缺包或缺脚本抛错。 */
function inputHash(pkg, target) {
  const pkgDir = join(ROOT, pkg);
  if (!existsSync(join(pkgDir, "package.json"))) {
    throw new Error(`包不存在: ${pkg}`);
  }
  const body = scriptBody(pkg, target);
  if (body === null) {
    throw new Error(`包 ${pkg} 缺少脚本: ${target}`);
  }
  const names = workspaceMap();
  const deps = dependencyClosure(pkg, names);
  const lines = [
    `schema=${SCHEMA}`,
    `pkg=${pkg}`,
    `target=${target}`,
    `node=${process.version}`,
    `platform=${process.platform}`,
    `arch=${process.arch}`,
    `script=${JSON.stringify(body)}`,
    `own_code=${codeDigest(pkg)}`,
  ];
  if (target === "test") {
    lines.push(`own_dist=${distDigest(pkg)}`);
  }
  for (const dep of deps) {
    lines.push(`dep_code:${dep}=${codeDigest(dep)}`);
    lines.push(`dep_dist:${dep}=${distDigest(dep)}`);
  }
  for (const rel of ROOT_FILES) {
    lines.push(`root:${rel}=${fileDigest(join(ROOT, rel))}`);
  }
  return sha256(lines.join("\n"));
}

function recordPath(pkg, target) {
  const safe = `${pkg}__${target}`.replace(/[^A-Za-z0-9_-]/g, "_");
  return join(CACHE_DIR, `${safe}.json`);
}

/** 读缓存记录；损坏或字段不符返回 null。 */
function readRecord(pkg, target) {
  try {
    const record = JSON.parse(readFileSync(recordPath(pkg, target), "utf8"));
    if (
      record?.version !== SCHEMA ||
      record.pkg !== pkg ||
      record.target !== target
    ) {
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

function main() {
  const [cmd, pkg, target, argHash] = process.argv.slice(2);
  if (!cmd || !pkg || !target) {
    process.stderr.write(
      "用法: node scripts/test-cache.mjs <hash|hit|record|clear> <包> <脚本> [哈希]\n",
    );
    process.exit(2);
  }
  if (!CACHEABLE.has(target)) {
    process.stderr.write(`test-cache: 不缓存的脚本: ${target}\n`);
    process.exit(2);
  }
  if (cmd === "hash") {
    process.stdout.write(`${inputHash(pkg, target)}\n`);
    return;
  }
  if (cmd === "hit") {
    if (!argHash) process.exit(1);
    const record = readRecord(pkg, target);
    if (!record || record.inputHash !== argHash) process.exit(1);
    if (target === "build") {
      const current = distDigest(pkg);
      if (current === "absent" || current !== record.outputDigest)
        process.exit(1);
    }
    return;
  }
  if (cmd === "record") {
    if (!argHash) {
      process.stderr.write("test-cache: record 缺少输入哈希\n");
      process.exit(2);
    }
    mkdirSync(CACHE_DIR, { recursive: true });
    const record = {
      version: SCHEMA,
      pkg,
      target,
      inputHash: argHash,
      recordedAt: new Date().toISOString(),
    };
    if (target === "build") record.outputDigest = distDigest(pkg);
    const dest = recordPath(pkg, target);
    const tmp = `${dest}.tmp.${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
    renameSync(tmp, dest);
    return;
  }
  if (cmd === "clear") {
    rmSync(recordPath(pkg, target), { force: true });
    return;
  }
  process.stderr.write(`test-cache: 未知命令: ${cmd}\n`);
  process.exit(2);
}

main();
