// TUI/tests/main-continue.test.ts — `-c` / `--continue` 与 `--resume <id>` 的真实接口链
//
// 宿主真实形状（`@deepseek-ai/dsh-session-query`）：`sessionQuery.listSessions()` 返回
// `SessionRecord[]`（`{ header: { id, cwd, createdAt }, live, persisted }`），另有
// `listEvents(id)` 给逐事件轻量面（编辑时间取末条 `time`）。选择口径同旧代
// `pickRecentSession`：同 cwd + 已持久化 + 非活跃 + 编辑时间最新；跨项目不回落。
// 服务随插件树并发装载，故 `-c` 决策前有界等待（旧代 TUI#19 同款缺陷）。
//
// 回落链：sessionQuery 不可用 / 读不出候选 → `cPath.listSessions({ cwd })` 会话目录；
// 两者都空 → 告警一次并新建会话。`-c` 排除 `origin: "side"` 的侧边对话（`rewind` 保留；
// `--resume <id>` 显式指定不受限）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { assemble, waitForHostService } from "../src/main.ts";
import { isSideSessionDir } from "../src/app/adapter/session-paths.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

// 隔离宿主环境里的 herdr 握手变量：本文件不测 herdr 上报，避免在 herdr 面板内跑测时外发状态
for (const key of ["HERDR_ENV", "HERDR_SOCKET_PATH", "HERDR_PANE_ID"]) {
  delete process.env[key];
}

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
    origin?: unknown;
  } = {},
): unknown {
  return {
    header: {
      id,
      cwd,
      createdAt: extra.createdAt ?? 100,
      ...(extra.origin === undefined ? {} : { origin: extra.origin }),
    },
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

test("-c：查询路径排除 side 会话，rewind 仍按普通会话参与候选", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: [
      record("side-newest", cwd, { createdAt: 300, origin: "side" }),
      record("rewind", cwd, { createdAt: 200, origin: "rewind" }),
      record("plain", cwd, { createdAt: 100 }),
    ],
    events: (id) =>
      id === "side-newest"
        ? [{ time: 900 }]
        : id === "rewind"
          ? [{ time: 500 }]
          : [{ time: 400 }],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "rewind",
    "side 被排除，编辑时间最新的 rewind 按普通会话选中",
  );
  assembly.dispose({ exit: false });
});

