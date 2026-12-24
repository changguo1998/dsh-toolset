/**
 * `c_file_refs` 用例（`c-file/src/refs.ts` / `doc-refs.ts` 与工具接线）。
 *
 * 判据: 符号分支 —— 单文件与目录现算引用、按文件分组与位置去重、`transitive` 展开一层并
 *   记 `depth` / `via`、命中上限置 truncated、参数缺失与非法值回错误回执; 文档分支 ——
 *   `target=doc` / `anchor` 覆盖标准链接 / wiki 链接 / 行内代码三类引用、锚点匹配、相对与
 *   根路径、无扩展名补全、遍历与命中截断、`transitive` 拒绝与回执形状。
 *
 * 边界: 符号分支的解析面用假件, 真实文件只用来做存在性检查（引用点来自假 `extractTargets`）;
 *   文档分支按真实 Markdown 夹具现扫（真实文件系统与存在性消歧）。
 */

import assert from "node:assert/strict";
import { join } from "node:path";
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
  FakePath,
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

/** 建文档引用接线: 假 cTool / cParse / cPath（会话 s1 → 项目根 `root`）。 */
function setupDocs(
  root: string,
  config?: Parameters<typeof apply>[1],
): {
  execute(input: unknown): Promise<unknown>;
  dispose: () => void;
} {
  const cPath = new FakePath();
  cPath.cwds.set("s1", root);
  const face = new FakeToolFace();
  const ctx = new FakeCtx({
    cTool: face,
    cParse: new FakeParse(),
    cPath,
  });
  const dispose = apply(ctx, config);
  const registration = face.get("c_file_refs");
  assert.ok(registration, "c_file_refs 未登记");
  return {
    execute: (input: unknown) =>
      registration.execute(input, { sessionId: "s1" }),
    dispose,
  };
}

/** 文档引用夹具: 目标文档 target.md（夹具的 docs 子目录）与含三类引用的 a.md / b.md / README.md / notes.txt。 */
interface DocTree {
  readonly root: string;
  readonly docsDir: string;
  readonly targetFile: string;
  readonly aFile: string;
  readonly bFile: string;
  readonly readme: string;
}

/** 建文档引用夹具（行号见各文件内注释, 用例按行号断言）。 */
function makeDocTree(t: { after(fn: () => void): void }): DocTree {
  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  const docsDir = join(root, "docs");
  const targetFile = writeTmpFile(
    root,
    "docs/target.md",
    "# 目标\n\n## 第一节\n\n[自链](#第一节)\n",
  );
  const aFile = writeTmpFile(
    root,
    "docs/a.md",
    [
      "# A", // 1
      "[相对](target.md)", // 2
      "[相对带锚](target.md#第一节)", // 3
      "[根相对](docs/target.md#第一节)", // 4
      "[根相对斜杠](/docs/target.md)", // 5
      "[[target#第一节|别名]]", // 6
      "`docs/target.md`", // 7
      "`target.md#第一节`", // 8
      "`#第一节`", // 9 行内代码无路径, 不算路径引用
      "![图](target.md)", // 10 图片跳过
      "[站外](https://example.com/target.md)", // 11 站外跳过
      "[锚不匹配](target.md#其他)", // 12 doc 目标忽略锚点
      "`[x](target.md)` 示例", // 13 行内代码里的示例语法
      "```md", // 14 围栏开始
      "[围栏](target.md)", // 15 围栏内跳过
      "`target.md`", // 16 围栏内跳过
      "```", // 17 围栏结束
      "[省略扩展名](target)", // 18 无扩展名补 .md
    ].join("\n") + "\n",
  );
  const bFile = writeTmpFile(
    root,
    "docs/sub/b.md",
    [
      "[上跳](../target.md#第一节)", // 1
      "`../target.md`", // 2
      "[根相对上跳](../../docs/target.md)", // 3
    ].join("\n") + "\n",
  );
  const readme = writeTmpFile(
    root,
    "README.md",
    [
      "[项目根根相对](docs/target.md#第一节)", // 1
      "[[docs/target#第一节]]", // 2
      "`docs/target.md`", // 3
    ].join("\n") + "\n",
  );
  writeTmpFile(root, "notes.txt", "[非文档](docs/target.md)\n");
  return { root, docsDir, targetFile, aFile, bFile, readme };
}

/** 取回执中各文件的命中行号（路径 → 行号列表）。 */
function linesByPath(receipt: RefsReceipt): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const group of receipt.groups)
    out[group.path] = group.hits.map((hit) => hit.location.start.line);
  return out;
}

