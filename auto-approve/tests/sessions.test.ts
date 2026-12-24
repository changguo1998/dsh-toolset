import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  createInstructionReader,
  cwdOfSession,
  historyFromEvents,
  historyOf,
  projectInstructionsFrom,
  routeOfSession,
  SessionObserver,
  type SessionEventLike,
  type SessionLike,
} from "../src/sessions.ts";

/** 旧夹具口径：`user/message` 与 `tool/call` 事件。 */
const FILTER_EVENTS: readonly SessionEventLike[] = [
  {
    type: "user/message",
    data: {
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "把测试跑绿" }],
    },
  },
  {
    type: "user/message",
    data: {
      role: "user",
      source: { kind: "skill-invocation" },
      content: [{ type: "text", text: "技能正文不该进审查" }],
    },
  },
  {
    type: "assistant/message",
    data: {
      role: "assistant",
      message: { content: [{ type: "text", text: "assistant 正文" }] },
    },
  },
  {
    type: "tool/call",
    data: { name: "bash", arguments: '{"command":"npm test"}' },
  },
  {
    type: "user/message",
    data: {
      role: "user",
      source: { kind: "goal", goalId: "g", revision: 1, round: 2 },
      content: [{ type: "text", text: "继续" }],
    },
  },
];

const FILTER_HISTORY = [
  { role: "human-instruction", kind: "user-message", text: "把测试跑绿" },
  { role: "fact", kind: "tool-call", text: 'bash({"command":"npm test"})' },
  { role: "checkpoint", kind: "user-message", text: "继续" },
];

test("SessionObserver：折叠 request/header 得到会话路由", () => {
  const observer = new SessionObserver();
  observer.observe("s1", {
    type: "request/header",
    data: {
      header: { config: { provider: "deepseek", model: "deepseek-flash" } },
    },
  });
  assert.deepEqual(observer.routeOf("s1"), {
    provider: "deepseek",
    model: "deepseek-flash",
  });
  assert.equal(observer.routeOf("s2"), undefined);
  // 后续请求头覆盖前值
  observer.observe("s1", {
    type: "request/header",
    data: { header: { config: { provider: "p2", model: "m2" } } },
  });
  assert.deepEqual(observer.routeOf("s1"), { provider: "p2", model: "m2" });
  observer.clear();
  assert.equal(observer.routeOf("s1"), undefined);
});

test("SessionObserver：tool/call 反查参数（含容量上限与 cwd 记录）", () => {
  const observer = new SessionObserver();
  observer.setCwd("s1", "/w");
  observer.observe("s1", {
    type: "tool/call",
    data: { callId: "c1", name: "bash", arguments: '{"command":"ls"}' },
  });
  assert.deepEqual(observer.callOf("s1", "c1"), {
    name: "bash",
    arguments: '{"command":"ls"}',
  });
  assert.equal(observer.callOf("s2", "c1"), undefined);
  assert.equal(observer.cwdOf("s1"), "/w");
  for (let index = 0; index < 260; index += 1) {
    observer.observe("s1", {
      type: "tool/call",
      data: { callId: `x${index}`, name: "read", arguments: "{}" },
    });
  }
  assert.equal(
    observer.callOf("s1", "c1"),
    undefined,
    "超出上限后最早的条目被淘汰",
  );
  assert.equal(observer.callOf("s1", "x259")?.name, "read");
  observer.clear();
  assert.equal(observer.cwdOf("s1"), undefined);
  assert.equal(observer.callOf("s1", "x259"), undefined);
});

test("historyFromEvents：只收人工指令与目标续作轮，注入类与 assistant 正文排除", () => {
  assert.deepEqual(historyFromEvents(FILTER_EVENTS), FILTER_HISTORY);
  assert.deepEqual(historyFromEvents([]), []);
});

test("historyOf：readEvents 异步路径与 events 回退路径结果一致", async () => {
  const asyncSession: SessionLike = {
    id: "s1",
    header: { cwd: "/w" },
    readEvents: async () => FILTER_EVENTS,
  };
  const eventsSession: SessionLike = { id: "s1", events: FILTER_EVENTS };
  assert.deepEqual(await historyOf(asyncSession), FILTER_HISTORY);
  assert.deepEqual(await historyOf(eventsSession), FILTER_HISTORY);

  // 两者都在时以 readEvents 为准
  const bothSession: SessionLike = {
    id: "s1",
    events: [
      {
        type: "tool/call",
        data: { name: "read", arguments: '{"path":"/w/old"}' },
      },
    ],
    readEvents: async () => FILTER_EVENTS,
  };
  assert.deepEqual(await historyOf(bothSession), FILTER_HISTORY);
});

test("historyOf：readEvents 抛错按空集处理，不向外抛；undefined 与缺事件源返回空数组", async () => {
  const failing: SessionLike = {
    id: "s1",
    readEvents: async () => {
      throw new Error("会话日志读取失败");
    },
  };
  assert.deepEqual(await historyOf(failing), []);
  assert.deepEqual(await historyOf(undefined), []);
  assert.deepEqual(await historyOf({ id: "s1" }), []);

  const throwingEvents: SessionLike = {
    id: "s1",
    get events(): readonly SessionEventLike[] {
      throw new Error("events 不可用");
    },
  };
  assert.deepEqual(await historyOf(throwingEvents), []);
});

