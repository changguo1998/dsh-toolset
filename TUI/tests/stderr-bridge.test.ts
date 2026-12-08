// TUI/tests/stderr-bridge.test.ts — 运行期 stderr 桥与 notice 前缀
//
// 覆盖：notice 前缀（时间 + 来源、多行/已带前缀/空白原样）、外部日志 tone 判定、
// 噪声行过滤、桥的按行交付 / 回调形态 / 还原时残行透传。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  externalLogTone,
  installStderrBridge,
  isSuppressedHostLog,
} from "../src/app/adapter/stderr-bridge.ts";
import { formatNoticeLine } from "../src/app/adapter/notice-format.ts";

function fakeStderr(): {
  write(chunk: unknown, ...rest: unknown[]): unknown;
  written: string[];
} {
  const written: string[] = [];
  return {
    written,
    write(chunk: unknown): unknown {
      written.push(String(chunk));
      return true;
    },
  };
}

test("notice 前缀：时间 + 来源；多行 / 已带前缀 / 空白原样", () => {
  const at = new Date(2026, 11, 8, 9, 5, 41).getTime();
  assert.equal(formatNoticeLine("已切换主题", at), "[09:05:41 tui] 已切换主题");
  assert.equal(
    formatNoticeLine("[rule-engine] 命中规则", at),
    "[09:05:41 rule-engine] 命中规则",
  );
  assert.equal(formatNoticeLine("多行\n正文", at), "多行\n正文");
  assert.equal(
    formatNoticeLine("[09:05:41 tui] 再来一次", at),
    "[09:05:41 tui] 再来一次",
  );
  assert.equal(formatNoticeLine("   ", at), "   ");
  // 无时间戳（非法值）→ 只留来源
  assert.equal(formatNoticeLine("提示"), "[tui] 提示");
});

test("外部日志 tone：error / warn / log 三档", () => {
  // 判据只看 error / fatal 与 warn(ing) / 警告 这些词；`failed` 不算 error（旧代同口径）
  assert.equal(externalLogTone("write error"), "error");
  assert.equal(externalLogTone("fatal: 通道断开"), "error");
  assert.equal(externalLogTone("warn: 文件缺失"), "warn");
  assert.equal(externalLogTone("警告：端口占用"), "warn");
  assert.equal(externalLogTone("write failed"), "log");
  assert.equal(externalLogTone("loaded models"), "log");
});

test("噪声行过滤：模型目录 listing 丢弃，失败行保留", () => {
  assert.equal(
    isSuppressedHostLog(
      "[llm-deepseek-api-key] model listing from https://x loaded 3 model(s), skipped 0 row(s)",
    ),
    true,
  );
  assert.equal(
    isSuppressedHostLog(
      "[llm-deepseek-api-key] model listing from https://x failed",
    ),
    false,
  );
});

test("桥：按行交付、噪声丢弃、restore 后还原并透传残行", () => {
  const stderr = fakeStderr();
  const lines: string[] = [];
  const bridge = installStderrBridge(
    (line) => lines.push(line),
    stderr as never,
  );
  stderr.write("第一行\n第二行\n");
  stderr.write(
    "[llm-deepseek-api-key] model listing from https://x loaded 1 model(s), skipped 0 row(s)\n",
  );
  assert.deepEqual(lines, ["第一行", "第二行"]);
  // 残行（未成行）在 restore 时透传给原始 write
  stderr.write("未成行");
  bridge.restore();
  assert.deepEqual(stderr.written, ["未成行"]);
});

test("桥：回调形态照常接管并在微任务后回调", async () => {
  const stderr = fakeStderr();
  const lines: string[] = [];
  const bridge = installStderrBridge(
    (line) => lines.push(line),
    stderr as never,
  );
  let called = false;
  stderr.write("console 文本\n", () => {
    called = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(lines, ["console 文本"]);
  assert.equal(called, true);
  bridge.restore();
});
