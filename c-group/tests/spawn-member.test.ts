/**
 * 批 6-a 用例：`add-member` 带 `spawn: true` 时「拉起即入组」。
 *
 * 判据（`PACKAGES.md` 第 18 节「成员来源: 已在线会话, 或经 cSpawn 拉起」）:
 * - 成员不在线且没给 `spawn` → 仍回 `offline` 错误（行为不变）；
 * - 给了 `spawn: true`：先调 `cSpawn.spawn`，再轮询 `cSync.aliasList` 取新会话并入组；
 * - 拉起后等不到上报 → 回 `unavailable` 且正文写明 tab id（成员未入组）；
 * - `cSpawn` 缺面 → 回 `unavailable`；拉起抛错 → 回 `unavailable` 并带原因。
 *
 * 边界: 手控时钟 + 假 cSync / 假 cSpawn，不起宿主进程。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { CGroupService } from "../src/service.ts";
import type { GroupErrorCode } from "../src/types.ts";
import { makeService } from "./helpers/fakes.ts";

/** 造一个只有 3 次轮询余量的服务（等待 600ms、每步 200ms）。 */
function makeSpawnRig(
  options: { withSpawn?: boolean } = {},
): ReturnType<typeof makeService> {
  const rig = makeService(options);
  // 缩短拉起等待，避免用例真等
  const service = new CGroupService({
    config: rig.config,
    warn: (message: string) => rig.logs.push(message),
    warnOnce: Object.assign(
      (_key: string, message: string) => rig.logs.push(message),
      { count: (): number => rig.logs.length },
    ),
    getSync: () => rig.sync,
    getChannel: () => rig.channel,
    getSpawn: () => (options.withSpawn === false ? undefined : rig.spawn),
    sleep: (ms: number) => rig.clock.sleep(ms),
    now: () => rig.clock.now(),
    spawnWaitMs: 600,
    spawnIntervalMs: 200,
  });
  return { ...rig, service };
}

test("不在线又没给 spawn：仍回 offline（解析不到时仍回 invalid）", async () => {
  const rig = makeSpawnRig();
  await rig.service.create({ group: "g" });
  await assert.rejects(
    rig.service.addMember({ group: "g", member: "sess-x" }),
    (error: { code?: GroupErrorCode }) =>
      error.code === "offline" || error.code === "invalid",
  );
  assert.deepEqual(rig.spawn.calls, [], "不该拉起");
});

test("spawn: true：拉起后按新上报的会话入组", async () => {
  const rig = makeSpawnRig();
  await rig.service.create({ group: "g" });
  rig.spawn.onSpawn = () => {
    rig.sync.aliases.push({
      alias: "tui-new",
      sessionId: "sess-new",
      online: true,
    });
  };
  const receipt = await rig.service.addMember({
    group: "g",
    member: "tui-new",
    spawn: true,
    model: "m1",
  });
  assert.equal(receipt.member.sessionId, "sess-new");
  assert.equal(receipt.member.alias, "tui-new");
  assert.equal(rig.spawn.calls.length, 1);
  assert.deepEqual(rig.spawn.calls[0], { model: "m1" });
});

test("拉起后等不到上报：回 unavailable 且写明 tab id，成员不入组", async () => {
  const rig = makeSpawnRig();
  const view = await rig.service.create({ group: "g" });
  rig.spawn.tabId = "tab-9";
  await assert.rejects(
    rig.service.addMember({ group: "g", member: "sess-x", spawn: true }),
    (error: { code?: GroupErrorCode; message?: string }) =>
      error.code === "unavailable" && /tab-9/.test(error.message ?? ""),
  );
  const after = rig.service.groupOf("g");
  assert.equal(after?.members.size, view.memberCount, "成员数不变");
});

test("cSpawn 缺面：回 unavailable", async () => {
  const rig = makeSpawnRig({ withSpawn: false });
  await rig.service.create({ group: "g" });
  await assert.rejects(
    rig.service.addMember({ group: "g", member: "sess-x", spawn: true }),
    (error: { code?: GroupErrorCode }) => error.code === "unavailable",
  );
});

test("拉起抛错：回 unavailable 并带原始原因", async () => {
  const rig = makeSpawnRig();
  await rig.service.create({ group: "g" });
  rig.spawn.fail = true;
  await assert.rejects(
    rig.service.addMember({ group: "g", member: "sess-x", spawn: true }),
    (error: { code?: GroupErrorCode; message?: string }) =>
      error.code === "unavailable" && /通道不可用/.test(error.message ?? ""),
  );
});
