// TUI/tests/title-cutoff.test.ts — 自动会话标题的提交窗口纯函数与按会话记账
//
// 口径照旧代插件 `session-title-cutoff`（1.0.0）：命令按 `\r?\n` / `;` / `&&` / `||` / `|`
// 切段后某段以 `git commit` 开头才算提交；窗口 = `seq > cutoff`，无 cutoff 或过滤为空回退全量。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMMIT_SEGMENT_RE,
  CommitCutoffTracker,
  commandOf,
  isCommitCall,
  isCommitCommand,
  latestCommitSeq,
  selectSinceCommit,
} from "../src/app/adapter/title-cutoff.ts";

test("isCommitCommand：正例覆盖 sudo / git -C / 多段命令 / --amend", () => {
  for (const command of [
    "git commit -m x",
    "sudo git commit -m x",
    "git -C /d commit -m x",
    "a && git commit -m x",
    "a; git commit",
    "git commit --amend",
    "git commit -a -m x",
    "  git  commit -m x",
    "echo hi\ngit commit -m x",
  ]) {
    assert.equal(isCommitCommand(command), true, command);
  }
});

test("isCommitCommand：反例不把提到 git commit 的文本算成提交", () => {
  for (const command of [
    'echo "git commit"',
    "git log",
    "grep git commit f",
    "git -C /d log",
    "git status && echo commit",
    "",
  ]) {
    assert.equal(isCommitCommand(command), false, command);
  }
  // 段落判定：只有整段以 git commit 开头才算（不是包含）
  assert.equal(COMMIT_SEGMENT_RE.test("  sudo git -C /d commit -m x"), true);
  assert.equal(COMMIT_SEGMENT_RE.test("sh -c 'git commit'"), false);
});

test("commandOf：JSON 取 command / cmd；非法 JSON 回原文；非字符串回 undefined", () => {
  assert.equal(commandOf('{"command":"git commit -m x"}'), "git commit -m x");
  assert.equal(commandOf('{"cmd":"git commit"}'), "git commit");
  assert.equal(commandOf('{"command":"","cmd":"git commit"}'), "git commit");
  assert.equal(commandOf('{"other":1}'), undefined);
  // 非法 JSON：退化为原文匹配
  assert.equal(commandOf("git commit -m x"), "git commit -m x");
  assert.equal(commandOf(undefined), undefined);
  assert.equal(commandOf(42), undefined);
  assert.equal(commandOf(""), undefined);
});

test("isCommitCall：从工具参数 JSON 判定提交调用", () => {
  assert.equal(isCommitCall('{"command":"git commit -m x"}'), true);
  assert.equal(isCommitCall('{"cmd":"sudo git commit"}'), true);
  assert.equal(isCommitCall('{"command":"git log"}'), false);
  assert.equal(isCommitCall('{"path":"/tmp"}'), false);
  assert.equal(isCommitCall(undefined), false);
  // 非法 JSON 的原文里出现 git commit 也算（旧代口径）
  assert.equal(isCommitCall("git commit -m x"), true);
});

test("selectSinceCommit：无 cutoff 回全量、有 cutoff 过滤、过滤为空回退全量", () => {
  const messages = [
    { seq: 1, text: "a" },
    { seq: 3, text: "b" },
    { seq: 7, text: "c" },
  ];
  // 分支一：无 cutoff
  assert.deepEqual(selectSinceCommit(messages, undefined), messages);
  // 分支二：有 cutoff，只留 seq > cutoff
  assert.deepEqual(
    selectSinceCommit(messages, 3).map((message) => message.seq),
    [7],
  );
  assert.deepEqual(
    selectSinceCommit(messages, 0).map((message) => message.seq),
    [1, 3, 7],
  );
  // 分支三：过滤为空 → 回退全量
  assert.deepEqual(
    selectSinceCommit(messages, 7).map((message) => message.seq),
    [1, 3, 7],
  );
});

test("CommitCutoffTracker：同会话推进覆盖、容量 FIFO 淘汰、clear", () => {
  const tracker = new CommitCutoffTracker(2);
  assert.equal(tracker.get("a"), undefined);
  tracker.note("a", 5);
  tracker.note("a", 9);
  assert.equal(tracker.get("a"), 9, "同会话只保留最新");
  assert.equal(tracker.size(), 1);
  tracker.note("b", 3);
  assert.equal(tracker.size(), 2);
  // 推进 a → a 挪到队尾，淘汰时 b 先出
  tracker.note("a", 11);
  tracker.note("c", 1);
  assert.equal(tracker.size(), 2);
  assert.equal(tracker.get("b"), undefined, "最久未推进的会话被淘汰");
  assert.equal(tracker.get("a"), 11);
  assert.equal(tracker.get("c"), 1);
  tracker.clear("a");
  assert.equal(tracker.get("a"), undefined);
  assert.equal(tracker.size(), 1);
  tracker.clear();
  assert.equal(tracker.size(), 0);
  // 非法入参静默忽略
  tracker.note("", 3);
  tracker.note("d", Number.NaN);
  assert.equal(tracker.size(), 0);
});

test("CommitCutoffTracker：容量缺省 256，超出淘汰最早一条", () => {
  const tracker = new CommitCutoffTracker();
  for (let index = 0; index < 256; index += 1) {
    tracker.note(`s${index}`, index);
  }
  assert.equal(tracker.size(), 256);
  tracker.note("overflow", 999);
  assert.equal(tracker.size(), 256);
  assert.equal(tracker.get("s0"), undefined);
  assert.equal(tracker.get("overflow"), 999);
});

test("latestCommitSeq：只认 tool/call，取最大 seq", () => {
  const events = [
    { seq: 1, type: "user/message", data: { text: "git commit" } },
    { seq: 2, type: "tool/call", data: { arguments: '{"command":"git log"}' } },
    {
      seq: 4,
      type: "tool/call",
      data: { arguments: '{"command":"git commit"}' },
    },
    {
      seq: 6,
      type: "tool/call",
      data: { arguments: '{"command":"a && sudo git commit -m x"}' },
    },
    {
      seq: 8,
      type: "tool/result",
      data: { arguments: '{"command":"git commit"}' },
    },
  ];
  assert.equal(latestCommitSeq(events), 6);
  assert.equal(latestCommitSeq([]), undefined);
  assert.equal(
    latestCommitSeq([
      { seq: 3, type: "tool/call", data: { arguments: '{"command":"ls"}' } },
    ]),
    undefined,
  );
  // seq 非数字的事件跳过
  assert.equal(
    latestCommitSeq([
      { seq: "x", type: "tool/call", data: { arguments: "git commit" } },
    ]),
    undefined,
  );
});
