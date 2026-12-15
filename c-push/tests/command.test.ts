/**
 * `push` / `heartbeat` 命令用例（TASKS 任务 8 扩充）：
 * push on/off 等价 advance/pause；heartbeat on/off 设间隔并排期/清除并撤定时；
 * 只设间隔不改模式、/push off 保留间隔与 /push on 恢复；非法秒数与登记降级。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { FakeCommand, makeApp, settle } from "./fake-host.ts";
import type { App } from "./fake-host.ts";
import {
  HEARTBEAT_COMMAND,
  HEARTBEAT_INVALID_TEXT,
  HEARTBEAT_PARAM,
  PUSH_COMMAND,
  PUSH_OFF_TEXT,
  PUSH_ON_TEXT,
} from "../src/command.ts";
import type {
  PushCommandInput,
  PushCommandResult,
  PushCommandSpec,
} from "../src/command.ts";

/** 取命令声明；不存在直接断言失败。 */
function findSpec(app: App, name: string): PushCommandSpec {
  const spec = app.command?.find(name);
  assert.ok(spec !== undefined, `命令 ${name} 未登记`);
  return spec;
}

/** 取子命令声明。 */
function findSub(spec: PushCommandSpec, name: string): PushCommandSpec {
  const sub = spec.subcommands?.find((item) => item.name === name);
  assert.ok(sub !== undefined, `子命令 ${spec.name} ${name} 不存在`);
  return sub;
}

/** 执行子命令；params 缺省为空。 */
function invoke(
  spec: PushCommandSpec,
  subName: string,
  params: PushCommandInput["params"] = {},
): PushCommandResult {
  const sub = findSub(spec, subName);
  const execute = sub.execute;
  assert.ok(
    execute !== undefined,
    `子命令 ${spec.name} ${subName} 没有执行回调`,
  );
  return execute({
    path: [spec.name, subName],
    params,
    rawInput: "",
    attachments: [],
  });
}

/** 取手控时钟；缺省面时断言失败。 */
function clockOf(app: App) {
  const clock = app.clock;
  assert.ok(clock !== undefined, "手控时钟未装配");
  return clock;
}

test("登记的命令声明：push 与 heartbeat 各含 on / off，heartbeat on 的 seconds 必填", () => {
  const app = makeApp();
  assert.equal(app.command?.specs.length, 2);
  const push = findSpec(app, PUSH_COMMAND);
  assert.deepEqual(
    push.subcommands?.map((sub) => sub.name),
    ["on", "off"],
  );
  const heartbeat = findSpec(app, HEARTBEAT_COMMAND);
  assert.deepEqual(
    heartbeat.subcommands?.map((sub) => sub.name),
    ["on", "off"],
  );
  const on = findSub(heartbeat, "on");
  const param = on.params?.[0];
  assert.ok(param !== undefined);
  assert.equal(param.name, HEARTBEAT_PARAM);
  assert.equal(param.type, "number");
  assert.equal(param.required, true);
});

test("push on 等价 advance：之后回合结束即注入；回执写明根会话", async () => {
  const app = makeApp();
  const push = findSpec(app, PUSH_COMMAND);
  const receipt = invoke(push, "on");
  assert.equal(receipt.kind, "success");
  assert.equal(receipt.kind === "success" ? receipt.text : "", PUSH_ON_TEXT);
  assert.match(
    receipt.kind === "success" ? (receipt.text ?? "") : "",
    /根会话/,
  );
  app.service.register(() => ({ inject: true, text: "命令开启后的推进" }));
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["命令开启后的推进"]);
});

test("push off 等价 pause：之后回合结束不再注入", async () => {
  const app = makeApp();
  const push = findSpec(app, PUSH_COMMAND);
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  invoke(push, "on");
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  const receipt = invoke(push, "off");
  assert.equal(receipt.kind === "success" ? receipt.text : "", PUSH_OFF_TEXT);
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
});

test("heartbeat on 30 在自动推进态：设置间隔并排期，到点注入，模式不变", async () => {
  const app = makeApp();
  const clock = clockOf(app);
  app.service.register(() => ({ inject: true, text: "心跳唤醒" }));
  invoke(findSpec(app, PUSH_COMMAND), "on");
  const receipt = invoke(findSpec(app, HEARTBEAT_COMMAND), "on", {
    [HEARTBEAT_PARAM]: 30,
  });
  assert.equal(receipt.kind, "success");
  const text = receipt.kind === "success" ? (receipt.text ?? "") : "";
  assert.match(text, /30 秒/);
  assert.match(text, /根会话/);
  assert.match(text, /已按间隔排期/);
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: true,
    mode: "automatic",
  });
  assert.equal(clock.pending, 1);
  clock.advance(29_999);
  await settle();
  assert.deepEqual(app.agent.texts, []);
  clock.advance(1);
  await settle();
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: true,
    mode: "automatic",
  });
});

test("heartbeat on 30 在暂停态：只记录间隔不排期，/push on 后才开始计时", async () => {
  const app = makeApp();
  const clock = clockOf(app);
  app.service.register(() => ({ inject: true, text: "心跳唤醒" }));
  const receipt = invoke(findSpec(app, HEARTBEAT_COMMAND), "on", {
    [HEARTBEAT_PARAM]: 30,
  });
  assert.equal(receipt.kind, "success");
  const text = receipt.kind === "success" ? (receipt.text ?? "") : "";
  assert.match(text, /暂停态/);
  assert.match(text, /\/push on/);
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: false,
    mode: "paused",
  });
  assert.equal(clock.pending, 0);
  clock.advance(60_000);
  await settle();
  assert.deepEqual(app.agent.texts, []);
  invoke(findSpec(app, PUSH_COMMAND), "on");
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: true,
    mode: "automatic",
  });
  assert.equal(clock.pending, 1);
  clock.advance(30_000);
  await settle();
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
});

