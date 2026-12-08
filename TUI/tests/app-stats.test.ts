// TUI/tests/app-stats.test.ts — token 用量双口径（状态行 ctx/cache 段 + /stats）与上下文窗口解析
//
// 口径（旧代同款，「最近一次请求为准」）：
//   - 状态行 ctx 段 = 最近一次调用 input + cacheRead；百分比分母 = 模型上下文窗口；
//   - cache 段 = cacheRead / (input + cacheRead)，分母为 0 时给 `n/a`；
//   - 本会话累计（usageTotals）逐次累加、会话切换清零；
//   - 上下文窗口走宿主 `llm.resolveModelInfo(provider, model)`，读到后补一次同载荷读数。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { buildFrame } from "../src/app/layout.ts";
import type { FrameRow } from "../src/renderer/screen.ts";
import { createContextWindowCache } from "../src/app/adapter/host-model.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

/** 状态行整帧文本（拼齐所有行，便于找段）。 */
function frameText(state: Parameters<typeof buildFrame>[0]): string {
  return buildFrame(state, { rows: 24, cols: 120 })
    .map((row: FrameRow) => row.segments.map((seg) => seg.text).join(""))
    .join("\n");
}

/** 一条 `assistant/message`（带 usage 载荷）走宿主事件链。 */
function usageEvent(usage: Record<string, unknown>): unknown {
  return {
    type: "assistant/message",
    seq: 2,
    time: 2,
    data: { message: { content: [] }, turn: 1, step: 1, usage },
  };
}

test("/stats：有 usage 时给双口径与命中率（最近一次 + 累计）", async () => {
  const { app, press, flush } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    usageEvent({
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 3000,
    }),
  );
  await flush();
  typeLine(press, "/stats");
  press("enter");
  await flush();
  const notice = app.state.local.map((line) => line.text).join("\n");
  assert.match(notice, /最近一次调用：输入 1000 · 输出 200 · 缓存读 3000/);
  assert.match(notice, /本会话累计：输入 1000 · 输出 200 · 缓存读 3000/);
  // 窗口未知（llm 未挂载）→ 只显绝对量
  assert.match(notice, /上下文：4000/);
  assert.match(notice, /缓存命中率：75%（最近一次）/);
  app.dispose({ exit: false });
});

test("/stats：无 usage（新会话）→ 四行占位，命中率给 n/a", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/stats");
  press("enter");
  await flush();
  const notice = app.state.local.map((line) => line.text).join("\n");
  assert.match(notice, /最近一次调用：—/);
  assert.match(notice, /上下文：—/);
  assert.match(notice, /缓存命中率：n\/a/);
  app.dispose({ exit: false });
});

test("/stats：缓存分母为 0（input 与 cacheRead 全 0）→ 命中率 n/a，不除零", async () => {
  const { app, press, flush } = createTestApp();
  app.onSessionEvent(
    { id: "session-1" },
    usageEvent({
      inputTokens: 0,
      outputTokens: 40,
      cacheReadTokens: 0,
    }),
  );
  await flush();
  typeLine(press, "/stats");
  press("enter");
  await flush();
  const notice = app.state.local.map((line) => line.text).join("\n");
  assert.match(notice, /缓存命中率：n\/a（最近一次）/);
  assert.match(notice, /上下文：0/);
  app.dispose({ exit: false });
});

test("状态行：读到上下文窗口后 ctx 段补百分比，cache 段给命中率", async () => {
  const llm = {
    listProviders: () => [{ id: "deepseek" }],
    listModels: () => [],
    resolveModelInfo: () => ({ context: { contextWindow: 8000 } }),
  };
  const { app, agent, flush } = createTestApp({ llm: () => llm });
  // 宿主当前路由从 `agent.model.current()` 读（模型选择记录由宿主维护）
  agent.model.selection = { provider: "deepseek", model: "deepseek-flash" };
  app.onSessionEvent(
    { id: "session-1" },
    usageEvent({
      inputTokens: 2000,
      outputTokens: 100,
      cacheReadTokens: 2000,
    }),
  );
  await flush();
  await settle();
  assert.equal(app.state.usage?.contextWindow, 8000);
  const text = frameText(app.state);
  assert.match(text, /ctx 4k\(50%\)/);
  assert.match(text, /cache 50%/);
  app.dispose({ exit: false });
});

test("状态行：窗口取不到（服务缺失 / 抛错）→ 只显绝对量", async () => {
  const llm = {
    listProviders: () => [],
    resolveModelInfo: () => {
      throw new Error("未披露窗口");
    },
  };
  const { app, agent, flush } = createTestApp({ llm: () => llm });
  agent.model.selection = { provider: "deepseek", model: "deepseek-flash" };
  app.onSessionEvent(
    { id: "session-1" },
    usageEvent({
      inputTokens: 1500,
      outputTokens: 10,
      cacheReadTokens: 500,
    }),
  );
  await flush();
  await settle();
  assert.equal(app.state.usage?.contextWindow, undefined);
  const text = frameText(app.state);
  assert.match(text, /ctx 2k(?!\()/);
  app.dispose({ exit: false });
});

test("上下文窗口缓存：命中一次后不重复解析，失败也记住（不反复重试）", async () => {
  let calls = 0;
  const llm = {
    listProviders: () => [],
    resolveModelInfo: (_provider: string, model: string) => {
      calls += 1;
      if (model === "broken") throw new Error("未披露");
      return { context: { contextWindow: 64000 } };
    },
  };
  const cache = createContextWindowCache(() => llm);
  assert.equal(cache.known("p", "ok"), undefined, "未解析前无读数");
  assert.equal(await cache.resolve("p", "ok"), 64000);
  assert.equal(cache.known("p", "ok"), 64000);
  assert.equal(await cache.resolve("p", "ok"), 64000);
  assert.equal(calls, 1, "命中缓存不重复解析");
  assert.equal(await cache.resolve("p", "broken"), undefined);
  assert.equal(await cache.resolve("p", "broken"), undefined);
  assert.equal(calls, 2, "失败记住，不重试");
  // 服务缺失：直接回 undefined，不抛
  const none = createContextWindowCache(() => undefined);
  assert.equal(await none.resolve("p", "m"), undefined);
});
