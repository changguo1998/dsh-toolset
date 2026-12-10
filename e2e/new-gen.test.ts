/**
 * e2e（子进程形态）：真宿主 + 真模型的端到端用例。
 *
 * 判据来源：屏幕捕获文本里的短子串（`Type a message` / 模型段 / 回合标记 / 工具回执）。
 * 需要 `TOLLGATE_API_KEY`（模型网关）与 `redis-server` / `herdr`；缺省时整组跳过。
 *
 * 运行：`pnpm run test:e2e`（约 3 分钟，含一次 profile 安装与四次真宿主起停）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { hasModelKey, prepareHome, runTui } from "./harness.ts";

const ready = (() => {
  if (!hasModelKey()) return { ok: false, reason: "缺少 TOLLGATE_API_KEY" };
  const prepared = prepareHome();
  if (!prepared.ok) return prepared;
  return { ok: true, reason: "" };
})();

const skip = ready.ok ? false : `e2e 前置缺失：${ready.reason}`;

/** 首帧出现 `Type a message` 的最短等待（毫秒）。 */
const BOOT_MS = 12_000;

test("首帧：输入区占位与模型段按配置回填", { skip }, () => {
  const { text } = runTui({ totalMs: 25_000 });
  assert.match(text, /Type a message/, "输入区占位应出现（首帧已渲染）");
  assert.match(text, /tg\/ds41f/, "状态行的模型段应回填 tg/ds41f");
});

test("一轮对话：提交一句后回合起来并收到回复", { skip }, () => {
  const { text } = runTui({
    totalMs: 75_000,
    steps: [
      { atMs: BOOT_MS, text: "只回复：e2e-ok" },
      { atMs: BOOT_MS + 500, key: "enter" },
    ],
  });
  assert.match(text, /⇆1/, "应出现第 1 个回合标记");
  assert.match(text, /e2e-ok/, "应看到模型回复正文");
});

test(
  "模型面工具：c_log 揭示后调用回结构化回执",
  {
    skip:
      skip === false && process.env["E2E_TOOLS"] !== "1"
        ? "需要 E2E_TOOLS=1（多一跳模型，较慢）"
        : skip,
  },
  () => {
    const { output } = runTui({
      totalMs: 120_000,
      steps: [
        {
          atMs: BOOT_MS,
          text: "先 c_tool_query 揭示 c_log，再调 c_log（source=shell，limit=1）。只回一行回执。",
        },
        { atMs: BOOT_MS + 500, key: "enter" },
      ],
    });
    assert.match(output, /c_tool_query/, "应看到揭示工具的调用行");
    assert.match(output, /c_log/, "应看到 c_log 的调用行");
    assert.match(output, /"ok":true/, "c_log 回执应是 ok:true");
  },
);
