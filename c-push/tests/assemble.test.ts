/**
 * 装配与卸载用例（TASKS 任务 9）：服务面四方法、缺面各只告警一次、卸载幂等、ctx 不可用。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../src/index.ts";
import { makeApp, settle } from "./fake-host.ts";

test("服务面 cPush 挂出四个方法", () => {
  const app = makeApp();
  assert.equal(typeof app.service.register, "function");
  assert.equal(typeof app.service.advance, "function");
  assert.equal(typeof app.service.pause, "function");
  assert.equal(typeof app.service.schedule, "function");
});

test("register 注销后不再调该回调，二次注销不抛错", async () => {
  const app = makeApp();
  let calls = 0;
  const off = app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.advance();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
  off();
  off();
  app.turnEnd();
  await settle();
  assert.equal(calls, 1);
});

test("cCascade 缺面：只告警一次，装配不抛错，定时触发仍可用", async () => {
  const app = makeApp({ cascade: false });
  assert.equal(app.cascade, undefined);
  const lines = app.host.warnings.filter((line) =>
    line.includes("cCascade 不可用"),
  );
  assert.equal(lines.length, 1);
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "只有定时" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  assert.ok(clock !== undefined);
  clock.advance(1000);
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(app.agent.texts, ["只有定时"]);
});

test("cSync 与 cCascade 都缺面：只剩服务面与命令面，各告警一次", () => {
  const app = makeApp({ cascade: false, clock: false });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const cascadeLines = app.host.warnings.filter((line) =>
    line.includes("cCascade 不可用"),
  );
  const syncLines = app.host.warnings.filter((line) =>
    line.includes("退回进程内定时器"),
  );
  assert.equal(cascadeLines.length, 1);
  assert.equal(syncLines.length, 1);
  app.service.pause();
});

test("卸载：订阅、定时句柄、登记表都撤销，重复卸载不抛错", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const clock = app.clock;
  const cascade = app.cascade;
  assert.ok(clock !== undefined && cascade !== undefined);
  assert.equal(cascade.count("turn/start"), 1);
  assert.equal(cascade.count("turn/end"), 2);
  app.service.pause();
  app.service.advance();
  assert.equal(clock.pending, 1);
  app.dispose();
  app.dispose();
  assert.equal(cascade.activeCount, 0);
  assert.equal(clock.pending, 0);
  app.turnEnd();
  clock.advance(5000);
  await settle();
  assert.equal(calls, 0);
});

test("宿主纤维卸载（ctx.effect）也走同一套撤销", async () => {
  const app = makeApp();
  let calls = 0;
  app.service.register(() => {
    calls += 1;
    return { inject: true, text: "推进" };
  });
  app.service.schedule({ intervalMs: 1000 });
  app.service.advance();
  const cascade = app.cascade;
  assert.ok(cascade !== undefined);
  assert.equal(cascade.count("turn/start"), 1);
  assert.equal(cascade.count("turn/end"), 2);
  app.host.dispose();
  assert.equal(cascade.activeCount, 0);
  app.turnEnd();
  await settle();
  assert.equal(calls, 0);
});

test("ctx 不可用：只写一行 stderr，返回可调用的空卸载函数", () => {
  const original = process.stderr.write;
  const lines: string[] = [];
  process.stderr.write = ((chunk: unknown) => {
    lines.push(typeof chunk === "string" ? chunk : String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    const dispose = apply(null);
    assert.equal(typeof dispose, "function");
    dispose();
    dispose();
  } finally {
    process.stderr.write = original;
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /ctx 不可用/);
});

test("ctx.effect 缺面：告警一次，返回的卸载函数仍可用", () => {
  const app = makeApp();
  const lines: string[] = [];
  const minimal: Record<string, unknown> = {
    get: (name: string): unknown =>
      name === "cCascade"
        ? app.cascade
        : name === "cSync"
          ? app.clock
          : undefined,
    logger: (): unknown => ({
      info: (text: string): void => {
        lines.push(text);
      },
    }),
    provide: (name: string, value: unknown): void => {
      minimal[name] = value;
    },
  };
  const dispose = apply(minimal);
  const missing = lines.filter((line) => line.includes("ctx.effect 不可用"));
  assert.equal(missing.length, 1);
  dispose();
  dispose();
});

test("status：初值未设置定时；schedule 后 scheduled 为真，撤销后回假", () => {
  const app = makeApp();
  assert.deepEqual(app.service.status(), {
    scheduled: false,
    armed: false,
    mode: "paused",
  });
  const off = app.service.schedule({ intervalMs: 1000 });
  assert.equal(app.service.status().scheduled, true);
  assert.equal(app.service.status().armed, false, "暂停态不排期");
  app.service.advance();
  assert.equal(app.service.status().armed, true, "自动推进后已排期");
  assert.equal(app.service.status().mode, "automatic");
  off();
  assert.deepEqual(app.service.status(), {
    scheduled: false,
    armed: false,
    mode: "automatic",
  });
});
