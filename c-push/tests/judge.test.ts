/**
 * 判定链用例（TASKS 任务 4）：注册序 `await` 保序、超时跳过、抛错继续、首个命中即止、空正文跳过、注销幂等。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { askJudges, JudgeRegistry, JUDGE_TIMEOUT_MS } from "../src/judge.ts";
import { createWarner } from "../src/log.ts";
import type { Warner } from "../src/log.ts";
import type { PushDecision, PushJudge, PushTrigger } from "../src/types.ts";

/** 造一个把告警行收进数组的告警面。 */
function makeWarner(): { warner: Warner; lines: string[] } {
  const lines: string[] = [];
  return { warner: createWarner((message) => lines.push(message)), lines };
}

/** 一次判定的公共入参。 */
function ask(
  entries: readonly PushJudge[],
  warner: Warner,
  timeoutMs = JUDGE_TIMEOUT_MS,
  trigger: PushTrigger = "turn-end",
): Promise<Awaited<ReturnType<typeof askJudges>>> {
  return askJudges({
    entries,
    trigger,
    sessionId: "s-root",
    timeoutMs,
    warner,
  });
}

/** 冲刷一轮微任务。 */
async function tick(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

test("登记表：按注册序取项、注销幂等、清空", () => {
  const registry = new JudgeRegistry();
  const first: PushJudge = () => ({ inject: false });
  const second: PushJudge = () => ({ inject: false });
  const offFirst = registry.add(first);
  registry.add(second);
  assert.equal(registry.size, 2);
  assert.deepEqual(registry.entries(), [first, second]);
  offFirst();
  offFirst();
  assert.equal(registry.size, 1);
  assert.deepEqual(registry.entries(), [second]);
  registry.clear();
  assert.equal(registry.size, 0);
});

test("Promise 回调按注册序 await 保序", async () => {
  const { warner } = makeWarner();
  const order: string[] = [];
  const first: PushJudge = async () => {
    order.push("first:start");
    await tick();
    order.push("first:end");
    return { inject: false };
  };
  const second: PushJudge = async () => {
    order.push("second");
    return { inject: true, text: "继续做" };
  };
  const outcome = await ask([first, second], warner);
  assert.equal(outcome.kind, "hit");
  assert.equal(outcome.kind === "hit" ? outcome.text : "", "继续做");
  assert.deepEqual(order, ["first:start", "first:end", "second"]);
});

test("首个命中即止：后面的登记方本次不再调", async () => {
  const { warner } = makeWarner();
  let secondCalls = 0;
  const outcome = await ask(
    [
      () => ({ inject: true, text: "先说的算" }),
      () => {
        secondCalls += 1;
        return { inject: true, text: "不该被问到" };
      },
    ],
    warner,
  );
  assert.equal(outcome.kind, "hit");
  assert.equal(secondCalls, 0);
});

test("全部 inject: false 时回 none", async () => {
  const { warner, lines } = makeWarner();
  const outcome = await ask(
    [() => ({ inject: false }), () => ({ inject: false })],
    warner,
  );
  assert.equal(outcome.kind, "none");
  assert.deepEqual(lines, []);
});

test("单次超时跳过并告警一次，继续问下一个", async () => {
  const { warner, lines } = makeWarner();
  const stuck: PushJudge = () => new Promise<PushDecision>(() => {});
  const outcome = await ask(
    [stuck, () => ({ inject: true, text: "下一个给的" })],
    warner,
    10,
  );
  assert.equal(outcome.kind, "hit");
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /超过 10 毫秒未返回/);
});

test("抛错与拒绝都捕获后继续问下一个", async () => {
  const { warner, lines } = makeWarner();
  const outcome = await ask(
    [
      () => {
        throw new Error("同步抛错");
      },
      () => Promise.reject(new Error("异步拒绝")),
      () => ({ inject: true, text: "第三个给的" }),
    ],
    warner,
  );
  assert.equal(outcome.kind, "hit");
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /第 1 个判定回调抛错/);
  assert.match(lines[1] ?? "", /第 2 个判定回调抛错/);
});

test("空正文跳过并结束本轮：不回退问下一个，也不编文案", async () => {
  const { warner, lines } = makeWarner();
  let secondCalls = 0;
  const outcome = await ask(
    [
      () => ({ inject: true, text: "   " }),
      () => {
        secondCalls += 1;
        return { inject: true, text: "不该被问到" };
      },
    ],
    warner,
  );
  assert.equal(outcome.kind, "empty");
  assert.equal(secondCalls, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /正文为空/);
});

test("缺正文但 inject: true 同样按空正文处理", async () => {
  const { warner } = makeWarner();
  const outcome = await ask([() => ({ inject: true })], warner);
  assert.equal(outcome.kind, "empty");
});

test("超时告警按登记位只告警一次", async () => {
  const { warner, lines } = makeWarner();
  const stuck: PushJudge = () => new Promise<PushDecision>(() => {});
  await ask([stuck], warner, 10);
  await ask([stuck], warner, 10);
  assert.equal(lines.length, 1);
});
