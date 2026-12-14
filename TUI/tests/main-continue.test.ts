// TUI/tests/main-continue.test.ts — `-c` / `--continue` 与 `--resume <id>` 的真实接口链
//
// 宿主真实形状（`@deepseek-ai/dsh-session-query`）：`sessionQuery.listSessions()` 返回
// `SessionRecord[]`（`{ header: { id, cwd, createdAt }, live, persisted }`），另有
// `listEvents(id)` 给逐事件轻量面（编辑时间取末条 `time`）。选择口径同旧代
// `pickRecentSession`：同 cwd + 已持久化 + 非活跃 + 编辑时间最新；跨项目不回落。
// 服务随插件树并发装载，故 `-c` 决策前有界等待（旧代 TUI#19 同款缺陷）。
//
// 回落链：sessionQuery 不可用 / 读不出候选 → `cPath.listSessions({ cwd })` 会话目录；
// 两者都空 → 告警一次并新建会话。

import { test } from "node:test";
import assert from "node:assert/strict";
import { assemble, waitForHostService } from "../src/main.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

interface Recorded {
  created: unknown[];
  resumed: unknown[];
  warns: string[];
}

interface FakeOptions {
  args?: string[];
  /** `listSessions` 回执（数组，或返回数组的函数） */
  records?: readonly unknown[] | (() => Promise<unknown>);
  /** `listEvents(id)` 回执（缺省表示宿主没给这个面） */
  events?: (id: string) => readonly unknown[];
  /** 毫秒数：sessionQuery 在 apply 之后才挂载（模拟并发装载窗口） */
  mountAfterMs?: number;
  /** `cPath.listSessions` 回执（缺省表示 cPath 未挂载） */
  dirs?: readonly unknown[];
  resumeFails?: boolean;
}

function sessionQueryOf(options: FakeOptions): unknown | undefined {
  if (options.records === undefined) return undefined;
  const listSessions =
    typeof options.records === "function"
      ? options.records
      : () => Promise.resolve(options.records);
  const events = options.events;
  return events === undefined
    ? { listSessions }
    : { listSessions, listEvents: (id: string) => Promise.resolve(events(id)) };
}

function fakeCtx(options: FakeOptions): { ctx: unknown; recorded: Recorded } {
  const agent = createFakeAgent("session-fake");
  const recorded: Recorded = { created: [], resumed: [], warns: [] };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => options.args ?? [] },
    agents: {
      create: (input: unknown) => {
        recorded.created.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
      resume: (input: unknown) => {
        if (options.resumeFails === true) {
          return Promise.reject(new Error("会话不存在"));
        }
        recorded.resumed.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
    },
  };
  const query = sessionQueryOf(options);
  if (query !== undefined) {
    if (options.mountAfterMs === undefined) {
      services["sessionQuery"] = query;
    } else {
      // 服务晚到：把挂载推迟到 apply 进入之后（并发装载窗口）
      setTimeout(() => {
        services["sessionQuery"] = query;
      }, options.mountAfterMs);
    }
  }
  if (options.dirs !== undefined) {
    services["cPath"] = {
      listSessions: () => Promise.resolve(options.dirs),
    };
  }
  const ctx = {
    get: (name: string) => services[name],
    on: () => () => {},
    effect: () => {},
    logger: () => ({ warn: (message: string) => recorded.warns.push(message) }),
  };
  return { ctx, recorded };
}

/** 会话记录便捷构造：`header` 与可用性标志按宿主形状。 */
function record(
  id: string,
  cwd: string,
  extra: {
    createdAt?: number;
    live?: boolean;
    persisted?: boolean;
  } = {},
): unknown {
  return {
    header: { id, cwd, createdAt: extra.createdAt ?? 100 },
    live: extra.live ?? false,
    persisted: extra.persisted ?? true,
  };
}

