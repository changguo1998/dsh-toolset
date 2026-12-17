// TUI/tests/status-column-session-reset.test.ts — 状态列五块接线审计的待修项（批 4）
//
// 覆盖（BACKLOG「状态列显示的信息需要更新」的 ②、③、⑤ 与 7 项待验证里的三条口径）：
//  - ②：`cFlow.status` 读失败（无任务树）时 flow-track 不残留为绿、靶子符号回落「无目标」；
//  - 待验证「Agents 非数组回执会误清空」：非数组回执按读失败处理，不清空既有行集；
//  - 待验证「状态列隐藏时仍每拍探测」：`enabled()` 为假时不读服务；
//  - 待验证「statusColumnScroll 切会话不复位」：会话切换 / 恢复时滚动位与快照归零。

import { test } from "node:test";
import assert from "node:assert/strict";

import { createStatusColumnProbe } from "../src/app/runtime/status-column.ts";
import { initialState } from "../src/app/state/initial.ts";
import { reduceState } from "../src/app/state/reducer.ts";
import type { StatusExtras } from "../src/app/state.ts";

const settle = (turns = 6): Promise<void> =>
  new Promise((resolve) => {
    let left = turns;
    const step = (): void => {
      if (left-- <= 0) resolve();
      else queueMicrotask(step);
    };
    queueMicrotask(step);
  });

test("② cFlow 读失败：flow-track 置假、靶子符号回落 none", async () => {
  const tracks: boolean[] = [];
  const targets: string[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () => Promise.reject(new Error("c-flow: 还没有任务树")),
    }),
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: () => undefined,
    applyFlowTrack: (enabled) => tracks.push(enabled),
    applyTaskTarget: (state) => targets.push(state),
  });
  probe.tick();
  await settle();
  assert.deepEqual(tracks, [false], "读失败也必须落一次 false，避免残留绿");
  assert.deepEqual(targets, ["none"]);
  probe.dispose();
});

test("待验证：Agents 非数组回执不清空既有行集", async () => {
  const applied: string[][] = [];
  const probe = createStatusColumnProbe({
    readSubagents: () => ({
      listDescendants: () => Promise.resolve({ notAnArray: true }),
    }),
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: (_sessionId, agents) =>
      applied.push(agents.map((row) => row.label)),
  });
  probe.tick();
  await settle();
  assert.deepEqual(applied, [], "形状不符时不落状态");
  probe.dispose();
});

test("状态列隐藏时只刷标题栏符号，不探测状态列快照", async () => {
  let calls = 0;
  let visible = false;
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () => {
        calls += 1;
        return Promise.resolve({ tree: [] });
      },
    }),
    enabled: () => visible,
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  probe.tick();
  await settle();
  assert.equal(calls, 1, "隐藏时仍读一次 cFlow 供标题栏靶子 / flow-track 更新");
  visible = true;
  probe.tick();
  await settle();
  assert.equal(calls, 2, "可见后恢复完整探测");
  probe.dispose();
});

test("待验证：会话切换 / 识别时状态列滚动位与快照归零", () => {
  const extras: StatusExtras = {
    task: { active: 1, total: 1, stack: [{ title: "a", status: "pending" }] },
  };
  const base = {
    ...initialState(),
    statusColumnScroll: 7,
    statusExtras: extras,
    flowTrackEnabled: true,
  } as never;
  const switched = reduceState(base, {
    type: "session-switch",
    id: "s2",
    title: "新会话",
  });
  assert.equal(switched.statusColumnScroll, 0);
  assert.equal(switched.statusExtras, undefined);
  assert.equal(switched.flowTrackEnabled, false);

  const identified = reduceState(
    { ...(base as object), statusColumnScroll: 3 } as never,
    {
      type: "session-identify",
      id: "s3",
      title: "恢复",
    },
  );
  assert.equal(identified.statusColumnScroll, 0);
  assert.equal(identified.statusExtras, undefined);
  assert.equal(identified.flowTrackEnabled, false);
});
