/**
 * 用例：建组、加成员、移除成员、关闭组与组名登记（`c-group/src/service.ts`）。
 *
 * 判据: `create` 可带初始成员并归一成会话 id; 重名组回 `conflict`; 离线成员在 `create` 与
 *   `add-member` 都拒绝（`offline`）且不留半截状态; 重复加入回 `conflict`; `remove-member`
 *   一并摘掉连接而记录保留; `close` 幂等且关闭后写操作回 `closed`; 未登记组名报错并列出已
 *   登记组名。口径见 `PLAN.md` 第 5 节与 `IMPLEMENTATION.md` 5.0.2 第 12 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { GroupError } from "../src/types.ts";
import { makeService } from "./helpers/fakes.ts";

/** 断言抛 `GroupError` 且类别匹配。 */
function assertGroupError(
  fn: () => Promise<unknown>,
  code: string,
): Promise<void> {
  return assert.rejects(fn, (error: unknown) => {
    assert.ok(
      error instanceof GroupError,
      `应为 GroupError, 实际 ${String(error)}`,
    );
    assert.equal(error.code, code);
    return true;
  });
}

test("create: 建组并归一初始成员（别名解析成会话 id）", async () => {
  const rig = makeService({
    aliases: [
      { alias: "A1", sessionId: "s-a", online: true },
      { alias: "A2", sessionId: "s-b", online: true },
    ],
  });
  rig.channel.addTarget("s-b");
  const view = await rig.service.create({
    group: "g1",
    members: ["A1", "s-b"],
  });
  assert.equal(view.name, "g1");
  assert.equal(view.closed, false);
  assert.equal(view.memberCount, 2);
  assert.deepEqual(
    view.members.map((member) => member.sessionId),
    ["s-a", "s-b"],
  );
  assert.equal(view.members[0]?.alias, "A1");
  assert.deepEqual(rig.service.names(), ["g1"]);
  assert.ok(view.createdAt > 0);
});

test("create: 组名重复回 conflict, 空组名回 invalid", async () => {
  const rig = makeService();
  await rig.service.create({ group: "g1" });
  await assertGroupError(() => rig.service.create({ group: "g1" }), "conflict");
  await assertGroupError(() => rig.service.create({ group: "  " }), "invalid");
});

test("create: 离线初始成员被拒, 组不登记（不留半截状态）", async () => {
  const rig = makeService({
    aliases: [{ alias: "A2", sessionId: "s-b", online: false }],
  });
  rig.channel.addTarget("s-b", { online: false });
  await assertGroupError(
    () => rig.service.create({ group: "g1", members: ["s-b"] }),
    "offline",
  );
  assert.deepEqual(rig.service.names(), []);
});

test("create: 初始成员重复回 conflict 且不登记", async () => {
  const rig = makeService({
    aliases: [{ alias: "A1", sessionId: "s-a", online: true }],
  });
  rig.channel.addTarget("s-a", { alias: "A1" });
  await assertGroupError(
    () => rig.service.create({ group: "g1", members: ["A1", "s-a"] }),
    "conflict",
  );
  assert.deepEqual(rig.service.names(), []);
});

test("add-member: 在线成员加入; 离线 / 重复 / 未登记组各自报错", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { online: false });
  await rig.service.create({ group: "g1" });

  const receipt = await rig.service.addMember({ group: "g1", member: "A1" });
  assert.equal(receipt.member.sessionId, "s-a");
  assert.equal(receipt.member.alias, "A1");
  assert.equal(receipt.group.memberCount, 1);

  await assertGroupError(
    () => rig.service.addMember({ group: "g1", member: "A1" }),
    "conflict",
  );
  await assertGroupError(
    () => rig.service.addMember({ group: "g1", member: "s-b" }),
    "offline",
  );
  await assertGroupError(
    () => rig.service.addMember({ group: "missing", member: "A1" }),
    "missing",
  );
});

test("remove-member: 移除成员并一并摘掉连接, 记录保留", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  rig.channel.addTarget("s-b");
  await rig.service.create({ group: "g1", members: ["s-a", "s-b"] });
  await rig.service.connect({
    group: "g1",
    member: "s-a",
    mode: "peer",
    initiator: "s-b",
  });
  assert.equal((await rig.service.settle({ group: "g1" })).members.length, 2);

  const receipt = await rig.service.removeMember({
    group: "g1",
    member: "s-a",
  });
  assert.equal(receipt.member.sessionId, "s-a");
  assert.equal(receipt.group.memberCount, 1);
  assert.equal(receipt.group.connections.length, 0, "连接随成员一并摘掉");

  await assertGroupError(
    () => rig.service.removeMember({ group: "g1", member: "s-a" }),
    "missing",
  );
});

test("close: 幂等标记关闭, 关闭后写操作回 closed", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  await rig.service.create({ group: "g1", members: ["s-a"] });

  const first = await rig.service.close({ group: "g1" });
  assert.equal(first.changed, true);
  assert.equal(first.group.closed, true);
  assert.ok(first.group.closedAt !== undefined);

  const second = await rig.service.close({ group: "g1" });
  assert.equal(second.changed, false);

  await assertGroupError(
    () => rig.service.addMember({ group: "g1", member: "s-a" }),
    "closed",
  );
  await assertGroupError(
    () =>
      rig.service.instruct({ group: "g1", member: "s-a", instruction: "x" }),
    "closed",
  );
});

test("未登记组名: 报错并列出已登记组名", async () => {
  const rig = makeService();
  await rig.service.create({ group: "alpha" });
  await rig.service.create({ group: "beta" });
  await assert.rejects(
    () => rig.service.settle({ group: "gamma" }),
    (error: unknown) => {
      assert.ok(error instanceof GroupError);
      assert.equal(error.code, "missing");
      assert.match(error.message, /已登记的组: alpha \/ beta/u);
      return true;
    },
  );
});

test("spawnAvailable: 有 cSpawn 判可用, 缺面判不可用", () => {
  assert.equal(makeService().service.spawnAvailable(), true);
  assert.equal(
    makeService({ withSpawn: false }).service.spawnAvailable(),
    false,
  );
});

test("dispose: 清空组登记表且幂等", async () => {
  const rig = makeService();
  await rig.service.create({ group: "g1" });
  rig.service.dispose();
  rig.service.dispose();
  assert.deepEqual(rig.service.names(), []);
  assert.equal(rig.service.disposed, true);
});