test("-c：同目录已持久化非活跃会话里取编辑时间最新的一条", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    // 创建时间与编辑时间不同序：旧的一条编辑得更晚
    records: [
      record("same-dir-created-late", cwd, { createdAt: 200 }),
      record("same-dir-edited-late", cwd, { createdAt: 100 }),
      record("other-dir-newest", "/elsewhere", { createdAt: 300 }),
    ],
    events: (id) =>
      id === "same-dir-edited-late"
        ? [{ time: 100 }, { time: 500 }]
        : [{ time: 200 }],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.created.length, 0, "应恢复而非新建");
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "same-dir-edited-late",
    "编辑时间最新者优先，而非创建时间最新者",
  );
  assembly.dispose({ exit: false });
});

test("-c：活跃（live）会话被排除，取次新的一条", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: [
      record("live-now", cwd, { createdAt: 200, live: true }),
      record("exited-earlier", cwd, { createdAt: 100 }),
    ],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "exited-earlier",
    "活着的会话被别的窗口占着，不能 resume",
  );
  assembly.dispose({ exit: false });
});

test("-c：未持久化（persisted 非 true）会话被排除", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["--continue"],
    records: [
      record("not-persisted", cwd, { createdAt: 200, persisted: false }),
      record("persisted-ok", cwd, { createdAt: 100 }),
    ],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "persisted-ok",
  );
  assembly.dispose({ exit: false });
});

test("-c：没有同目录会话 → 不跨项目回落，告警并新建", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: [record("elsewhere", "/elsewhere", { createdAt: 200 })],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0, "跨项目继续没有意义");
  assert.equal(recorded.created.length, 1);
  assert.ok(
    recorded.warns.some((message) => message.includes("拿不到最近会话")),
    "降级要告警",
  );
  assembly.dispose({ exit: false });
});

test("-c：sessionQuery 晚于 apply 挂载 → 有界等待后仍能恢复", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    mountAfterMs: 120,
    records: [record("mounted-late", cwd, { createdAt: 100 })],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "mounted-late",
    "并发装载窗口内不该误判成「无记录」",
  );
  assembly.dispose({ exit: false });
});

test("-c：sessionQuery 读不出候选 → 回落 cPath 会话目录取第一条", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: [], // 索引空（本 profile 启动瞬间的常见形态）
    dirs: [
      { sessionId: "tui-dir-latest", mtimeMs: 2 },
      { sessionId: "tui-dir-older", mtimeMs: 1 },
    ],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "tui-dir-latest",
    "目录面按 mtime 倒序，取第一条",
  );
  assembly.dispose({ exit: false });
});

test("-c：listSessions 抛错 → 回落 cPath 会话目录", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: () => Promise.reject(new Error("索引不可读")),
    dirs: [{ sessionId: "tui-dir-only", mtimeMs: 1 }],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "tui-dir-only",
  );
  assembly.dispose({ exit: false });
});

test("-c：sessionQuery 与 cPath 都未挂载 → 告警一次并新建", async () => {
  const { ctx, recorded } = fakeCtx({ args: ["-c"] });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0);
  assert.equal(recorded.created.length, 1);
  assert.equal(
    recorded.warns.filter((message) => message.includes("拿不到最近会话"))
      .length,
    1,
    "只告警一次",
  );
  assembly.dispose({ exit: false });
});

test("--resume <id>：直接走 agents.resume，不再列举会话", async () => {
  const { ctx, recorded } = fakeCtx({ args: ["--resume", "abc"] });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 1);
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "abc",
  );
  assembly.dispose({ exit: false });
});

test("--resume 恢复失败 → 告警并回落新建会话（-c 也不再二次尝试）", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["--resume", "gone"],
    resumeFails: true,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.created.length, 1);
  assert.ok(
    recorded.warns.some((message) => message.includes("恢复会话 gone 失败")),
  );
  assembly.dispose({ exit: false });
});

test("waitForHostService：就绪即回 / 等待期内就绪 / 超时回 undefined", async () => {
  assert.equal(
    await waitForHostService(() => "ready", 100),
    "ready",
    "已就绪不等待",
  );

  let mounted: string | undefined;
  const timer = setTimeout(() => {
    mounted = "late";
  }, 60);
  assert.equal(await waitForHostService(() => mounted, 1000), "late");
  clearTimeout(timer);

  const started = Date.now();
  assert.equal(await waitForHostService(() => undefined, 120), undefined);
  assert.ok(Date.now() - started >= 100, "超时要有界退出");
});
