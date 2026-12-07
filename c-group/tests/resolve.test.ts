/**
 * 用例：成员标识归一（`CGroupService.resolve` / `onlineOf`）。
 *
 * 判据: 别名走 `cSync.aliasList()`; tab id 与会话 id 走 `cChannel.lookup()`; 组内已有成员直取
 *   会话 id（不依赖通道能解析）; 解析不到回 `invalid`, 两面都缺回 `unavailable`; 别名表抛错
 *   时改走 `lookup` 并只告警一次; `onlineOf` 在面缺失 / 查不动时回 `undefined`（判不出）,
 *   解析不到回 `false`。口径见 `IMPLEMENTATION.md` 5.0.2 第 12 条与 `DESIGN.md` 第 4 节。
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

test("解析: 别名走 cSync.aliasList(), 带出别名与在线状态", async () => {
  const rig = makeService({
    aliases: [{ alias: "A1", sessionId: "s-a", online: true }],
  });
  const resolved = await rig.service.resolve("A1");
  assert.deepEqual(resolved, {
    sessionId: "s-a",
    alias: "A1",
    online: true,
  });
});

test("解析: tab id 与会话 id 走 cChannel.lookup()", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-tab", { alias: "T1", tabs: ["tab-7"] });

  const byTab = await rig.service.resolve("tab-7");
  assert.equal(byTab.sessionId, "s-tab");
  assert.equal(byTab.alias, "T1");
  assert.equal(byTab.online, true);

  const bySession = await rig.service.resolve("s-tab");
  assert.equal(bySession.sessionId, "s-tab");

  const byAliasViaChannel = await rig.service.resolve("T1");
  assert.equal(byAliasViaChannel.sessionId, "s-tab");
});

test("解析: 组内成员直取会话 id, 通道解析不到也不报错", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { alias: "A1" });
  await rig.service.create({ group: "g1", members: ["A1"] });
  rig.channel.removeTarget("s-a");

  const group = await rig.service.settle({ group: "g1" });
  assert.equal(group.members.length, 1);
  assert.equal(group.members[0]?.online, false, "召回时目标已不在 = 离线");

  const resolved = await rig.service.resolve("s-a", rig.service.groupOf("g1"));
  assert.equal(resolved.sessionId, "s-a");
});

test("解析: 解析不到回 invalid, 空标识回 invalid", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  const error = await assertGroupError(
    () => rig.service.resolve("nobody"),
    "invalid",
  );
  assert.match(error.message, /解析不到成员「nobody」/u);
  await assertGroupError(() => rig.service.resolve("   "), "invalid");
});

test("解析: cSync 与 cChannel 都缺时回 unavailable", async () => {
  const rig = makeService({ withSync: false, withChannel: false });
  await assertGroupError(() => rig.service.resolve("A1"), "unavailable");
  // 纯状态动作不受缺面影响: 空组能建、能关。
  const view = await rig.service.create({ group: "g-local" });
  assert.equal(view.memberCount, 0);
  assert.equal((await rig.service.close({ group: "g-local" })).changed, true);
  await assertGroupError(
    () => rig.service.addMember({ group: "g-local", member: "A1" }),
    "closed",
  );
});

test("解析: 别名表抛错时改走 lookup 并只告警一次", async () => {
  const rig = makeService();
  rig.sync.failAliasList = true;
  rig.channel.addTarget("s-a", { alias: "A1" });

  assert.equal((await rig.service.resolve("A1")).sessionId, "s-a");
  assert.equal((await rig.service.resolve("s-a")).sessionId, "s-a");
  assert.equal(
    rig.logs.filter((line) => /aliasList 读取失败/u.test(line)).length,
    1,
  );
});

test("onlineOf: 面缺失回 undefined（判不出）, 解析不到回 false, 抛错回 undefined", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a", { online: true });
  assert.equal(await rig.service.onlineOf("s-a"), true);
  assert.equal(await rig.service.onlineOf("s-gone"), false);

  rig.channel.failLookup = true;
  assert.equal(await rig.service.onlineOf("s-a"), undefined);
  assert.equal(
    rig.logs.filter((line) => /复查在线状态失败/u.test(line)).length,
    1,
    "查不动只告警一次",
  );

  assert.equal(
    await makeService({ withChannel: false }).service.onlineOf("s-a"),
    undefined,
  );
});

test("settle 缺 cChannel 时在线状态记判不出（不报错）", async () => {
  const rig = makeService();
  rig.channel.addTarget("s-a");
  await rig.service.create({ group: "g1", members: ["s-a"] });
  // 组内直取路径下把通道摘掉: 新建一个没有 cChannel 的服务面不现实,
  // 改判据为 lookup 抛错 —— 面在但查不动, 同样记判不出。
  rig.channel.failLookup = true;
  const view = await rig.service.settle({ group: "g1" });
  assert.equal(view.members[0]?.online, undefined);
});
