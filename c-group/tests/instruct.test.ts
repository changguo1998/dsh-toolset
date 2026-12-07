/**
 * 用例：发指令与等待回报（`CGroupService.instruct` / 轮询）。
 *
 * 判据: 投递后按 `replyTo` 或正文里的指令 id 命中即返回, 回执带回报列表且 `timedOut: false`;
 *   到等待上限仍未回报时记 `timedOut: true`（超时不算错误）; 等待上限可由 `waitMs` 覆盖;
 *   投递失败回明示例外但仍记一条 `ok: false` 的指令记录; 非目标成员的回报不匹配; 轮询失败
 *   只告警一次并继续等到上限; 卸载期间等待中止并置 `aborted`。口径见 `IMPLEMENTATION.md`
 *   5.0.2 第 12 条与 `DESIGN.md` 第 3 节。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { GroupError } from "../src/types.ts";
import { instructionIdOf, makeService } from "./helpers/fakes.ts";

/** 造一个含单个成员的组（成员 s-a 在线）。 */
async function makeGroup() {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  await rig.service.create({ group: "g1", members: ["A1"] });
  return rig;
}

test("instruct: 按 replyTo 命中回报, 命中即返回", async () => {
  const rig = await makeGroup();
  rig.channel.onSend = (_sent, messageId) => {
    rig.channel.pushReply("s-a", "已开工", messageId);
  };
  const result = await rig.service.instruct({
    group: "g1",
    member: "A1",
    instruction: "处理任务 1",
  });
  assert.equal(result.group, "g1");
  assert.equal(result.member, "s-a");
  assert.equal(result.timedOut, false);
  assert.equal(result.aborted, undefined);
  assert.equal(result.replies.length, 1);
  assert.equal(result.replies[0]?.from, "s-a");
  assert.equal(result.replies[0]?.text, "已开工");
  assert.equal(rig.channel.receiveCount, 1, "首轮就命中, 只拉一次收件箱");

  const settle = await rig.service.settle({ group: "g1" });
  assert.equal(settle.members[0]?.instructions, 1);
  assert.equal(settle.members[0]?.replies, 1);
});

test("instruct: 按正文里的指令 id 命中回报", async () => {
  const rig = await makeGroup();
  rig.channel.onSend = (sent) => {
    const id = instructionIdOf(sent.text);
    assert.ok(id !== undefined, "发出的正文应带指令 id 尾行");
    rig.channel.pushReply("s-a", `收到 ${id}`);
  };
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "处理任务 2",
  });
  assert.equal(result.timedOut, false);
  assert.equal(result.replies.length, 1);
  assert.match(result.replies[0]?.text ?? "", /收到 i-/u);
});

test("instruct: 无回报时到等待上限即返回, 记超时不算错误", async () => {
  const rig = await makeGroup();
  const startedAt = rig.clock.now();
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "没人回",
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.replies.length, 0);
  assert.ok(
    rig.clock.now() - startedAt >= rig.config.instructTimeoutMs,
    `应至少等到缺省上限, 实际 ${String(rig.clock.now() - startedAt)}`,
  );
  assert.ok(rig.channel.receiveCount > 1, "应按轮询多拉几次收件箱");
});

test("instruct: waitMs 覆盖缺省等待上限", async () => {
  const rig = await makeGroup();
  const startedAt = rig.clock.now();
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "短等",
    waitMs: 500,
  });
  assert.equal(result.timedOut, true);
  const waited = rig.clock.now() - startedAt;
  assert.ok(
    waited >= 500 && waited < 1000,
    `等待应约 500 毫秒, 实际 ${String(waited)}`,
  );
});

test("instruct: 非目标成员的回报不匹配", async () => {
  const rig = await makeGroup();
  rig.channel.onSend = (_sent, messageId) => {
    rig.channel.pushReply("s-other", "别人回的", messageId);
  };
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "等自己人",
    waitMs: 400,
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.replies.length, 0);
});

test("instruct: 投递失败回明示例外, 仍记一条失败记录", async () => {
  const rig = await makeGroup();
  rig.channel.setOnline("s-a", false);
  await assert.rejects(
    () =>
      rig.service.instruct({
        group: "g1",
        member: "s-a",
        instruction: "发不出去",
      }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "unavailable");
      assert.match(error.message, /指令投递给/u);
      return true;
    },
  );
  const settle = await rig.service.settle({ group: "g1" });
  assert.equal(settle.members[0]?.instructions, 1);
  assert.equal(settle.members[0]?.replies, 0);
});

test("instruct: 成员不在组里回 missing", async () => {
  const rig = await makeGroup();
  rig.channel.addTarget("s-outsider");
  await assert.rejects(
    () =>
      rig.service.instruct({
        group: "g1",
        member: "s-outsider",
        instruction: "不在组",
      }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "missing");
      return true;
    },
  );
});

test("instruct: 轮询失败只告警一次并继续等到上限", async () => {
  const rig = await makeGroup();
  rig.channel.failReceive = true;
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "收件箱坏了",
    waitMs: 400,
  });
  assert.equal(result.timedOut, true);
  assert.equal(
    rig.logs.filter((line) => /receive 轮询失败/u.test(line)).length,
    1,
  );
});

test("instruct: 等待期间卸载则中止并置 aborted", async () => {
  const rig = await makeGroup();
  rig.channel.onSend = () => {
    rig.service.dispose();
  };
  const result = await rig.service.instruct({
    group: "g1",
    member: "s-a",
    instruction: "卸载中",
  });
  assert.equal(result.aborted, true);
  assert.equal(result.timedOut, false);
  assert.deepEqual(rig.service.names(), [], "卸载后组登记表清空");
});
