/**
 * 两态状态机用例（TASKS 任务 3）：初值、幂等迁移、根会话锁定与复位；心跳间隔初值与配置。
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  advanceMode,
  claimRootSession,
  createState,
  pauseMode,
  resetState,
} from "../src/state.ts";
import { DEFAULT_HEARTBEAT_INTERVAL_MS } from "../src/timer.ts";

test("初值：暂停态、非活跃、未排期、未锁定根会话，心跳间隔取缺省 10 秒", () => {
  const state = createState();
  assert.equal(state.mode, "paused");
  assert.equal(state.active, false);
  assert.equal(state.judging, false);
  assert.equal(state.heartbeatIntervalMs, DEFAULT_HEARTBEAT_INTERVAL_MS);
  assert.equal(state.heartbeatIntervalMs, 10_000);
  assert.equal(state.armed, false);
  assert.equal(state.timers.size, 0);
  assert.equal(state.rootSessionId, undefined);
  assert.equal(state.rootSession, undefined);
  assert.equal(state.lastCycleAt, undefined);
});

test("初值：可传配置缺省心跳间隔", () => {
  const state = createState(2500);
  assert.equal(state.heartbeatIntervalMs, 2500);
});

test("advance 迁移幂等：第二次起不改态", () => {
  const state = createState();
  assert.equal(advanceMode(state), true);
  assert.equal(state.mode, "automatic");
  assert.equal(advanceMode(state), false);
  assert.equal(state.mode, "automatic");
});

test("pause 迁移幂等：暂停态重复 pause 不改态", () => {
  const state = createState();
  assert.equal(pauseMode(state), false);
  assert.equal(advanceMode(state), true);
  assert.equal(pauseMode(state), true);
  assert.equal(state.mode, "paused");
  assert.equal(pauseMode(state), false);
  assert.equal(state.mode, "paused");
});

test("两态来回切换：状态只在两个取值间走", () => {
  const state = createState();
  for (let round = 0; round < 3; round += 1) {
    advanceMode(state);
    assert.equal(state.mode, "automatic");
    pauseMode(state);
    assert.equal(state.mode, "paused");
  }
});

test("根会话首次锁定，之后只认同一 id", () => {
  const state = createState();
  const session = { id: "s-root" };
  assert.equal(claimRootSession(state, "s-root", session), "locked");
  assert.equal(state.rootSessionId, "s-root");
  assert.equal(state.rootSession, session);
  assert.equal(claimRootSession(state, "s-root", session), "same");
  assert.equal(claimRootSession(state, "s-other", { id: "s-other" }), "other");
  assert.equal(state.rootSessionId, "s-root");
});

test("复位：状态回到初值且句柄集合清空", () => {
  const state = createState();
  advanceMode(state);
  state.active = true;
  state.judging = true;
  state.heartbeatIntervalMs = 3000;
  state.timers.add(() => {});
  state.armed = true;
  claimRootSession(state, "s-root", { id: "s-root" });
  state.lastCycleAt = 42;
  resetState(state);
  assert.equal(state.mode, "paused");
  assert.equal(state.active, false);
  assert.equal(state.judging, false);
  assert.equal(state.heartbeatIntervalMs, DEFAULT_HEARTBEAT_INTERVAL_MS);
  assert.equal(state.timers.size, 0);
  assert.equal(state.armed, false);
  assert.equal(state.rootSessionId, undefined);
  assert.equal(state.lastCycleAt, undefined);
});