test("historyOf：单条过长截断且总条数有上限", async () => {
  const events: SessionEventLike[] = Array.from(
    { length: 40 },
    (_unused, index) => ({
      type: "tool/call",
      data: { name: "read", arguments: `{"path":"/w/${index}"}` },
    }),
  );
  const history = await historyOf({ id: "s1", events });
  assert.equal(history.length, 24);
  assert.equal(history[23]?.text.includes("/w/39"), true);
  const long = await historyOf({
    id: "s1",
    events: [
      {
        type: "user/message",
        data: {
          role: "user",
          source: { kind: "user" },
          content: [{ type: "text", text: "x".repeat(5000) }],
        },
      },
    ],
  });
  assert.equal((long[0]?.text.length ?? 0) <= 1201, true);
});

test("projectInstructionsFrom：读盘结果过长时截断，空内容跳过", () => {
  const items = projectInstructionsFrom(
    (path) => (path === "/w/AGENTS.md" ? "规则".repeat(3000) : undefined),
    "/w",
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.source, "/w/AGENTS.md");
  assert.equal((items[0]?.text.length ?? 0) <= 4001, true);
  assert.deepEqual(
    projectInstructionsFrom(() => "  ", "/w"),
    [],
  );
});

test("createInstructionReader：向上收集项目规则、空内容跳过、缓存按 cwd、外层在前", () => {
  const files = new Map<string, string | undefined>([
    ["/w/AGENTS.md", "外层规则"],
    ["/w/sub/AGENTS.md", "内层规则"],
    ["/w/sub/deep/AGENTS.md", "   "],
  ]);
  const reader = createInstructionReader((path) => files.get(path), 3);
  const items = reader("/w/sub/deep");
  assert.deepEqual(
    items.map((item) => item.source),
    ["/w/AGENTS.md", "/w/sub/AGENTS.md"],
  );
  assert.equal(reader("/w/sub/deep"), items, "同一 cwd 命中缓存");
  files.set("/w/AGENTS.md", "改过的外层规则");
  assert.equal(reader("/w/sub/deep")[0]?.text, "外层规则");
});

test("createInstructionReader：缺省读取走 readFileSync", () => {
  const dir = mkdtempSync(join(tmpdir(), "auto-approve-instr-"));
  try {
    writeFileSync(join(dir, "AGENTS.md"), "真实读盘规则", "utf8");
    const reader = createInstructionReader(undefined, 1);
    assert.deepEqual(reader(dir), [
      { source: join(dir, "AGENTS.md"), text: "真实读盘规则" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createInstructionReader：缺省向上 4 层（cwd 加 3 层父目录）", () => {
  const reads: string[] = [];
  const reader = createInstructionReader((path) => {
    reads.push(path);
    if (path === "/a/AGENTS.md") return "第 5 层不该读";
    if (path === "/a/b/AGENTS.md") return "第 4 层";
    return undefined;
  });
  assert.deepEqual(reader("/a/b/c/d/e"), [
    { source: "/a/b/AGENTS.md", text: "第 4 层" },
  ]);
  assert.equal(reads.includes("/a/AGENTS.md"), false);
});

test("routeOfSession：从 requestHeader() 读路由，缺字段、形状不符或抛错返回 undefined", () => {
  assert.deepEqual(
    routeOfSession({
      requestHeader: () => ({
        config: { provider: "deepseek", model: "deepseek-flash" },
      }),
    }),
    { provider: "deepseek", model: "deepseek-flash" },
  );
  assert.equal(routeOfSession(undefined), undefined);
  assert.equal(routeOfSession({}), undefined);
  assert.equal(routeOfSession({ requestHeader: () => undefined }), undefined);
  assert.equal(routeOfSession({ requestHeader: () => ({}) }), undefined);
  assert.equal(
    routeOfSession({ requestHeader: () => ({ config: {} }) }),
    undefined,
  );
  assert.equal(
    routeOfSession({ requestHeader: () => ({ config: { provider: "p" } }) }),
    undefined,
  );
  assert.equal(
    routeOfSession({
      requestHeader: () => ({ config: { provider: "p", model: "" } }),
    }),
    undefined,
  );
  assert.equal(
    routeOfSession({
      requestHeader: () => ({ config: { provider: "", model: "m" } }),
    }),
    undefined,
  );
  assert.equal(
    routeOfSession({
      requestHeader: () => {
        throw new Error("请求头不可用");
      },
    }),
    undefined,
  );
  assert.equal(
    routeOfSession({
      requestHeader: () => ({ config: null }),
    } as unknown as SessionLike),
    undefined,
  );
  assert.equal(
    routeOfSession({
      requestHeader: "not-a-function",
    } as unknown as SessionLike),
    undefined,
  );
});

test("cwdOfSession：读 session.header.cwd，缺失或空值返回 undefined", () => {
  assert.equal(cwdOfSession({ header: { cwd: "/w" } }), "/w");
  assert.equal(cwdOfSession({ id: "s1" }), undefined);
  assert.equal(cwdOfSession({ header: {} }), undefined);
  assert.equal(cwdOfSession({ header: { cwd: "" } }), undefined);
  assert.equal(cwdOfSession(undefined), undefined);
  assert.equal(
    cwdOfSession({ header: { cwd: 42 } } as unknown as SessionLike),
    undefined,
  );
});
