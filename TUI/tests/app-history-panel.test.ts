// TUI/tests/app-history-panel.test.ts — 历史会话面板：列表顺序 / 切换 / 删除 / 清理 / /new / /continue
//
// 宿主面用结构替身：`sessionQuery`（列表 + 标题 + 事件）与 `agents`（resume / create）。
// 删除走真实文件系统：会话根改用临时目录（`DSH_TUI_SESSION_ROOT`），用例自建 `<slug>/<id>` 目录，
// 结束后恢复环境变量并删临时根。

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "./helpers/appHarness.ts";
import { frameGeometry } from "../src/app/layout/geometry.ts";
import { listSessionRecords } from "../src/app/adapter/session-records.ts";

const CWD = process.cwd();

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 发一条命令并等异步数据面落定。 */
async function runCommand(
  press: (key: string) => void,
  flush: () => Promise<void>,
  line: string,
): Promise<void> {
  typeLine(press, line);
  press("enter");
  await flush();
  await settle();
}

/**
 * 会话查询替身：两条会话（`s-old` 编辑时间更晚、非 live；`s-cur` 当前 live 会话）。
 *
 * `dirs` 把会话 id 映射到它的持久化目录：删除/清理用例里目录一被删，列表就不再列出该会话
 * （真宿主同口径；不这样让替身跟着变，删后的「重拉列表」会把已删记录带回来）。
 */
function sessionQuery(
  options: {
    empty?: boolean;
    dirs?: Record<string, string>;
    extraLive?: boolean;
    origins?: boolean;
  } = {},
): () => unknown {
  const rows = [
    {
      header: { id: "s-cur", createdAt: 3_000, cwd: CWD },
      live: true,
      persisted: true,
    },
    {
      header: { id: "s-old", createdAt: 1_000, cwd: CWD },
      live: false,
      persisted: true,
    },
    ...(options.extraLive === true
      ? [
          {
            header: { id: "s-live-ext", createdAt: 2_000, cwd: CWD },
            live: true,
            persisted: true,
          },
        ]
      : []),
    ...(options.origins === true
      ? [
          {
            header: {
              id: "s-side",
              createdAt: 9_000,
              cwd: CWD,
              origin: "side",
            },
            live: false,
            persisted: true,
          },
          {
            header: {
              id: "s-rewind",
              createdAt: 2_500,
              cwd: CWD,
              origin: "rewind",
            },
            live: false,
            persisted: true,
          },
        ]
      : []),
  ];
  return () => ({
    listSessions: async () =>
      rows.filter((row) => {
        const dir = options.dirs?.[row.header.id];
        return dir === undefined || existsSync(dir);
      }),
    readTitle: async (id: string) =>
      options.empty === true
        ? undefined
        : id === "s-old"
          ? { title: "旧会话标题" }
          : id === "s-rewind"
            ? { title: "rewind 标题" }
            : undefined,
    listEvents: async (id: string) =>
      id === "s-old"
        ? [{ time: 5_000 }]
        : id === "s-live-ext"
          ? [{ time: 6_000 }]
          : id === "s-side"
            ? [{ time: 9_000 }]
            : id === "s-rewind"
              ? [{ time: 4_500 }]
              : [{ time: 4_000 }],
    readSurface: async (id: string) =>
      options.empty === true
        ? { session: { id }, events: [] }
        : {
            session: { id },
            events: [
              { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } },
              {
                type: "user/message",
                seq: 2,
                time: 2,
                data: {
                  turn: 1,
                  message: {
                    role: "user",
                    content: [{ type: "text", text: "旧会话第一句" }],
                  },
                },
              },
            ],
          },
  });
}

/** agents 替身：resume / create 都回一个新句柄（agent 结构面同宿主）。 */
function agents(): unknown {
  const makeAgent = (id: string): unknown => ({
    session: { id },
    followup: () => {},
  });
  return {
    resume: async ({ resumeSessionId }: { resumeSessionId: string }) => ({
      agent: makeAgent(resumeSessionId),
      dispose: () => {},
    }),
    create: async ({ sessionId }: { sessionId: string }) => ({
      agent: makeAgent(sessionId),
      dispose: () => {},
    }),
  };
}

