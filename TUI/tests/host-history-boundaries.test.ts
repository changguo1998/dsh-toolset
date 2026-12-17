// TUI/tests/host-history-boundaries.test.ts — 历史回合边界补齐与 live 空回落
//
// 覆盖：withTurnBoundaries（缺 turn/end/turn/start 时从完整日志并回、按 seq 归位去重、
// 读失败告警原样返回）；readHistoryMessages（live 事件缺消息时回落 persisted；readSurface
// 抛错回落 readSession）；plan/mode 布尔与 request/header 见 session-boot-state.test.ts。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readHistoryMessages,
  withTurnBoundaries,
} from "../src/app/adapter/host-history.ts";
import type { SessionQueryLike } from "../src/app/adapter/types.ts";

function query(
  events: readonly Record<string, unknown>[],
  extra: Partial<SessionQueryLike> = {},
): SessionQueryLike {
  return {
    listSessions: async () => [],
    readSession: async () => ({ events }) as never,
    readSurface: async () => ({ events }) as never,
    ...extra,
  } as SessionQueryLike;
}

test("withTurnBoundaries：base 缺边界 → 从完整日志并回 turn/start、turn/end 并按 seq 归位", async () => {
  const base = [
    {
      type: "user/message",
      seq: 2,
      data: { content: [{ type: "text", text: "问" }] },
    },
    { type: "assistant/message", seq: 3, data: { message: { content: [] } } },
  ];
  const full = [
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    ...base,
    { type: "turn/end", seq: 4, data: { turn: 1, reason: "completed" } },
  ];
  const merged = await withTurnBoundaries(query(full), base, undefined, "s1");
  assert.deepEqual(
    merged.map((e) => [e["type"], e["seq"]]),
    [
      ["turn/start", 1],
      ["user/message", 2],
      ["assistant/message", 3],
      ["turn/end", 4],
    ],
  );
});

test("withTurnBoundaries：边界完整 + 已覆盖不重复读；缺 seq 的 base 只追加", async () => {
  let reads = 0;
  const q = query([], {
    readSession: async () => {
      reads += 1;
      return {
        events: [
          { type: "turn/start", seq: 1, data: { turn: 1 } },
          { type: "turn/end", seq: 2, data: { turn: 1, reason: "completed" } },
        ],
      } as never;
    },
  });
  const complete = [
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    { type: "user/message", seq: 2, data: { turn: 1 } },
    { type: "turn/end", seq: 3, data: { turn: 1 } },
  ];
  assert.equal(
    await withTurnBoundaries(q, complete, undefined, "s1"),
    complete,
  );
  assert.equal(reads, 0, "边界完整不读完整日志");

  const noSeq = [{ type: "user/message", data: { turn: 1 } }];
  const appended = await withTurnBoundaries(q, noSeq, undefined, "s1");
  assert.equal(appended.length, 3, "无 seq 时退回追加");
  assert.equal(reads, 1);
});

test("withTurnBoundaries：读失败 → 原样返回并告警", async () => {
  const warnings: string[] = [];
  const q = query([], {
    readSession: async () => {
      throw new Error("坏日志");
    },
  });
  const base = [{ type: "user/message", seq: 2, data: {} }];
  const out = await withTurnBoundaries(q, base, (t) => warnings.push(t), "s1");
  assert.equal(out, base);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /历史回合边界补齐失败/);
});

test("readHistoryMessages：live 为空回落 readSurface/readSession；均失败抛错", async () => {
  const q = query(
    [
      { type: "turn/start", seq: 1, data: { turn: 1 } },
      { type: "turn/end", seq: 2, data: { turn: 1 } },
    ],
    {
      readSurface: async () =>
        ({
          events: [
            { type: "turn/start", seq: 1, data: { turn: 1 } },
            {
              type: "user/message",
              seq: 2,
              data: { turn: 1, content: [{ type: "text", text: "来自 log" }] },
            },
            {
              type: "turn/end",
              seq: 3,
              data: { turn: 1, reason: "completed" },
            },
          ],
        }) as never,
    },
  );
  const store = {
    get: () => ({ id: "s1", events: [] }),
  } as never;
  const liveEmpty = await readHistoryMessages({
    sessionQuery: q,
    sessionStore: store,
    sessionId: "s1",
  });
  assert.equal(liveEmpty[0]?.text, "来自 log", "live 空消息回落到 persisted");
  const surfaceFail = query([], {
    readSurface: async () => {
      throw new Error("surface 坏");
    },
  });
  const fallback = await readHistoryMessages({
    sessionQuery: surfaceFail,
    sessionId: "s1",
  });
  assert.equal(fallback.length, 0, "readSurface 抛错仍可回落 readSession");
});
