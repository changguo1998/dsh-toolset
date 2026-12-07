/**
 * 用例：连接（`CGroupService.connect`）。
 *
 * 判据: `master-slave` 用显式 `master` 当主方; 缺 `master` 时取工具上下文的发起者并置
 *   `masterDefaulted`; `peer` 的发起者取工具上下文; 缺发起者回 `invalid`; 主方不在组回
 *   `missing`; 同一成员同类连接重复回 `conflict`; 两端相同回 `invalid`。口径见
 *   `IMPLEMENTATION.md` 5.0.2 第 12 条（connect 的主方可选, 缺省由发起者充当）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { GroupError } from "../src/types.ts";
import { makeService } from "./helpers/fakes.ts";

/** 断言抛 `GroupError` 且类别匹配。 */
async function assertGroupError(
  fn: () => Promise<unknown>,
  code: string,
): Promise<GroupError> {
  try {
    await fn();
  } catch (error) {
    assert.ok(
      error instanceof GroupError,
      `应为 GroupError, 实际 ${String(error)}`,
    );
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`未抛错, 期望 ${code}`);
}

/** 造一个三人组（发起者是 root）。 */
async function makeGroup() {
  const rig = makeService();
  rig.channel.addTarget("s-root", { alias: "root" });
  rig.channel.addTarget("s-a", { alias: "A1" });
  rig.channel.addTarget("s-b", { alias: "A2" });
  await rig.service.create({
    group: "g1",
    members: ["s-root", "s-a", "s-b"],
  });
  return rig;
}

test("connect: 主从显式主方", async () => {
  const rig = await makeGroup();
  const receipt = await rig.service.connect({
    group: "g1",
    member: "A1",
    mode: "master-slave",
    master: "s-root",
  });
  assert.equal(receipt.connection.kind, "master-slave");
  assert.equal(receipt.connection.member, "s-a");
  assert.equal(receipt.connection.other, "s-root");
  assert.equal(receipt.masterDefaulted, false);
  assert.equal(receipt.group.connections.length, 1);
});

test("connect: 主从缺省主方取发起连接者", async () => {
  const rig = await makeGroup();
  const receipt = await rig.service.connect({
    group: "g1",
    member: "s-a",
    mode: "master-slave",
    initiator: "s-root",
  });
  assert.equal(receipt.connection.other, "s-root");
  assert.equal(receipt.masterDefaulted, true);
  assert.equal(receipt.connection.member, "s-a");
});

test("connect: 平等连接以发起者为另一端", async () => {
  const rig = await makeGroup();
  const receipt = await rig.service.connect({
    group: "g1",
    member: "A1",
    mode: "peer",
    initiator: "s-b",
  });
  assert.equal(receipt.connection.kind, "peer");
  assert.equal(receipt.connection.member, "s-a");
  assert.equal(receipt.connection.other, "s-b");
  assert.equal(receipt.masterDefaulted, false);
});

test("connect: 缺 master 且无发起者回 invalid", async () => {
  const rig = await makeGroup();
  const error = await assertGroupError(
    () =>
      rig.service.connect({ group: "g1", member: "s-a", mode: "master-slave" }),
    "invalid",
  );
  assert.match(error.message, /缺主方/u);
  await assertGroupError(
    () => rig.service.connect({ group: "g1", member: "s-a", mode: "peer" }),
    "invalid",
  );
});

test("connect: 主方不在组回 missing, 两端相同与重复连接报错", async () => {
  const rig = await makeGroup();
  rig.channel.addTarget("s-outsider");
  await assertGroupError(
    () =>
      rig.service.connect({
        group: "g1",
        member: "s-a",
        mode: "master-slave",
        master: "s-outsider",
      }),
    "missing",
  );
  await assertGroupError(
    () =>
      rig.service.connect({
        group: "g1",
        member: "s-a",
        mode: "peer",
        initiator: "s-a",
      }),
    "invalid",
  );

  await rig.service.connect({
    group: "g1",
    member: "s-a",
    mode: "master-slave",
    master: "s-root",
  });
  await assertGroupError(
    () =>
      rig.service.connect({
        group: "g1",
        member: "s-a",
        mode: "master-slave",
        master: "s-root",
      }),
    "conflict",
  );
  // 主从与平等可并存: 换个方式仍然可以建。
  const peer = await rig.service.connect({
    group: "g1",
    member: "s-a",
    mode: "peer",
    initiator: "s-b",
  });
  assert.equal(peer.connection.kind, "peer");
});
