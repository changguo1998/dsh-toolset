/**
 * 用例：会话在场登记（`installPresence`）。
 *
 * 判据（真机缺口 2026-12-10）：`c-spawn` 的就绪判定与 `/agents` 编组列表都读
 * `cSync.status({kind:"session"})` 的新会话, 而新代没有组件在会话起来时登记 —— `coagent`
 * 因此永远等不到子会话。本用例钉住: 会话事件到达即登记、按 TTL/3 续期、切换/释放/卸载时撤销。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { installPresence, sessionIdOf } from "../src/presence.ts";
import { ManualClock } from "../src/timers.ts";
import type { SyncHandle, SyncRegistration } from "../src/types.ts";

interface Recorded {
  events: Map<string, ((...args: unknown[]) => void)[]>;
  registrations: SyncRegistration[];
  unregistered: SyncHandle[];
}

function makeCtx(): { ctx: unknown; recorded: Recorded } {
  const recorded: Recorded = {
    events: new Map(),
    registrations: [],
    unregistered: [],
  };
  const ctx = {
    on(name: string, listener: (...args: unknown[]) => void): () => void {
      const list = recorded.events.get(name) ?? [];
      list.push(listener);
      recorded.events.set(name, list);
      return () => {
        const current = recorded.events.get(name) ?? [];
        recorded.events.set(
          name,
          current.filter((item) => item !== listener),
        );
      };
    },
    effect: () => () => {},
  };
  return { ctx, recorded };
}

function emit(recorded: Recorded, name: string, ...args: unknown[]): void {
  for (const listener of recorded.events.get(name) ?? []) listener(...args);
}

function makeService(
  recorded: Recorded,
  options: { failRegister?: boolean } = {},
) {
  let seq = 0;
  return {
    async register(registration: SyncRegistration): Promise<SyncHandle> {
      if (options.failRegister === true) throw new Error("redis down");
      seq += 1;
      recorded.registrations.push(registration);
      return {
        id: `h-${String(seq)}`,
        kind: registration.kind,
        key: registration.key,
        owner: registration.owner,
        ...(registration.ttlMs === undefined
          ? {}
          : { ttlMs: registration.ttlMs }),
        closed: false,
      };
    },
    async unregister(handle: SyncHandle): Promise<void> {
      recorded.unregistered.push(handle);
    },
  };
}

/** 等一次微任务收敛（register 是异步的）。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test("sessionIdOf：对象与裸字符串都认，其它回 undefined", () => {
  assert.equal(sessionIdOf({ id: "s-1" }), "s-1");
  assert.equal(sessionIdOf("s-2"), "s-2");
  assert.equal(sessionIdOf({ id: "" }), undefined);
  assert.equal(sessionIdOf({ id: 3 }), undefined);
  assert.equal(sessionIdOf(undefined), undefined);
});

test("会话事件到达即登记 session 资源（owner = 会话 id, 带 TTL）", async () => {
  const { ctx, recorded } = makeCtx();
  const clock = new ManualClock(0);
  const dispose = installPresence({
    ctx,
    service: makeService(recorded),
    warn: () => {},
    ttlMs: 900,
    timers: clock,
  });
  emit(recorded, "session/event", { id: "s-1" }, { type: "session/title" });
  await settle();
  assert.deepEqual(recorded.registrations, [
    { kind: "session", key: "s-1", owner: "s-1", ttlMs: 900 },
  ]);
  dispose();
});

test("按 TTL/3 续期：到点换一个新登记（旧登记先撤）", async () => {
  const { ctx, recorded } = makeCtx();
  const clock = new ManualClock(0);
  const dispose = installPresence({
    ctx,
    service: makeService(recorded),
    warn: () => {},
    ttlMs: 900,
    timers: clock,
  });
  emit(recorded, "session/event", { id: "s-1" });
  await settle();
  assert.equal(recorded.registrations.length, 1);
  clock.advance(300);
  await settle();
  assert.equal(recorded.registrations.length, 2, "到 TTL/3 应续期一次");
  assert.equal(recorded.unregistered.length, 1, "续期前先撤旧登记");
  dispose();
});

test("会话切换：撤旧登记后登记新会话", async () => {
  const { ctx, recorded } = makeCtx();
  const clock = new ManualClock(0);
  const dispose = installPresence({
    ctx,
    service: makeService(recorded),
    warn: () => {},
    ttlMs: 900,
    timers: clock,
  });
  emit(recorded, "session/event", { id: "s-1" });
  await settle();
  emit(recorded, "session/event", { id: "s-2" });
  await settle();
  assert.deepEqual(
    recorded.registrations.map((item) => item.key),
    ["s-1", "s-2"],
  );
  assert.equal(recorded.unregistered.length, 1);
  dispose();
});

test("会话释放与卸载都撤销登记，重复卸载幂等", async () => {
  const { ctx, recorded } = makeCtx();
  const clock = new ManualClock(0);
  const dispose = installPresence({
    ctx,
    service: makeService(recorded),
    warn: () => {},
    ttlMs: 900,
    timers: clock,
  });
  emit(recorded, "session/event", { id: "s-1" });
  await settle();
  emit(recorded, "session/disposed", { id: "s-1" });
  await settle();
  assert.equal(recorded.unregistered.length, 1);

  emit(recorded, "session/event", { id: "s-2" });
  await settle();
  dispose();
  dispose();
  await settle();
  assert.equal(recorded.unregistered.length, 2, "卸载时撤销当前登记");
  assert.equal(recorded.events.get("session/event")?.length, 0, "卸载退订");
});

test("登记失败只告警一次，不抛错且不记住句柄", async () => {
  const { ctx, recorded } = makeCtx();
  const clock = new ManualClock(0);
  const warnings: string[] = [];
  const dispose = installPresence({
    ctx,
    service: makeService(recorded, { failRegister: true }),
    warn: (message) => warnings.push(message),
    ttlMs: 900,
    timers: clock,
  });
  emit(recorded, "session/event", { id: "s-1" });
  await settle();
  clock.advance(300);
  await settle();
  clock.advance(300);
  await settle();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /在场登记失败/u);
  assert.equal(recorded.unregistered.length, 0);
  dispose();
});
