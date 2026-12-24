/**
 * e2e（子进程形态）：真宿主 + 真模型的端到端用例。
 *
 * 判据来源：屏幕捕获文本里的短子串（`Type a message` / 模型段 / 回合标记 / 工具回执 /
 * 审批面板）。需要 `dsh`（宿主 0.3.0-rc.4）、`script`（util-linux）、可写的
 * `XDG_RUNTIME_DIR`（pnpm 装依赖；沙箱内只读时改指临时目录）与 `TOLLGATE_API_KEY`（模型网关）；
 * 当前四条用例不需要 `redis-server` / `herdr`；缺 `TOLLGATE_API_KEY` 时整组跳过。
 *
 * 运行：`pnpm run test:e2e`（约 5 分钟，含一次 profile 安装与四次真宿主起停）。
 * 每次运行都把去 ANSI 的屏幕文本落到 `tmp/e2e/<名字>.log`（失败复盘的唯一现场证据）。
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
  const { text } = runTui({ totalMs: 25_000, dumpAs: "first-frame" });
  assert.match(text, /Type a message/, "输入区占位应出现（首帧已渲染）");
  assert.match(text, /tg\/ds41f/, "状态行的模型段应回填 tg/ds41f");
});

test("一轮对话：提交一句后回合起来并收到回复", { skip }, () => {
  const { text } = runTui({
    totalMs: 75_000,
    dumpAs: "one-turn",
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
        ? "需要 E2E_TOOLS=1（多两跳模型，较慢）"
        : skip,
  },
  () => {
    const { text } = runTui({
      totalMs: 150_000,
      dumpAs: "tools",
      steps: [
        {
          atMs: BOOT_MS,
          text: "先 c_tool_query 揭示 c_log，再调 c_log（source=shell，limit=1）。只回一行回执。",
        },
        { atMs: BOOT_MS + 500, key: "enter" },
      ],
    });
    assert.match(text, /c_tool_query/, "应看到揭示工具的调用行");
    assert.match(text, /c_log/, "应看到 c_log 的调用行");
    // 揭示后调用成功的证据：c_log 的 shell 来源回执文本（无记录也是一条回执）
    // 工具结果最多 5 行：长 JSON 中间行以 `…` 折叠，故按首尾可见片段断言结构化回执
    assert.match(text, /"ok":true/, "c_log 应回成功回执");
    assert.match(text, /"source":"shell"/, "c_log 应回 shell 来源回执");
    assert.match(
      text,
      /命令记录|shell\.log/,
      "c_log 回执文本应含 $ 命令记录说明",
    );
    assert.doesNotMatch(
      text,
      /未在当前会话揭示/,
      "揭示门禁不应拦下 c_log（拦下说明揭示未生效）",
    );
  },
);

test(
  "审批面板：c_run 在 ask 模式下等审批，按 1 放行后回执成功",
  {
    skip:
      skip === false && process.env["E2E_TOOLS"] !== "1"
        ? "需要 E2E_TOOLS=1（多两跳模型，较慢）"
        : skip,
  },
  () => {
    const { text } = runTui({
      totalMs: 190_000,
      dumpAs: "approval",
      steps: [
        {
          atMs: BOOT_MS,
          text: "调 c_run（language=bash，script=echo approval-ok）。",
        },
        { atMs: BOOT_MS + 500, key: "enter" },
        // 模型首跳耗时波动大（30–90 s）：等屏幕真正出现审批面板后再按「批准」
        {
          atMs: BOOT_MS + 600,
          awaitText: "等待审批",
          awaitTimeoutMs: 140_000,
          key: "1",
        },
      ],
    });
    assert.match(text, /等待审批/, "应弹出审批面板");
    assert.match(text, /批准/, "审批选项应含「批准」");
    assert.match(text, /"ok":true/, "放行后 c_run 应回成功回执");
    assert.match(text, /approval-ok/, "放行后应看到脚本输出");
    assert.doesNotMatch(
      text,
      /审批未通过|审批已超时/,
      "审批不应被拒绝或超时（面板参数文本里的 approval-ok 不算成功）",
    );
  },
);
