// TUI/tests/warn-sink.test.ts — 告警出口 pickWarn 的宿主 logger 与 stderr 回落
//
// 覆盖：宿主 logger(scope).warn 输出只带一个 `[scope] ` 前缀（不叠加自加前缀）、
// 消息自带 `[scope] ` 时剥离 / 原样输出、logger.warn 抛错与缺 logger 回落 stderr
// 的 `[scope] warn: ` 行格式。

import { test } from "node:test";
import assert from "node:assert/strict";

import { pickWarn } from "../src/app/runtime/context.ts";

/** 捕获 `process.stderr.write` 输出（锁死回落行格式）。 */
function captureStderr(run: () => void): string {
  const chunks: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    return true;
  }) as typeof process.stderr.write;
  try {
    run();
  } finally {
    process.stderr.write = original;
  }
  return chunks.join("");
}

test("告警出口: 宿主 logger 输出只带一个 [tui] 前缀，不写 stderr", () => {
  const scopes: string[] = [];
  const lines: string[] = [];
  const ctx = {
    logger: (scope: string) => {
      scopes.push(scope);
      // 模拟宿主 exporter: 输出行前加 `[scope] `
      return { warn: (line: string) => lines.push(`[${scope}] ${line}`) };
    },
  };
  const stderr = captureStderr(() => {
    pickWarn(ctx, "tui")("装配失败，TUI 未启动：boom");
  });
  assert.deepEqual(scopes, ["tui"]);
  assert.deepEqual(lines, ["[tui] 装配失败，TUI 未启动：boom"]);
  assert.equal(lines[0]?.startsWith("[tui] [tui]"), false);
  assert.equal(stderr, "");
});

test("告警出口: logger.warn 抛错时回落 stderr 的 [tui] warn: 行", () => {
  const ctx = {
    logger: () => ({
      warn: (): void => {
        throw new Error("fake: logger.warn 抛错（用例造）");
      },
    }),
  };
  const stderr = captureStderr(() => {
    pickWarn(ctx, "tui")("装配失败，TUI 未启动：boom");
  });
  assert.equal(stderr, "[tui] warn: 装配失败，TUI 未启动：boom\n");
  assert.equal(stderr.includes("[tui] [tui]"), false);
});

test("告警出口: 缺 logger 时回落 stderr 的 [tui] warn: 行", () => {
  const stderr = captureStderr(() => {
    pickWarn({}, "tui")("ctx 无 effect：TUI 卸载钩子未登记");
  });
  assert.equal(stderr, "[tui] warn: ctx 无 effect：TUI 卸载钩子未登记\n");
  assert.equal(stderr.includes("[tui] [tui]"), false);
});

test("告警出口: 消息已自带 [tui] 时宿主与 stderr 都不重复前缀", () => {
  const lines: string[] = [];
  const ctx = {
    logger: (scope: string) => ({
      warn: (line: string) => lines.push(`[${scope}] ${line}`),
    }),
  };
  const stderr = captureStderr(() => {
    pickWarn(ctx, "tui")("[tui] 已带前缀的文案");
  });
  assert.deepEqual(lines, ["[tui] 已带前缀的文案"]);
  assert.equal(stderr, "");

  const fallback = captureStderr(() => {
    pickWarn({}, "tui")("[tui] 已带前缀的文案");
  });
  assert.equal(fallback, "[tui] 已带前缀的文案\n");
});
