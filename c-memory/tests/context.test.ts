/**
 * 注入通道用例（`c-memory/src/context.ts`）。
 *
 * 判据（`c-memory/PLAN.md` 第 6 节第 3、4 条与 `TASKS.md` 第 7 项）：
 * - 主通道：假 `systemPrompt` 收集 `context()` 声明，断言段名 `c-memory:retain`、
 *   `order` 130、`required: true` 与 `text()` 渲染结果；保持位写空后 `text()` 为空串；
 * - 缺面 / 注册抛错：降级为 `cCascade` 订阅 `agent/pre-step` 与 `compaction/end`，并告警一次；
 * - 降级注入：判定的 `enter` 消息里折叠一条保持位正文，同一步不重投，压缩结束后可再投；
 * - 两层都不可用：只告警、不注入（保持位仍可 `recall`）；`enabled: false` 不注册任何通道。
 *
 * 边界：假 ctx、假 systemPrompt 与假 cCascade；不起宿主、不写磁盘、不投递会话消息。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  attachRetainContext,
  type CascadeFace,
  type RetainContextSpec,
  type SystemPromptFace,
} from "../src/context.ts";
import { renderRetainSnapshot } from "../src/inject.ts";
import { RetainTable } from "../src/retain.ts";

/** 告警记录器。 */
interface WarnLog {
  readonly messages: string[];
  readonly keys: string[];
}

/** 造告警器。 */
function warnLog(): WarnLog {
  const messages: string[] = [];
  const keys: string[] = [];
  return {
    messages,
    keys,
  };
}

/** 造告警函数：把消息塞进记录器（同一 key 只记一次，与实现同口径）。 */
function collector(log: WarnLog): (key: string, message: string) => void {
  const seen = new Set<string>();
  return (key, message) => {
    if (seen.has(key)) return;
    seen.add(key);
    log.keys.push(key);
    log.messages.push(message);
  };
}

/** 假 systemPrompt：收集 `context()` 声明并给卸载函数。 */
interface FakePrompt extends SystemPromptFace {
  readonly specs: RetainContextSpec[];
  disposed: boolean;
}

/** 造假 systemPrompt 面；`throwOnRegister` 时 `context()` 抛错。 */
function fakePrompt(options?: { throwOnRegister?: boolean }): FakePrompt {
  const specs: RetainContextSpec[] = [];
  const prompt: FakePrompt = {
    specs,
    disposed: false,
    context(spec) {
      if (options?.throwOnRegister === true) {
        throw new Error("宿主拒绝注册该段");
      }
      specs.push(spec);
      return () => {
        prompt.disposed = true;
      };
    },
  };
  return prompt;
}

/** 假 cCascade：记录订阅并在 dispose 时标记摘除。 */
interface FakeCascade extends CascadeFace {
  readonly subscriptions: Array<{
    event: string;
    kind: string;
    callback: (...args: unknown[]) => unknown;
    active: boolean;
  }>;
}

/** 造假 cCascade 面。 */
function fakeCascade(): FakeCascade {
  const subscriptions: FakeCascade["subscriptions"] = [];
  return {
    subscriptions,
    subscribe(event, kind, callback) {
      const record = { event, kind, callback, active: true };
      subscriptions.push(record);
      return () => {
        record.active = false;
      };
    },
  };
}

/** 造插件 ctx：`get(name)` 从服务表里取。 */
function fakeCtx(services: Record<string, unknown>): {
  get(name: string): unknown;
} {
  return {
    get(name: string) {
      return services[name];
    },
  };
}

/** 造判定对象（宿主 `PreStepDecision` 的形状子集）。 */
function decision(messages: unknown[]): {
  kind: string;
  messages: unknown[];
} {
  return { kind: "enter", messages };
}

