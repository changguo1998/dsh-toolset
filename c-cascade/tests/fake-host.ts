/**
 * 用例用的假宿主：只实现 c-cascade 用到的 ctx 面（provide / on / effect）与两种分派。
 *
 * 边界：不起宿主进程、不加载真实 cordis；`on` 的 prepend 与 `waterfall` 的 `next`
 * 语义按 `@deepseek-ai/cordis` 4.1 的实现裁剪（置前插队、链尾接宿主默认行为）。
 */
import assert from "node:assert/strict";

import { apply } from "../src/index.ts";
import type { CCascade } from "../src/types.ts";

/** 宿主监听记录。 */
export interface FakeHook {
  readonly name: string;
  readonly listener: (...args: unknown[]) => unknown;
  readonly prepend: boolean;
  active: boolean;
}

/** 假 host 记录里的一行事件通知（供用例断言回调次数与实参）。 */
export interface Emitted {
  readonly type: string;
  readonly data: unknown;
}

/** 假宿主。 */
export class FakeHost {
  readonly hooks: FakeHook[] = [];
  private readonly services = new Map<string, unknown>();
  private readonly effects: Array<() => void> = [];

  provide(name: string, service: unknown): void {
    this.services.set(name, service);
  }

  get<T>(name: string): T | undefined {
    return this.services.get(name) as T | undefined;
  }

  on(
    name: string,
    listener: (...args: unknown[]) => unknown,
    options?: boolean | { prepend?: boolean },
  ): () => boolean {
    const prepend =
      typeof options === "boolean" ? options : options?.prepend === true;
    const record: FakeHook = { name, listener, prepend, active: true };
    if (prepend) this.hooks.unshift(record);
    else this.hooks.push(record);
    return () => {
      if (!record.active) return false;
      record.active = false;
      const index = this.hooks.indexOf(record);
      if (index >= 0) this.hooks.splice(index, 1);
      return true;
    };
  }

  effect(execute: () => unknown): () => void {
    const result = execute();
    const run =
      typeof result === "function" ? (result as () => void) : (): void => {};
    this.effects.push(run);
    return () => {
      const index = this.effects.indexOf(run);
      if (index >= 0) this.effects.splice(index, 1);
      run();
    };
  }

  /** 模拟插件 fiber 卸载：按登记逆序跑 effect 清理，并摘掉残留监听。 */
  dispose(): void {
    for (const run of this.effects.splice(0).reverse()) run();
    for (const record of this.hooks.splice(0)) record.active = false;
  }

  /** cordis `emit`：按登记序同步调用全部监听，不等返回值。 */
  emit(name: string, ...args: unknown[]): void {
    for (const record of this.active(name)) record.listener(...args);
  }

  /** cordis `waterfall`：监听按登记序外层优先，末位实参是链尾 `next`。 */
  waterfall(name: string, ...args: unknown[]): unknown {
    const inner = args.pop();
    const listeners = this.active(name).map((record) => record.listener);
    const dispatch = (index: number): unknown => {
      const listener = listeners[index];
      if (listener === undefined) {
        return typeof inner === "function"
          ? (inner as () => unknown)()
          : undefined;
      }
      let called = false;
      const next = (): unknown => {
        if (called) throw new Error("next() called multiple times");
        called = true;
        return dispatch(index + 1);
      };
      return listener(...args, next);
    };
    return dispatch(0);
  }

  /** 某通道当前生效的监听数（含置前与常规）。 */
  activeCount(name: string): number {
    return this.active(name).length;
  }

  private active(name: string): FakeHook[] {
    return this.hooks.filter((record) => record.name === name && record.active);
  }
}

/** 起一个假宿主并挂上本包服务面。 */
export function makeCascade(): { host: FakeHost; cascade: CCascade } {
  const host = new FakeHost();
  apply(host);
  const cascade = host.get<CCascade>("cCascade");
  assert.ok(cascade !== undefined, "服务面 cCascade 未挂载");
  return { host, cascade };
}

/** 造一个 `session/event` 通知的载荷（只取用例关心的 type / data）。 */
export function sessionEvent(type: string, data: unknown): Emitted {
  return { type, data };
}

/** 捕获 stderr 输出（断言告警只出现一次）。 */
export interface StderrCapture {
  readonly lines: string[];
  restore(): void;
}

/** 临时接管 stderr；调用方记得 `restore()`。 */
export function captureStderr(): StderrCapture {
  const original = process.stderr.write;
  const lines: string[] = [];
  process.stderr.write = ((chunk: unknown) => {
    lines.push(typeof chunk === "string" ? chunk : String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return {
    lines,
    restore: () => {
      process.stderr.write = original;
    },
  };
}
