// TUI/tests/helpers/appHarness.ts — 注入式装配：假 renderer + 假 agent + 假 ctx
//
// 所有用例都不连真宿主：agent 与 ctx 都是记录型替身，renderer 用 fakeRenderer。

import { App } from "../../src/app/index.ts";
import type { DshUserMessageLike } from "../../src/app/adapter/types/runtime.ts";
import type { SectionsState } from "../../src/app/layout/pipeline/sections.ts";
import type { KeyEvent } from "../../src/renderer/index.ts";
import type { ThemeId } from "../../src/renderer/theme.ts";
import { createFakeRenderer, type FakeRenderer } from "./fakeRenderer.ts";

/** 模型选择（结构面：宿主 `ModelSelection` 的三字段）。 */
export interface FakeModelSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

/** 假 agent：记录发出的消息（结构面与宿主 `agent` 同形）。 */
export interface FakeAgent {
  readonly session: { readonly id: string };
  readonly messages: DshUserMessageLike[];
  readonly cancels: { kind: "user" }[];
  /** `Agent.model` 结构面：current / select 记录（模型面板提交用例用） */
  readonly model: {
    /** 当前选择（测试可直接改；缺省 undefined） */
    selection: FakeModelSelection | undefined;
    /** select 调用记录（按顺序） */
    readonly selections: FakeModelSelection[];
    current(): FakeModelSelection | undefined;
    select(selection: FakeModelSelection): void;
  };
  followup(message: DshUserMessageLike): void;
  steer(message: DshUserMessageLike): void;
  cancel(cause: { kind: "user" }): void;
}

export function createFakeAgent(sessionId = "session-1"): FakeAgent {
  const messages: DshUserMessageLike[] = [];
  const cancels: { kind: "user" }[] = [];
  const selections: FakeModelSelection[] = [];
  const agent: FakeAgent = {
    session: { id: sessionId },
    messages,
    cancels,
    model: {
      selection: undefined,
      selections,
      current(): FakeModelSelection | undefined {
        return this.selection;
      },
      select(selection): void {
        selections.push(selection);
        this.selection = selection;
      },
    },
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
  return agent;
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
  /** 启动默认主题（缺省 dark） */
  themeId?: ThemeId;
  /** 声音提醒开关（缺省 true） */
  notifyEnabled?: boolean;
  /** cFlow 服务惰读（标题栏 plan 段位；缺省不挂载） */
  cFlow?: () => unknown;
  /** cCommand 服务惰读（命令目录与补全候选；缺省不挂载） */
  cCommand?: () => unknown;
  /** 宿主命令表 commands 惰读（slash 行派发；缺省不挂载） */
  commands?: () => unknown;
  /** fileReferences 服务惰读（`@` 提及；缺省不挂载 = 整特性关闭） */
  fileReferences?: () => unknown;
  /** `@` 提及去抖窗口（ms；缺省 60，用例注入更短值） */
  mentionDebounceMs?: number;
  /** `llm` 服务惰读（模型目录与推理元数据；缺省不挂载 = /model 面板不可用） */
  llm?: () => unknown;
  /** `agentDefaultModel` 服务惰读（会话无模型记录时的回落选择） */
  agentDefaultModel?: () => unknown;
  /** `approval` 服务惰读（/policy 两态写路径） */
  approval?: () => unknown;
  /** `permissionPresets` 服务惰读（/permission 预设目录） */
  permissionPresets?: () => unknown;
  /** `agents` 服务惰读（/session 切换与 /new 新建） */
  agents?: () => unknown;
  /** `sessionQuery` 服务惰读（历史会话列表 / 内容 / 标题） */
  sessionQuery?: () => unknown;
  /** `sessions` 服务惰读（live 判定与删除守卫） */
  sessions?: () => unknown;
  /** `cMemory` 服务惰读（/memory 列表） */
  cMemory?: () => unknown;
  /** `cGuide` 服务惰读（/guard 的注入规则段） */
  cGuide?: () => unknown;
  /** `cConstrain` 服务惰读（/guard 的静态约束段） */
  cConstrain?: () => unknown;
  /** `cSync` 服务惰读（/agents 的会话别名段） */
  cSync?: () => unknown;
  /** 宿主 `jobs` 服务惰读（状态列 Jobs 块；缺省不挂载 = 整块省略） */
  jobs?: () => unknown;
  /** 宿主 `subagents` 服务惰读（状态列 Agents 块；缺省不挂载 = 整块省略） */
  subagents?: () => unknown;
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
    ...(options.themeId === undefined ? {} : { themeId: options.themeId }),
    ...(options.notifyEnabled === undefined
      ? {}
      : { notifyEnabled: options.notifyEnabled }),
    ...(options.cFlow === undefined ? {} : { cFlow: options.cFlow }),
    ...(options.cCommand === undefined ? {} : { cCommand: options.cCommand }),
    ...(options.commands === undefined ? {} : { commands: options.commands }),
    ...(options.fileReferences === undefined
      ? {}
      : { fileReferences: options.fileReferences }),
    ...(options.mentionDebounceMs === undefined
      ? {}
      : { mentionDebounceMs: options.mentionDebounceMs }),
    ...(options.llm === undefined ? {} : { llm: options.llm }),
    ...(options.agentDefaultModel === undefined
      ? {}
      : { agentDefaultModel: options.agentDefaultModel }),
    ...(options.approval === undefined ? {} : { approval: options.approval }),
    ...(options.permissionPresets === undefined
      ? {}
      : { permissionPresets: options.permissionPresets }),
    ...(options.agents === undefined ? {} : { agents: options.agents }),
    ...(options.sessionQuery === undefined
      ? {}
      : { sessionQuery: options.sessionQuery }),
    ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
    ...(options.cMemory === undefined ? {} : { cMemory: options.cMemory }),
    ...(options.cGuide === undefined ? {} : { cGuide: options.cGuide }),
    ...(options.cConstrain === undefined
      ? {}
      : { cConstrain: options.cConstrain }),
    ...(options.cSync === undefined ? {} : { cSync: options.cSync }),
    ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
    ...(options.subagents === undefined
      ? {}
      : { subagents: options.subagents }),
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