test("heartbeat on 非法秒数：回错误回执且不改已有排期", () => {
  const app = makeApp();
  const clock = clockOf(app);
  invoke(findSpec(app, PUSH_COMMAND), "on");
  const heartbeat = findSpec(app, HEARTBEAT_COMMAND);
  const valid = invoke(heartbeat, "on", { [HEARTBEAT_PARAM]: 30 });
  assert.equal(valid.kind, "success");
  const invalidParams: PushCommandInput["params"][] = [
    {},
    { [HEARTBEAT_PARAM]: 0 },
    { [HEARTBEAT_PARAM]: -5 },
    { [HEARTBEAT_PARAM]: "30" },
    { [HEARTBEAT_PARAM]: 0.0004 },
  ];
  for (const params of invalidParams) {
    const receipt = invoke(heartbeat, "on", params);
    assert.equal(receipt.kind, "error", `应拒绝：${JSON.stringify(params)}`);
    if (receipt.kind === "error") {
      assert.match(receipt.text, /heartbeat on/);
      assert.match(receipt.text, /\/heartbeat on 30/);
    }
  }
  assert.equal(
    HEARTBEAT_INVALID_TEXT,
    "heartbeat on 需要正数秒数（例如 /heartbeat on 30）",
  );
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: true,
    mode: "automatic",
  });
  assert.equal(clock.pending, 1);
});

test("heartbeat off：清除间隔并撤销定时，推进模式不变", async () => {
  const app = makeApp();
  const clock = clockOf(app);
  app.service.register(() => ({ inject: true, text: "心跳唤醒" }));
  invoke(findSpec(app, PUSH_COMMAND), "on");
  invoke(findSpec(app, HEARTBEAT_COMMAND), "on", { [HEARTBEAT_PARAM]: 30 });
  assert.equal(clock.pending, 1);
  const receipt = invoke(findSpec(app, HEARTBEAT_COMMAND), "off");
  assert.equal(receipt.kind, "success");
  const text = receipt.kind === "success" ? (receipt.text ?? "") : "";
  assert.match(text, /心跳已关闭/);
  assert.match(text, /根会话/);
  assert.match(text, /自动推进/);
  assert.deepEqual(app.service.status(), {
    scheduled: false,
    armed: false,
    mode: "automatic",
  });
  assert.equal(clock.pending, 0);
  clock.advance(60_000);
  await settle();
  assert.deepEqual(app.agent.texts, []);
  // 只关心跳：模式仍为自动，回合末照常注入
  app.turnEnd();
  await settle();
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
});

test("push off 保留间隔：push on 按原间隔恢复排期", async () => {
  const app = makeApp();
  const clock = clockOf(app);
  app.service.register(() => ({ inject: true, text: "心跳唤醒" }));
  const push = findSpec(app, PUSH_COMMAND);
  invoke(push, "on");
  invoke(findSpec(app, HEARTBEAT_COMMAND), "on", { [HEARTBEAT_PARAM]: 30 });
  assert.equal(clock.pending, 1);
  invoke(push, "off");
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: false,
    mode: "paused",
  });
  assert.equal(clock.pending, 0);
  clock.advance(60_000);
  await settle();
  assert.deepEqual(app.agent.texts, []);
  invoke(push, "on");
  assert.deepEqual(app.service.status(), {
    scheduled: true,
    armed: true,
    mode: "automatic",
  });
  assert.equal(clock.pending, 1);
  clock.advance(30_000);
  await settle();
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
});

test("重复 heartbeat on：新间隔覆盖旧间隔", async () => {
  const app = makeApp();
  const clock = clockOf(app);
  app.service.register(() => ({ inject: true, text: "心跳唤醒" }));
  invoke(findSpec(app, PUSH_COMMAND), "on");
  const heartbeat = findSpec(app, HEARTBEAT_COMMAND);
  invoke(heartbeat, "on", { [HEARTBEAT_PARAM]: 30 });
  invoke(heartbeat, "on", { [HEARTBEAT_PARAM]: 10 });
  assert.equal(clock.pending, 1);
  clock.advance(10_000);
  await settle();
  assert.deepEqual(app.agent.texts, ["心跳唤醒"]);
  clock.advance(20_000);
  await settle();
  assert.equal(app.agent.texts.length, 2);
});

test("cCommand 缺面：告警一次，ready 后重试登记两个命令", () => {
  const app = makeApp({ command: false });
  const missing = app.host.warnings.filter((line) =>
    line.includes("cCommand 未就绪"),
  );
  assert.equal(missing.length, 1);
  const command = new FakeCommand();
  app.host.install("cCommand", command);
  app.host.ready();
  app.host.ready();
  assert.equal(command.specs.length, 2);
  assert.ok(command.find(PUSH_COMMAND) !== undefined);
  assert.ok(command.find(HEARTBEAT_COMMAND) !== undefined);
});

test("卸载后两个命令登记都被摘除", () => {
  const app = makeApp();
  const command = app.command;
  assert.ok(command !== undefined);
  assert.equal(command.specs.length, 2);
  app.dispose();
  assert.equal(command.specs.length, 0);
});

test("登记命令抛错：告警一次且不抛到装配路径，已登记项回滚", () => {
  const command = new FakeCommand();
  const original = command.register.bind(command);
  let calls = 0;
  command.register = (spec: PushCommandSpec): (() => void) => {
    calls += 1;
    if (calls === 2) throw new Error("命令名冲突");
    return original(spec);
  };
  const app = makeApp({ command });
  const lines = app.host.warnings.filter((line) =>
    line.includes("push / heartbeat 命令登记失败"),
  );
  assert.equal(lines.length, 1);
  assert.equal(command.specs.length, 0);
});
