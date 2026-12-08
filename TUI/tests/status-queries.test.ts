// TUI/tests/status-queries.test.ts — 状态行数据源（时间 / cwd / git 摘要）
//
// 覆盖：git 摘要解析（分支、领先/落后、未暂存三类计数、非仓库占位）、摘要格式化、
// 家目录缩略与时间只到分钟（与旧代 `app/status.ts` 同口径）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatGitStatus,
  parseGitStatus,
  shortenHome,
} from "../src/app/runtime/status-queries.ts";
import { formatClock } from "../src/app/runtime/lifecycle.ts";

test("parseGitStatus：分支、领先落后与未暂存三类计数", () => {
  const stdout = [
    "## main...origin/main [ahead 2, behind 1]",
    " M src/a.ts",
    "?? docs/new.md",
    " D old.txt",
    "M  staged-only.ts",
  ].join("\n");
  assert.deepEqual(parseGitStatus(stdout), {
    branch: "main",
    ahead: 2,
    behind: 1,
    added: 1,
    modified: 1,
    deleted: 1,
  });
  // 仅暂存改动（Y 列为空格）不计入未暂存
  assert.equal(parseGitStatus("## dev\nM  a.ts")?.modified, 0);
  // 无分支行 = 非仓库 / 异常输出
  assert.equal(parseGitStatus(""), null);
});

test("formatGitStatus：计数为 0 省略，空分支给占位", () => {
  assert.equal(
    formatGitStatus({
      branch: "main",
      ahead: 1,
      behind: 0,
      added: 2,
      modified: 3,
      deleted: 1,
    }),
    "main ↑1 +2 ~3 -1",
  );
  assert.equal(
    formatGitStatus({
      branch: "dev",
      ahead: 0,
      behind: 0,
      added: 0,
      modified: 0,
      deleted: 0,
    }),
    "dev",
  );
  assert.equal(
    formatGitStatus({
      branch: "",
      ahead: 0,
      behind: 0,
      added: 0,
      modified: 0,
      deleted: 0,
    }),
    "—",
  );
});

test("shortenHome：家目录缩成 ~，其余原样", () => {
  assert.equal(shortenHome("/home/me", "/home/me"), "~");
  assert.equal(shortenHome("/home/me/proj", "/home/me"), "~/proj");
  assert.equal(shortenHome("/srv/x", "/home/me"), "/srv/x");
});

test("formatClock：与旧代一致只到分钟", () => {
  const at = new Date(2026, 11, 8, 9, 5, 41).getTime();
  assert.equal(formatClock(at), "09:05");
});
