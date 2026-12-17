// TUI/tests/host-approval.test.ts — 审批应答链（waterfall 应答者 + cBoundary 观察者缓存）
//
// 覆盖：面板文案、允许/拒绝裁定、超时按拒绝、abort 按取消、dispose 收尾、
// 观察者把历史上下文缓存进面板辅助材料（面板数据本身来自 approval/request）。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildApprovalPrompt,
  createApprovalBridge,
  createApprovalHistoryCache,
  registerApprovalObserver,
} from "../src/app/adapter/host-approval.ts";
import type { DshEvent } from "../src/app/adapter/types/events.ts";

function collect(): {
  events: DshEvent[];
  bridge: ReturnType<typeof createApprovalBridge>;
} {
  const events: DshEvent[] = [];
  const bridge = createApprovalBridge({
    timeoutMs: 1000,
    emit: (event) => events.push(event),
    now: () => 5_000,
    schedule: () => 1,
    cancelSchedule: () => {},
  });
  return { events, bridge };
}

test("answerer 先把审批面板事件发出去，再等面板裁定", async () => {
  const { events, bridge } = collect();
  const pending = bridge.answerer(
    { toolName: "bash", reason: "需要执行命令" },
    () => Promise.resolve("unavailable" as const),
  );
  assert.equal(events.length, 1);
  const opened = events[0];
  assert.equal(opened?.type, "approval");
  assert.equal(
    (opened as { prompt: string }).prompt,
    "允许工具 bash 执行?：需要执行命令",
  );
  bridge.approve((opened as { id: string }).id, true);
  assert.equal(await pending, "allowed-once");
  assert.deepEqual(bridge.pendingIds(), []);
});

test("拒绝裁定返回 rejected；取消返回 cancelled", async () => {
  const { events, bridge } = collect();
  const first = bridge.answerer({ toolName: "read" }, () =>
    Promise.resolve("unavailable" as const),
  );
  bridge.approve((events[0] as { id: string }).id, false);
  assert.equal(await first, "rejected");

  const second = bridge.answerer({ toolName: "write" }, () =>
    Promise.resolve("unavailable" as const),
  );
  bridge.cancel((events[1] as { id: string }).id);
  assert.equal(await second, "cancelled");
});

test("超时按拒绝并另发 approval-closed(timeout)", async () => {
  let fire: (() => void) | undefined;
  const events: DshEvent[] = [];
  const bridge = createApprovalBridge({
    timeoutMs: 10,
    emit: (event) => events.push(event),
    schedule: (fn) => {
      fire = fn;
      return 1;
    },
    cancelSchedule: () => {},
  });
  const pending = bridge.answerer({ toolName: "bash" }, () =>
    Promise.resolve("unavailable" as const),
  );
  fire?.();
  assert.equal(await pending, "rejected");
  assert.deepEqual(events[1], {
    type: "approval-closed",
    id: (events[0] as { id: string }).id,
    reason: "timeout",
  });
});

test("请求 signal 已 abort 时立即取消", async () => {
  const { events, bridge } = collect();
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    await bridge.answerer({ toolName: "bash", signal: controller.signal }, () =>
      Promise.resolve("unavailable" as const),
    ),
    "cancelled",
  );
  assert.equal(events.length, 2);
});

test("toolName 缺失时放行给下一个应答者（不吞请求）", async () => {
  const { events, bridge } = collect();
  const outcome = await bridge.answerer({}, () =>
    Promise.resolve("allowed-once" as const),
  );
  assert.equal(outcome, "allowed-once");
  assert.deepEqual(events, []);
});

test("dispose 把在册审批按取消裁定并清空历史缓存", async () => {
  const { bridge } = collect();
  const pending = bridge.answerer({ toolName: "bash" }, () =>
    Promise.resolve("unavailable" as const),
  );
  bridge.dispose();
  assert.equal(await pending, "cancelled");
  assert.deepEqual(bridge.pendingIds(), []);
});