test("-c：查询路径候选全为 side → 不恢复，告警并新建", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    records: [record("side-only", cwd, { createdAt: 200, origin: "side" })],
    dirs: [], // 避免 cPath 未挂载时的 3 秒就绪等待；目录面也无候选
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0);
  assert.equal(recorded.created.length, 1);
  assert.ok(
    recorded.warns.some((message) => message.includes("拿不到最近会话")),
    "没有可用候选时告警降级",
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

test("-c：cPath 回落读取会话目录首行，跳过 side 会话", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-continue-"));
  try {
    const sideDir = join(root, "proj", "side-session");
    const rewindDir = join(root, "proj", "rewind-session");
    mkdirSync(sideDir, { recursive: true });
    mkdirSync(rewindDir, { recursive: true });
    writeFileSync(
      join(sideDir, "session.v4.jsonl.zstd"),
      Buffer.concat([
        zstdCompressSync(
          Buffer.from(
            `${JSON.stringify({
              type: "session",
              version: 4,
              id: "side-session",
              createdAt: 1,
              isSeeded: false,
              delegationDepth: 0,
              origin: "side",
            })}\n`,
          ),
        ),
        zstdCompressSync(
          Buffer.from(
            `${JSON.stringify({ type: "turn/start", seq: 1, time: 2, data: { turn: 1 } })}\n`,
          ),
        ),
      ]),
    );
    writeFileSync(
      join(rewindDir, "session.v4.jsonl"),
      `${JSON.stringify({
        type: "session",
        version: 4,
        id: "rewind-session",
        createdAt: 2,
        isSeeded: false,
        delegationDepth: 0,
        origin: "rewind",
      })}\n`,
    );
    const { ctx, recorded } = fakeCtx({
      args: ["-c"],
      records: [],
      dirs: [
        { sessionId: "side-session", dir: sideDir, mtimeMs: 2 },
        { sessionId: "rewind-session", dir: rewindDir, mtimeMs: 1 },
      ],
    });
    const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
    assert.equal(
      (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
      "rewind-session",
      "zstd 日志首行 side 被跳过，rewind 保留",
    );
    assembly.dispose({ exit: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("-c：cPath 回落读不出首行（缺 dir / 坏 JSON / 目录缺失）时保守保留", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-continue-"));
  try {
    const brokenDir = join(root, "proj", "broken");
    mkdirSync(brokenDir, { recursive: true });
    writeFileSync(join(brokenDir, "session.v4.jsonl"), "not-json\n");
    const cases: readonly {
      sessionId: string;
      dirs: readonly unknown[];
    }[] = [
      { sessionId: "no-dir", dirs: [{ sessionId: "no-dir", mtimeMs: 3 }] },
      {
        sessionId: "broken",
        dirs: [{ sessionId: "broken", dir: brokenDir, mtimeMs: 2 }],
      },
      {
        sessionId: "missing",
        dirs: [{ sessionId: "missing", dir: join(root, "nope"), mtimeMs: 1 }],
      },
    ];
    for (const item of cases) {
      const { ctx, recorded } = fakeCtx({
        args: ["-c"],
        records: [],
        dirs: item.dirs,
      });
      const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
      assert.equal(
        (recorded.resumed[0] as { resumeSessionId?: string } | undefined)
          ?.resumeSessionId,
        item.sessionId,
        `${item.sessionId} 读不出首行时保守保留`,
      );
      assembly.dispose({ exit: false });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("-c：cPath 回落候选全为 side → 告警并新建", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-continue-"));
  try {
    const sideDir = join(root, "proj", "side-only");
    mkdirSync(sideDir, { recursive: true });
    writeFileSync(
      join(sideDir, "session.v4.jsonl.zstd"),
      zstdCompressSync(
        Buffer.from(
          `${JSON.stringify({
            type: "session",
            version: 4,
            id: "side-only",
            origin: "side",
          })}\n`,
        ),
      ),
    );
    const { ctx, recorded } = fakeCtx({
      args: ["-c"],
      records: [],
      dirs: [{ sessionId: "side-only", dir: sideDir, mtimeMs: 1 }],
    });
    const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
    assert.equal(recorded.resumed.length, 0);
    assert.equal(recorded.created.length, 1);
    assert.ok(
      recorded.warns.some((message) => message.includes("拿不到最近会话")),
    );
    assembly.dispose({ exit: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("isSideSessionDir：按会话目录日志首行 origin 判 side，读不出保守按非 side", () => {
  const root = mkdtempSync(join(tmpdir(), "tui-continue-"));
  try {
    const make = (
      name: string,
      file: string,
      content: Buffer | string,
    ): string => {
      const dir = join(root, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, file), content);
      return dir;
    };
    const header = (origin?: string): string =>
      `${JSON.stringify({
        type: "session",
        version: 4,
        id: "s",
        ...(origin === undefined ? {} : { origin }),
      })}\n`;
    assert.equal(
      isSideSessionDir(
        make(
          "zstd-side",
          "session.v4.jsonl.zstd",
          Buffer.concat([
            zstdCompressSync(Buffer.from(header("side"))),
            zstdCompressSync(
              Buffer.from(
                `${JSON.stringify({ type: "turn/start", seq: 1 })}\n`,
              ),
            ),
          ]),
        ),
      ),
      true,
    );
    // 真实会话日志按帧拼接，事件帧超过探测窗口时仍只读首行判定
    assert.equal(
      isSideSessionDir(
        make(
          "zstd-large-side",
          "session.v4.jsonl.zstd",
          Buffer.concat([
            zstdCompressSync(Buffer.from(header("side"))),
            zstdCompressSync(
              Buffer.from(
                `${JSON.stringify({
                  type: "user/message",
                  data: { text: randomBytes(90_000).toString("base64") },
                })}\n`,
              ),
            ),
          ]),
        ),
      ),
      true,
    );
    assert.equal(
      isSideSessionDir(
        make("plain-rewind", "session.v4.jsonl", header("rewind")),
      ),
      false,
    );
    assert.equal(
      isSideSessionDir(make("v0-side", "session.jsonl", header("side"))),
      true,
    );
    assert.equal(
      isSideSessionDir(make("plain-root", "session.v4.jsonl", header())),
      false,
    );
    assert.equal(
      isSideSessionDir(make("broken", "session.v4.jsonl", "not-json\n")),
      false,
    );
    assert.equal(isSideSessionDir(join(root, "missing")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

test("--resume <id>：显式指定 side 会话不受排除限制", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["--resume", "side-explicit"],
    records: [record("side-explicit", cwd, { origin: "side" })],
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.created.length, 0);
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "side-explicit",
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
