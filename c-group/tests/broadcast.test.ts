/**
 * 用例：广播（`CGroupService.broadcast`）。
 *
 * 判据: 逐成员投递并汇总成功 / 失败成员; 每个成员各记一条指令记录（失败的记 `ok: false`）;
 *   部分失败不影响其余成员继续投递; 空组只回空列表; 已关闭组回 `closed`。口径见
 *   `IMPLEMENTATION.md` 5.0.2 第 12 条与 `DESIGN.md` 第 2 节。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { GroupError } from "../src/types.ts";
import { instructionIdOf, makeService } from "./helpers/fakes.ts";

test("broadcast: 全组投递成功并各记一条记录", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { alias: "A2" });
  await rig.service.create({ group: "g1", members: ["A1", "A2"] });

  const result = await rig.service.broadcast({
    group: "g1",
    content: "统一行动",
  });
  assert.equal(result.group, "g1");
  assert.equal(result.sent.length, 2);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(
    result.sent.map((item) => item.member),
    ["s-a", "s-b"],
  );
  assert.equal(rig.channel.sent.length, 2);
  for (const sent of rig.channel.sent) {
    assert.match(sent.text, /统一行动/u);
    assert.ok(instructionIdOf(sent.text)?.startsWith("b-"));
  }

  const settle = await rig.service.settle({ group: "g1" });
  for (const member of settle.members) {
    assert.equal(member.instructions, 1);
    assert.equal(member.replies, 0, "广播不等回报");
  }
});

test("broadcast: 部分失败时继续投给其余成员并汇总失败", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { alias: "A2" });
  await rig.service.create({ group: "g1", members: ["A1", "A2"] });
  rig.channel.setOnline("s-a", false);

  const result = await rig.service.broadcast({ group: "g1", content: "点名" });
  assert.equal(result.sent.length, 1);
  assert.equal(result.sent[0]?.member, "s-b");
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]?.member, "s-a");
  assert.match(result.failed[0]?.error ?? "", /不在线/u);

  const settle = await rig.service.settle({ group: "g1" });
  const byMember = new Map(
    settle.members.map((item) => [item.sessionId, item]),
  );
  assert.equal(byMember.get("s-a")?.instructions, 1, "失败也记一条");
  assert.equal(byMember.get("s-b")?.instructions, 1);
});

test("broadcast: 空组回空列表, 内容为空回 invalid", async () => {
  const rig = makeService();
  await rig.service.create({ group: "g-empty" });
  const result = await rig.service.broadcast({
    group: "g-empty",
    content: "没人",
  });
  assert.deepEqual(result.sent, []);
  assert.deepEqual(result.failed, []);

  await assert.rejects(
    () => rig.service.broadcast({ group: "g-empty", content: "   " }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "invalid");
      return true;
    },
  );
});

test("broadcast: 已关闭组回 closed", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  await rig.service.create({ group: "g1", members: ["s-a"] });
  await rig.service.close({ group: "g1" });
  await assert.rejects(
    () => rig.service.broadcast({ group: "g1", content: "关闭后" }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "closed");
      return true;
    },
  );
});

test("broadcast: 缺 cChannel 回 unavailable", async () => {
  const bare = makeService({ withChannel: false });
  await bare.service.create({ group: "g1" });
  await assert.rejects(
    () => bare.service.broadcast({ group: "g1", content: "缺面" }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "unavailable");
      assert.match(error.message, /cChannel 未就绪/u);
      return true;
    },
  );
});
