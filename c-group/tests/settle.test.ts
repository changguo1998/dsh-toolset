/**
 * 用例：结算（`CGroupService.settle`）。
 *
 * 判据: 按指令记录汇总每人的指令条数、回报条数与最后一条回报; 在线状态现取
 *   （`cChannel.lookup`）, 解析不到标离线、查不动记判不出; 结算范围可限定成员; 已关闭组仍可
 *   结算且回执带 `closed: true`; 结算范围的成员不在组里回 `missing`。口径见
 *   `IMPLEMENTATION.md` 5.0.2 第 12 条与 `DESIGN.md` 第 2 节。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { GroupError } from "../src/types.ts";
import { makeService } from "./helpers/fakes.ts";

test("settle: 汇总每人的指令与回报条数、最后一条回报", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { alias: "A2" });
  await rig.service.create({ group: "g1", members: ["A1", "A2"] });

  rig.channel.onSend = (sent, messageId) => {
    if (sent.target !== "s-a") return;
    rig.channel.pushReply("s-a", "第一条回报", messageId);
  };
  await rig.service.instruct({
    group: "g1",
    member: "A1",
    instruction: "任务甲",
    waitMs: 400,
  });
  await rig.service.broadcast({ group: "g1", content: "统一行动" });

  const view = await rig.service.settle({ group: "g1" });
  assert.equal(view.group, "g1");
  assert.equal(view.closed, false);
  const byMember = new Map(view.members.map((item) => [item.sessionId, item]));
  const a = byMember.get("s-a");
  const b = byMember.get("s-b");
  assert.equal(a?.alias, "A1");
  assert.equal(a?.online, true);
  assert.equal(a?.instructions, 2, "instruct 一条加 broadcast 一条");
  assert.equal(a?.replies, 1);
  assert.equal(a?.lastReply?.text, "第一条回报");
  assert.equal(b?.instructions, 1);
  assert.equal(b?.replies, 0);
  assert.equal(b?.lastReply, undefined);
});

test("settle: 在线状态现取（成员退出后标离线, 查不动记判不出）", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  rig.channel.addTarget("s-b");
  await rig.service.create({ group: "g1", members: ["s-a", "s-b"] });

  rig.channel.removeTarget("s-a");
  const offline = await rig.service.settle({ group: "g1" });
  const byMember = new Map(
    offline.members.map((item) => [item.sessionId, item]),
  );
  assert.equal(byMember.get("s-a")?.online, false);
  assert.equal(byMember.get("s-b")?.online, true);

  rig.channel.failLookup = true;
  const broken = await rig.service.settle({ group: "g1" });
  assert.equal(broken.members[0]?.online, undefined, "查不动记判不出");
});

test("settle: 限定成员范围（别名与会话 id 都收）", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { alias: "A2" });
  await rig.service.create({ group: "g1", members: ["A1", "A2"] });

  const view = await rig.service.settle({ group: "g1", members: ["A2"] });
  assert.equal(view.members.length, 1);
  assert.equal(view.members[0]?.sessionId, "s-b");
});

test("settle: 范围里的成员不在组里回 missing", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  rig.channel.addTarget("s-outsider");
  await rig.service.create({ group: "g1", members: ["s-a"] });
  await assert.rejects(
    () => rig.service.settle({ group: "g1", members: ["s-outsider"] }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "missing");
      return true;
    },
  );
});

test("settle: close 之后仍可用, 且回执带 closed: true", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  await rig.service.create({ group: "g1", members: ["A1"] });
  await rig.service.close({ group: "g1" });

  const view = await rig.service.settle({ group: "g1" });
  assert.equal(view.closed, true);
  assert.equal(view.members.length, 1);
  assert.equal(view.members[0]?.sessionId, "s-a");

  // 记录在关闭后保留: 关闭前发过一条指令的条数仍读得到。
  const rig2 = makeService();
  rig2.channel.addTarget("s-a");
  await rig2.service.create({ group: "g2", members: ["s-a"] });
  rig2.channel.onSend = (_sent, messageId) => {
    rig2.channel.pushReply("s-a", "关前回报", messageId);
  };
  await rig2.service.instruct({
    group: "g2",
    member: "s-a",
    instruction: "关前指令",
    waitMs: 400,
  });
  await rig2.service.close({ group: "g2" });
  const after = await rig2.service.settle({ group: "g2" });
  assert.equal(after.closed, true);
  assert.equal(after.members[0]?.instructions, 1);
  assert.equal(after.members[0]?.replies, 1);
});
