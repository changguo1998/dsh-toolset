/**
 * `push` 命令用例（TASKS 任务 8）：on / off 等价 advance / pause、作用于根会话、缺面告警与 ready 重试、注销。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { FakeCommand, makeApp, settle } from "./fake-host.ts";
import { PUSH_COMMAND, PUSH_OFF_TEXT, PUSH_ON_TEXT } from "../src/command.ts";

test("登记的命令声明：命令名 push 与 on / off 两个子命令", () => {
  const app = makeApp();
  const spec = app.command?.find();
  assert.ok(spec !== undefined);
  assert.equal(spec.name, PUSH_COMMAND);
  assert.deepEqual(
    spec.subcommands.map((sub) => sub.name),
    ["on", "off"],
  );
});

test("push on 等价 advance：之后回合结束即注入；回执写明根会话", async () => {
  const app = makeApp();
  const spec = app.command?.find();
  assert.ok(spec !== undefined);
  const on = spec.subcommands.find((sub) => sub.name === "on");
  assert.ok(on !== undefined);
  const receipt = on.execute();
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
  const spec = app.command?.find();
  assert.ok(spec !== undefined);
  const on = spec.subcommands.find((sub) => sub.name === "on");
  const off = spec.subcommands.find((sub) => sub.name === "off");
  assert.ok(on !== undefined && off !== undefined);
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  on.execute();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  const receipt = off.execute();
  assert.equal(receipt.kind === "success" ? receipt.text : "", PUSH_OFF_TEXT);
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
});

test("cCommand 缺面：告警一次，ready 后重试登记成功", () => {
  const app = makeApp({ command: false });
  const missing = app.host.warnings.filter((line) =>
    line.includes("cCommand 未就绪"),
  );
  assert.equal(missing.length, 1);
  const command = new FakeCommand();
  app.host.install("cCommand", command);
  app.host.ready();
  app.host.ready();
  assert.ok(command.find() !== undefined);
  assert.equal(command.specs.length, 1);
});

test("卸载后命令登记被摘除", () => {
  const app = makeApp();
  const command = app.command;
  assert.ok(command !== undefined);
  assert.equal(command.specs.length, 1);
  app.dispose();
  assert.equal(command.specs.length, 0);
});

test("登记命令抛错：告警一次且不抛到装配路径", () => {
  const command = new FakeCommand();
  command.throwOnRegister = new Error("命令名冲突");
  const app = makeApp({ command });
  const lines = app.host.warnings.filter((line) =>
    line.includes("push 命令登记失败"),
  );
  assert.equal(lines.length, 1);
  assert.equal(command.specs.length, 0);
});
