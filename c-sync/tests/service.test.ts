/**
 * 任务 8 用例：服务面装配与命令登记。
 *
 * 判据: `apply` 经 `provide` 挂 `cSync`（无 provide 时退回属性直挂）; 服务面 12 个方法齐备;
 * `lived-sessions` 经 `ctx.get("cCommand")` 登记, 缺面只告警并可在 `ready` 事件后重试; 卸载经 `ctx.effect`。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { ManualClock } from "../src/timers.ts";
import { apply, name, provide } from "../src/index.ts";
import { createCSyncService } from "../src/service.ts";
import { CSyncError, type CSync } from "../src/types.ts";
import type { LivedSessionsCommand } from "../src/command.ts";
import {
  TEST_REDIS_URL,
  clearPrefix,
  redisReachable,
  uniquePrefix,
} from "./helpers/env.ts";

const reachable = await redisReachable();
const METHODS = [
  "register",
  "unregister",
  "allocate",
  "wake",
  "exclusive",
  "status",
  "now",
  "schedule",
  "interval",
  "report",
  "aliasList",
  "aliasClear",
];

interface CtxStub {
  provide?: (key: string, value: unknown) => void;
  get?: (key: string) => unknown;
  // cordis 语义：立即执行回调，保存其返回值作为撤销函数
  effect?: (execute: () => () => void) => void;
  on?: (event: string, handler: () => void) => void;
  logger?: (scope: string) => { info: (message: string) => void };
  cSync?: CSync;
  services: Map<string, unknown>;
  disposers: Array<() => void>;
  handlers: Map<string, Array<() => void>>;
  warnings: string[];
}

function makeCtx(
  options: {
    withProvide?: boolean;
    withCommand?: boolean;
    withEffect?: boolean;
  } = {},
): CtxStub {
  const services = new Map<string, unknown>();
  const disposers: Array<() => void> = [];
  const handlers = new Map<string, Array<() => void>>();
  const warnings: string[] = [];
  const ctx: CtxStub = {
    services,
    disposers,
    handlers,
    warnings,
    logger: (scope: string) => ({
      info: (message: string) => warnings.push(`[${scope}] ${message}`),
    }),
    // cordis 语义：立即执行回调，保存其返回值作为撤销函数
    effect: (execute: () => () => void) => {
      disposers.push(execute());
    },
    on: (event, handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
  };
  if (options.withProvide !== false) {
    ctx.provide = (key, value) => {
      services.set(key, value);
    };
  }
  ctx.get = (key) => services.get(key);
  if (options.withEffect === false) delete ctx.effect;
  if (options.withCommand !== false) {
    const registered: LivedSessionsCommand[] = [];
    services.set("cCommand", {
      register: (spec: LivedSessionsCommand) => {
        registered.push(spec);
        return () => {
          registered.pop();
        };
      },
      list: () => registered,
    });
  }
  return ctx;
}

const prefix = uniquePrefix("service");

test.after(async () => {
  await clearPrefix(prefix);
});

test("bundle 入口：条目名与服务面声明", () => {
  assert.equal(name, "c-sync");
  assert.deepEqual(provide, ["cSync"]);
});

test("apply：经 provide 挂 cSync, 12 个方法齐备", async (t) => {
  const ctx = makeCtx();
  apply(ctx, { redisUrl: TEST_REDIS_URL, keyPrefix: prefix });
  const service = ctx.services.get("cSync") as CSync | undefined;
  assert.ok(service !== undefined, "服务面应挂到 cSync");
  for (const method of METHODS) {
    assert.equal(
      typeof (service as unknown as Record<string, unknown>)[method],
      "function",
      `缺少方法 ${method}`,
    );
  }
  if (reachable) {
    const alias = await service.report("sess-apply");
    assert.match(alias, /^tui-[a-z]+$/u);
    assert.equal(await service.aliasClear({ sessionId: "sess-apply" }), 1);
  } else {
    t.diagnostic("Redis 不可达, 跨进程部分未执行");
  }
  for (const dispose of ctx.disposers) dispose();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await assert.rejects(
    () => service.status(),
    (error: unknown) => error instanceof CSyncError && error.code === "closed",
    "effect 撤销后服务面应关闭",
  );
});

test("apply：无 provide 时退回属性直挂", () => {
  const ctx = makeCtx({
    withProvide: false,
    withCommand: false,
    withEffect: false,
  });
  apply(ctx, {
    redisUrl: "redis://127.0.0.1:6399/0",
    keyPrefix: uniquePrefix("service-attr"),
    connectTimeoutMs: 200,
  });
  assert.ok(ctx.cSync !== undefined);
  assert.equal(typeof ctx.cSync?.now, "function");
  assert.equal(
    typeof (ctx as unknown as Record<string, unknown>)["cSyncDispose"],
    "function",
    "无 effect 时交出手动卸载入口",
  );
});

test("apply：ctx 非法只告警不掀翻", () => {
  const before = process.stderr.write;
  const written: string[] = [];
  process.stderr.write = ((chunk: string) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    apply(null);
    apply(42);
  } finally {
    process.stderr.write = before;
  }
  assert.ok(written.some((line) => line.includes("ctx 无 provide")));
});

test("命令登记：lived-sessions 交声明与回调", async (t) => {
  const ctx = makeCtx();
  apply(ctx, { redisUrl: TEST_REDIS_URL, keyPrefix: prefix });
  const registrar = ctx.services.get("cCommand") as
    { list: () => LivedSessionsCommand[] } | undefined;
  const registered = registrar?.list() ?? [];
  assert.equal(registered.length, 1);
  const spec = registered[0];
  assert.equal(spec?.name, "lived-sessions");
  assert.ok((spec?.description.length ?? 0) > 0);
  assert.equal(typeof spec?.execute, "function");

  if (reachable) {
    const service = ctx.services.get("cSync") as CSync;
    const alias = await service.report("sess-cmd");
    const result = (await spec?.execute(undefined)) as {
      kind?: string;
      text?: string;
    };
    assert.equal(result.kind, "success");
    assert.match(result.text ?? "", /^alias +session +state$/m);
    assert.match(result.text ?? "", new RegExp(`${alias} +sess-cmd +online`));
    await service.aliasClear({ sessionId: "sess-cmd" });
  } else {
    t.diagnostic("Redis 不可达, 命令回调只验证形态");
  }
  for (const dispose of ctx.disposers) dispose();
});

test("命令登记：cCommand 缺面只告警, ready 事件后重试", () => {
  const ctx = makeCtx({ withCommand: false });
  apply(ctx, {
    redisUrl: "redis://127.0.0.1:6399/0",
    keyPrefix: uniquePrefix("service-nocmd"),
    connectTimeoutMs: 200,
  });
  const warning = ctx.warnings.find((line) => line.includes("cCommand 未就绪"));
  assert.ok(warning !== undefined, ctx.warnings.join(" | "));
  assert.match(
    warning,
    /^\[c-sync\] warn: cCommand 未就绪/u,
    "宿主 logger 下只保留一个 [c-sync] 前缀",
  );
  const ready = ctx.handlers.get("ready") ?? [];
  assert.equal(ready.length, 1, "应挂一个 ready 重试");

  const registered: LivedSessionsCommand[] = [];
  ctx.services.set("cCommand", {
    register: (spec: LivedSessionsCommand) => {
      registered.push(spec);
      return () => {};
    },
  });
  ready[0]?.();
  assert.equal(registered.length, 1);
  assert.equal(registered[0]?.name, "lived-sessions");
  for (const dispose of ctx.disposers) dispose();
});

test("读钟与排期：服务面走进程内底座", () => {
  const clock = new ManualClock(1000);
  const service = createCSyncService(
    {
      redisUrl: "redis://127.0.0.1:6399/0",
      keyPrefix: uniquePrefix("service-clock"),
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
    },
    { timers: clock, warn: () => {} },
  );
  assert.equal(service.now(), 1000);
  const fired: string[] = [];
  service.schedule(20, () => fired.push("once"));
  const stop = service.interval(10, () => fired.push("tick"));
  clock.advance(10);
  clock.advance(10);
  stop();
  clock.advance(20);
  assert.deepEqual(fired, ["tick", "once", "tick"]);
  assert.equal(clock.pending, 0);
});

test("卸载：dispose 幂等, 之后调用回 closed", async () => {
  const service = createCSyncService(
    {
      redisUrl: "redis://127.0.0.1:6399/0",
      keyPrefix: uniquePrefix("service-dispose"),
      connectTimeoutMs: 200,
      retryIntervalMs: 60_000,
    },
    { warn: () => {} },
  );
  let ticks = 0;
  service.interval(5, () => {
    ticks += 1;
  });
  await service.dispose();
  await service.dispose();
  assert.equal(ticks, 0);
  await assert.rejects(
    () => service.aliasList(),
    (error: unknown) => error instanceof CSyncError && error.code === "closed",
  );
});
