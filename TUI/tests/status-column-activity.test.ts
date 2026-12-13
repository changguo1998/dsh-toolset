// TUI/tests/status-column-activity.test.ts — 状态列 Agents 行活动样本与会话切换清空
//
// 覆盖（BACKLOG「状态列五块接线审计」的缺陷 ① 与 ④）：
//  - ①：会话切换时清掉上一会话的 Task / Todo 快照；同一会话读失败仍保留旧快照；
//  - ④：`noteToolCall` / `noteUsage` 记的会话级样本填进 Agents 行的 `work` / `tps`，
//    无样本时两个字段省略（渲染侧走缺省分支）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { agentRowsOf } from "../src/app/adapter/host-subagents.ts";
import { createStatusColumnProbe } from "../src/app/runtime/status-column.ts";
import type { StatusExtras } from "../src/app/state.ts";

/** 等几拍微任务，让探测的异步回执落状态。 */
const settle = (turns = 5): Promise<void> =>
  new Promise((resolve) => {
    let left = turns;
    const step = (): void => {
      if (left-- <= 0) resolve();
      else queueMicrotask(step);
    };
    queueMicrotask(step);
  });

const FLOW = {
  rootId: "root",
  currentNodeId: "root/a1",
  loop: { state: "paused" },
  tree: [
    { id: "root", parentId: null, goal: "做状态列", status: "pending" },
    {
      id: "root/a1",
      parentId: "root",
      goal: "接数据面",
      status: "pending",
    },
  ],
};

test("① 会话切换清空 Task / Todo 快照，同会话读失败保留旧快照", async () => {
  let sessionId = "session-1";
  let fail = true;
  const applied: (StatusExtras | undefined)[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () =>
        fail
          ? Promise.reject(new Error("c-flow: 还没有任务树"))
          : Promise.resolve(FLOW),
    }),
    sessionId: () => sessionId,
    currentExtras: () => applied.at(-1),
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: (extras) => applied.push(extras),
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });

  // 会话 1 读到任务树
  fail = false;
  probe.tick();
  await settle();
  assert.equal(applied.length, 1, "首次探测落一次快照");
  assert.deepEqual(
    applied[0]?.todo?.items.map((item) => item.title),
    ["接数据面"],
    "Todo 块取当前节点 + 同父兄弟",
  );

  // 同一会话再失败：保留旧快照，不清空
  fail = true;
  probe.tick();
  await settle();
  assert.equal(applied.length, 1, "同会话读失败不清空既有快照");

  // 切到会话 2：先清空，再按会话 2 的结果落状态
  sessionId = "session-2";
  probe.tick();
  await settle();
  assert.equal(applied.length, 2, "会话切换先清空一次");
  assert.equal(applied[1], undefined, "清空为 undefined（不渲染上一会话的树）");
  probe.dispose();
});

test("④ agentRowsOf 按活动样本填 work / tps，无样本时省略", () => {
  const entries = [
    { id: "sub-1", depth: 1, activity: "running", label: "子代理一" },
    { id: "sub-2", depth: 1, activity: "running", label: "子代理二" },
  ];
  const rows = agentRowsOf(entries, new Map([["sub-1", "tui-a"]]), {
    lastTool: new Map([["sub-1", "read foo.ts"]]),
    rate: new Map([["sub-1", 6]]),
  });
  assert.deepEqual(rows[0], {
    id: "sub-1",
    label: "子代理一",
    status: "running",
    alias: "tui-a",
    work: "read foo.ts",
    tps: 6,
  });
  assert.deepEqual(rows[1], {
    id: "sub-2",
    label: "子代理二",
    status: "running",
  });
  // 不传活动样本：行为与之前一致（不填两个字段）
  assert.deepEqual(agentRowsOf(entries, new Map())[0], {
    id: "sub-1",
    label: "子代理一",
    status: "running",
  });
});

test("④ noteToolCall / noteUsage 的样本进 Agents 行（tps 由相邻用量估算）", async () => {
  const entries = [{ id: "sub-1", depth: 1, activity: "running", label: "子" }];
  let applied: readonly unknown[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => undefined,
    readSubagents: () => ({
      listDescendants: () => Promise.resolve(entries),
    }),
    sessionId: () => "session-1",
    currentExtras: () => undefined,
    currentJobs: () => [],
    currentAgents: () => applied as never,
    applyExtras: () => undefined,
    applyJobs: () => undefined,
    applyAgents: (_sessionId, agents) => {
      applied = agents;
    },
  });

  probe.noteToolCall("sub-1", "read foo.ts");
  probe.noteUsage("sub-1", 10, 1_000);
  probe.noteUsage("sub-1", 20, 2_000);
  probe.tick();
  await settle();
  const rows = applied as { work?: string; tps?: number }[];
  assert.equal(
    rows[0]?.work,
    "read foo.ts",
    "work 取该会话最近一次工具调用摘要",
  );
  // 第二次用量样本：20 tokens / 1s = 20 tokens/s，与首个样本无关
  assert.equal(rows[0]?.tps, 20, "tps 由相邻两次用量样本换算");
  probe.dispose();
});
