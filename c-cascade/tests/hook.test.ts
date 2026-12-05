/**
 * hook 置前、异常隔离与卸载用例（TASKS 任务 10）：置前组先于常规组，
 * 注销与实例销毁后宿主链路不再回调，订阅者异常不影响同日其他订阅者与宿主链路。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { CHANNEL_SPECS } from "../src/channels.ts";
import { apply } from "../src/index.ts";
import type { CCascade } from "../src/types.ts";
import {
  captureStderr,
  FakeHost,
  makeCascade,
  sessionEvent,
} from "./fake-host.ts";

test("置前订阅以 { prepend: true } 注册，并先于常规组收到同一实参", () => {
  const { host, cascade } = makeCascade();
  const order: string[] = [];
  cascade.subscribe("tools/pre-execute", "hook", (_exec, next) => {
    order.push("normal");
    return (next as () => unknown)();
  });
  cascade.subscribe(
    "tools/pre-execute",
    "hook",
    (_exec, next) => {
      order.push("prepend");
      return (next as () => unknown)();
    },
    { prepend: true },
  );

  assert.equal(host.activeCount("tools/pre-execute"), 2);
  assert.equal(host.hooks[0]?.prepend, true);

  const exec = { tool: "read" };
  host.waterfall("tools/pre-execute", exec, () => "host-default");
  assert.deepEqual(order, ["prepend", "normal"]);
});

test("置前只对 hook 生效：notify 传置前时告警一次并忽略", () => {
  const { host, cascade } = makeCascade();
  const capture = captureStderr();
  try {
    cascade.subscribe("session/created", "notify", () => undefined, {
      prepend: true,
    });
  } finally {
    capture.restore();
  }
  assert.equal(host.activeCount("session/created"), 1);
  assert.equal(host.hooks[0]?.prepend, false);
  assert.equal(capture.lines.filter((line) => line.includes("warn")).length, 1);
});

test("注销后宿主链路不再回调，监听随即摘除", () => {
  const { host, cascade } = makeCascade();
  let calls = 0;
  const unsubscribe = cascade.subscribe("tools/post-execute", "hook", () => {
    calls += 1;
    return "rejected";
  });
  assert.equal(host.activeCount("tools/post-execute"), 1);

  unsubscribe();
  assert.equal(host.activeCount("tools/post-execute"), 0);

  const decision = host.waterfall(
    "tools/post-execute",
    {},
    {},
    () => "host-default",
  );
  assert.equal(calls, 0);
  assert.equal(decision, "host-default");
});

test("服务实例销毁后宿主监听全部摘除且订阅表清空", () => {
  const { host, cascade } = makeCascade();
  let calls = 0;
  const callback = (): void => {
    calls += 1;
  };
  cascade.subscribe("session/created", "notify", callback);
  cascade.subscribe("user/message", "notify", callback);
  cascade.subscribe("agent/pre-step", "hook", () => "rejected");
  assert.equal(host.activeCount("session/created"), 1);
  assert.equal(host.activeCount("session/event"), 1);
  assert.equal(host.activeCount("agent/pre-step"), 1);

  host.dispose();
  assert.equal(host.activeCount("session/created"), 0);
  assert.equal(host.activeCount("session/event"), 0);
  assert.equal(host.activeCount("agent/pre-step"), 0);

  // 旧订阅已随实例销毁清空：重新订阅后同一回调只被调用一次
  cascade.subscribe("session/created", "notify", callback);
  host.emit("session/created", { id: "s-1" });
  assert.equal(calls, 1);
});

test("notify 订阅者抛错不影响同日其他订阅者，也不抛回宿主", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[] = [];
  cascade.subscribe("session/created", "notify", () => {
    throw new Error("订阅者故障");
  });
  cascade.subscribe("session/created", "notify", (session) => {
    received.push(session);
  });
  const capture = captureStderr();
  try {
    const session = { id: "s-1" };
    host.emit("session/created", session);
    assert.deepEqual(received, [session]);
  } finally {
    capture.restore();
  }
  assert.equal(
    capture.lines.filter((line) => line.includes("已隔离")).length,
    1,
  );
});

test("hook 订阅者抛错按弃权继续，后续订阅者与宿主链路照常", () => {
  const { host, cascade } = makeCascade();
  const order: string[] = [];
  cascade.subscribe("tools/pre-execute", "hook", () => {
    order.push("broken");
    throw new Error("订阅者故障");
  });
  cascade.subscribe("tools/pre-execute", "hook", (_exec, next) => {
    order.push("next");
    return (next as () => unknown)();
  });
  const capture = captureStderr();
  let decision: unknown;
  try {
    decision = host.waterfall("tools/pre-execute", {}, () => "host-default");
  } finally {
    capture.restore();
  }
  assert.deepEqual(order, ["broken", "next"]);
  assert.equal(decision, "host-default");
  assert.equal(capture.lines.filter((line) => line.includes("弃权")).length, 1);
});

test("hook 订阅者异步抛错按弃权继续", async () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("approval/request", "hook", async () => {
    throw new Error("异步故障");
  });
  cascade.subscribe("approval/request", "hook", (_request, next) => {
    return (next as () => unknown)();
  });
  const capture = captureStderr();
  let decision: unknown;
  try {
    decision = await host.waterfall("approval/request", { id: "a-1" }, () => {
      return "unavailable";
    });
  } finally {
    capture.restore();
  }
  assert.equal(decision, "unavailable");
  assert.equal(capture.lines.filter((line) => line.includes("弃权")).length, 1);
});

test("hook 订阅者异步返回判定时原样交回宿主", async () => {
  const { host, cascade } = makeCascade();
  cascade.subscribe("tools/pre-execute", "hook", async () => "rejected");
  const decision = await host.waterfall(
    "tools/pre-execute",
    {},
    () => "host-default",
  );
  assert.equal(decision, "rejected");
});

test("无 ctx.on 时订阅仍可注册，但只告警一次不回调", () => {
  const host = new FakeHost();
  const ctx = {
    provide: (name: string, service: unknown) => host.provide(name, service),
  };
  apply(ctx);
  const cascade = host.get<CCascade>("cCascade");
  assert.ok(cascade !== undefined);

  const capture = captureStderr();
  try {
    cascade.subscribe("turn/end", "notify", () => undefined);
    cascade.subscribe("turn/end", "notify", () => undefined);
  } finally {
    capture.restore();
  }
  assert.equal(
    capture.lines.filter((line) => line.includes("ctx.on 不可用")).length,
    1,
  );
  assert.equal(host.activeCount("session/event"), 0);
});

test("session/event 通知按 event.type 精确匹配，未见过的类型直接放过", () => {
  const { host, cascade } = makeCascade();
  const received: unknown[] = [];
  cascade.subscribe("tool/result", "notify", (_session, event) => {
    received.push(event);
  });
  host.emit(
    "session/event",
    { id: "s-1" },
    sessionEvent("workspace/changes", {}),
  );
  assert.equal(received.length, 0);
});

test("18 个事件都能订阅并收到对应宿主实参", () => {
  const { host, cascade } = makeCascade();
  const session = { id: "s-1" };
  const hits = new Map<string, unknown[][]>();
  for (const spec of CHANNEL_SPECS) {
    hits.set(spec.event, []);
    cascade.subscribe(spec.event, spec.kind, (...args) => {
      hits.get(spec.event)?.push(args);
      return spec.kind === "hook"
        ? (args.at(-1) as () => unknown)()
        : undefined;
    });
  }

  host.emit("session/created", session);
  host.emit("session/disposed", session);
  for (const spec of CHANNEL_SPECS) {
    if (spec.source === "session-event") {
      host.emit("session/event", session, sessionEvent(spec.event, {}));
    }
  }
  host.waterfall("agent/pre-step", "payload", () => "decision");
  host.waterfall("approval/request", "request", () => "decision");
  host.waterfall("tools/pre-execute", "exec", () => "decision");
  host.waterfall("tools/post-execute", "exec", "result", () => "decision");

  assert.equal(hits.size, 18);
  for (const spec of CHANNEL_SPECS) {
    const received = hits.get(spec.event) ?? [];
    assert.equal(received.length, 1, `${spec.event} 未收到回调`);
    const expected = spec.kind === "hook" ? spec.argCount + 1 : spec.argCount;
    assert.equal(received[0]?.length, expected, `${spec.event} 实参个数不符`);
  }
});
