/**
 * `c_file_search` 用例（`c-file/src/search.ts` 与工具接线）。
 *
 * 判据: 文本模式（字面量 / 正则）逐行命中并给位置; 结构模式按 c-parse 节点比对; 命中与
 *   文件数上限都置 truncated 与原因; 忽略目录生效; 缺省根走 cPath.projectCwd, 路径面缺失
 *   时回退 process.cwd() 并告警。
 *
 * 边界: 解析面用假件; 文本模式读真实临时文件（仓库根 tmp/ 下, 用例结束清理）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type {
  ErrorReceipt,
  SearchReceipt,
  ToolExecutionContextLike,
} from "../src/types.ts";
import {
  captureStderr,
  FakeCtx,
  FakeParse,
  FakePath,
  FakeToolFace,
  makeTmpDir,
  removeTmp,
  writeTmpFile,
} from "./face.ts";

/** 建 ctx + 假件并登记工具。 */
function setup(
  ctx: FakeCtx,
  config?: Record<string, unknown>,
): {
  face: FakeToolFace;
  execute(
    input: unknown,
    context?: ToolExecutionContextLike | undefined,
  ): Promise<unknown>;
  dispose: () => void;
} {
  const face = ctx.get("cTool");
  assert.ok(face instanceof FakeToolFace);
  const dispose = apply(ctx, config);
  const registration = face.get("c_file_search");
  assert.ok(registration, "c_file_search 未登记");
  return {
    face,
    execute: (input: unknown, context?: ToolExecutionContextLike | undefined) =>
      registration.execute(input, context),
    dispose,
  };
}

/** 造一个带 a.ts / b.ts 与 node_modules/skip.ts 的临时目录。 */
function makeTree(t: { after(fn: () => void): void }): {
  root: string;
  aFile: string;
  bFile: string;
} {
  const root = makeTmpDir();
  t.after(() => removeTmp(root));
  const aFile = writeTmpFile(
    root,
    "a.ts",
    "const alpha = 1;\n// alpha again\n",
  );
  const bFile = writeTmpFile(root, "b.ts", "const beta = 2;\n");
  writeTmpFile(root, "node_modules/skip.ts", "alpha in dependency\n");
  return { root, aFile, bFile };
}

test("文本模式: 字面量逐行命中, 忽略目录不参与", async (t) => {
  const tree = makeTree(t);
  const face = new FakeToolFace();
  const wired = setup(new FakeCtx({ cTool: face, cParse: new FakeParse() }));
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    pattern: "alpha",
  })) as SearchReceipt;
  assert.equal(receipt.ok, true);
  assert.equal(receipt.mode, "text");
  assert.equal(receipt.count, 2);
  assert.equal(receipt.truncated, false);
  assert.equal(receipt.filesScanned, 2);
  const first = receipt.hits[0];
  const second = receipt.hits[1];
  assert.ok(first && second);
  assert.equal(first.path, tree.aFile);
  assert.deepEqual(first.location.start, { line: 1, column: 7 });
  assert.equal(first.text, `${tree.aFile}:1`);
  assert.equal(first.preview, "const alpha = 1;");
  assert.equal(second.location.start.line, 2);
  assert.equal(
    receipt.hits.some((hit) => hit.path.includes("node_modules")),
    false,
  );
});

test("文本模式: 正则写法（/.../ 与 re: 前缀）", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const slashed = (await wired.execute({
    path: tree.root,
    pattern: "/alph[a]/",
  })) as SearchReceipt;
  assert.equal(slashed.count, 2);
  const prefixed = (await wired.execute({
    path: tree.root,
    pattern: "re:beta",
  })) as SearchReceipt;
  assert.equal(prefixed.count, 1);
  assert.equal(prefixed.hits[0]?.path, tree.bFile);
});

test("文本模式: 单文件为根", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.bFile,
    pattern: "beta",
  })) as SearchReceipt;
  assert.equal(receipt.root, tree.bFile);
  assert.equal(receipt.filesScanned, 1);
  assert.equal(receipt.count, 1);
});

test("结构模式: symbols: 前缀按 c-parse 节点名比对", async (t) => {
  const tree = makeTree(t);
  const parse = new FakeParse({
    structure: (input) => ({
      language: "ts",
      kind: input.kind,
      nodes:
        input.path === tree.aFile
          ? [
              {
                kind: "function",
                name: "alpha",
                range: { startLine: 1, startCol: 7, endLine: 1, endCol: 12 },
                children: [
                  {
                    kind: "variable",
                    name: "alphaHelper",
                    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 5 },
                    children: [],
                  },
                ],
              },
            ]
          : [],
    }),
  });
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: parse }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    pattern: "symbols:alpha",
  })) as SearchReceipt;
  assert.equal(receipt.mode, "symbols");
  assert.equal(receipt.pattern, "alpha");
  assert.equal(receipt.count, 2);
  const hit = receipt.hits[0];
  assert.ok(hit);
  assert.equal(hit.kind, "function");
  assert.equal(hit.name, "alpha");
  assert.equal(hit.preview, "function alpha");
  assert.equal(hit.text, `${tree.aFile}:1`);
  assert.equal(
    parse.structureCalls.every((call) => call.kind === "symbols"),
    true,
  );
});

