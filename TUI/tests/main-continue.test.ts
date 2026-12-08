// TUI/tests/main-continue.test.ts — `-c` / `--continue` 与 `--resume <id>` 的真实接口链
//
// 宿主真实形状（`@deepseek-ai/dsh-session-query`）：`sessionQuery.listSessions()` 返回
// `SessionRecord[]`（`{ header: { id, cwd }, live, persisted }`，newest-first）。旧实现在这里
// 假设了不存在的 `list()`，本用例守住改正后的链：取同目录最新一条；服务缺失 / 抛错 /
// 恢复失败都回落新建会话并告警一次。

import { test } from "node:test";
import assert from "node:assert/strict";
import { assemble } from "../src/main.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent } from "./helpers/appHarness.ts";

interface Recorded {
  created: unknown[];
  resumed: unknown[];
  warns: string[];
}

function fakeCtx(options: {
  args?: string[];
  listSessions?: () => Promise<unknown>;
  resumeFails?: boolean;
}): { ctx: unknown; recorded: Recorded } {
  const agent = createFakeAgent("session-fake");
  const recorded: Recorded = { created: [], resumed: [], warns: [] };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => options.args ?? [] },
    agents: {
      create: (input: unknown) => {
        recorded.created.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
      resume: (input: unknown) => {
        if (options.resumeFails === true) {
          return Promise.reject(new Error("会话不存在"));
        }
        recorded.resumed.push(input);
        return Promise.resolve({ agent, dispose: () => Promise.resolve() });
      },
    },
  };
  if (options.listSessions !== undefined) {
    services["sessionQuery"] = { listSessions: options.listSessions };
  }
  const ctx = {
    get: (name: string) => services[name],
    on: () => () => {},
    effect: () => {},
    logger: () => ({ warn: (message: string) => recorded.warns.push(message) }),
  };
  return { ctx, recorded };
}

test("-c：取同目录最新会话（listSessions 的 header.id），走 agents.resume", async () => {
  const cwd = process.cwd();
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    listSessions: () =>
      Promise.resolve([
        { header: { id: "other-dir-newest", cwd: "/elsewhere" }, live: false },
        { header: { id: "same-dir-newer", cwd }, live: false },
        { header: { id: "same-dir-older", cwd }, live: false },
      ]),
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 1);
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "same-dir-newer",
    "同目录优先，且取最近的",
  );
  assert.equal(recorded.created.length, 0);
  assembly.dispose({ exit: false });
});

test("-c：无同目录会话时取全局最新一条", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["--continue"],
    listSessions: () =>
      Promise.resolve([
        { header: { id: "newest", cwd: "/elsewhere" }, live: false },
        { header: { id: "older", cwd: "/elsewhere" }, live: false },
      ]),
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "newest",
  );
  assembly.dispose({ exit: false });
});

test("-c：sessionQuery 未挂载 → 告警一次并新建会话", async () => {
  const { ctx, recorded } = fakeCtx({ args: ["-c"] });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0);
  assert.equal(recorded.created.length, 1);
  assert.ok(
    recorded.warns.some((message) => message.includes("拿不到最近会话")),
    "降级要告警",
  );
  assembly.dispose({ exit: false });
});

test("-c：listSessions 抛错 → 回落新建会话", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    listSessions: () => Promise.reject(new Error("索引不可读")),
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0);
  assert.equal(recorded.created.length, 1);
  assembly.dispose({ exit: false });
});

test("-c：回执不含可用 header.id → 回落新建会话", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["-c"],
    listSessions: () => Promise.resolve([{ header: {}, live: false }]),
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 0);
  assert.equal(recorded.created.length, 1);
  assembly.dispose({ exit: false });
});

test("--resume <id>：直接走 agents.resume，不再列举会话", async () => {
  const { ctx, recorded } = fakeCtx({ args: ["--resume", "abc"] });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.resumed.length, 1);
  assert.equal(
    (recorded.resumed[0] as { resumeSessionId?: string }).resumeSessionId,
    "abc",
  );
  assembly.dispose({ exit: false });
});

test("--resume 恢复失败 → 告警并回落新建会话（-c 也不再二次尝试）", async () => {
  const { ctx, recorded } = fakeCtx({
    args: ["--resume", "gone"],
    resumeFails: true,
  });
  const assembly = await assemble({ ctx, renderer: createFakeRenderer() });
  assert.equal(recorded.created.length, 1);
  assert.ok(
    recorded.warns.some((message) => message.includes("恢复会话 gone 失败")),
  );
  assembly.dispose({ exit: false });
});
