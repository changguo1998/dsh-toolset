/**
 * `c_file_refs` 用例（`c-file/src/refs.ts` 与工具接线）。
 *
 * 判据: 单文件与目录都能现算引用; 结果按文件分组、位置去重; `transitive` 展开一层并记
 *   `depth` / `via`, 同位置只留一条; 命中上限置 truncated; `target` 为 doc / anchor 与
 *   参数缺失各回对应错误回执。
 *
 * 边界: 解析面用假件; 真实文件只用来做存在性检查（引用点来自假 `extractTargets`）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type {
  ErrorReceipt,
  ParseInputLike,
  ParseTargetLike,
  RefsReceipt,
  ToolExecutionContextLike,
} from "../src/types.ts";
import {
  FakeCtx,
  FakeParse,
  FakeToolFace,
  makeTmpDir,
  removeTmp,
  writeTmpFile,
} from "./face.ts";

/** 造一个目标位置。 */
function target(line: number, role: string): ParseTargetLike {
  return {
    range: { startLine: line, startCol: 1, endLine: line, endCol: 6 },
    role,
  };
}

/** 建临时目录: b.ts（调用 alpha、声明 beta 与 gamma）与 c.ts（调用 beta / gamma）。 */
function makeTree(t: { after(fn: () => void): void }): {
  root: string;
  bFile: string;
  cFile: string;
} {
  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  const bFile = writeTmpFile(root, "b.ts", "alpha();\nfunction beta() {}\n");
  const cFile = writeTmpFile(root, "c.ts", "beta();\n");
  return { root, bFile, cFile };
}

/** 假解析脚本: alpha 在 b.ts、beta 与 gamma 都在 c.ts 的同一位置。 */
function scriptOf(tree: { bFile: string; cFile: string }): FakeParse {
  return new FakeParse({
    targets: (input: ParseInputLike & { readonly symbol: string }) => {
      if (input.symbol === "alpha")
        return {
          language: "ts",
          targets: input.path === tree.bFile ? [target(1, "call")] : [],
        };
      if (input.symbol === "beta" || input.symbol === "gamma")
        return {
          language: "ts",
          targets: input.path === tree.cFile ? [target(1, "reference")] : [],
        };
      return { language: "ts", targets: [] };
    },
    structure: (input) => ({
      language: "ts",
      kind: input.kind,
      nodes:
        input.path === tree.bFile
          ? [
              {
                kind: "function",
                name: "beta",
                range: { startLine: 2, startCol: 1, endLine: 2, endCol: 2 },
                children: [],
              },
              {
                kind: "function",
                name: "gamma",
                range: { startLine: 2, startCol: 1, endLine: 2, endCol: 2 },
                children: [],
              },
            ]
          : [],
    }),
  });
}

/** 建 ctx 并登记工具。 */
function setup(
  ctx: FakeCtx,
  config?: Record<string, unknown>,
): {
  execute(
    input: unknown,
    context?: ToolExecutionContextLike | undefined,
  ): Promise<unknown>;
  dispose: () => void;
} {
  const face = ctx.get("cTool");
  assert.ok(face instanceof FakeToolFace);
  const dispose = apply(ctx, config);
  const registration = face.get("c_file_refs");
  assert.ok(registration, "c_file_refs 未登记");
  return {
    execute: (input: unknown, context?: ToolExecutionContextLike | undefined) =>
      registration.execute(input, context),
    dispose,
  };
}

test("单文件: 现算调用点并按文件分组", async (t) => {
  const tree = makeTree(t);
  const parse = scriptOf(tree);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: parse }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.bFile,
    symbol: "alpha",
  })) as RefsReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.target, "symbol");
  assert.equal(receipt.symbol, "alpha");
  assert.equal(receipt.transitive, false);
  assert.equal(receipt.count, 1);
  assert.equal(receipt.groups.length, 1);
  const group = receipt.groups[0];
  assert.ok(group);
  assert.equal(group.path, tree.bFile);
  assert.equal(group.text, tree.bFile);
  assert.equal(group.count, 1);
  const hit = group.hits[0];
  assert.ok(hit);
  assert.equal(hit.role, "call");
  assert.equal(hit.depth, 1);
  assert.equal(hit.text, `${tree.bFile}:1`);
  assert.equal(hit.via, undefined);
  assert.equal(receipt.truncated, false);
});

