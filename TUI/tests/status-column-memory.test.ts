// TUI/tests/status-column-memory.test.ts — 状态列 Memory 块（c-memory 的 C 级保持项）
//
// 覆盖（`docs/archived/2026-12-14-audit-gap-fixes.md` 批 2）：
//  - 探针读 `cMemory.recall()`，每 owner 一条，正文取首行，条目按 owner 字典序；
//  - c-tool 的揭示全文（owner 为 `c-tool` / `c-tool:*`）不在状态列展示；
//  - 空列表 / 抛错 / 缺面时该块不出现（抛错保留既有快照，不误清空）；
//  - 渲染：块头 `Memory`（不带计数），条目行带 `•` 标记与 owner。

import { test } from "node:test";
import assert from "node:assert/strict";

import { renderStatusColumn } from "../src/app/layout/title-bar.ts";
import {
  createStatusColumnProbe,
  memoryExtrasOf,
} from "../src/app/runtime/status-column.ts";
import type { StatusExtras } from "../src/app/state.ts";

/** 等几拍微任务，让探测的异步回执落状态。 */
const settle = (turns = 6): Promise<void> =>
  new Promise((resolve) => {
    let left = turns;
    const step = (): void => {
      if (left-- <= 0) resolve();
      else queueMicrotask(step);
    };
    queueMicrotask(step);
  });

test("memoryExtrasOf：每 owner 一条、正文取首行、按 owner 排序、跳过 c-tool 归属", () => {
  const extras = memoryExtrasOf([
    { owner: "c-guide", text: "第一行说明\n第二行不显示", updatedAt: 2 },
    { owner: "c-flow", text: "当前任务清单", updatedAt: 1 },
    {
      owner: "c-tool:revealed:s1:bash",
      text: "[c-tool] 已揭示工具 bash（本会话内可调用）\n{...}",
    },
    { owner: "c-tool", text: "c-tool 归属也不展示" },
    { owner: "", text: "空 owner 跳过" },
    { owner: "c-other", text: "" },
    "不是对象",
  ]);
  assert.deepEqual(extras, {
    count: 2,
    items: [
      { owner: "c-flow", text: "当前任务清单" },
      { owner: "c-guide", text: "第一行说明" },
    ],
  });
  assert.equal(
    memoryExtrasOf([
      { owner: "c-tool:revealed:s1:bash", text: "[c-tool] 已揭示工具 bash" },
    ]),
    undefined,
    "只有 c-tool 条目时整块不显示",
  );
  assert.equal(memoryExtrasOf([]), undefined);
  assert.equal(memoryExtrasOf({}), undefined);
});

test("探针：recall 回执落进 statusExtras.memory，与 Task 并存", async () => {
  const applied: (StatusExtras | undefined)[] = [];
  const probe = createStatusColumnProbe({
    readCFlow: () => ({
      status: () =>
        Promise.resolve({
          rootId: "root",
          currentNodeId: "root/a1",
          tree: [
            { id: "root/a1", parentId: null, goal: "做块", status: "pending" },
          ],
        }),
    }),
    readMemory: () => ({
      recall: () => Promise.resolve([{ owner: "c-flow", text: "清单正文" }]),
    }),
    sessionId: () => "session-1",
    currentExtras: () => applied.at(-1),
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: (extras) => applied.push(extras),
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  probe.tick();
  await settle();
  const last = applied.at(-1);
  assert.ok(last?.task !== undefined, "Task 块应在");
  assert.deepEqual(last?.memory, {
    count: 1,
    items: [{ owner: "c-flow", text: "清单正文" }],
  });
  probe.dispose();
});

test("探针：空列表去掉 Memory 块，抛错保留既有快照", async () => {
  const applied: (StatusExtras | undefined)[] = [];
  let mode: "list" | "empty" | "throw" = "list";
  const probe = createStatusColumnProbe({
    readMemory: () => ({
      recall: () => {
        if (mode === "throw")
          return Promise.reject(new Error("c-memory 不可用"));
        return Promise.resolve(
          mode === "empty" ? [] : [{ owner: "c-guide", text: "规则" }],
        );
      },
    }),
    sessionId: () => "session-1",
    currentExtras: () => applied.at(-1),
    currentJobs: () => [],
    currentAgents: () => [],
    applyExtras: (extras) => applied.push(extras),
    applyJobs: () => undefined,
    applyAgents: () => undefined,
  });
  probe.tick();
  await settle();
  assert.equal(applied.at(-1)?.memory?.count, 1);

  mode = "empty";
  probe.tick();
  await settle();
  assert.equal(applied.at(-1)?.memory, undefined, "空列表应去掉该块");

  mode = "list";
  probe.tick();
  await settle();
  mode = "throw";
  probe.tick();
  await settle();
  assert.equal(applied.at(-1)?.memory?.count, 1, "抛错应保留旧快照");
  probe.dispose();
});

test("渲染：块头 Memory（不带计数）+ 条目带 owner 与正文", () => {
  const rows = renderStatusColumn(
    undefined,
    undefined,
    0,
    40,
    60,
    undefined,
    undefined,
    0,
    undefined,
    {
      memory: {
        count: 1,
        items: [{ owner: "c-flow", text: "当前任务清单" }],
      },
    },
  );
  const text = rows
    .map((row) => row.segments.map((segment) => segment.text).join(""))
    .join("\n");
  assert.match(text, /╌+ Memory ╌*/);
  assert.ok(!/Memory \d/.test(text), "块头不带计数");
  assert.match(text, /• c-flow · 当前任务清单/);
});
