/**
 * c-flow 五个 slash 命令用例: 文本与 `--json` 两种回执、错误回执与只读一致性。
 *
 * 覆盖: `flow rollback <nodeId>` / `switch <mode>` / `task` / `goal` / `loop` 的登记与参数
 *   （`--json` 为 `flag: true`）、缺面告警与 `ready` 重试、`goal` / `loop` 与 `status` 字段
 *   逐字一致且调用前后存续键无变化、无会话与未知节点回错误回执。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FLOW_COMMAND_NAMES,
  GOAL_COMMAND,
  LOOP_COMMAND,
  ROLLBACK_PARAM,
  SWITCH_COMMAND,
  TASK_COMMAND,
  buildCommandSpecs,
  goalText,
  loopText,
  loopViewText,
} from "../src/commands.ts";
import type { FlowStatus } from "../src/types.ts";
import { FakeCommand, makeApp, newRoot } from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 起一棵「根 + 两个子节点」的树并记下会话。 */
async function seed(app: App): Promise<void> {
  await newRoot(app, "把流程包实现完");
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "实现存续层", acceptKind: "mechanical", acceptCommand: "true" },
      { goal: "实现工具面", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
}

/** 取一次 status（同时记下会话 id）。 */
async function statusOf(app: App): Promise<FlowStatus> {
  return await app.service.status({ sessionId: app.sessionId });
}

test("五个命令都登记, 每个都带 --json 标志", async () => {
  const app = makeApp();
  await seed(app);
  assert.deepEqual(
    app.command?.specs.map((spec) => spec.name),
    [...FLOW_COMMAND_NAMES],
  );
  for (const spec of app.command?.specs ?? []) {
    if (spec.name === "flow") {
      const rollback = spec.subcommands?.[0];
      assert.equal(rollback?.name, "rollback");
      assert.deepEqual(
        rollback?.params?.map((param) => param.name),
        [ROLLBACK_PARAM, "json"],
      );
      const jsonParam = rollback?.params?.find(
        (param) => param.name === "json",
      );
      assert.equal(jsonParam?.flag, true);
      assert.equal(jsonParam?.type, "boolean");
      const nodeParam = rollback?.params?.find(
        (param) => param.name === ROLLBACK_PARAM,
      );
      // 参数改可选: 缺省退到先序上一个节点
      assert.equal(nodeParam?.required, undefined);
      continue;
    }
    if (spec.name === SWITCH_COMMAND) {
      assert.deepEqual(
        spec.params?.map((param) => param.name),
        ["mode", "json"],
      );
      assert.equal(spec.params?.[0]?.required, true);
      assert.equal(spec.params?.[1]?.flag, true);
      continue;
    }
    assert.equal(spec.params?.length, 1, `${spec.name} 应只有一个 --json`);
    assert.equal(spec.params?.[0]?.flag, true);
  }
});

test("task 文本: 标题 + 缩进树 + 状态行 + 会话定位", async () => {
  const app = makeApp();
  await seed(app);
  const receipt = (await app.command?.call(TASK_COMMAND)) as {
    kind: string;
    text: string;
  };
  assert.equal(receipt.kind, "success");
  const lines = receipt.text.split("\n");
  assert.match(
    lines[0] ?? "",
    /^任务树（根 root，模式 free，当前节点 root\/a1）$/u,
  );
  assert.equal(lines[1], "  ○ root 把流程包实现完");
  assert.equal(lines[2], "  ▶ ○ root/a1 实现存续层");
  assert.equal(lines[3], "    ○ root/a2 实现工具面");
  // 建根后推进处于暂停态, 状态行如实反映
  assert.match(receipt.text, /循环：paused，重试 0，暂停 是/u);
  assert.match(receipt.text, /进度：完成 0\/3/u);
  assert.match(receipt.text, /会话：s-root/u);
});

test("task --json 与 status 同源", async () => {
  const app = makeApp();
  await seed(app);
  const status = await statusOf(app);
  const receipt = (await app.command?.call(TASK_COMMAND, { json: true })) as {
    kind: string;
    text: string;
  };
  assert.equal(receipt.kind, "success");
  assert.deepEqual(JSON.parse(receipt.text), status);
});

