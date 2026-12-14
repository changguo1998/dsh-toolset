// TUI/tests/completion-subcommand.test.ts — 子命令级补全（批 3）
//
// 覆盖（`docs/archived/2026-12-14-audit-gap-fixes.md` 批 3）：
//  - `cCommand.completions()` 的 `subcommands` / `params` 被保留进 `registryCommands`；
//  - 输入第二个词起按层级下钻补全子命令，`--` 前缀只出参数；
//  - Tab 接受只替换末段 token，前面的命令名与子命令原样保留。

import { test } from "node:test";
import assert from "node:assert/strict";

import { completeCommandInput } from "../src/app/commands.ts";
import { createTestApp } from "./helpers/appHarness.ts";

/** 假 cCommand：`flow` 带两级子命令与参数。 */
function fakeCCommand(): { read: () => unknown } {
  return {
    read: () => ({
      register: () => () => {},
      completions: () => [
        {
          name: "flow",
          description: "流程控制",
          params: [
            { name: "json", type: "boolean", flag: true, hint: "机器可读" },
          ],
          subcommands: [
            {
              name: "rollback",
              description: "回滚到指定节点",
              params: [{ name: "node", type: "string", hint: "节点 id" }],
              subcommands: [],
            },
            {
              name: "status",
              description: "查看状态",
              params: [],
              subcommands: [],
            },
          ],
        },
      ],
    }),
  };
}

const CANDIDATES = [
  {
    name: "flow",
    desc: "流程控制",
    params: [{ name: "--json", desc: "机器可读" }],
    subcommands: [
      {
        name: "rollback",
        desc: "回滚到指定节点",
        params: [{ name: "node", desc: "节点 id" }],
      },
      { name: "status", desc: "查看状态" },
    ],
  },
];

test("一级输入不受影响：仍是命令名前缀匹配", () => {
  const result = completeCommandInput("/fl", CANDIDATES, "steer");
  assert.deepEqual(
    result?.items.map((item) => item.name),
    ["flow"],
  );
});

test("二级输入：给出该级子命令（含前缀过滤）", () => {
  const all = completeCommandInput("/flow ", CANDIDATES, "steer");
  assert.deepEqual(
    all?.items.map((item) => item.name),
    ["status", "rollback"],
    "子命令按名称长度排序",
  );
  const part = completeCommandInput("/flow ro", CANDIDATES, "steer");
  assert.deepEqual(
    part?.items.map((item) => item.name),
    ["rollback"],
  );
});

test("`--` 前缀只出参数，参数走三级同样生效", () => {
  const flags = completeCommandInput("/flow --", CANDIDATES, "steer");
  assert.deepEqual(
    flags?.items.map((item) => item.name),
    ["--json"],
  );
  const third = completeCommandInput("/flow rollback n", CANDIDATES, "steer");
  assert.deepEqual(
    third?.items.map((item) => item.name),
    ["node"],
  );
});

test("下钻不到（名字不认识 / 中间段打错）不给候选", () => {
  assert.equal(
    completeCommandInput("/flow nosuch ", CANDIDATES, "steer"),
    null,
  );
  assert.equal(completeCommandInput("/nosuch a", CANDIDATES, "steer"), null);
});

test("slash 模式（输入区不带前导 /）同样下钻", () => {
  const result = completeCommandInput("flow ro", CANDIDATES, "slash");
  assert.deepEqual(
    result?.items.map((item) => item.name),
    ["rollback"],
  );
});

test("装配：subcommands / params 保留进 registryCommands", () => {
  const { app } = createTestApp({ cCommand: fakeCCommand().read });
  const flow = app.state.registryCommands.find((item) => item.name === "flow");
  assert.ok(flow !== undefined, "flow 应在命令目录里");
  assert.deepEqual(
    flow?.subcommands?.map((item) => item.name),
    ["rollback", "status"],
  );
  assert.deepEqual(
    flow?.params?.map((item) => item.name),
    ["--json"],
  );
  app.dispose({ exit: false });
});

test("Tab 接受二级候选：只替换末段 token", () => {
  const { app, press } = createTestApp({ cCommand: fakeCCommand().read });
  // slash 模式下输入区不含前导 `/`
  for (const ch of "/flow ro") press(ch);
  const completion = app.state.completion;
  assert.equal(completion?.kind, "command");
  if (completion?.kind !== "command") return;
  assert.equal(completion.items[0]?.name, "rollback");
  press("tab");
  assert.equal(app.state.inputText, "flow rollback ");
  assert.equal(app.state.inputCursor, app.state.inputText.length);
  app.dispose({ exit: false });
});
