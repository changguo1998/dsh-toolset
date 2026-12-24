import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import type { CGuide, GuideConfig, GuideRuleInput } from "../src/index.ts";
import {
  captureStderr,
  FakeAgent,
  FakeAgents,
  FakeCascade,
  FakeCommand,
  FakeCtx,
  FakeMemory,
} from "./helpers.ts";

/** 一套假世界: 四个面加挂好本包的 ctx。 */
interface World {
  readonly cascade: FakeCascade;
  readonly memory: FakeMemory;
  readonly command: FakeCommand;
  readonly agents: FakeAgents;
  readonly ctx: FakeCtx;
  readonly guide: CGuide;
  readonly dispose: () => void;
}

/** 起一个装好本包的假世界。 */
function setup(
  config?: GuideConfig,
  options: { readonly noCascade?: boolean; readonly noDelivery?: boolean } = {},
): World {
  const cascade = new FakeCascade();
  const memory = new FakeMemory();
  const command = new FakeCommand();
  const agents = new FakeAgents();
  const services: Record<string, unknown> = { cCommand: command };
  if (options.noCascade !== true) services["cCascade"] = cascade;
  // noDelivery: 两条投递面（agents / cMemory）都缺, 只有命令面可用。
  if (options.noDelivery !== true) {
    services["cMemory"] = memory;
    services["agents"] = agents;
  }
  const ctx = new FakeCtx(services);
  const dispose = apply(ctx, config);
  const guide = ctx.get<CGuide>("cGuide");
  assert.ok(guide !== undefined, "服务面 cGuide 未挂载");
  agents.attach("s1");
  return { cascade, memory, command, agents, ctx, guide, dispose };
}

/** 一条基础配置规则。 */
function rule(overrides: Partial<GuideRuleInput> = {}): GuideRuleInput {
  return {
    id: "r1",
    match: "help",
    nodes: ["user-message"],
    text: "请先读文档",
    ...overrides,
  };
}

test("装配: 服务面挂出, 配置段规则以 config 来源入表", () => {
  const world = setup({
    rules: [rule({ id: "cfg", delivery: "steer" })],
  });
  const views = world.guide.list();
  assert.equal(views.length, 1);
  assert.equal(views[0]?.id, "cfg");
  assert.equal(views[0]?.source, "config");
  // 1 条规则订阅（user-message）+ 2 个术语检查订阅（assistant/message、turn/end）
  assert.equal(world.cascade.activeCount, 3);
  world.dispose();
});

test("命中即注入: 缺省投递方式取 steer", () => {
  const world = setup({ rules: [rule()] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    role: "user",
    content: [{ type: "text", text: "需要 help 一下" }],
  });
  assert.equal(agent.count, 1);
  assert.deepEqual(agent.textsOf("steer"), ["请先读文档"]);
  assert.deepEqual(agent.textsOf("followup"), []);
  world.dispose();
});

test("不命中不投递", () => {
  const world = setup({ rules: [rule()] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "完全无关的话" }],
  });
  assert.equal(agent.count, 0);
  world.dispose();
});

test("同一回合多处命中按「正文 + 投递方式」合并为一条", () => {
  const world = setup({
    rules: [rule({ nodes: ["user-message", "tool-result"] })],
  });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  world.cascade.emitSession("s1", "tool/result", {
    content: [{ type: "text", text: "help 已处理" }],
  });
  assert.equal(agent.count, 1);
  world.dispose();
});

test("不同投递方式各自投递", () => {
  const world = setup({
    rules: [
      rule({ id: "a", delivery: "followup" }),
      rule({ id: "b", delivery: "steer" }),
    ],
  });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  assert.deepEqual(agent.textsOf("followup"), ["请先读文档"]);
  assert.deepEqual(agent.textsOf("steer"), ["请先读文档"]);
  assert.equal(agent.count, 2);
  world.dispose();
});

test("timesPerTurn 生效: 同一回合最多投两次", () => {
  const world = setup({
    rules: [
      rule({
        timesPerTurn: 2,
        nodes: ["user-message", "tool-result", "tool-call"],
      }),
    ],
  });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  world.cascade.emitSession("s1", "tool/result", {
    content: [{ type: "text", text: "help" }],
  });
  world.cascade.emitSession("s1", "tool/call", {
    toolName: "help",
    arguments: {},
  });
  assert.equal(agent.count, 2);
  world.dispose();
});