/** 取某文件某行的命中（没有回 undefined）。 */
function hitAt(
  receipt: RefsReceipt,
  file: string,
  line: number,
): RefsReceipt["groups"][number]["hits"][number] | undefined {
  const group = receipt.groups.find((item) => item.path === file);
  return group?.hits.find((hit) => hit.location.start.line === line);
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
  assert.equal("doc" in receipt, false);
  assert.equal("anchor" in receipt, false);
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

test("doc 目标: 三类引用、相对 / 根路径、角色与回执形状", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
  })) as RefsReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.target, "doc");
  assert.equal(receipt.doc, tree.targetFile);
  assert.equal(receipt.symbol, undefined);
  assert.equal(receipt.anchor, undefined);
  assert.equal(receipt.transitive, false);
  assert.equal(receipt.truncated, false);
  assert.equal(receipt.reason, undefined);
  assert.equal(receipt.filesScanned, 4);
  assert.equal(receipt.count, 15);
  assert.deepEqual(
    receipt.groups.map((group) => group.path),
    [tree.readme, tree.aFile, tree.bFile],
  );
  assert.deepEqual(
    receipt.groups.map((group) => group.count),
    [3, 9, 3],
  );
  assert.deepEqual(linesByPath(receipt), {
    [tree.readme]: [1, 2, 3],
    [tree.aFile]: [2, 3, 4, 5, 6, 7, 8, 12, 18],
    [tree.bFile]: [1, 2, 3],
  });
  // 标准链接与 wiki 链接角色 link; 行内代码路径角色 reference; 直接命中 depth 1 且无 via
  const linkHit = hitAt(receipt, tree.aFile, 2);
  assert.ok(linkHit);
  assert.equal(linkHit.role, "link");
  assert.equal(linkHit.depth, 1);
  assert.equal(linkHit.via, undefined);
  assert.deepEqual(linkHit.location, {
    path: tree.aFile,
    start: { line: 2, column: 1 },
    end: { line: 2, column: 16 },
  });
  assert.equal(linkHit.text, `${tree.aFile}:2`);
  assert.equal(hitAt(receipt, tree.aFile, 6)?.role, "link");
  assert.equal(hitAt(receipt, tree.aFile, 7)?.role, "reference");
  assert.equal(hitAt(receipt, tree.readme, 2)?.role, "link");
  assert.equal(hitAt(receipt, tree.bFile, 2)?.role, "reference");
});

test("doc 目标: 忽略锚点并跳过图片 / 外链 / 围栏 / 行内代码示例与非 Markdown", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
  })) as RefsReceipt;
  const aLines = linesByPath(receipt)[tree.aFile] ?? [];
  assert.equal(
    aLines.includes(12),
    true,
    "锚点不匹配仍算 doc 引用（忽略锚点）",
  );
  for (const skipped of [9, 10, 11, 13, 14, 15, 16, 17])
    assert.equal(aLines.includes(skipped), false, `第 ${skipped} 行不应命中`);
  assert.equal(
    receipt.groups.some((group) => group.path === join(tree.root, "notes.txt")),
    false,
    "非 Markdown 文件不参与扫描",
  );
  assert.equal(
    receipt.groups.some((group) => group.path === tree.targetFile),
    false,
    "目标文档内的纯 #锚点自引用不算 doc 引用",
  );
});

test("anchor 目标: 标准链接、wiki、行内代码与自引用命中原锚点", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "第一节",
  })) as RefsReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.target, "anchor");
  assert.equal(receipt.doc, tree.targetFile);
  assert.equal(receipt.anchor, "第一节");
  assert.equal(receipt.symbol, undefined);
  assert.equal(receipt.transitive, false);
  assert.equal(receipt.count, 8);
  assert.equal(receipt.filesScanned, 4);
  assert.equal(receipt.truncated, false);
  assert.deepEqual(
    receipt.groups.map((group) => group.path),
    [tree.readme, tree.aFile, tree.targetFile, tree.bFile],
  );
  assert.deepEqual(linesByPath(receipt), {
    [tree.readme]: [1, 2],
    [tree.aFile]: [3, 4, 6, 8],
    [tree.targetFile]: [5],
    [tree.bFile]: [1],
  });
  assert.equal(hitAt(receipt, tree.aFile, 6)?.role, "link");
  assert.equal(hitAt(receipt, tree.aFile, 8)?.role, "reference");
  assert.equal(hitAt(receipt, tree.targetFile, 5)?.role, "link");
});