test("结构模式: kind 显式指定优先于前缀", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.bFile,
    pattern: "sections:beta",
    kind: "sections",
  })) as SearchReceipt;
  assert.equal(receipt.mode, "sections");
  assert.equal(receipt.pattern, "beta");
});

test("命中上限截断: limit 覆盖配置并置 truncated", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    pattern: "alpha",
    limit: 1,
  })) as SearchReceipt;
  assert.equal(receipt.count, 1);
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.reason, "hit-limit");
});

test("文件数上限截断: maxFiles 生效并置 truncated", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
    { maxFiles: 1 },
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    pattern: "const",
  })) as SearchReceipt;
  assert.equal(receipt.filesScanned, 1);
  assert.equal(receipt.truncated, true);
  assert.equal(receipt.reason, "file-limit");
});

test("语言过滤: 只搜指定方言的文件", async (t) => {
  const tree = makeTree(t);
  writeTmpFile(tree.root, "notes.md", "alpha in doc\n");
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const receipt = (await wired.execute({
    path: tree.root,
    pattern: "alpha",
    language: "markdown",
  })) as SearchReceipt;
  assert.equal(receipt.language, "markdown");
  assert.equal(receipt.count, 1);
  assert.equal(receipt.hits[0]?.path.endsWith("notes.md"), true);
  assert.equal(receipt.skipped >= 1, true);
});

test("缺省根: 走 cPath.projectCwd(sessionId)", async (t) => {
  const tree = makeTree(t);
  const path = new FakePath();
  path.cwds.set("s1", tree.root);
  const capture = captureStderr();
  const wired = setup(
    new FakeCtx({
      cTool: new FakeToolFace(),
      cParse: new FakeParse(),
      cPath: path,
    }),
  );
  t.after(() => {
    capture.restore();
    wired.dispose();
  });

  const receipt = (await wired.execute(
    { pattern: "alpha" },
    { sessionId: "s1" },
  )) as SearchReceipt;
  assert.equal(receipt.root, tree.root);
  assert.equal(receipt.count, 2);
  assert.equal(capture.lines.length, 0);
});

test("缺省根回退: 缺 cPath 时用 process.cwd() 并告警一次", async (t) => {
  const tree = makeTree(t);
  const previous = process.cwd();
  process.chdir(tree.root);
  const capture = captureStderr();
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => {
    process.chdir(previous);
    capture.restore();
    wired.dispose();
  });

  const first = (await wired.execute(
    { pattern: "alpha" },
    { sessionId: "s1" },
  )) as SearchReceipt;
  const second = (await wired.execute({ pattern: "alpha" })) as SearchReceipt;
  assert.equal(first.root, tree.root);
  assert.equal(second.root, tree.root);
  const warnings = capture.lines.filter((line) => line.includes("cPath"));
  assert.equal(warnings.length, 1);
});

test("缺省根回退: projectCwd 抛错与缺会话 id 各告警一次", async (t) => {
  makeTree(t);
  const path = new FakePath();
  path.fail = true;
  const capture = captureStderr();
  const wired = setup(
    new FakeCtx({
      cTool: new FakeToolFace(),
      cParse: new FakeParse(),
      cPath: path,
    }),
  );
  t.after(() => {
    capture.restore();
    wired.dispose();
  });

  await wired.execute({ pattern: "alpha" }, { sessionId: "s2" });
  await wired.execute({ pattern: "alpha" }, { sessionId: "s3" });
  await wired.execute({ pattern: "alpha" }, {});
  await wired.execute({ pattern: "alpha" }, {});
  assert.equal(
    capture.lines.filter((line) => line.includes("projectCwd")).length,
    1,
  );
  assert.equal(
    capture.lines.filter((line) => line.includes("会话 id")).length,
    1,
  );
  // 回退后的根是 process.cwd(), 与临时目录不同, 因此查不到临时目录里的内容
  const receipt = (await wired.execute({ pattern: "alpha" })) as SearchReceipt;
  assert.equal(receipt.root, process.cwd());
});

test("错误路径: 空模式 / 非法 kind / 根不存在 / 非法 limit", async (t) => {
  const tree = makeTree(t);
  const wired = setup(
    new FakeCtx({ cTool: new FakeToolFace(), cParse: new FakeParse() }),
  );
  t.after(() => wired.dispose());

  const empty = (await wired.execute({ pattern: "  " })) as ErrorReceipt;
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, "invalid-arguments");

  const badKind = (await wired.execute({
    path: tree.root,
    pattern: "x",
    kind: "commandline",
  })) as ErrorReceipt;
  assert.equal(badKind.reason, "invalid-arguments");

  const missing = (await wired.execute({
    path: `${tree.root}/nope`,
    pattern: "x",
  })) as ErrorReceipt;
  assert.equal(missing.reason, "path-missing");

  const badLimit = (await wired.execute({
    path: tree.root,
    pattern: "x",
    limit: 0,
  })) as ErrorReceipt;
  assert.equal(badLimit.reason, "invalid-arguments");
});
