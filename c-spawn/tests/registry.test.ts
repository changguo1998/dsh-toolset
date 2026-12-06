/**
 * 任务 5 用例：进程内登记表。
 *
 * 判据: 记录字段与 `starting` / `ready` / `unclaimed` / `closed` 状态机; 按会话 id / 别名 /
 * tab id 三路反查; `kill` 后读不到、卸载清空。口径见 `PLAN.md` 第 2 节第 5 条。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { RECORD_STATES, SpawnRegistry } from "../src/registry.ts";

/** 建一条 `starting` 记录并回登记表。 */
function seeded(): SpawnRegistry {
  const registry = new SpawnRegistry();
  registry.add({ tabId: "tab-1", paneId: "pane-1", startedAt: 1_000 });
  return registry;
}

test("新增记录: 状态从 starting 起, 可选 pid 与 cwd 只在给了才有", () => {
  const registry = new SpawnRegistry();
  const record = registry.add({
    tabId: "tab-1",
    paneId: "pane-1",
    startedAt: 1_000,
    pid: 4242,
    cwd: "/tmp/work",
  });
  assert.equal(record.state, "starting");
  assert.equal(record.tabId, "tab-1");
  assert.equal(record.paneId, "pane-1");
  assert.equal(record.pid, 4242);
  assert.equal(record.cwd, "/tmp/work");
  assert.equal(record.startedAt, 1_000);
  assert.deepEqual(registry.get("tab-1"), record);

  const bare = new SpawnRegistry().add({
    tabId: "tab-2",
    paneId: "pane-2",
    startedAt: 2_000,
  });
  assert.equal("pid" in bare, false);
  assert.equal("cwd" in bare, false);
});

test("状态机: 四个状态都在清单里, ready 回填会话 id 与别名, unclaimed 留原因", () => {
  assert.deepEqual([...RECORD_STATES], [
    "starting",
    "ready",
    "unclaimed",
    "closed",
  ]);

  const registry = seeded();
  const ready = registry.markReady("tab-1", {
    sessionId: "session-1",
    alias: "w1",
  });
  assert.equal(ready?.state, "ready");
  assert.equal(ready?.sessionId, "session-1");
  assert.equal(ready?.alias, "w1");
  assert.equal(registry.get("tab-1")?.state, "ready");

  const unclaimed = registry.markUnclaimed("tab-1", "就绪超时");
  assert.equal(unclaimed?.state, "unclaimed");
  assert.equal(unclaimed?.reason, "就绪超时");
});

test("状态机: 对已移出的记录改状态回 undefined（不制造幽灵记录）", () => {
  const registry = seeded();
  registry.close("tab-1");
  assert.equal(registry.markReady("tab-1", { sessionId: "s" }), undefined);
  assert.equal(registry.markUnclaimed("tab-1", "原因"), undefined);
  assert.equal(registry.get("tab-1"), undefined);
});

test("三路反查: 会话 id 优先, 其次别名, 最后 tab id", () => {
  const registry = new SpawnRegistry();
  registry.add({ tabId: "tab-1", paneId: "pane-1", startedAt: 1 });
  registry.add({ tabId: "tab-2", paneId: "pane-2", startedAt: 2 });
  registry.markReady("tab-1", { sessionId: "session-1", alias: "w1" });
  registry.markReady("tab-2", { sessionId: "session-2", alias: "w2" });

  assert.equal(registry.bySessionId("session-2")?.tabId, "tab-2");
  assert.equal(registry.byAlias("w1")?.tabId, "tab-1");
  assert.equal(registry.bySessionId("nope"), undefined);
  assert.equal(registry.byAlias("nope"), undefined);

  // 三者都指不同记录时按会话 id → 别名 → tab id 的次序取第一条命中
  assert.equal(
    registry.resolve({ sessionId: "session-2", alias: "w1", tabId: "tab-1" })
      ?.tabId,
    "tab-2",
  );
  assert.equal(
    registry.resolve({ alias: "w1", tabId: "tab-2" })?.tabId,
    "tab-1",
  );
  assert.equal(registry.resolve({ tabId: "tab-2" })?.tabId, "tab-2");
  assert.equal(registry.resolve({}), undefined);
  assert.equal(registry.resolve({ sessionId: "nope", tabId: "tab-2" })?.tabId, "tab-2");
});

test("关闭: 状态转 closed 后移出登记, 重复关闭回 undefined", () => {
  const registry = seeded();
  const closed = registry.close("tab-1");
  assert.equal(closed?.state, "closed");
  assert.equal(closed?.tabId, "tab-1");
  assert.equal(registry.get("tab-1"), undefined);
  assert.equal(registry.close("tab-1"), undefined);
  assert.equal(registry.liveCount(), 0);
});

test("存活计数与就绪差集基线: 按拉起先后列出, 只含已认到的会话 id", () => {
  const registry = new SpawnRegistry();
  registry.add({ tabId: "tab-1", paneId: "pane-1", startedAt: 1 });
  registry.add({ tabId: "tab-2", paneId: "pane-2", startedAt: 2 });
  assert.deepEqual(
    registry.list().map((record) => record.tabId),
    ["tab-1", "tab-2"],
  );
  assert.equal(registry.liveCount(), 2);
  assert.deepEqual(registry.sessionIds(), []);

  registry.markReady("tab-2", { sessionId: "session-2", alias: "w2" });
  assert.deepEqual(registry.sessionIds(), ["session-2"]);
  assert.equal(registry.liveCount(), 2);
});

test("卸载清空: clear 后既读不到记录也数不到存活", () => {
  const registry = seeded();
  registry.markReady("tab-1", { sessionId: "session-1", alias: "w1" });
  registry.clear();
  assert.deepEqual(registry.list(), []);
  assert.equal(registry.liveCount(), 0);
  assert.equal(registry.byAlias("w1"), undefined);
  assert.deepEqual(registry.sessionIds(), []);
});