test("anchor 目标: 前导 #、不匹配与无命中", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  const withHash = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "#第一节",
  })) as RefsReceipt;
  assert.equal(withHash.anchor, "第一节");
  assert.equal(withHash.count, 8);

  const other = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "其他",
  })) as RefsReceipt;
  assert.equal(other.anchor, "其他");
  assert.equal(other.count, 1);
  assert.deepEqual(linesByPath(other), { [tree.aFile]: [12] });

  const none = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "不存在",
  })) as RefsReceipt;
  assert.equal(none.ok, true);
  assert.equal(none.count, 0);
  assert.deepEqual(none.groups, []);
});

test("锚点解码与无扩展名补全: URL 编码锚点、link / wiki / 行内代码三类目标", async (t) => {
  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  const target = writeTmpFile(root, "target.md", "# 目标\n");
  const doc = writeTmpFile(
    root,
    "doc.md",
    [
      "[编码](target.md#%E7%AC%AC%E4%B8%80%E8%8A%82)", // 1
      "[无扩展](target#第一节)", // 2
      "[[target#%E7%AC%AC%E4%B8%80%E8%8A%82]]", // 3
      "`target#第一节`", // 4
    ].join("\n") + "\n",
  );
  const wired = setupDocs(root);
  t.after(() => wired.dispose());

  const encoded = (await wired.execute({
    target: "anchor",
    doc: "target.md",
    anchor: "第一节",
  })) as RefsReceipt;
  assert.equal(encoded.doc, target);
  assert.equal(encoded.anchor, "第一节");
  assert.equal(encoded.count, 4);
  assert.deepEqual(linesByPath(encoded), { [doc]: [1, 2, 3, 4] });

  const encodedInput = (await wired.execute({
    target: "anchor",
    doc: "target.md",
    anchor: "%E7%AC%AC%E4%B8%80%E8%8A%82",
  })) as RefsReceipt;
  assert.equal(encodedInput.anchor, "第一节");
  assert.equal(encodedInput.count, 4);

  const docTarget = (await wired.execute({
    target: "doc",
    doc: "target.md",
  })) as RefsReceipt;
  assert.equal(docTarget.count, 4);
});

test("搜索面与目标路径: path 限定扫描面, doc 支持相对 / 绝对 / 根相对", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  // path 限定扫描面, 根相对路径仍按项目根解析: a.md 里按项目根相对书写的引用命中
  const scoped = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
    path: tree.docsDir,
  })) as RefsReceipt;
  assert.equal(scoped.ok, true);
  assert.equal(scoped.doc, tree.targetFile);
  assert.equal(scoped.count, 12);
  assert.equal(scoped.filesScanned, 3);
  assert.deepEqual(
    scoped.groups.map((group) => group.path),
    [tree.aFile, tree.bFile],
  );

  const absolute = (await wired.execute({
    target: "doc",
    doc: tree.targetFile,
  })) as RefsReceipt;
  assert.equal(absolute.doc, tree.targetFile);
  assert.equal(absolute.count, 15);

  // `/` 开头先按项目根相对解析
  const rootRelative = (await wired.execute({
    target: "doc",
    doc: "/docs/target.md",
  })) as RefsReceipt;
  assert.equal(rootRelative.doc, tree.targetFile);
  assert.equal(rootRelative.count, 15);

  // path 为单个文件时只扫该文件（目标文档内纯 #锚点自引用命中）
  const single = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "第一节",
    path: tree.targetFile,
  })) as RefsReceipt;
  assert.equal(single.count, 1);
  assert.equal(single.filesScanned, 1);
  assert.deepEqual(
    single.groups.map((group) => group.path),
    [tree.targetFile],
  );
  assert.equal(hitAt(single, tree.targetFile, 5)?.role, "link");
});

test("命中截断: 单文件超 maxHits 置 hit-limit, 恰好达上限不误报", async (t) => {
  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  writeTmpFile(root, "target.md", "# 目标\n");
  writeTmpFile(root, "only.md", "[[target]]\n[[target]]\n");

  const over = setupDocs(root, { maxHits: 1 });
  t.after(() => over.dispose());
  const cut = (await over.execute({
    target: "doc",
    doc: "target.md",
  })) as RefsReceipt;
  assert.equal(cut.count, 1);
  assert.equal(cut.filesScanned, 1);
  assert.equal(cut.truncated, true);
  assert.equal(cut.reason, "hit-limit");

  const exact = setupDocs(root, { maxHits: 2 });
  t.after(() => exact.dispose());
  const full = (await exact.execute({
    target: "doc",
    doc: "target.md",
  })) as RefsReceipt;
  assert.equal(full.count, 2);
  assert.equal(full.truncated, false);
  assert.equal(full.reason, undefined);
});

