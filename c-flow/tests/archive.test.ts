/**
 * 批 8-b 用例：阶段记录与变更日志的归档清理。
 *
 * 判据（BACKLOG「c-flow: 阶段记录与变更日志的归档或清理」）:
 * - 缺省（`stagesKeep` / `logsKeep` 为 0）：不清理，行为与改造前一致；
 * - 给了保留条数：`commit` 后 S 级只留最近 N 条，更早的搬到 P 级分类 `c-flow-archive`；
 * - 归档键带种类前缀（`stage-` / `log-`），正文原样。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATEGORY_LOG, CATEGORY_STAGE, logKey, stageKey } from "../src/ids.ts";
import { ARCHIVE_CATEGORY, createStore } from "../src/store.ts";
import type { FlowChangeLog, FlowStageRecord } from "../src/types.ts";
import { FakeMemory } from "./fake-host.ts";

/** 造一条阶段记录。 */
function stageOf(seq: number): FlowStageRecord {
  return {
    seq,
    nodeId: "root",
    stage: "plan",
    result: "passed",
    at: 1000 + seq,
    retries: 0,
    stdoutSummary: "",
    stderrSummary: "",
  };
}

/** 造一条变更日志。 */
function logOf(seq: number): FlowChangeLog {
  return {
    seq,
    at: 1000 + seq,
    action: "advance",
    nodeId: "root",
    fields: ["status"],
    before: "status=pending",
    after: "status=done",
  };
}

test("缺省不清理：阶段记录与日志全部留在 S 级", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory);
  for (const seq of [1, 2, 3]) {
    await store.commit({ stage: stageOf(seq), log: logOf(seq) }, "s1");
  }
  assert.equal(
    (await store.readStages("s1")).length,
    3,
    "缺省应保留全部阶段记录",
  );
  assert.equal((await store.readLogs("s1")).length, 3);
  assert.deepEqual(await archivedOf(memory, "s1"), [], "缺省不归档");
});

test("给保留条数：S 级只留最近 N 条，更早的搬到 P 级归档", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory, { stagesKeep: 2, logsKeep: 1 });
  for (const seq of [1, 2, 3, 4]) {
    await store.commit({ stage: stageOf(seq), log: logOf(seq) }, "s1");
  }
  const stages = await store.readStages("s1");
  assert.deepEqual(
    stages.map((record) => record.seq),
    [3, 4],
    "S 级只留最近两条阶段记录",
  );
  const logs = await store.readLogs("s1");
  assert.deepEqual(
    logs.map((log) => log.seq),
    [4],
    "S 级只留最近一条日志",
  );
  const archived = await archivedOf(memory, "s1");
  const keys = archived.map((entry) => entry.key).sort();
  assert.deepEqual(keys, [
    `log-${logKey(1)}`,
    `log-${logKey(2)}`,
    `log-${logKey(3)}`,
    `stage-${stageKey(1)}`,
    `stage-${stageKey(2)}`,
  ]);
  assert.ok(
    archived.every((entry) => entry.category === ARCHIVE_CATEGORY),
    "归档分类固定",
  );
  assert.deepEqual(JSON.parse(archived[0]?.text ?? "null"), logOf(1));
});

test("归档只搬超出部分：恰好等于上限不动", async () => {
  const memory = new FakeMemory();
  const store = createStore(memory, { stagesKeep: 2, logsKeep: 2 });
  for (const seq of [1, 2]) {
    await store.commit({ stage: stageOf(seq), log: logOf(seq) }, "s1");
  }
  assert.equal((await store.readStages("s1")).length, 2);
  assert.deepEqual(await archivedOf(memory, "s1"), []);
  // 分类名与常量一致，避免漏改
  assert.equal(CATEGORY_STAGE, "flow-stage");
  assert.equal(CATEGORY_LOG, "flow-log");
});

/** 取某会话在归档分类下的条目（P 级；假 cMemory 不区分等级，按分类读即可）。 */
async function archivedOf(
  memory: FakeMemory,
  sessionId: string,
): Promise<readonly { category: string; key: string; text: string }[]> {
  return await memory.read(["P"], ARCHIVE_CATEGORY, sessionId);
}