test("goal 文本与 status.currentGoal 逐字一致, --json 给三个字段", async () => {
  const app = makeApp();
  await seed(app);
  const status = await statusOf(app);
  const receipt = (await app.command?.call(GOAL_COMMAND)) as {
    kind: string;
    text: string;
  };
  assert.equal(receipt.text, status.currentGoal);
  assert.equal(receipt.text, goalText(status));
  const json = (await app.command?.call(GOAL_COMMAND, { json: true })) as {
    text: string;
  };
  assert.deepEqual(JSON.parse(json.text), {
    rootId: "root",
    currentNodeId: "root/a1",
    goal: "实现存续层",
  });
});

test("loop 文本与 status.loop 一致, --json 即 loop 对象", async () => {
  const app = makeApp();
  await seed(app);
  const status = await statusOf(app);
  const receipt = (await app.command?.call(LOOP_COMMAND)) as {
    kind: string;
    text: string;
  };
  assert.ok(receipt.text.startsWith(loopText(status.loop)));
  assert.equal(receipt.text, loopViewText(status));
  assert.match(receipt.text, /循环：paused，重试 0，暂停 是/u);
  const json = (await app.command?.call(LOOP_COMMAND, { json: true })) as {
    text: string;
  };
  assert.deepEqual(JSON.parse(json.text), status.loop);
});

test("task / goal / loop 只读: 调用前后存续键无变化", async () => {
  const app = makeApp();
  await seed(app);
  const before = [
    app.memory?.snapshot("flow-meta", app.sessionId),
    app.memory?.snapshot("flow-node", app.sessionId),
    app.memory?.snapshot("flow-stage", app.sessionId),
    app.memory?.snapshot("flow-log", app.sessionId),
  ];
  const callsBefore = app.memory?.calls.length ?? 0;
  await app.command?.call(TASK_COMMAND);
  await app.command?.call(GOAL_COMMAND);
  await app.command?.call(LOOP_COMMAND);
  await app.command?.call(TASK_COMMAND, { json: true });
  assert.equal(app.memory?.calls.length, callsBefore);
  assert.deepEqual(
    [
      app.memory?.snapshot("flow-meta", app.sessionId),
      app.memory?.snapshot("flow-node", app.sessionId),
      app.memory?.snapshot("flow-stage", app.sessionId),
      app.memory?.snapshot("flow-log", app.sessionId),
    ],
    before,
  );
});

test("flow rollback 文本与 --json 两种回执", async () => {
  const app = makeApp();
  await seed(app);
  await statusOf(app);
  const text = (await app.command?.call(
    "flow",
    { [ROLLBACK_PARAM]: "root/a1" },
    ["rollback"],
  )) as { kind: string; text: string };
  assert.equal(text.kind, "success");
  assert.match(text.text, /已回滚到节点 root\/a1/u);
  assert.match(text.text, /任务树（根 root/u);
  const json = (await app.command?.call(
    "flow",
    { [ROLLBACK_PARAM]: "root", json: true },
    ["rollback"],
  )) as { kind: string; text: string };
  const parsed = JSON.parse(json.text) as FlowStatus;
  assert.equal(parsed.currentNodeId, "root");
  assert.equal(parsed.logs.at(-1)?.action, "rollback");
});

test("flow rollback 缺省退到先序上一个节点，首节点时回明确错误", async () => {
  const app = makeApp();
  await seed(app);
  await statusOf(app);
  // 当前任务 root/a1 的先序上一个节点是 root
  const first = (await app.command?.call("flow", {}, ["rollback"])) as {
    kind: string;
    text: string;
  };
  assert.equal(first.kind, "success");
  assert.match(first.text, /已回滚到节点 root/u);
  // 已退到先序首节点：再执行应回错误而不是退成自己
  const second = (await app.command?.call("flow", {}, ["rollback"])) as {
    kind: string;
    text: string;
  };
  assert.equal(second.kind, "error");
  assert.match(second.text, /先序首节点/u);
});