test("/session：列表按编辑时间倒序，Enter 切换会话并回填标题", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await runCommand(press, flush, "/session");
  const panel = app.state.history;
  assert.equal(panel?.phase, "list");
  assert.deepEqual(
    panel?.records.map((r) => r.id),
    ["s-old", "s-cur"],
    "编辑时间从晚到早",
  );
  // 当前 live 会话带 [当前] 标记，非 live 的可切换
  const current = panel?.records.find((r) => r.id === "s-cur");
  assert.equal(current?.current, true);

  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activeSessionId, "s-old");
  assert.equal(app.state.sessionTitle, "旧会话标题");
  assert.equal(app.state.history, null, "切换成功后面板自动关闭");
  app.dispose({ exit: false });
});

test("/session：面板态按键不落输入区（列表阶段吞键，Esc 关闭）", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await runCommand(press, flush, "/session");
  press("z");
  press("1");
  assert.equal(app.state.inputText, "");
  assert.notEqual(app.state.history, null);
  press("escape");
  assert.equal(app.state.history, null);
  app.dispose({ exit: false });
});

test("/session：历史列表排除 side 会话，保留 rewind", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery({ origins: true }),
    agents,
  });
  await runCommand(press, flush, "/session");
  const ids = app.state.history?.records.map((r) => r.id);
  assert.deepEqual(
    ids,
    ["s-old", "s-rewind", "s-cur"],
    "side 不进列表，rewind 按编辑时间参与排序",
  );
  assert.equal(ids?.includes("s-side"), false);
  app.dispose({ exit: false });
});

test("/continue：不选编辑时间最新的 side 会话", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery({ origins: true }),
    agents,
  });
  await runCommand(press, flush, "/continue");
  assert.equal(app.state.activeSessionId, "s-old");
  app.dispose({ exit: false });
});

test("listSessionRecords：side 会话在读取探针前被过滤", async () => {
  const probed: string[] = [];
  const records = await listSessionRecords({
    sessionQuery: {
      listSessions: async () => [
        {
          header: { id: "s-side", createdAt: 2_000, cwd: CWD, origin: "side" },
          live: false,
          persisted: true,
        },
        {
          header: {
            id: "s-rewind",
            createdAt: 1_000,
            cwd: CWD,
            origin: "rewind",
          },
          live: false,
          persisted: true,
        },
      ],
      listEvents: async () => [],
    },
    readMessages: async (id) => {
      probed.push(id);
      return [];
    },
  });
  assert.deepEqual(
    records.map((r) => r.id),
    ["s-rewind"],
    "side 被过滤，rewind 保留",
  );
  assert.deepEqual(probed, ["s-rewind"], "side 不触发 readMessages 探针");
});

test("/session：选中当前活跃 live 会话只提示，不切换也不报错", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await runCommand(press, flush, "/session");
  assert.equal(app.state.history?.records.length, 2);
  // 列表顺序 s-old、s-cur；下移到当前活跃行
  press("down");
  assert.equal(app.state.history?.index, 1);
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activeSessionId, "s-cur");
  assert.equal(app.state.history?.phase, "list");
  assert.match(app.state.history?.result ?? "", /已是当前活跃会话/);
  app.dispose({ exit: false });
});

test("/session：非本 TUI 在册的外部 live 会话仍不可切换", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery({ extraLive: true }),
    agents,
  });
  await runCommand(press, flush, "/session");
  assert.equal(app.state.history?.records[0]?.id, "s-live-ext");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.activeSessionId, "s-cur");
  assert.equal(app.state.history?.phase, "list");
  assert.match(
    app.state.history?.result ?? "",
    /live 会话不可切换（仍由其它进程或本 TUI 之外持有）/u,
  );
  app.dispose({ exit: false });
});