test("目录: 逐文件取引用, 无命中回空分组", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: scriptOf(tree) }),
  );
  t.after(() => wired.dispose());

  const found = (await wired.execute({
    path: tree.root,
    symbol: "alpha",
  })) as RefsReceipt;
  assert.equal(found.count, 1);
  assert.equal(found.filesScanned, 2);
  const none = (await wired.execute({
    path: tree.root,
    symbol: "nobody",
  })) as RefsReceipt;
  assert.equal(none.ok, true);
  assert.equal(none.count, 0);
  assert.deepEqual(none.groups, []);
});

test("传递闭包: 展开一层、记 depth 与 via、同位置去重", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: scriptOf(tree) }),
  );
  t.after(() => wired.dispose());

  const direct = (await wired.execute({
    path: tree.root,
    symbol: "alpha",
  })) as RefsReceipt;
  assert.equal(direct.count, 1);

  const closure = (await wired.execute({
    path: tree.root,
    symbol: "alpha",
    transitive: true,
  })) as RefsReceipt;
  assert.equal(closure.transitive, true);
  assert.equal(closure.count, 2);
  assert.equal(closure.groups.length, 2);
  const byPath = new Map(closure.groups.map((group) => [group.path, group]));
  const firstLevel = byPath.get(tree.bFile);
  const secondLevel = byPath.get(tree.cFile);
  assert.ok(firstLevel && secondLevel);
  assert.equal(firstLevel.hits[0]?.depth, 1);
  const expanded = secondLevel.hits[0];
  assert.ok(expanded);
  assert.equal(expanded.depth, 2);
  assert.equal(expanded.via !== undefined, true);
  assert.equal(expanded.via === "beta" || expanded.via === "gamma", true);
  // 层数用尽仍有待展开文件: 传递闭包不完整, 明确置截断
  assert.equal(closure.truncated, true);
  assert.equal(closure.reason, "depth-limit");
});

test("命中上限: 置 truncated 与 hit-limit", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: scriptOf(tree) }),
    { maxHits: 1 },
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    symbol: "alpha",
    transitive: true,
  })) as RefsReceipt;
  assert.equal(receipt.count, 1);
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.reason, "hit-limit");
});

test("target 为 doc / anchor: 回未实现说明", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: scriptOf(tree) }),
  );
  t.after(() => wired.dispose());

  const doc = (await wired.execute({
    path: tree.root,
    target: "doc",
    symbol: "README.md",
  })) as ErrorReceipt;
  assert.equal(doc.ok, false);
  assert.equal(doc.reason, "unsupported-target");
  assert.equal(doc.error.includes("doc"), true);
  const anchor = (await wired.execute({
    path: tree.root,
    target: "anchor",
  })) as ErrorReceipt;
  assert.equal(anchor.reason, "unsupported-target");
});

test("错误路径: 缺 symbol / target 非法 / 路径不存在 / transitive 非布尔", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: scriptOf(tree) }),
  );
  t.after(() => wired.dispose());

  const noSymbol = (await wired.execute({})) as ErrorReceipt;
  assert.equal(noSymbol.ok, false);
  assert.equal(noSymbol.reason, "invalid-arguments");
  assert.equal(noSymbol.error.includes("symbol"), true);

  const badTarget = (await wired.execute({
    symbol: "alpha",
    target: "file",
  })) as ErrorReceipt;
  assert.equal(badTarget.reason, "invalid-arguments");

  const missing = (await wired.execute({
    path: `${tree.root}/nope`,
    symbol: "alpha",
  })) as ErrorReceipt;
  assert.equal(missing.reason, "path-missing");

  const badFlag = (await wired.execute({
    path: tree.root,
    symbol: "alpha",
    transitive: "yes",
  })) as ErrorReceipt;
  assert.equal(badFlag.reason, "invalid-arguments");
});
