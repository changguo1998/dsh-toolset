// TUI/tests/session-switch-guard.test.ts — 会话切换守门与句柄口径
//
// 覆盖用户 2026-12-12 裁定的四条口径：1a 判据只取宿主运行态（`busy`）、2a 只在本 TUI 范围内
// 保证至多一个活句柄并在成功后释放旧句柄、3a 拒绝走提示行（提示行由宿主出口出，本层只抛
// `SessionSwitchBusyError`）、4b 新建会话同样受拦。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SessionSwitchBusyError,
  createHostSession,
  resumeHostSession,
} from "../src/app/controller/session-switch.ts";
import type { SessionSwitchDeps } from "../src/app/controller/session-switch.ts";
import type { AgentSessionHandle } from "../src/app/adapter/host-agents.ts";

/** 一次装配的记录。 */
interface Trace {
  readonly events: string[];
}

/** 造一个会话句柄。 */
function handleOf(id: string, trace: Trace): AgentSessionHandle {
  return {
    agent: { session: { id }, followup: (): void => {} },
    dispose: async (): Promise<void> => {
      trace.events.push(`dispose:${id}`);
    },
  };
}

/** 造一份会话切换依赖（默认空闲、单句柄、resume/create 都返回给定句柄）。 */
function makeDeps(
  trace: Trace,
  options: {
    busy?: boolean;
    resumeFails?: boolean;
    current?: AgentSessionHandle;
  } = {},
): { deps: SessionSwitchDeps; current(): AgentSessionHandle | undefined } {
  let current = options.current;
  const deps: SessionSwitchDeps = {
    agents: () => ({
      resume: async (): Promise<unknown> => {
        trace.events.push("resume");
        if (options.resumeFails === true) throw new Error("resume 失败");
        return {
          agent: { session: { id: "s-next" }, followup: (): void => {} },
        };
      },
      create: async (): Promise<unknown> => {
        trace.events.push("create");
        if (options.resumeFails === true) throw new Error("create 失败");
        return {
          agent: { session: { id: "s-new" }, followup: (): void => {} },
        };
      },
    }),
    agentOptions: undefined,
    busy: () => options.busy === true,
    now: () => 1000,
    handle: () => current,
    setHandle: (handle) => {
      current = handle;
    },
    adopt: (handle) => {
      trace.events.push("adopt");
      current = handle;
      return (handle.agent as { session?: { id?: string } }).session?.id;
    },
    setSubmitter: () => {},
    setAgent: () => {},
    normalizer: {
      setActiveSession: (): void => {
        trace.events.push("normalizer");
      },
    } as unknown as SessionSwitchDeps["normalizer"],
  };
  return { deps, current: () => current };
}

test("会话忙时拒绝切换, 且不动句柄、不调宿主 resume", async () => {
  const trace: Trace = { events: [] };
  const old = handleOf("s-old", trace);
  const { deps, current } = makeDeps(trace, { busy: true, current: old });
  await assert.rejects(
    () => resumeHostSession(deps, "s-next"),
    (error) => {
      assert.ok(error instanceof SessionSwitchBusyError);
      assert.match(error.message, /正在跑任务/u);
      return true;
    },
  );
  assert.deepEqual(trace.events, []);
  assert.equal(current(), old);
});

test("会话忙时也拒绝新建会话（4b）", async () => {
  const trace: Trace = { events: [] };
  const { deps } = makeDeps(trace, { busy: true });
  await assert.rejects(
    () => createHostSession(deps),
    (error) => {
      assert.ok(error instanceof SessionSwitchBusyError);
      return true;
    },
  );
  assert.deepEqual(trace.events, []);
});

test("切换成功: 先取新句柄、采纳后再释放旧句柄", async () => {
  const trace: Trace = { events: [] };
  const old = handleOf("s-old", trace);
  const { deps, current } = makeDeps(trace, { current: old });
  await resumeHostSession(deps, "s-next");
  assert.deepEqual(trace.events, ["resume", "normalizer", "dispose:s-old"]);
  assert.equal(
    (current()?.agent as { session?: { id?: string } }).session?.id,
    "s-next",
  );
});

test("切换失败: 保留旧句柄（不入新会话, 也不释放旧句柄）", async () => {
  const trace: Trace = { events: [] };
  const old = handleOf("s-old", trace);
  const { deps, current } = makeDeps(trace, {
    resumeFails: true,
    current: old,
  });
  await assert.rejects(() => resumeHostSession(deps, "s-next"));
  assert.deepEqual(trace.events, ["resume"]);
  assert.equal(current(), old);
});

test("新建会话成功: 拿到新 id 并释放旧句柄", async () => {
  const trace: Trace = { events: [] };
  const old = handleOf("s-old", trace);
  const { deps } = makeDeps(trace, { current: old });
  const created = await createHostSession(deps);
  assert.equal(created.id, "s-new");
  assert.deepEqual(trace.events, ["create", "normalizer", "dispose:s-old"]);
});