test("/session：d 删除走二次确认并删掉持久化目录", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-history-"));
  const previous = process.env.DSH_TUI_SESSION_ROOT;
  process.env.DSH_TUI_SESSION_ROOT = root;
  const dir = join(root, "proj", "s-old");
  mkdirSync(dir, { recursive: true });
  try {
    const { app, press, flush } = createTestApp({
      sessionId: "s-cur",
      sessionQuery: sessionQuery({ dirs: { "s-old": dir } }),
      agents,
    });
    await runCommand(press, flush, "/session");
    assert.equal(app.state.history?.index, 0);
    press("d");
    assert.equal(app.state.history?.phase, "confirm-delete");
    press("y");
    await flush();
    await settle();
    assert.equal(app.state.history?.phase, "list");
    assert.deepEqual(
      app.state.history?.records.map((r) => r.id),
      ["s-cur"],
    );
    assert.equal(existsSync(dir), false, "持久化会话目录已删除");
    assert.match(app.state.history?.result ?? "", /已删除会话「旧会话标题」/);
    app.dispose({ exit: false });
  } finally {
    if (previous === undefined) delete process.env.DSH_TUI_SESSION_ROOT;
    else process.env.DSH_TUI_SESSION_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("/session：x 清理空会话（二次确认）", async () => {
  const root = mkdtempSync(join(tmpdir(), "tui-history-"));
  const previous = process.env.DSH_TUI_SESSION_ROOT;
  process.env.DSH_TUI_SESSION_ROOT = root;
  const dir = join(root, "proj", "s-old");
  mkdirSync(dir, { recursive: true });
  try {
    const { app, press, flush } = createTestApp({
      sessionId: "s-cur",
      sessionQuery: sessionQuery({ empty: true, dirs: { "s-old": dir } }),
      agents,
    });
    await runCommand(press, flush, "/session");
    // 空会话探针：非 live、已持久化、无用户消息 → 可清理
    assert.equal(
      app.state.history?.records.find((r) => r.id === "s-old")?.isEmpty,
      true,
    );
    press("x");
    assert.equal(app.state.history?.phase, "confirm-clean");
    press("y");
    await flush();
    await settle();
    assert.equal(app.state.history?.phase, "list");
    assert.equal(existsSync(dir), false);
    app.dispose({ exit: false });
  } finally {
    if (previous === undefined) delete process.env.DSH_TUI_SESSION_ROOT;
    else process.env.DSH_TUI_SESSION_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("/session clean：打开面板后直接进入清理确认", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery({ empty: true }),
    agents,
  });
  await runCommand(press, flush, "/session clean");
  assert.equal(app.state.history?.phase, "confirm-clean");
  press("n");
  assert.equal(app.state.history?.phase, "list");
  app.dispose({ exit: false });
});

test("/new：新建会话切过去，旧会话可经 /session 切回", async () => {
  const { app, press, flush, contentText } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await runCommand(press, flush, "/new");
  const id = app.state.activeSessionId;
  assert.notEqual(id, "s-cur");
  assert.match(id ?? "", /^tui-/);
  assert.match(contentText(), /已新建会话/);
  app.dispose({ exit: false });
});

test("/continue：切到当前目录最新的非 live 会话", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  await runCommand(press, flush, "/continue");
  assert.equal(app.state.activeSessionId, "s-old");
  assert.equal(app.state.sessionTitle, "旧会话标题");
  app.dispose({ exit: false });
});

test("/session：宿主未挂载 sessionQuery 时只 warn", async () => {
  const { app, press, flush, contentText } = createTestApp();
  await runCommand(press, flush, "/session");
  assert.equal(app.state.history, null);
  assert.match(contentText(), /历史会话服务不可用/);
  app.dispose({ exit: false });
});

test("历史面板打开/关闭时输入区与提示行总高不变", async () => {
  const { app, press, flush } = createTestApp({
    sessionId: "s-cur",
    sessionQuery: sessionQuery(),
    agents,
  });
  const metrics = (): Record<string, number> => {
    const geom = frameGeometry(app.state, { cols: 80, rows: 24 });
    return {
      contentTopH: geom.contentTopH,
      footerPlusHint: geom.footerHeight + geom.hintHeight,
      statusHeight: geom.statusHeight,
      activityH: geom.activityH,
      dialogueH: geom.dialogueH,
    };
  };
  const before = metrics();
  await runCommand(press, flush, "/session");
  assert.equal(app.state.history?.phase, "list");
  assert.deepEqual(metrics(), before);
  press("escape");
  await settle();
  assert.deepEqual(metrics(), before);
  app.dispose({ exit: false });
});
