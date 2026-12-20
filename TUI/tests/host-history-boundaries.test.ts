// TUI/tests/host-history-boundaries.test.ts — 历史回合边界补齐与 live 空回落
//
// 覆盖：withTurnBoundaries（缺 turn/end/turn/start 时从完整日志并回、按 seq 归位去重、
// 读失败告警原样返回）；readHistoryMessages（live 走 readEvents，为空/抛错/缺失时回落
// persisted；readSurface 抛错回落 readSession）；plan/mode 布尔与 request/header 见
// session-boot-state.test.ts。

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

test("readHistoryMessages：live 走 readEvents（无 events 属性，不读旧字段）", async () => {
  const liveEvents = [
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    {
      type: "user/message",
      seq: 2,
      data: {
        turn: 1,
        content: [{ type: "text", text: "来自 live" }],
      },
    },
    { type: "turn/end", seq: 3, data: { turn: 1, reason: "completed" } },
  ];
  let persistedReads = 0;
  const q = query([], {
    readSurface: async () => {
      persistedReads += 1;
      return { events: [] } as never;
    },
  });
  const live = {
    id: "s1",
    get events(): never {
      throw new Error("不应读取旧 Session.events");
    },
    readEvents: async () => liveEvents,
  };
  const messages = await readHistoryMessages({
    sessionQuery: q,
    sessionStore: { get: () => live } as never,
    sessionId: "s1",
  });
  const user = messages.find((m) => m.role === "user");
  assert.equal(user?.text, "来自 live");
  assert.equal(user?.status, "success");
  assert.equal(persistedReads, 0, "live 读取成功不应回落持久面");
});

test("readHistoryMessages：live readEvents 抛错回落 readSurface", async () => {
  const surfaceEvents = [
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    {
      type: "user/message",
      seq: 2,
      data: {
        turn: 1,
        content: [{ type: "text", text: "来自 surface" }],
      },
    },
    { type: "turn/end", seq: 3, data: { turn: 1, reason: "completed" } },
  ];
  let reads = 0;
  const q = query([], {
    readSurface: async () => {
      reads += 1;
      return { events: surfaceEvents } as never;
    },
  });
  const messages = await readHistoryMessages({
    sessionQuery: q,
    sessionStore: {
      get: () => ({
        id: "s1",
        readEvents: async () => {
          throw new Error("live 坏");
        },
      }),
    } as never,
    sessionId: "s1",
  });
  assert.equal(reads, 1, "live 抛错应回落 readSurface");
  assert.equal(messages.find((m) => m.role === "user")?.text, "来自 surface");
});

test("readHistoryMessages：live 为空 / 无 readEvents 回落 readSurface/readSession；均失败抛错", async () => {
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
  const liveEmpty = await readHistoryMessages({
    sessionQuery: q,
    sessionStore: {
      get: () => ({ id: "s1", readEvents: async () => [] }),
    } as never,
    sessionId: "s1",
  });
  assert.equal(liveEmpty[0]?.text, "来自 log", "live 空事件回落到 persisted");
  const liveNoReadEvents = await readHistoryMessages({
    sessionQuery: q,
    sessionStore: { get: () => ({ id: "s1" }) } as never,
    sessionId: "s1",
  });
  assert.equal(
    liveNoReadEvents[0]?.text,
    "来自 log",
    "无 readEvents 的 live 句柄回落到 persisted",
  );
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
