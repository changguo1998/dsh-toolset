/**
 * 联调: 真 c-cascade 的订阅装配 + 真 c-memory 的保持位(不落盘的那部分) + 本包全链。
 *
 * 走「宿主事件 → cCascade 分派 → 本包判定 → 去重 → 投递」全链; 不依赖真宿主进程与 Redis,
 * 故不需要 t.skip(); 若依赖包缺面则按 TASKS.md 规矩记「未执行」而不改判通过。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply as cascadeApply } from "@dsh-toolset/c-cascade";
import { CMemoryService } from "@dsh-toolset/c-memory";

import { apply } from "../src/index.ts";
import type { CGuide } from "../src/index.ts";
import { FakeAgents, FakeCommand, FakeCtx } from "./helpers.ts";

test("联调: 真 c-cascade 加真 c-memory 走通命中、去重与保持位", async () => {
  const ctx = new FakeCtx();
  // 1) 真 c-cascade 挂服务面并接宿主 on
  cascadeApply(ctx);
  assert.ok(ctx.get("cCascade") !== undefined, "cCascade 未挂载");
  // 2) 真 c-memory 的内存面(只用保持位, 不碰三级库)
  const memory = new CMemoryService(ctx, {});
  ctx.provide("cMemory", memory);
  // 3) 假命令面与假 agent
  const command = new FakeCommand();
  ctx.provide("cCommand", command);
  const agents = new FakeAgents();
  ctx.provide("agents", agents);
  const agent = agents.attach("s1");

  const dispose = apply(ctx, {
    rules: [
      {
        id: "steer-cfg",
        match: "help",
        nodes: ["user-message", "tool-result"],
        text: "请先读 AGENTS.md",
      },
      {
        id: "retain-cfg",
        match: "keep",
        nodes: ["user-message"],
        text: "本会话保持这条",
        delivery: "retain",
      },
    ],
  });
  const guide = ctx.get<CGuide>("cGuide");
  assert.ok(guide !== undefined);
  assert.equal(guide.list().length, 2);
  assert.equal(
    ctx.hookCount("session/event") >= 1,
    true,
    "cCascade 应已接宿主监",
  );

  try {
    // 4) 命中: user/message 带匹配文本 → 一次性方向投到 agent
    ctx.emitSession("s1", "user/message", {
      role: "user",
      content: [{ type: "text", text: "need help here" }],
    });
    assert.deepEqual(agent.textsOf("steer"), ["请先读 AGENTS.md"]);

    // 5) 同一回合内另一处命中被合并(真 cCascade 分派两次, 本包只投一次)
    ctx.emitSession("s1", "user/message", {
      turn: 1,
      content: [{ type: "text", text: "need help here" }],
    });
    assert.equal(agent.count, 1);

    // 6) 持位方向: 命中 retain 规则 → 真 c-memory 的保持位可 recall
    ctx.emitSession("s1", "user/message", {
      turn: 1,
      content: [{ type: "text", text: "keep this" }],
    });
    const retained = await memory.recall();
    assert.equal(retained.length, 1);
    assert.equal(retained[0]?.owner, "c-guide");
    assert.equal(retained[0]?.text, "本会话保持这条");

    // 7) 命令面与 list 同源
    assert.ok(command.runList().includes("steer-cfg | 来源 config"));
  } finally {
    // 8) 卸载: 本包摘订阅、撤销保持位; cCascade 的 effect 随 ctx 卸载
    dispose();
    assert.equal(agent.count, 1);
    ctx.emitSession("s1", "user/message", {
      turn: 2,
      content: [{ type: "text", text: "need help here" }],
    });
    assert.equal(agent.count, 1);
    assert.deepEqual(await memory.recall(), []);
    ctx.dispose();
    memory.close();
  }
});

test("联调: cCascade 与 c-memory 都在时, 边界节点经真分派链路命中", () => {
  const ctx = new FakeCtx();
  cascadeApply(ctx);
  const memory = new CMemoryService(ctx, {});
  ctx.provide("cMemory", memory);
  const agents = new FakeAgents();
  ctx.provide("agents", agents);
  const agent = agents.attach("s1");

  const dispose = apply(ctx, {
    rules: [
      {
        id: "boundary-cfg",
        match: "turn",
        nodes: ["boundary"],
        text: "每回合先看任务清单",
      },
    ],
  });
  try {
    ctx.emitSession("s1", "turn/start", { turn: 1 });
    assert.deepEqual(agent.textsOf("steer"), ["每回合先看任务清单"]);
  } finally {
    dispose();
    ctx.dispose();
    memory.close();
  }
});
