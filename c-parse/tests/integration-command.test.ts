/**
 * c-parse/tests/integration-command.test.ts — 与 c-command 的联调口径用例。
 *
 * 职责：按 c-command 的消费约定（c-command/PLAN.md 第 4 节）从 `structure` 取命令行词段，
 * 走一遍多级子命令路由，验证「词段数组 + 命令位」这份回执足以支撑路由与补全。
 *
 * 边界：不 import c-command（同层消费方只按结构化类型消费本包回执），路由用最小实现模拟。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { CParse, CommandWord } from "../src/index.ts";

/** 最小子命令树：键是子命令名，`run` 为叶子回调。 */
interface CommandNode {
  children?: Record<string, CommandNode>;
  run?: (words: readonly string[]) => string;
}

/** 挂一个服务实例并取回。 */
function makeService(): CParse {
  const mounted: Record<string, unknown> = {};
  apply({
    provide(name: string, service: unknown): void {
      mounted[name] = service;
    },
  });
  const service = mounted["cParse"] as CParse | undefined;
  assert.ok(service !== undefined, "服务面未挂上");
  return service;
}

/** 模拟 c-command 的路由：按词段逐级精确匹配子命令，到最深处回调。 */
function route(
  tree: CommandNode,
  words: readonly string[],
): { path: string[]; output?: string } {
  let node: CommandNode | undefined = tree;
  const path: string[] = [];
  let consumed = 0;
  while (node !== undefined && node.children !== undefined) {
    const next = words[consumed];
    const children: Record<string, CommandNode> = node.children;
    const child: CommandNode | undefined =
      next === undefined ? undefined : children[next];
    if (child === undefined) break;
    path.push(next ?? "");
    consumed += 1;
    node = child;
  }
  const output = node?.run?.(words.slice(consumed));
  return output === undefined ? { path } : { path, output };
}

test("structure 的 commandline 回执满足 c-command 的字段约定", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "foo bar baz",
    kind: "commandline",
  });
  assert.equal(result.kind, "commandline");
  if (result.kind !== "commandline") return;
  assert.equal(Array.isArray(result.nodes), true);
  assert.equal(Array.isArray(result.commands), true);
  for (const word of result.nodes as readonly CommandWord[]) {
    assert.equal(typeof word.value, "string");
    assert.equal(typeof word.quoted, "boolean");
  }
  assert.equal(result.commands.length, 1);
  const position = result.commands[0];
  assert.equal(typeof position?.word, "number");
  assert.equal(typeof position?.depth, "number");
  assert.equal(typeof position?.source, "string");
});

test("多级子命令：词段交给路由后命中最深一级", async () => {
  const service = makeService();
  const tree: CommandNode = {
    children: {
      foo: {
        children: {
          bar: {
            children: {
              baz: { run: (rest) => `baz:${rest.join(",")}` },
            },
          },
        },
      },
    },
  };
  const result = await service.structure({
    text: "foo bar baz --flag value",
    kind: "commandline",
  });
  if (result.kind !== "commandline") throw new Error("种类不符");
  const words = result.nodes.map((word) => word.value);
  const routed = route(tree, words);
  assert.deepEqual(routed.path, ["foo", "bar", "baz"]);
  assert.equal(routed.output, "baz:--flag,value");
});

test("管道输入按首个命令位路由", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "foo bar | tail -n 2",
    kind: "commandline",
  });
  if (result.kind !== "commandline") throw new Error("种类不符");
  const first = result.commands[0];
  assert.ok(first !== undefined);
  assert.equal(result.nodes[first.word]?.value, "foo");
  assert.equal(
    result.commands.some((position) => position.depth > 0),
    true,
  );
});

test("引号拼接不破坏词段：echo 'a;b' 只有一个命令位", async () => {
  const service = makeService();
  const result = await service.structure({
    text: "echo 'a;b'",
    kind: "commandline",
  });
  if (result.kind !== "commandline") throw new Error("种类不符");
  assert.deepEqual(
    result.nodes.map((word) => word.value),
    ["echo", "a;b"],
  );
  assert.equal(result.commands.length, 1);
});