test("主通道：段名 / order / required 与 text() 渲染", () => {
  const prompt = fakePrompt();
  const table = new RetainTable();
  table.hold("owner-a", "保持正文\n第二行");
  const log = warnLog();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ systemPrompt: prompt }),
    render: () => renderRetainSnapshot(table.recall(), 4000),
    enabled: true,
    warn: collector(log),
  });
  assert.equal(attachment.mode, "snapshot");
  assert.equal(prompt.specs.length, 1);
  const spec = prompt.specs[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.name, "c-memory:retain");
  assert.equal(spec.order, 130);
  assert.equal(spec.required, true);
  assert.equal(
    spec.text(),
    [
      "[c-memory] 跨压缩保持项（1 条；本会话内一直有效）：",
      "1. owner-a",
      "   保持正文",
      "   第二行",
    ].join("\n"),
  );
  // 保持位写空：段渲染为空串（不贡献），清场消息由宿主投
  table.hold("owner-a", "");
  assert.equal(spec.text(), "");
  // 系统提示面存在时不走降级、不告警
  assert.deepEqual(log.messages, []);

  attachment.dispose();
  assert.equal(prompt.disposed, true);
});

test("缺 systemPrompt 面：降级订阅两个事件并告警一次", () => {
  const cascade = fakeCascade();
  const log = warnLog();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => "",
    enabled: true,
    warn: collector(log),
  });
  assert.equal(attachment.mode, "degraded");
  assert.deepEqual(
    cascade.subscriptions.map((item) => [item.event, item.kind]),
    [
      ["agent/pre-step", "hook"],
      ["compaction/end", "notify"],
    ],
  );
  assert.equal(log.keys.length, 1);
  assert.match(log.messages[0] ?? "", /systemPrompt 面不可用/);

  attachment.dispose();
  assert.deepEqual(
    cascade.subscriptions.map((item) => item.active),
    [false, false],
  );
});

test("段注册抛错：降级为 cCascade 订阅并告警一次", () => {
  const prompt = fakePrompt({ throwOnRegister: true });
  const cascade = fakeCascade();
  const log = warnLog();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ systemPrompt: prompt, cCascade: cascade }),
    render: () => "正文",
    enabled: true,
    warn: collector(log),
  });
  assert.equal(attachment.mode, "degraded");
  assert.equal(cascade.subscriptions.length, 2);
  assert.match(log.messages[0] ?? "", /运行时上下文快照注册失败/);
});

test("两层都不可用：mode=unavailable 且只告警", () => {
  const log = warnLog();
  const attachment = attachRetainContext({
    ctx: fakeCtx({}),
    render: () => "正文",
    enabled: true,
    warn: collector(log),
  });
  assert.equal(attachment.mode, "unavailable");
  assert.deepEqual(
    log.messages.map((message) => /cCascade 面也不可用/.test(message)),
    [false, true],
    "先报降级原因、再报 cCascade 缺失",
  );
  attachment.dispose();
});

test("enabled: false：不注册任何通道", () => {
  const prompt = fakePrompt();
  const cascade = fakeCascade();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ systemPrompt: prompt, cCascade: cascade }),
    render: () => "正文",
    enabled: false,
    warn: collector(warnLog()),
  });
  assert.equal(attachment.mode, "disabled");
  assert.equal(prompt.specs.length, 0);
  assert.equal(cascade.subscriptions.length, 0);
});

