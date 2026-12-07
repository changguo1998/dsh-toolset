/**
 * 装配用例(`c-flow-pipeline8/src/index.ts` 的 `apply`)。
 *
 * 判据(`PLAN.md` 第 5 节):
 * - 注册入参: 模式名 `pipeline8`、说明与阶段表逐项与常量一致;
 * - `cFlow` 缺面只告警一次, 返回的卸载函数可调用;
 * - 卸载后 `register` 返回的注销函数被调用一次(重复调用幂等);
 * - 同一服务面重复装配只登记一次, 各份释放句柄各释放一次;
 * - 注册抛错只告警一次, 不掀翻宿主。
 *
 * 边界: 全部用假 ctx 与假 `cFlow`, 不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { apply, MODE_DESCRIPTION, MODE_NAME, STAGES } from "../src/index.ts";
import type { FlowFace, ModeDeclaration } from "../src/index.ts";

/** 假 `cFlow` 服务面: 记录每次 `register` 的入参与该次注销次数。 */
interface FakeFlow {
  readonly face: FlowFace;
  readonly calls: Array<{ mode: ModeDeclaration; unregistered: number }>;
  readonly modes: Map<string, ModeDeclaration>;
}

/** 造一个假服务面; `throwOnRegister` 为真时登记直接抛错。 */
function fakeFlow(options: { throwOnRegister?: boolean } = {}): FakeFlow {
  const calls: Array<{ mode: ModeDeclaration; unregistered: number }> = [];
  const modes = new Map<string, ModeDeclaration>();
  const face: FlowFace = {
    register(mode: ModeDeclaration): () => void {
      if (options.throwOnRegister === true) {
        throw new Error("宿主拒绝登记");
      }
      const record = { mode, unregistered: 0 };
      calls.push(record);
      modes.set(mode.name, mode);
      return (): void => {
        record.unregistered += 1;
        if (modes.get(mode.name) === mode) modes.delete(mode.name);
      };
    },
  };
  return { face, calls, modes };
}

/** 假宿主: `cFlow` 给定时 `get("cFlow")` 回该面, 并记录告警与 `ctx.effect`。 */
interface FakeHost {
  readonly ctx: unknown;
  readonly lines: string[];
  readonly effects: Array<() => () => void>;
}

function fakeHost(flow?: FlowFace): FakeHost {
  const lines: string[] = [];
  const effects: Array<() => () => void> = [];
  const services = new Map<string, unknown>();
  if (flow !== undefined) services.set("cFlow", flow);
  const ctx = {
    get(service: string): unknown {
      return services.get(service);
    },
    effect(execute: () => () => void): void {
      effects.push(execute);
    },
    logger(_scope: string) {
      return {
        info(message: string): void {
          lines.push(message);
        },
      };
    },
  };
  return { ctx, lines, effects };
}

