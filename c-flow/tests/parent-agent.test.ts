/**
 * c-flow 真机修两处: 父 agent 回退取法与回滚后中止位复位。
 *
 * 覆盖: `turn/end` 实参不带 `session.agent` 时经 `ctx.agents.get` 取到父 agent 并跑通语义验收;
 *   两处都取不到时仍按缺面标 `blocked`（守成）; `flow rollback` 置中止位后回合末跳过,
 *   再 `c_flow_run continue` 清中止位并恢复推进。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { CFlow } from "../src/types.ts";
import {
  FAKE_AGENT,
  activeTree,
  continueFlow,
  makeApp,
  newRoot,
  settle,
  waitFor,
} from "./fake-host.ts";
import type { App } from "./fake-host.ts";

/** 读某个节点的状态。 */
async function statusOf(
  service: CFlow,
  sessionId: string,
  nodeId: string,
): Promise<string | undefined> {
  const status = await service.status({ sessionId });
  return activeTree(status).nodes.find((node) => node.id === nodeId)?.status;
}

/** 起根并在当前任务下挂一个语义验收子任务。 */
async function seedSemantic(app: App): Promise<void> {
  await newRoot(app);
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      {
        goal: "语义子任务",
        acceptKind: "semantic",
        acceptCriteria: "给出结论",
      },
    ],
  });
  await continueFlow(app);
}

test("回合末实参没有 session.agent 时, 经 ctx.agents 取到父 agent 跑通语义验收", async () => {
  const app = makeApp({ agentOnSession: false });
  await seedSemantic(app);
  app.turnEnd();
  await waitFor(
    async () =>
      (await statusOf(app.service, app.sessionId, "root/a1")) === "done",
  );
  assert.deepEqual(
    (app.subagents?.activations[0]?.input as { parent?: unknown } | undefined)
      ?.parent,
    FAKE_AGENT,
  );
});

test("两处都取不到父 agent 时仍按缺面标 blocked 并停住", async () => {
  const app = makeApp({ agentOnSession: false, agents: false });
  await seedSemantic(app);
  app.turnEnd();
  await waitFor(
    async () =>
      (await statusOf(app.service, app.sessionId, "root/a1")) === "blocked",
  );
  const status = await app.service.status({ sessionId: app.sessionId });
  assert.match(status.loop.message, /取不到父 agent/u);

  // blocked 当回合即 pause（裁定 13）：下一回合末走暂停分支，不再重复验收
  app.turnEnd();
  await settle();
  const stopped = await app.service.status({ sessionId: app.sessionId });
  assert.equal(stopped.loop.paused, true);
  assert.match(stopped.loop.message, /推进已暂停|已 blocked/u);
});

test("回滚置中止位后回合末跳过, continue 清中止位并恢复推进", async () => {
  const app = makeApp();
  await newRoot(app);
  await app.service.decompose({
    sessionId: app.sessionId,
    nodes: [
      { goal: "机械子任务", acceptKind: "mechanical", acceptCommand: "true" },
    ],
  });
  await continueFlow(app);

  const receipt = await app.command?.call("flow", { "node-id": "root" }, [
    "rollback",
  ]);
  assert.equal((receipt as { kind?: string }).kind, "success");

  // 中止位置上后: 回合末跳过, 节点不动
  app.turnEnd();
  await settle();
  const aborted = await app.service.status({ sessionId: app.sessionId });
  assert.match(aborted.loop.message, /推进已中止/u);
  assert.equal(
    activeTree(aborted).nodes.find((node) => node.id === "root")?.status,
    "pending",
  );

  // continue 清中止位并记一行状态
  await continueFlow(app);
  const resumed = await app.service.status({ sessionId: app.sessionId });
  assert.match(resumed.loop.message, /推进已开启/u);
  assert.equal(resumed.loop.paused, false);

  // 回合末恢复推进: 回滚后自由根又变回叶子, 既无执行内容也无验收口径 → 判异常停住
  app.turnEnd();
  await waitFor(
    async () =>
      (await statusOf(app.service, app.sessionId, "root")) === "blocked",
  );
  const blocked = await app.service.status({ sessionId: app.sessionId });
  assert.equal(blocked.loop.paused, true, "异常停住要暂停推进");
  assert.match(blocked.loop.message, /异常停住/u);
});
