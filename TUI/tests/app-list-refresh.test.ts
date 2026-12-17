// TUI/tests/app-list-refresh.test.ts — 列表面板保鲜定时（旧代 `/agents` 2 秒重拉）
//
// 口径：面板打开期间按间隔重拉数据并覆盖行；面板关闭 / 换 kind 后定时器自行退场；
// 上一次重拉未回不叠发；重拉失败保持旧行不提示（内容只是陈旧，不是错误）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  startPanelKeepalive,
  LIST_PANEL_REFRESH_MS,
} from "../src/app/runtime/list-panels.ts";
import type { ListPanelHost } from "../src/app/runtime/list-panels.ts";
import type { AppState } from "../src/app/state.ts";
import { initialState } from "../src/app/state.ts";
import type { CommandPanelRow } from "../src/app/adapter/types.ts";
import { createTestApp } from "./helpers/appHarness.ts";

/** 等宏任务（定时器 / 去抖）走完。 */
function settle(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 输入一行字（逐键，与真机同路）。 */
function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

test("保鲜间隔常量：2000ms（旧代口径）", () => {
  assert.equal(LIST_PANEL_REFRESH_MS, 2000);
});

test("面板打开期间按间隔重拉并覆盖行", async () => {
  const loads: number[] = [];
  const data: CommandPanelRow[][] = [];
  let state = initialState("dark");
  state = {
    ...state,
    commandPanel: { kind: "agents", index: 0, rows: [] },
  } as AppState;
  const host: ListPanelHost = {
    getState: () => state,
    dispatch: (action) => {
      if (action.type === "command-panel-data") data.push([...action.rows]);
    },
    notice: () => {},
    pageRows: () => 1,
    available: () => true,
    load: () => {
      loads.push(loads.length);
      return Promise.resolve([
        { title: `第 ${loads.length} 次`, kind: "agents" } as CommandPanelRow,
      ]);
    },
  };
  const timers: (() => void)[] = [];
  const stop = startPanelKeepalive("agents", "", host, {
    intervalMs: 5,
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelSchedule: (handle) => {
      timers[(handle as number) - 1] = () => {};
    },
  });
  // 手动跑两拍：每拍一次 load + 一次 data
  timers[0]!();
  await Promise.resolve();
  await Promise.resolve();
  timers[0]!();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(loads.length, 2);
  assert.equal(data.length, 2);
  assert.equal(data[1]?.[0]?.title, "第 2 次");
  stop();
});

test("面板关闭后定时器自动退场（不再重拉）", async () => {
  let state = initialState("dark");
  state = {
    ...state,
    commandPanel: { kind: "agents", index: 0, rows: [] },
  } as AppState;
  let loads = 0;
  const host: ListPanelHost = {
    getState: () => state,
    dispatch: () => {},
    notice: () => {},
    pageRows: () => 1,
    available: () => true,
    load: () => {
      loads += 1;
      return Promise.resolve([]);
    },
  };
  const timers: (() => void)[] = [];
  startPanelKeepalive("agents", "", host, {
    intervalMs: 5,
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelSchedule: (handle) => {
      timers[(handle as number) - 1] = () => {};
    },
  });
  // 关闭面板：kind 变 null → 定时器停
  state = { ...state, commandPanel: null } as AppState;
  timers[0]!();
  await Promise.resolve();
  assert.equal(loads, 0, "面板已关，不重拉");
});

test("换了 kind：不覆盖新面板的行", async () => {
  let state = initialState("dark");
  state = {
    ...state,
    commandPanel: { kind: "agents", index: 0, rows: [] },
  } as AppState;
  const data: CommandPanelRow[][] = [];
  const host: ListPanelHost = {
    getState: () => state,
    dispatch: (action) => {
      if (action.type === "command-panel-data") data.push([...action.rows]);
    },
    notice: () => {},
    pageRows: () => 1,
    available: () => true,
    load: () => Promise.resolve([{ title: "旧面板行" } as CommandPanelRow]),
  };
  const timers: (() => void)[] = [];
  startPanelKeepalive("agents", "", host, {
    intervalMs: 5,
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelSchedule: () => {},
  });
  // 换到 task 面板：agents 的保鲜定时不再写行
  state = {
    ...state,
    commandPanel: { kind: "task", index: 0, rows: [] },
  } as AppState;
  timers[0]!();
  await Promise.resolve();
  assert.equal(data.length, 0, "kind 不匹配即丢弃");
});

test("重拉失败：保持旧行、不提示（内容陈旧不算错误）", async () => {
  let state = initialState("dark");
  state = {
    ...state,
    commandPanel: { kind: "agents", index: 0, rows: [] },
  } as AppState;
  const notices: string[] = [];
  const host: ListPanelHost = {
    getState: () => state,
    dispatch: () => {},
    notice: (text) => notices.push(text),
    pageRows: () => 1,
    available: () => true,
    load: () => Promise.reject(new Error("服务抖动")),
  };
  const timers: (() => void)[] = [];
  startPanelKeepalive("agents", "", host, {
    intervalMs: 5,
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelSchedule: () => {},
  });
  timers[0]!();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(notices, []);
});

test("overlap 保护：上一次重拉未回时不叠发", async () => {
  let state = initialState("dark");
  state = {
    ...state,
    commandPanel: { kind: "agents", index: 0, rows: [] },
  } as AppState;
  let loads = 0;
  let release: ((rows: CommandPanelRow[]) => void) | undefined;
  const host: ListPanelHost = {
    getState: () => state,
    dispatch: () => {},
    notice: () => {},
    pageRows: () => 1,
    available: () => true,
    load: () => {
      loads += 1;
      return new Promise<CommandPanelRow[]>((resolve) => {
        release = resolve;
      });
    },
  };
  const timers: (() => void)[] = [];
  startPanelKeepalive("agents", "", host, {
    intervalMs: 5,
    schedule: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelSchedule: () => {},
  });
  timers[0]!();
  timers[0]!();
  await Promise.resolve();
  assert.equal(loads, 1, "在途时不叠发");
  release?.([]);
  await Promise.resolve();
  timers[0]!();
  await Promise.resolve();
  assert.equal(loads, 2, "回执到达后可再发");
});

test("App 接线：打开面板起保鲜定时，Esc 关面板后停（不再重拉）", async () => {
  let loads = 0;
  const flow = {
    status: () => {
      loads += 1;
      return [];
    },
  };
  const { app, press, flush } = createTestApp({
    cFlow: () => flow,
    panelRefreshMs: 10,
  });
  typeLine(press, "/task");
  press("enter");
  await flush();
  await settle(30);
  assert.ok(loads >= 2, `打开期间定时重拉（实际 ${loads} 次）`);
  const afterOpen = loads;
  press("escape");
  await flush();
  await settle(30);
  assert.equal(loads, afterOpen, "面板关闭后不再重拉");
  app.dispose({ exit: false });
});

test("App 接线：panelRefreshMs=0 关闭保鲜定时（只拉一次）", async () => {
  let loads = 0;
  const flow = {
    status: () => {
      loads += 1;
      return [];
    },
  };
  const { app, press, flush } = createTestApp({
    cFlow: () => flow,
    panelRefreshMs: 0,
  });
  // 状态行首拍会读 cFlow 供标题栏；只断言 /task 打开后的增量
  const before = loads;
  typeLine(press, "/task");
  press("enter");
  await flush();
  await settle(30);
  assert.equal(loads - before, 1, "定时关闭时打开只拉一次");
  app.dispose({ exit: false });
});
