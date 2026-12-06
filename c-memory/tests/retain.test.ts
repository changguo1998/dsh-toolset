/**
 * C 级保持位与渲染用例（`c-memory/src/retain.ts` + `c-memory/src/inject.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 2 节第 5、6 条与第 6 节第 3、4 条）：
 * - 登记后 `get` / `recall` 拿到快照，同一所有者覆盖写；
 * - 正文写空（空串与纯空白）即撤销，`release` 返回是否删掉；
 * - 快照按所有者字典序；无保持位时渲染空串，多行正文逐行缩进，单条超限截断加省略号；
 * - 注入上限归一：非法值回退 4000；注入消息为空串时返回 `undefined`。
 *
 * 边界：纯内存表与纯函数，不碰磁盘、不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_INJECT_MAX_CHARS,
  RETAIN_CONTEXT_NAME,
  RETAIN_CONTEXT_ORDER,
  RETAIN_SOURCE_KIND,
  normalizeInjectMaxChars,
  renderRetainSnapshot,
  retainMessage,
} from "../src/inject.ts";
import { RetainTable } from "../src/retain.ts";

test("段名与段序：c-memory:retain / 130（内置 120 与 200 之间）", () => {
  assert.equal(RETAIN_CONTEXT_NAME, "c-memory:retain");
  assert.equal(RETAIN_CONTEXT_ORDER, 130);
  assert.ok(RETAIN_CONTEXT_ORDER > 120 && RETAIN_CONTEXT_ORDER < 200);
});

test("登记与快照：覆盖写、按所有者字典序", async () => {
  const table = new RetainTable();
  const first = table.hold("beta", "乙正文");
  assert.ok(first !== undefined);
  assert.equal(first.owner, "beta");
  assert.ok(first.updatedAt > 0);
  table.hold("alpha", "甲正文");
  await new Promise((resolve) => setTimeout(resolve, 2));
  const updated = table.hold("beta", "乙正文第二版");
  assert.ok(updated !== undefined);
  assert.ok(updated.updatedAt >= first.updatedAt);
  assert.equal(table.size, 2);

  const snapshot = table.recall();
  assert.deepEqual(
    snapshot.map((item) => [item.owner, item.text]),
    [
      ["alpha", "甲正文"],
      ["beta", "乙正文第二版"],
    ],
  );
  assert.equal(table.get("beta")?.text, "乙正文第二版");
  assert.equal(table.get("missing"), undefined);
});

test("写空即撤销：空串与纯空白都删掉该保持位", () => {
  const table = new RetainTable();
  table.hold("owner-a", "正文");
  assert.equal(table.hold("owner-a", ""), undefined);
  assert.equal(table.get("owner-a"), undefined);
  table.hold("owner-b", "正文");
  assert.equal(table.hold("owner-b", "   \n "), undefined);
  assert.equal(table.size, 0);
});

test("release：返回是否真的删掉", () => {
  const table = new RetainTable();
  table.hold("owner-a", "正文");
  assert.equal(table.release("owner-a"), true);
  assert.equal(table.release("owner-a"), false);
  assert.equal(table.recall().length, 0);
});

test("失败语义：空所有者与非字符串正文抛明示例外", () => {
  const table = new RetainTable();
  assert.throws(() => table.hold("", "正文"), /归属（owner）不能为空/);
  assert.throws(() => table.hold("   ", "正文"), /归属（owner）不能为空/);
  assert.throws(
    () => table.hold("owner", 42 as unknown as string),
    /正文必须是字符串/,
  );
});

test("渲染：无保持位返回空串（该段不贡献）", () => {
  assert.equal(renderRetainSnapshot([], DEFAULT_INJECT_MAX_CHARS), "");
});

test("渲染：按所有者逐条、多行正文缩进", () => {
  const table = new RetainTable();
  table.hold("b-package", "第二行\n第三行");
  table.hold("a-package", "单行正文");
  const text = renderRetainSnapshot(table.recall(), DEFAULT_INJECT_MAX_CHARS);
  assert.equal(
    text,
    [
      "[c-memory] 跨压缩保持项（2 条；本会话内一直有效）：",
      "1. a-package",
      "   单行正文",
      "2. b-package",
      "   第二行",
      "   第三行",
    ].join("\n"),
  );
});

test("渲染：单条正文超上限截断并加省略号", () => {
  const table = new RetainTable();
  table.hold("owner", "x".repeat(50));
  const text = renderRetainSnapshot(table.recall(), 10);
  assert.ok(text.includes(`${"x".repeat(10)}…`), "应截断到 10 字再加省略号");
  assert.ok(!text.includes("x".repeat(11)));
});

test("注入上限归一：非法值回退 4000，正数取整", () => {
  assert.equal(DEFAULT_INJECT_MAX_CHARS, 4000);
  assert.equal(normalizeInjectMaxChars(undefined), 4000);
  assert.equal(normalizeInjectMaxChars(Number.NaN), 4000);
  assert.equal(normalizeInjectMaxChars(0), 4000);
  assert.equal(normalizeInjectMaxChars(-5), 4000);
  assert.equal(normalizeInjectMaxChars(12.9), 12);
});

test("注入消息：空串不产消息，非空产 user 消息带来源标记", () => {
  assert.equal(retainMessage(""), undefined);
  const message = retainMessage("正文");
  assert.ok(message !== undefined);
  assert.equal(message.role, "user");
  assert.equal(message.source.kind, RETAIN_SOURCE_KIND);
  assert.deepEqual(message.content, [{ type: "text", text: "正文" }]);
  assert.ok(message.id.length > 0);
  assert.notEqual(retainMessage("正文")?.id, message.id, "每次应取新 id");
});
