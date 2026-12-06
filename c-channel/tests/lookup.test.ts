/**
 * 用例：寻址（别名、会话 id、本进程登记、会话资源登记、解析不到）。
 *
 * 判据: 别名精确匹配优先; 会话 id 命中别名表; 本进程宿主 `sessions` 里有即在线; cSync 的
 *   会话资源登记在也判在线; 都解析不到回 `undefined`; 空目标抛明示例外; cSync 缺面抛未就绪。
 *   口径见 `PLAN.md` 第 2 节第 7 条与第 6 节第 5 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { lookupTarget } from "../src/lookup.ts";
import { ChannelError } from "../src/types.ts";
import { FakeCSync, FakeSessions, topSession } from "./helpers/fakes.ts";

test("寻址: 别名精确匹配, 回会话 id 与在线标志", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-2", online: true }],
  });
  const target = await lookupTarget("A1", {
    getSync: () => sync,
    getSessions: () => new FakeSessions(),
  });
  assert.deepEqual(target, { sessionId: "s-2", alias: "A1", online: true });
});

test("寻址: 会话 id 命中别名表, 与别名解析同值", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-2", online: true }],
  });
  const deps = {
    getSync: () => sync,
    getSessions: () => new FakeSessions(),
  };
  assert.deepEqual(
    await lookupTarget("s-2", deps),
    await lookupTarget("A1", deps),
  );
});

test("寻址: 别名表说不在线, 但本进程登记在时判在线", async () => {
  const sync = new FakeCSync({
    aliases: [{ alias: "A1", sessionId: "s-2", online: false }],
  });
  const target = await lookupTarget("A1", {
    getSync: () => sync,
    getSessions: () => new FakeSessions({ "s-2": topSession("s-2") }),
  });
  assert.equal(target?.online, true);
});

test("寻址: 没有别名时按本进程 sessions 判在线", async () => {
  const sync = new FakeCSync();
  const target = await lookupTarget("s-local", {
    getSync: () => sync,
    getSessions: () => new FakeSessions({ "s-local": topSession("s-local") }),
  });
  assert.deepEqual(target, { sessionId: "s-local", online: true });
});

test("寻址: 会话资源登记在也判在线（别名表没它）", async () => {
  const sync = new FakeCSync({ sessions: ["s-registered"] });
  const target = await lookupTarget("s-registered", {
    getSync: () => sync,
    getSessions: () => new FakeSessions(),
  });
  assert.deepEqual(target, { sessionId: "s-registered", online: true });
});

test("寻址: 解析不到回 undefined（不抛错）", async () => {
  const sync = new FakeCSync();
  assert.equal(
    await lookupTarget("nobody", {
      getSync: () => sync,
      getSessions: () => new FakeSessions(),
    }),
    undefined,
  );
});

test("寻址: 空目标抛明示例外", async () => {
  const sync = new FakeCSync();
  await assert.rejects(
    lookupTarget("   ", { getSync: () => sync, getSessions: () => undefined }),
    (error: unknown) =>
      error instanceof ChannelError && error.code === "invalid",
  );
});

test("寻址: cSync 缺面抛未就绪（别名表与会话登记都在 cSync 侧）", async () => {
  await assert.rejects(
    lookupTarget("A1", {
      getSync: () => undefined,
      getSessions: () => undefined,
    }),
    (error: unknown) =>
      error instanceof ChannelError &&
      error.code === "unavailable" &&
      /cSync 未就绪/u.test(error.message),
  );
});

test("寻址: 别名表读失败报未就绪, 不假装解析不到", async () => {
  const sync = new FakeCSync({ failAliasList: true });
  await assert.rejects(
    lookupTarget("A1", { getSync: () => sync, getSessions: () => undefined }),
    (error: unknown) =>
      error instanceof ChannelError &&
      error.code === "unavailable" &&
      /读别名表失败/u.test(error.message),
  );
});