test("turnsPerTime 生效: 隔一回合再投", () => {
  const world = setup({ rules: [rule({ turnsPerTime: 2 })] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  const say = (turn: number): void => {
    world.cascade.emitSession("s1", "user/message", {
      turn,
      content: [{ type: "text", text: "help" }],
    });
  };
  say(1);
  say(2);
  assert.equal(agent.count, 1);
  say(3);
  assert.equal(agent.count, 2);
  say(4);
  assert.equal(agent.count, 2);
  world.dispose();
});

test("retain 规则写 c-memory 保持位", () => {
  const world = setup({ rules: [rule({ delivery: "retain" })] });
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  assert.equal(world.memory.writes[0]?.owner, "c-guide");
  assert.equal(world.memory.lastText, "请先读文档");
  world.dispose();
});

test("第一个真实回合号之前的 user/message 属于该回合, 不重复投递", () => {
  const world = setup({ rules: [rule()] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  world.cascade.emitSession("s1", "turn/start", { turn: 1 });
  world.cascade.emitSession("s1", "user/message", {
    turn: 1,
    content: [{ type: "text", text: "help again" }],
  });
  assert.equal(agent.count, 1);
  world.dispose();
});

test("边界节点无条件命中: 不看文本载荷", () => {
  const world = setup({
    rules: [rule({ nodes: ["boundary"], timesPerTurn: 2 })],
  });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "turn/start", { turn: 1 });
  world.cascade.emitSession("s1", "step/start", { turn: 1, step: 1 });
  assert.equal(agent.count, 2);
  world.dispose();
});

test("guide list 命令已登记且输出与 list 同源", () => {
  const world = setup({ rules: [rule({ id: "cfg" })] });
  const text = world.command.runList();
  assert.ok(text.includes("cfg | 来源 config"));
  assert.ok(text.includes("请先读文档"));
  world.dispose();
});

test("服务面登记: register 入表并反映在 list, 句柄注销后不再判定", () => {
  const world = setup();
  const handle = world.guide.register(rule({ id: "svc" }));
  assert.equal(world.guide.list().length, 1);
  assert.equal(world.guide.list()[0]?.source, "service");
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  assert.equal(agent.count, 1);
  handle.dispose();
  handle.dispose();
  assert.equal(world.guide.list().length, 0);
  world.cascade.emitSession("s1", "user/message", {
    turn: 2,
    content: [{ type: "text", text: "help" }],
  });
  assert.equal(agent.count, 1);
  // 规则订阅已随句柄摘除；术语检查订阅（assistant/message、turn/end）仍在
  assert.equal(world.cascade.activeCount, 2);
  world.dispose();
});

test("register 支持显式 source 与非法规则拒绝", () => {
  const world = setup();
  const handle = world.guide.register(rule({ id: "ext", source: "c-flow" }));
  assert.equal(world.guide.list()[0]?.source, "c-flow");
  handle.dispose();
  const capture = captureStderr();
  try {
    assert.throws(() => world.guide.register(rule({ id: "bad", match: [] })));
  } finally {
    capture.restore();
  }
  assert.equal(world.guide.list().length, 0);
  world.dispose();
});

test("配置段非法规则只告警并跳过, 其余照常入表", () => {
  const capture = captureStderr();
  let world: World | undefined;
  try {
    world = setup({
      rules: [rule({ id: "bad", match: [] }), rule({ id: "good" })],
    });
  } finally {
    capture.restore();
  }
  assert.ok(world !== undefined);
  assert.deepEqual(
    world.guide.list().map((view) => view.id),
    ["good"],
  );
  assert.ok(capture.text().includes("配置段规则未入表"));
  world.dispose();
});

test("卸载: 摘订阅, 不再回调不再投递, 重复卸载幂等", () => {
  const world = setup({ rules: [rule()] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  assert.equal(world.cascade.activeCount, 3);
  world.dispose();
  assert.equal(world.cascade.activeCount, 0);
  assert.equal(world.cascade.subs.length, 0);
  assert.equal(world.guide.list().length, 0);
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  assert.equal(agent.count, 0);
  assert.doesNotThrow(() => world.dispose());
  assert.equal(world.command.runList(), "[c-guide] 尚未登记注入规则。");
});

test("卸载经 ctx.effect 生效, 并撤销保持位", () => {
  const world = setup({ rules: [rule({ delivery: "retain" })] });
  world.cascade.emitSession("s1", "user/message", {
    content: [{ type: "text", text: "help" }],
  });
  assert.equal(world.memory.lastText, "请先读文档");
  world.ctx.dispose();
  assert.equal(world.memory.lastText, "");
  assert.equal(world.cascade.activeCount, 0);
});

test("cCascade 缺面: 服务面照常可用, 只告警一次", () => {
  const capture = captureStderr();
  let world: World | undefined;
  try {
    world = setup({ rules: [rule()] }, { noCascade: true });
    world.guide.register(rule({ id: "svc" }));
  } finally {
    capture.restore();
  }
  assert.ok(world !== undefined);
  assert.equal(world.guide.list().length, 2);
  const text = capture.text();
  assert.ok(text.includes("未订阅事件"));
  assert.equal(text.split("未订阅事件").length - 1, 1);
  world.dispose();
});

test("取不到文本载荷时告警一次且不投递", () => {
  const world = setup({ rules: [rule()] });
  const agent = world.agents.agents.get("s1");
  assert.ok(agent !== undefined);
  const capture = captureStderr();
  try {
    world.cascade.emitSession("s1", "user/message", { role: "user" });
    world.cascade.emitSession("s1", "user/message", { role: "user" });
  } finally {
    capture.restore();
  }
  assert.equal(agent.count, 0);
  const text = capture.text();
  assert.ok(text.includes("取不到文本载荷"));
  assert.equal(text.split("取不到文本载荷").length - 1, 1);
  world.dispose();
});

test("agents 与 cMemory 都缺面: 两条投递面各告警一次, 服务面与登记面照常", () => {
  const capture = captureStderr();
  let world: World | undefined;
  try {
    world = setup({ rules: [rule()] }, { noDelivery: true });
    world.guide.register(rule({ id: "svc" }));
  } finally {
    capture.restore();
  }
  assert.ok(world !== undefined);
  assert.equal(world.guide.list().length, 2);
  const text = capture.text();
  assert.ok(text.includes("一次性投递不可用"));
  assert.ok(text.includes("保持位投递不可用"));
  assert.equal(text.split("一次性投递不可用").length - 1, 1);
  assert.equal(text.split("保持位投递不可用").length - 1, 1);
  world.dispose();
});

test("宿主没有 agent 时一次性投递跳过并告警一次", () => {
  const world = setup({ rules: [rule()] });
  world.agents.agents.delete("s1");
  const capture = captureStderr();
  try {
    world.cascade.emitSession("s1", "user/message", {
      content: [{ type: "text", text: "help" }],
    });
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("没有可用 agent"));
  world.dispose();
});

test("投递抛错不影响装配与其他规则", () => {
  const world = setup({
    rules: [
      rule({ id: "a", delivery: "steer" }),
      rule({ id: "b", delivery: "followup" }),
    ],
  });
  const throwAgent = new FakeAgent({ throwOn: "steer" });
  world.agents.agents.set("s1", throwAgent);
  const capture = captureStderr();
  try {
    assert.doesNotThrow(() => {
      world.cascade.emitSession("s1", "user/message", {
        content: [{ type: "text", text: "help" }],
      });
    });
  } finally {
    capture.restore();
  }
  // steer 抛错后回落到 followup，因此紧跟 followup 的规则 b 也让同一条通道收到第二条
  assert.equal(throwAgent.calls.length, 3);
  assert.deepEqual(throwAgent.textsOf("followup").slice(0, 1), ["请先读文档"]);
  world.dispose();
});

test("list 快照冻结, 改返回数组不影响第二次 list", () => {
  const world = setup({ rules: [rule()] });
  const first = world.guide.list();
  assert.ok(Object.isFrozen(first));
  assert.throws(() => {
    (first as unknown[]).push({});
  });
  assert.equal(world.guide.list().length, 1);
  world.dispose();
});
