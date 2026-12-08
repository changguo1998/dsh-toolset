// TUI/tests/shell-log.test.ts — `$` 模式输出的落文件形制与轮转
//
// 口径（用户裁定）：命令与输出写进**当前会话目录**下的 `shell.log`——每条命令一段，
// 带时间戳与退出码；单文件超 1 MiB 轮转为 `shell.log.1`。会话目录定位复用
// `adapter/session-paths.ts`（`<根>/<slug>/<id>`），本模块不自己拼路径。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SHELL_LOG_MAX_BYTES,
  SHELL_LOG_NAME,
  appendShellRecord,
  formatShellRecord,
  shellLogDir,
  type ShellLogRecord,
} from "../src/app/adapter/shell-log.ts";

/** 造一个临时会话根：`<root>/proj-report/<id>` 即该会话目录（与宿主 `<slug>/<id>` 同形）。 */
function makeSessionRoot(id: string): { root: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), "tui-shell-log-"));
  const dir = join(root, "proj-report", id);
  mkdirSync(dir, { recursive: true });
  return { root, dir };
}

function record(overrides: Partial<ShellLogRecord> = {}): ShellLogRecord {
  return {
    command: "echo hi",
    cwd: "/tmp",
    startedAt: Date.UTC(2026, 8, 27, 10, 20, 30),
    elapsedMs: 12,
    result: {
      code: 0,
      signal: null,
      stdout: "hi\n",
      stderr: "",
      timedOut: false,
      truncated: false,
    },
    ...overrides,
  };
}

test("formatShellRecord：一段记录含命令 / cwd / stdout / stderr / 退出摘要", () => {
  const text = formatShellRecord(
    record({
      result: {
        code: 2,
        signal: null,
        stdout: "out-1\nout-2\n",
        stderr: "bad\n",
        timedOut: false,
        truncated: false,
      },
    }),
  );
  const lines = text.split("\n");
  assert.equal(lines[0], "===== 2026-09-27T10:20:30.000Z · $ echo hi");
  assert.ok(text.includes("cwd: /tmp"));
  assert.ok(text.includes("--- stdout ---\nout-1\nout-2\n"));
  assert.ok(text.includes("--- stderr ---\nbad\n"));
  assert.ok(text.includes("--- end: exit 2 · 12ms ---"));
  assert.ok(text.endsWith("\n"), "记录以换行收尾（行区间可回读）");
});

test("formatShellRecord：超时 / 截断 / 拦截各有明确标注", () => {
  const timedOut = formatShellRecord(
    record({
      command: "sleep 99",
      result: {
        code: null,
        signal: "SIGTERM",
        stdout: "",
        stderr: "",
        timedOut: true,
        truncated: true,
      },
      timeoutMs: 30_000,
    }),
  );
  assert.ok(
    timedOut.includes("--- 输出过长，已截断（单流上限 20000 字符） ---"),
  );
  assert.ok(timedOut.includes("--- end: timeout（30s，已终止） · 12ms ---"));
  const blocked = formatShellRecord(
    record({
      command: "rm -rf /",
      result: undefined,
      blocked: "命中规则1\n命中规则2",
      elapsedMs: 0,
    }),
  );
  assert.ok(blocked.includes("--- blocked ---\n命中规则1\n命中规则2"));
  assert.ok(blocked.includes("--- end: blocked（未执行） · 0ms ---"));
});

test("appendShellRecord：写进会话目录，返回路径与本次行区间", () => {
  const id = "tui-replay-1";
  const { root, dir } = makeSessionRoot(id);
  const first = appendShellRecord(id, record(), [root]);
  assert.ok(first.ok, "落盘成功");
  if (!first.ok) return;
  assert.equal(first.path, join(dir, SHELL_LOG_NAME));
  assert.equal(first.startLine, 1);
  const text1 = readFileSync(first.path, "utf8");
  assert.equal(
    first.endLine,
    text1.split("\n").length - 1,
    "行区间覆盖刚写的整段",
  );

  const second = appendShellRecord(id, record({ command: "ls" }), [root]);
  assert.ok(second.ok);
  if (!second.ok) return;
  assert.equal(second.startLine, first.endLine + 1, "第二段接在第一段之后");
  const text2 = readFileSync(second.path, "utf8");
  assert.ok(text2.includes("$ echo hi") && text2.includes("$ ls"));
});

test("appendShellRecord：超过 1 MiB 轮转为 shell.log.1，主文件重开", () => {
  const id = "tui-replay-2";
  const { root, dir } = makeSessionRoot(id);
  const path = join(dir, SHELL_LOG_NAME);
  // 预置一个接近上限的大文件（内容无关，只需体积）
  writeFileSync(path, "x".repeat(SHELL_LOG_MAX_BYTES), "utf8");
  const written = appendShellRecord(id, record(), [root]);
  assert.ok(written.ok);
  if (!written.ok) return;
  assert.equal(written.startLine, 1, "轮转后新文件从第 1 行起");
  assert.ok(
    statSync(join(dir, SHELL_LOG_NAME + ".1")).size >= SHELL_LOG_MAX_BYTES,
    "旧内容成为 .1",
  );
  assert.ok(statSync(path).size < SHELL_LOG_MAX_BYTES, "主文件重开为小文件");
  assert.ok(readFileSync(path, "utf8").includes("$ echo hi"));
});

test("appendShellRecord：会话目录不存在 → 失败回执（不抛、不自造路径）", () => {
  const root = mkdtempSync(join(tmpdir(), "tui-shell-log-none-"));
  const written = appendShellRecord("tui-missing", record(), [root]);
  assert.equal(written.ok, false);
  if (written.ok) return;
  assert.ok(written.reason.length > 0);
});

test("shellLogDir：非法会话 id 直接拒绝（复用 session-paths 白名单）", () => {
  const { root } = makeSessionRoot("tui-ok-1");
  const found = shellLogDir("../evil", [root]);
  assert.equal(found.ok, false);
});