test("注册入参: 模式名、说明与阶段表", () => {
  const flow = fakeFlow();
  const host = fakeHost(flow.face);
  const dispose = apply(host.ctx);

  assert.equal(flow.calls.length, 1);
  const call = flow.calls[0];
  assert.notEqual(call, undefined);
  assert.equal(call?.mode.name, MODE_NAME);
  assert.equal(call?.mode.description, MODE_DESCRIPTION);
  assert.deepEqual(call?.mode.stages, STAGES);
  assert.deepEqual(
    call?.mode.stages?.map((stage) => stage.name),
    ["目标", "调研", "决策", "规划", "任务", "执行", "验收", "收尾"],
  );
  assert.deepEqual(
    call?.mode.stages?.map((stage) => stage.order),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.deepEqual(
    call?.mode.stages?.map((stage) => stage.readonly),
    [true, true, true, true, false, false, false, false],
  );
  assert.deepEqual(
    call?.mode.stages?.map((stage) => stage.accept),
    [
      "目标与完成判据写清",
      "现状与可行方向汇总完成",
      "待定决策项已裁定",
      "阶段与任务划分完成",
      "任务清单拆到可机械验收",
      "任务按清单逐个完成",
      "各任务验收命令通过",
      "文档同步与提交完成",
    ],
  );
  assert.equal(flow.modes.get(MODE_NAME), call?.mode);
  assert.equal(typeof dispose, "function");
  dispose();
});

test("卸载后注销函数被调用且重复卸载幂等", () => {
  const flow = fakeFlow();
  const host = fakeHost(flow.face);
  const dispose = apply(host.ctx);

  assert.equal(flow.calls.length, 1);
  assert.equal(flow.calls[0]?.unregistered, 0);
  assert.equal(flow.modes.has(MODE_NAME), true);

  dispose();
  assert.equal(flow.calls[0]?.unregistered, 1);
  assert.equal(flow.modes.has(MODE_NAME), false);

  dispose();
  assert.equal(flow.calls[0]?.unregistered, 1);
});

test("卸载动作挂到 ctx.effect, 宿主卸载同样生效", () => {
  const flow = fakeFlow();
  const host = fakeHost(flow.face);
  apply(host.ctx);

  assert.equal(host.effects.length, 1);
  assert.equal(flow.calls[0]?.unregistered, 0);
  // cordis 的 effect(callback) 立即执行 callback, 并要求 callback 返回注销函数
  const cleanup = host.effects[0]?.();
  assert.equal(typeof cleanup, "function");
  assert.equal(flow.calls[0]?.unregistered, 0);
  cleanup?.();
  assert.equal(flow.calls[0]?.unregistered, 1);
  cleanup?.();
  assert.equal(flow.calls[0]?.unregistered, 1);
});

test("cFlow 缺面只告警一次, 返回的卸载函数可调用", () => {
  const host = fakeHost();
  const dispose = apply(host.ctx);

  assert.equal(host.lines.length, 1);
  assert.match(host.lines[0] ?? "", /cFlow/u);
  assert.match(host.lines[0] ?? "", new RegExp(MODE_NAME, "u"));
  assert.equal(host.effects.length, 0);
  assert.equal(typeof dispose, "function");
  dispose();
  dispose();
});

test("重复装配: 同一服务面只登记一次, 各份句柄各释放一次", () => {
  const flow = fakeFlow();
  const host = fakeHost(flow.face);
  const first = apply(host.ctx);
  const second = apply(host.ctx);

  assert.equal(flow.calls.length, 1);
  assert.equal(host.effects.length, 2);
  assert.notEqual(first, second);

  first();
  assert.equal(flow.calls[0]?.unregistered, 0);
  assert.equal(flow.modes.has(MODE_NAME), true);

  second();
  assert.equal(flow.calls[0]?.unregistered, 1);
  assert.equal(flow.modes.has(MODE_NAME), false);

  first();
  second();
  assert.equal(flow.calls[0]?.unregistered, 1);
});

test("两套服务面各自登记一次", () => {
  const left = fakeFlow();
  const right = fakeFlow();
  const first = apply(fakeHost(left.face).ctx);
  const second = apply(fakeHost(right.face).ctx);

  assert.equal(left.calls.length, 1);
  assert.equal(right.calls.length, 1);
  assert.equal(left.calls[0]?.mode.name, MODE_NAME);
  assert.equal(right.calls[0]?.mode.name, MODE_NAME);

  first();
  second();
  assert.equal(left.calls[0]?.unregistered, 1);
  assert.equal(right.calls[0]?.unregistered, 1);
});

test("注册抛错只告警一次, 返回的卸载函数可调用", () => {
  const flow = fakeFlow({ throwOnRegister: true });
  const host = fakeHost(flow.face);
  const dispose = apply(host.ctx);

  assert.equal(flow.calls.length, 0);
  assert.equal(host.lines.length, 1);
  assert.match(host.lines[0] ?? "", /注册失败/u);
  assert.equal(host.effects.length, 0);
  dispose();
  dispose();
});
