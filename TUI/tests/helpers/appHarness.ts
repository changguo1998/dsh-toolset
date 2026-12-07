// TUI/tests/helpers/appHarness.ts — 注入式装配：假 renderer + 假 agent + 假 ctx
//
// 所有用例都不连真宿主：agent 与 ctx 都是记录型替身，renderer 用 fakeRenderer。

import { App } from "../../src/app/index.ts";
import type { DshUserMessageLike } from "../../src/app/adapter/types/runtime.ts";
import type { SectionsState } from "../../src/app/layout/pipeline/sections.ts";
import type { KeyEvent } from "../../src/renderer/index.ts";
import { createFakeRenderer, type FakeRenderer } from "./fakeRenderer.ts";

/** 假 agent：记录发出的消息（结构面与宿主 `agent` 同形）。 */
export interface FakeAgent {
  readonly session: { readonly id: string };
  readonly messages: DshUserMessageLike[];
  readonly cancels: { kind: "user" }[];
  followup(message: DshUserMessageLike): void;
  steer(message: DshUserMessageLike): void;
  cancel(cause: { kind: "user" }): void;
}

export function createFakeAgent(sessionId = "session-1"): FakeAgent {
  const messages: DshUserMessageLike[] = [];
  const cancels: { kind: "user" }[] = [];
  return {
    session: { id: sessionId },
    messages,
    cancels,
    followup(message): void {
      messages.push(message);
    },
    steer(message): void {
      messages.push(message);
    },
    cancel(cause): void {
      cancels.push(cause);
    },
  };
}

/** 测试装配选项。 */
export interface TestAppOptions {
  sessionId?: string;
  now?: () => number;
  tickerIntervalMs?: number;
  approvalTimeoutMs?: number;
  exit?: (code: number) => void;
  boundary?: () => unknown;
  size?: { cols: number; rows: number };
}

/** 测试装配结果。 */
export interface TestApp {
  app: App;
  renderer: FakeRenderer;
  agent: FakeAgent;
  /** 推进宏任务（flush 微任务合并出帧） */
  flush(): Promise<void>;
  /** 送一个按键（经 renderer 注册的回调，与真机同路） */
  press(key: string, mods?: Partial<Omit<KeyEvent, "name">>): void;
  /** 节缓存里的全部文本（内容真源，按交付顺序） */
  contentText(): string;
}

export function createTestApp(options: TestAppOptions = {}): TestApp {
  const renderer = createFakeRenderer(options.size ?? { cols: 80, rows: 24 });
  const agent = createFakeAgent(options.sessionId ?? "session-1");
  const app = new App({
    renderer,
    agent,
    sessionId: options.sessionId ?? "session-1",
    ...(options.now === undefined ? {} : { now: options.now }),
    tickerIntervalMs: options.tickerIntervalMs ?? 60_000,
    ...(options.approvalTimeoutMs === undefined
      ? {}
      : { approvalTimeoutMs: options.approvalTimeoutMs }),
    ...(options.exit === undefined ? {} : { exit: options.exit }),
    ...(options.boundary === undefined ? {} : { boundary: options.boundary }),
  });
  app.start();
  return {
    app,
    renderer,
    agent,
    async flush(): Promise<void> {
      await Promise.resolve();
      await Promise.resolve();
    },
    press(key: string, mods: Partial<Omit<KeyEvent, "name">> = {}): void {
      renderer.emitKey({
        name: key,
        ctrl: mods.ctrl ?? false,
        meta: mods.meta ?? false,
        shift: mods.shift ?? false,
        ...(mods.text === undefined ? {} : { text: mods.text }),
      });
    },
    contentText(): string {
      return sectionsText(app.sections);
    },
  };
}

/** 节缓存里的全部条目文本（按节序、节内条目序）。 */
export function sectionsText(sections: SectionsState): string {
  const all =
    sections.current === undefined
      ? [...sections.sections]
      : [...sections.sections, sections.current];
  const parts: string[] = [];
  for (const section of all) {
    for (const item of section.items) {
      if (item.text !== undefined && item.text !== "") parts.push(item.text);
      for (const call of item.calls ?? [])
        parts.push(call.name + " " + call.args);
      for (const result of item.results ?? []) parts.push(result.detail);
    }
  }
  return parts.join("\n");
}