test("cBoundary 观察者缓存历史上下文，面板文案据此补参数摘要", () => {
  const cache = createApprovalHistoryCache();
  let callback: ((context: unknown) => void) | undefined;
  const off = registerApprovalObserver(
    {
      register: (registration: unknown) => {
        callback = (registration as { callback: (context: unknown) => void })
          .callback;
        return () => {};
      },
    },
    cache,
  );
  assert.equal(typeof callback, "function");
  callback?.({
    toolName: "bash",
    summary: "npm test",
    callId: "c1",
    turn: 2,
    step: 1,
    sessionId: "s1",
  });
  const entry = cache.find("c1", "bash");
  assert.equal(entry?.summary, "npm test");
  assert.equal(entry?.turn, 2);
  assert.equal(
    buildApprovalPrompt({ agent: null, toolName: "bash", callId: "c1" }, entry),
    ["允许工具 bash 执行?", "参数：npm test"].join("\n"),
  );
  off();
});

test("服务面缺失 / 形状不符时观察者退化为空注销", () => {
  const cache = createApprovalHistoryCache();
  assert.equal(typeof registerApprovalObserver(undefined, cache), "function");
  assert.equal(
    typeof registerApprovalObserver({ register: "not-a-function" }, cache),
    "function",
  );
});

test("审批草稿明细：tool/call 参数登记表按 callId 取命令全文；裁定后清理", async () => {
  const { ToolCallCache, approvalDetailOf } =
    await import("../src/app/adapter/approval-tool-calls.ts");
  const cache = new ToolCallCache();
  const detail = approvalDetailOf(
    "bash",
    JSON.stringify({ command: "rm -rf /tmp/x", description: "清理" }),
    "rm -rf /tmp/x",
  );
  assert.equal(detail.command, "rm -rf /tmp/x");
  assert.equal(detail.summary, "rm -rf /tmp/x");
  cache.remember(
    "c1",
    "bash",
    JSON.stringify({ command: "echo hi" }),
    "echo hi",
  );
  assert.equal(cache.get("c1")?.command, "echo hi");
  cache.delete("c1");
  assert.equal(cache.get("c1"), undefined);
  // 非 JSON 参数：原样作命令；空参数：仅摘要
  assert.equal(approvalDetailOf("bash", "ls -la", "ls -la").command, "ls -la");
  assert.equal(approvalDetailOf("bash", "", "(无参数)").command, undefined);

  const events: DshEvent[] = [];
  const forgotten: string[] = [];
  const bridge = createApprovalBridge({
    timeoutMs: 1000,
    emit: (event) => events.push(event),
    now: () => 5_000,
    schedule: () => 1,
    cancelSchedule: () => {},
    detailOf: (callId) => (callId === "c1" ? detail : undefined),
    forgetCall: (callId) => {
      if (callId !== undefined) forgotten.push(callId);
    },
  });
  const pending = bridge.answerer(
    { toolName: "bash", callId: "c1", reason: "执行命令" },
    () => Promise.resolve("unavailable" as const),
  );
  assert.equal(events[0]?.type, "approval");
  const prompt = (events[0] as { prompt: string }).prompt;
  assert.match(prompt, /允许工具 bash 执行\?：执行命令/);
  assert.match(prompt, /命令：\nrm -rf \/tmp\/x/);
  // detail 的 summary 与 command 相同 → 不重复出「参数：」
  assert.doesNotMatch(prompt, /参数：rm -rf/);
  bridge.approve("approval-0", false);
  assert.equal(await pending, "rejected");
  assert.deepEqual(forgotten, ["c1"]);
});

test("buildApprovalPrompt：无明细退化单行；仅摘要不重复命令段", () => {
  assert.equal(
    buildApprovalPrompt({ agent: null, toolName: "read" }, undefined),
    "允许工具 read 执行?",
  );
  assert.equal(
    buildApprovalPrompt(
      { agent: null, toolName: "bash", reason: "理由" },
      { toolName: "bash", summary: "echo hi" },
      { tool: "bash", command: "echo hi", summary: "echo hi" },
    ),
    ["允许工具 bash 执行?：理由", "命令：", "echo hi"].join("\n"),
  );
});