test("遍历截断与忽略目录: maxFiles 置 file-limit, ignoreDirs 跳过目录", async (t) => {
  const tree = makeDocTree(t);
  const ignored = setupDocs(tree.root, { ignoreDirs: ["sub"] });
  t.after(() => ignored.dispose());
  const skip = (await ignored.execute({
    target: "doc",
    doc: "docs/target.md",
  })) as RefsReceipt;
  assert.equal(skip.count, 12);
  assert.equal(skip.filesScanned, 3);
  assert.equal(skip.truncated, false);
  assert.deepEqual(
    skip.groups.map((group) => group.path),
    [tree.readme, tree.aFile],
  );

  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  writeTmpFile(root, "target.md", "# 目标\n");
  writeTmpFile(root, "a.md", "[[target]]\n");
  writeTmpFile(root, "b.md", "[[target]]\n");
  writeTmpFile(root, "c.md", "[[target]]\n");
  const limited = setupDocs(root, { maxFiles: 2 });
  t.after(() => limited.dispose());
  const cut = (await limited.execute({
    target: "doc",
    doc: "target.md",
  })) as RefsReceipt;
  assert.equal(cut.truncated, true);
  assert.equal(cut.reason, "file-limit");
  assert.equal(cut.count, 2);
  assert.equal(cut.filesScanned, 2);
  assert.deepEqual(cut.groups.map((group) => group.path).sort(), [
    join(root, "a.md"),
    join(root, "b.md"),
  ]);
});

test("doc / anchor 错误路径: 缺参、类型、transitive 拒绝与路径缺失", async (t) => {
  const tree = makeDocTree(t);
  const wired = setupDocs(tree.root);
  t.after(() => wired.dispose());

  const noDoc = (await wired.execute({ target: "doc" })) as ErrorReceipt;
  assert.equal(noDoc.ok, false);
  assert.equal(noDoc.reason, "invalid-arguments");
  assert.equal(noDoc.error.includes("doc"), true);

  const noAnchor = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
  })) as ErrorReceipt;
  assert.equal(noAnchor.reason, "invalid-arguments");
  assert.equal(noAnchor.error.includes("anchor"), true);

  const noAnchorDoc = (await wired.execute({
    target: "anchor",
    anchor: "第一节",
  })) as ErrorReceipt;
  assert.equal(noAnchorDoc.reason, "invalid-arguments");
  assert.equal(noAnchorDoc.error.includes("doc"), true);

  const emptyAnchor = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: "#",
  })) as ErrorReceipt;
  assert.equal(emptyAnchor.reason, "invalid-arguments");

  const badDoc = (await wired.execute({
    target: "doc",
    doc: 3,
  })) as ErrorReceipt;
  assert.equal(badDoc.reason, "invalid-arguments");

  const badAnchor = (await wired.execute({
    target: "anchor",
    doc: "docs/target.md",
    anchor: 3,
  })) as ErrorReceipt;
  assert.equal(badAnchor.reason, "invalid-arguments");

  const badFlag = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
    transitive: "yes",
  })) as ErrorReceipt;
  assert.equal(badFlag.reason, "invalid-arguments");

  for (const target of ["doc", "anchor"] as const) {
    const rejected = (await wired.execute({
      target,
      doc: "docs/target.md",
      ...(target === "anchor" ? { anchor: "第一节" } : {}),
      transitive: true,
    })) as ErrorReceipt;
    assert.equal(rejected.ok, false);
    assert.equal(rejected.reason, "invalid-arguments");
    assert.equal(rejected.error.includes("transitive"), true);
  }

  const allowed = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
    transitive: false,
  })) as RefsReceipt;
  assert.equal(allowed.ok, true);
  assert.equal(allowed.count, 15);

  const missing = (await wired.execute({
    target: "doc",
    doc: "docs/target.md",
    path: join(tree.root, "nope"),
  })) as ErrorReceipt;
  assert.equal(missing.reason, "path-missing");

  // symbol 分支仍要求 symbol, 不因新增 doc 参数放宽
  const symbolWithDoc = (await wired.execute({
    target: "symbol",
    doc: "docs/target.md",
  })) as ErrorReceipt;
  assert.equal(symbolWithDoc.reason, "invalid-arguments");
  assert.equal(symbolWithDoc.error.includes("symbol"), true);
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
