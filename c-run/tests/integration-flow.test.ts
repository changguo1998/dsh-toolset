/**
 * 联调用例: 假 c-flow 经 `cRun.exec` 跑契约命令(PLAN 第 3 节第 13 步、5.19 第 4 条)。
 *
 * 姿态: c-flow 在批次 4 才落地, 本用例用一个同形的最小假对象驱动 —— 命令后端与节点验收都走
 *   `cRun.exec` 且审批传 `never`; 断言三样输出齐全、假审批面零调用、非零退出码不抛错。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, type CRun, type RunExecResult } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";
import { HAS_BASH } from "./helpers.ts";

/** 假 c-flow 的 command 执行后端: 只用 `cRun.exec` 且审批固定 `never`。 */
class FakeFlow {
  readonly #run: CRun;
  /** 流程侧收到的执行回执。 */
  readonly receipts: RunExecResult[] = [];

  constructor(run: CRun) {
    this.#run = run;
  }

  /** 节点验收: 跑一条命令, 回三样输出(显式指定 bash, 与真实 c-flow 调用一致)。 */
  async runAcceptance(command: string): Promise<RunExecResult> {
    const result = await this.#run.exec({
      script: command,
      language: "bash",
      cwd: process.cwd(),
      approval: "never",
      timeoutMs: 30000,
    });
    this.receipts.push(result);
    return result;
  }
}

/** 起一个装了本包的假宿主, 回流程侧可用的服务面。 */
function boot(): { ctx: FakeCtx; flow: FakeFlow; dispose: () => void } {
  const ctx = new FakeCtx();
  const dispose = apply(ctx);
  const service = ctx.services.get("cRun") as CRun;
  return { ctx, flow: new FakeFlow(service), dispose };
}

test("契约命令回三样输出且审批面零调用", { skip: !HAS_BASH }, async () => {
  const { ctx, flow, dispose } = boot();
  const result = await flow.runAcceptance("echo flow-out; echo flow-err 1>&2");
  assert.equal(typeof result.stdout, "string");
  assert.equal(typeof result.stderr, "string");
  assert.equal(typeof result.code, "number");
  assert.equal(result.stdout.trim(), "flow-out");
  assert.equal(result.stderr.trim(), "flow-err");
  assert.equal(result.code, 0);
  assert.equal(ctx.approval?.requests.length, 0);
  assert.equal(result.timedOut, undefined);
  dispose();
});

test(
  "节点验收非零退出码不抛错, 流程侧按 code 判定",
  { skip: !HAS_BASH },
  async () => {
    const { flow, dispose } = boot();
    const result = await flow.runAcceptance("echo failing; exit 5");
    assert.equal(result.code, 5);
    assert.equal(result.stdout.trim(), "failing");
    assert.equal(flow.receipts.length, 1);
    dispose();
  },
);

test(
  "多节点验收复用同一服务面(单次执行不保状态)",
  { skip: !HAS_BASH },
  async () => {
    const { flow, dispose } = boot();
    const first = await flow.runAcceptance("echo one");
    const second = await flow.runAcceptance("echo two");
    assert.equal(first.stdout.trim(), "one");
    assert.equal(second.stdout.trim(), "two");
    assert.equal(flow.receipts.length, 2);
    dispose();
  },
);

test("流程侧显式 never 时不读审批面", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx({ withApproval: false });
  const dispose = apply(ctx, { approval: "ask" });
  const service = ctx.services.get("cRun") as CRun;
  const result = await service.exec({
    script: "echo no-approval-face",
    language: "bash",
    approval: "never",
  });
  assert.equal(result.stdout.trim(), "no-approval-face");
  assert.equal(result.code, 0);
  dispose();
});