test("降级注入：enter 判定折叠保持位，本步不重投，压缩后可再投", async () => {
  const cascade = fakeCascade();
  const table = new RetainTable();
  table.hold("owner-a", "保持正文");
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => renderRetainSnapshot(table.recall(), 4000),
    enabled: true,
    warn: collector(warnLog()),
  });
  const hook = cascade.subscriptions.find(
    (item) => item.event === "agent/pre-step",
  );
  const compaction = cascade.subscriptions.find(
    (item) => item.event === "compaction/end",
  );
  assert.ok(hook !== undefined);
  assert.ok(compaction !== undefined);

  const payload = { agent: { session: { id: "s1" } } };
  const first = decision([]);
  const inserted = (await hook.callback(payload, () =>
    Promise.resolve(first),
  )) as { kind: string; messages: unknown[] };
  assert.equal(inserted.kind, "enter");
  assert.equal(inserted.messages.length, 1);
  const message = inserted.messages[0] as {
    role: string;
    content: Array<{ type: string; text: string }>;
    source: { kind: string };
  };
  assert.equal(message.role, "user");
  assert.equal(message.source.kind, "c-memory");
  assert.match(message.content[0]?.text ?? "", /跨压缩保持项（1 条/);

  // 同一步第二次：按「本步已投」标记不重投
  const second = decision([]);
  const again = (await hook.callback(payload, () =>
    Promise.resolve(second),
  )) as { messages: unknown[] };
  assert.equal(again.messages.length, 0);

  // 压缩结束后清标记，可再投
  compaction.callback();
  const third = decision([]);
  const afterCompaction = (await hook.callback(payload, () =>
    Promise.resolve(third),
  )) as { messages: unknown[] };
  assert.equal(afterCompaction.messages.length, 1);

  attachment.dispose();
});

test("降级注入：保持位为空时不改判定", async () => {
  const cascade = fakeCascade();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => "",
    enabled: true,
    warn: collector(warnLog()),
  });
  const hook = cascade.subscriptions.find(
    (item) => item.event === "agent/pre-step",
  );
  assert.ok(hook !== undefined);
  const payload = { agent: { session: { id: "s1" } } };
  const original = decision([]);
  const result = (await hook.callback(payload, () =>
    Promise.resolve(original),
  )) as { messages: unknown[] };
  assert.equal(result, original, "无正文时应原样交回判定对象");
  attachment.dispose();
});

test("降级注入：会话上下文已有同正文时只记标记不插入", async () => {
  const cascade = fakeCascade();
  const table = new RetainTable();
  table.hold("owner-a", "保持正文");
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => renderRetainSnapshot(table.recall(), 4000),
    enabled: true,
    warn: collector(warnLog()),
  });
  const hook = cascade.subscriptions.find(
    (item) => item.event === "agent/pre-step",
  );
  assert.ok(hook !== undefined);
  const text = renderRetainSnapshot(table.recall(), 4000);
  const payload = {
    agent: {
      session: {
        id: "s1",
        deriveMessages: () => [
          { role: "user", content: [{ type: "text", text }] },
        ],
      },
    },
  };
  const original = decision([]);
  const result = (await hook.callback(payload, () =>
    Promise.resolve(original),
  )) as { messages: unknown[] };
  assert.equal(result.messages.length, 0);
  attachment.dispose();
});

test("降级注入：渲染抛错时告警并原样交回判定", async () => {
  const cascade = fakeCascade();
  const log = warnLog();
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => {
      throw new Error("渲染失败");
    },
    enabled: true,
    warn: collector(log),
  });
  const hook = cascade.subscriptions.find(
    (item) => item.event === "agent/pre-step",
  );
  assert.ok(hook !== undefined);
  const payload = { agent: { session: { id: "s1" } } };
  const original = decision([]);
  const result = (await hook.callback(payload, () =>
    Promise.resolve(original),
  )) as { messages: unknown[] };
  assert.equal(result, original);
  assert.deepEqual(
    log.messages.map((message) => /渲染异常/.test(message)),
    [false, true],
    "先报降级原因、再报渲染异常",
  );
  attachment.dispose();
});

test("降级注入：判定不是 enter 时不改载荷", async () => {
  const cascade = fakeCascade();
  const table = new RetainTable();
  table.hold("owner-a", "保持正文");
  const attachment = attachRetainContext({
    ctx: fakeCtx({ cCascade: cascade }),
    render: () => renderRetainSnapshot(table.recall(), 4000),
    enabled: true,
    warn: collector(warnLog()),
  });
  const hook = cascade.subscriptions.find(
    (item) => item.event === "agent/pre-step",
  );
  assert.ok(hook !== undefined);
  const payload = { agent: { session: { id: "s1" } } };
  const halt = { kind: "halt" };
  const result = await hook.callback(payload, () => Promise.resolve(halt));
  assert.equal(result, halt);
  attachment.dispose();
});
