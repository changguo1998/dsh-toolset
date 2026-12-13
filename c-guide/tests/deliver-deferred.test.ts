// c-guide/tests/deliver-deferred.test.ts — 一次性投递的「延后一拍」行为
//
// 覆盖：宿主在发布 append 期间禁止再 append（`session append cannot reenter while another
// append is being published`）。命中回调就在该发布过程中执行，所以 c-guide 的默认投递必须
// 推到微任务；本文件把默认执行器恢复成生产行为（微任务），断言发布结束后才真正落投递。

import assert from "node:assert/strict";
import test from "node:test";

import { Deliverer, setDeliveryDefer } from "../src/deliver.ts";
import { createWarnOnce } from "../src/faces.ts";
import { FakeMemory } from "./helpers.ts";

/** 记录调用的假 agent；`publishing` 为真时 append 抛宿主那条重入错误。 */
class PublishingAgent {
  readonly seen: string[] = [];
  publishing = true;

  #append(method: string): void {
    if (this.publishing) {
      throw new Error(
        "session append cannot reenter while another append is being published",
      );
    }
    this.seen.push(method);
  }

  steer(): void {
    this.#append("steer");
  }

  followup(): void {
    this.#append("followup");
  }
}

const flushMicrotasks = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

test("默认在微任务里投递：发布期间的 append 重入被避开", async () => {
  // 恢复生产默认执行器（helpers 里换成了同步执行器）
  setDeliveryDefer((run) => {
    queueMicrotask(run);
  });
  const agent = new PublishingAgent();
  const deliverer = new Deliverer({
    agents: { get: () => agent },
    memory: new FakeMemory(),
    textMaxChars: 200,
    warn: createWarnOnce(),
  });
  deliverer.deliverOnce({
    ruleId: "r1",
    delivery: "steer",
    text: "请先读文档",
    sessionId: "s1",
  });
  assert.deepEqual(agent.seen, [], "发布期间不投递");
  // 发布结束（本任务退出）后微任务才执行
  agent.publishing = false;
  await flushMicrotasks();
  assert.deepEqual(agent.seen, ["steer"], "微任务里投递成功");
});