test("switch 文本写明只影响下次分解, --json 给 mode", async () => {
  const app = makeApp();
  await seed(app);
  await statusOf(app);
  const receipt = (await app.command?.call(SWITCH_COMMAND, {
    mode: "free",
  })) as {
    kind: string;
    text: string;
  };
  assert.equal(receipt.kind, "success");
  assert.match(receipt.text, /下次分解使用模式 free（当前树不变）/u);
  const json = (await app.command?.call(SWITCH_COMMAND, {
    mode: "free",
    json: true,
  })) as { text: string };
  assert.deepEqual(JSON.parse(json.text), {
    mode: "free",
    applied: "next-decompose",
  });
});

test("无会话 id 时五个命令都回错误回执, 不静默取默认树", async () => {
  const app = makeApp();
  await newRoot(app, "总目标", "s-other");
  // 以上一次会话已被记下: 换一个没有树的新装配来验证「取不到会话 id」
  const fresh = makeApp();
  for (const [name, params, path] of [
    [TASK_COMMAND, {}, []],
    [GOAL_COMMAND, {}, []],
    [LOOP_COMMAND, {}, []],
    ["flow", { [ROLLBACK_PARAM]: "root" }, ["rollback"]],
    [SWITCH_COMMAND, { mode: "free" }, []],
  ] as const) {
    const receipt = (await fresh.command?.call(name, params, path)) as {
      kind: string;
      text: string;
    };
    assert.equal(receipt.kind, "error", `${name} 应回错误回执`);
    assert.match(receipt.text, /未定位到会话 id/u);
  }
});

test("未知节点与未知模式的命令回错误回执", async () => {
  const app = makeApp();
  await seed(app);
  const badNode = (await app.command?.call(
    "flow",
    { [ROLLBACK_PARAM]: "nope" },
    ["rollback"],
  )) as { kind: string; text: string };
  assert.equal(badNode.kind, "error");
  assert.match(badNode.text, /不在会话/u);
  const badMode = (await app.command?.call(SWITCH_COMMAND, {
    mode: "pipeline8",
  })) as { kind: string; text: string };
  assert.equal(badMode.kind, "error");
  assert.match(badMode.text, /未登记/u);
});

test("缺 cCommand: 告警一次, ready 后重登记五个命令", () => {
  const command = new FakeCommand();
  const app = makeApp({ command: false });
  assert.ok(app.host.warnings.some((line) => line.includes("cCommand 未就绪")));
  app.host.install("cCommand", command);
  app.host.ready();
  assert.deepEqual(
    command.specs.map((spec) => spec.name),
    [...FLOW_COMMAND_NAMES],
  );
});

/** 命令优先用 c-command 透传的会话 id, 没有时退回最近一次认到的会话。 */
test("命令优先用透传的会话 id", async () => {
  const app = makeApp();
  await newRoot(app, "总目标", "s-typed");
  await newRoot(app);
  const typed = (await app.command?.call(TASK_COMMAND, {}, [], "s-typed")) as {
    kind: string;
    text: string;
  };
  assert.equal(typed.kind, "success");
  assert.match(typed.text, /会话：s-typed/u);
  const fallback = (await app.command?.call(TASK_COMMAND)) as {
    kind: string;
    text: string;
  };
  assert.equal(fallback.kind, "success");
  assert.match(fallback.text, new RegExp(`会话：${app.sessionId}`, "u"));
});

test("命令声明不套信封: 回执只有 kind 与 text", () => {
  const specs = buildCommandSpecs({
    currentSessionId: () => "s-root",
    status: async () => {
      throw new Error("不应该被调用");
    },
    rollback: async () => {
      throw new Error("不应该被调用");
    },
    setNodeStatus: async () => {
      throw new Error("不应该被调用");
    },
    switchMode: async (mode) => ({ mode }),
    modeNames: () => ["free"],
  });
  assert.equal(specs.length, 5);
  for (const spec of specs) {
    const keys = Object.keys(spec).sort();
    assert.ok(keys.includes("name"));
    assert.ok(keys.includes("description"));
    assert.ok(!keys.includes("kind"), "声明不带回执字段");
    assert.ok(!keys.includes("ok"), "声明不套信封");
  }
  const task = specs.find((spec) => spec.name === TASK_COMMAND);
  assert.ok(task?.execute !== undefined);
  assert.deepEqual(Object.keys(task ?? {}).sort(), [
    "description",
    "execute",
    "name",
    "params",
  ]);
});
