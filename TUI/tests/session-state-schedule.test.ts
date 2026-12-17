// TUI/tests/session-state-schedule.test.ts — 会话状态快照的 400ms 合并落盘与恢复计划
//
// 快照本体读写（路径、损坏丢弃、旧字段丢弃）在 `session-ui-state.test.ts`；本文件只测
// 7c 新增的两块：
//   1. `theme` / `lowerPanes` 新字段的解析与「恢复计划」的可识别性；
//   2. `createSessionStateSaver`：400ms 合并、切换前 flush、dispose 落盘、写失败静默。

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readSessionUiState,
  SESSION_UI_STATE_FILE,
  SESSION_UI_STATE_VERSION,
} from "../src/app/adapter/session-ui-state.ts";
import {
  createSessionStateSaver,
  restoreOfSnapshot,
  snapshotOfState,
  SESSION_STATE_SAVE_MS,
  type SessionStateIO,
} from "../src/app/runtime/session-state.ts";
import { initialState, reduceState } from "../src/app/state.ts";

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "tui-state-"));
}

function sessionDir(root: string, id: string): string {
  const dir = join(root, "project-slug", id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("新字段：theme 与 lowerPanes 落盘后能读回", () => {
  const root = tempRoot();
  try {
    const dir = sessionDir(root, "session-a");
    writeFileSync(
      join(dir, SESSION_UI_STATE_FILE),
      JSON.stringify({
        version: SESSION_UI_STATE_VERSION,
        theme: "light",
        statusColumn: false,
        lowerPanes: true,
        symbolUnify: false,
      }),
      "utf8",
    );
    const read = readSessionUiState("session-a", [root]);
    assert.equal(read?.theme, "light");
    assert.equal(read?.lowerPanes, true);
    assert.deepEqual(restoreOfSnapshot(read), {
      themeId: "light",
      statusColumn: false,
      lowerPanes: true,
      symbolUnify: false,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("恢复计划：不可识别主题丢弃，其余字段照常", () => {
  assert.deepEqual(restoreOfSnapshot(undefined), {});
  assert.deepEqual(
    restoreOfSnapshot({ version: 1, theme: "solarized", statusColumn: false }),
    { statusColumn: false },
  );
});

test("snapshotOfState：无模型/模式时只收四项本地开关", () => {
  const state = {
    ...initialState("light"),
    statusColumnVisible: false,
    symbolUnify: false,
  };
  assert.deepEqual(snapshotOfState(state), {
    version: 1,
    theme: "light",
    statusColumn: false,
    lowerPanes: state.lowerPanesVisible,
    symbolUnify: false,
  });
});

test("snapshotOfState：当前会话有模型/模式/策略时一并收作日志缺失兜底", () => {
  let state = reduceState(initialState("dark"), {
    type: "session-switch",
    id: "session-1",
    title: "t",
  });
  state = reduceState(state, {
    type: "model-selection",
    sessionId: "session-1",
    provider: "p",
    model: "m",
    reasoningEffort: "high",
  });
  state = reduceState(state, {
    type: "mode",
    sessionId: "session-1",
    kind: "plan",
    value: "on",
  });
  state = reduceState(state, {
    type: "mode",
    sessionId: "session-1",
    kind: "sandbox",
    value: "workspace-write",
  });
  state = reduceState(state, {
    type: "mode",
    sessionId: "session-1",
    kind: "permission",
    value: "auto",
  });
  state = reduceState(state, {
    type: "approval-policy",
    sessionId: "session-1",
    policy: "never",
  });
  assert.deepEqual(snapshotOfState(state), {
    version: 1,
    model: { provider: "p", model: "m", reasoningEffort: "high" },
    theme: "dark",
    statusColumn: true,
    lowerPanes: state.lowerPanesVisible,
    symbolUnify: state.symbolUnify,
    modes: {
      plan: "on",
      sandbox: "workspace-write",
      permission: "auto",
      policy: "never",
    },
  });
});

test("调度器：合并窗口内多次变更只落一次盘，取最后一次", async () => {
  const writes: { sessionId: string; state: unknown }[] = [];
  const io: SessionStateIO = {
    read: () => undefined,
    write: (sessionId, snapshot) => {
      writes.push({ sessionId, state: snapshot });
    },
  };
  const saver = createSessionStateSaver({ io, delayMs: 5 });
  saver.schedule("session-a", initialState("dark"));
  saver.schedule("session-a", initialState("light"));
  assert.equal(writes.length, 0, "合并窗口内不落盘");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(writes.length, 1);
  assert.equal(writes[0]?.sessionId, "session-a");
  assert.equal((writes[0]?.state as { theme?: string }).theme, "light");
  saver.dispose();
});

test("调度器：flush 立即落盘（切换会话前），dispose 也落盘", () => {
  const writes: string[] = [];
  const io: SessionStateIO = {
    read: () => undefined,
    write: (sessionId) => {
      writes.push(sessionId);
    },
  };
  const saver = createSessionStateSaver({ io, delayMs: 10_000 });
  saver.schedule("session-a", initialState("dark"));
  saver.flush();
  assert.deepEqual(writes, ["session-a"], "flush 不等合并窗口");
  saver.flush();
  assert.deepEqual(writes, ["session-a"], "无待写时 flush 是 no-op");
  saver.schedule("session-b", initialState("dark"));
  saver.dispose();
  assert.deepEqual(writes, ["session-a", "session-b"]);
});

test("调度器：写失败与读失败都静默降级；空会话 id 不登记", () => {
  const io: SessionStateIO = {
    read: () => {
      throw new Error("读失败");
    },
    write: () => {
      throw new Error("磁盘不可写");
    },
  };
  const saver = createSessionStateSaver({ io, delayMs: 1 });
  saver.schedule(null, initialState("dark"));
  saver.schedule("", initialState("dark"));
  saver.schedule("session-a", initialState("dark"));
  assert.doesNotThrow(() => saver.flush());
  assert.equal(saver.read("session-a"), undefined, "读失败按无快照处理");
  saver.dispose();
});

test("合并窗口常量：400ms（旧代口径）", () => {
  assert.equal(SESSION_STATE_SAVE_MS, 400);
});
