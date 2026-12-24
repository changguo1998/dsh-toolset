// TUI/tests/helpers/appHarness.ts — 注入式装配：假 renderer + 假 agent + 假 ctx
//
// 所有用例都不连真宿主：agent 与 ctx 都是记录型替身，renderer 用 fakeRenderer。

import { App } from "../../src/app/index.ts";
import type { DshUserMessageLike } from "../../src/app/adapter/types/runtime.ts";
import type { SessionUiState } from "../../src/app/adapter/session-ui-state.ts";
import type {
  ShellLogRecord,
  ShellLogWriteResult,
} from "../../src/app/adapter/shell-log.ts";
import type { ShellRunner } from "../../src/app/runtime/local-shell.ts";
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
  /** 走 `followup`（next-turn）投递的消息（按顺序） */
  readonly followups: DshUserMessageLike[];
  /** 走 `steer`（next-step）投递的消息（按顺序） */
  readonly steers: DshUserMessageLike[];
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
  const followups: DshUserMessageLike[] = [];
  const steers: DshUserMessageLike[] = [];
  const cancels: { kind: "user" }[] = [];
  const selections: FakeModelSelection[] = [];
  const agent: FakeAgent = {
    session: { id: sessionId },
    messages,
    followups,
    steers,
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
      followups.push(message);
      messages.push(message);
    },
    steer(message): void {
      steers.push(message);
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
  /** 宿主 settings 服务惰读（/settings） */
  settings?: () => unknown;
  /** 宿主 config-editor 服务惰读（/config） */
  configEditor?: () => unknown;
  /** symbol-normalizer 服务惰读（/symbol-unify 可用性） */
  symbolNormalizer?: () => unknown;
  /** 会话/命令工作目录（缺省 process.cwd()） */
  cwd?: string;
  /** 展示配置 messageGutter（缺省 4） */
  messageGutter?: number;
  /** 初始会话句柄（验证 App 托管释放：首次切换 / 退出时释放） */
  initialHandle?: { agent?: unknown; dispose?: () => unknown };
  /** 退出空会话清理超时上限（ms；缺省 5000） */
  cleanTimeoutMs?: number;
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
  /** `agents` 服务惰读（/session 切换、/new 新建与 /fork 子 Agent 创建） */
  agents?: () => unknown;
  /** 建/恢复/分叉会话时透传的模型路由（`agents.*` 的 `agentOptions`；缺省不传） */
  agentOptions?: Record<string, unknown>;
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
  /** 宿主 `skills` 服务惰读（/skills 面板；缺省不挂载 = 命令只 warn） */
  skills?: () => unknown;
  /** 宿主 `tools` 服务惰读（/tools 面板；缺省不挂载 = 命令只 warn） */
  tools?: () => unknown;
  /** 宿主 `web` 搜索服务惰读（/search 面板；缺省不挂载 = 命令只 warn） */
  web?: () => unknown;
  /** 宿主 `cacheHitMonitor` 惰读（状态行 cache 段判定着色；缺省不挂载） */
  cacheHitMonitor?: () => unknown;
  /** 宿主 `agentTeams` 惰读（标题栏 team 符号；缺省不挂载 = 保持灰） */
  agentTeams?: () => unknown;
  /** `cPush` 惰读（标题栏靶子符号读推进模式；缺省不挂载 = 靶子按无目标灰） */
  cPush?: () => unknown;
  /** `session.autoCleanEmpty`（启动与退出时清理空会话；缺省关闭） */
  autoCleanEmpty?: boolean;
  /** profile 目录（宽度符号列表落盘；缺省不落盘） */
  profileDir?: string;
  /** 宿主 `subagents` 服务惰读（状态列 Agents 块；缺省不挂载 = 整块省略） */
  subagents?: () => unknown;
  /** `sessionTitle` 服务惰读（/rename 写路径；缺省不挂载 = 命令提示不可用） */
  sessionTitle?: () => unknown;
  /** 会话状态快照读写替身（缺省用内存 Map，不落盘） */
  sessionState?: {
    read(id: string): SessionUiState | undefined;
    write(id: string, state: SessionUiState): void;
  };
  /** 快照合并写延迟（ms；缺省用 App 默认 400） */
  sessionStateSaveMs?: number;
  /** 列表面板保鲜间隔（ms；0 = 关闭） */
  panelRefreshMs?: number;
  /** 传入的 agent 不带 steer（模拟旧宿主：验证降级 followup） */
  noSteer?: boolean;
  /** 宿主会话已记录的模型（`agent.model.current()` 的返回值；模拟恢复会话） */
  agentModel?: FakeModelSelection;
  /**
   * 启动即恢复（-c / --resume）：`true` 时首帧后补一次历史重放；
   * 可给函数按需判定（如只在一个用例里开）。
   */
  resumedAtLaunch?: boolean;
  /** `guard` 服务惰读（`$` 模式执行前复查） */
  guard?: () => unknown;
  /** `$` 模式执行器替身 */
  shellRunner?: ShellRunner;
  /** `$` 模式落文件替身 */
  shellLog?: (sessionId: string, record: ShellLogRecord) => ShellLogWriteResult;
  /** 装配期告警出口（缺省写 stderr；用例可收集断言「只告警一次」） */
  warn?: (message: string) => void;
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
  if (options.agentModel !== undefined)
    agent.model.selection = options.agentModel;
  // 旧宿主替身：不带 steer 方法（调用方据此降级 followup）
  const agentForApp =
    options.noSteer === true ? { ...agent, steer: undefined } : agent;
  const app = new App({
    renderer,
    agent: agentForApp,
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
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.configEditor === undefined
      ? {}
      : { configEditor: options.configEditor }),
    ...(options.symbolNormalizer === undefined
      ? {}
      : { symbolNormalizer: options.symbolNormalizer }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.messageGutter === undefined
      ? {}
      : { messageGutter: options.messageGutter }),
    ...(options.initialHandle === undefined
      ? {}
      : { initialHandle: options.initialHandle as never }),
    ...(options.cleanTimeoutMs === undefined
      ? {}
      : { cleanTimeoutMs: options.cleanTimeoutMs }),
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
    ...(options.agentOptions === undefined
      ? {}
      : { agentOptions: options.agentOptions }),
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
    ...(options.skills === undefined ? {} : { skills: options.skills }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.web === undefined ? {} : { web: options.web }),
    ...(options.agentTeams === undefined
      ? {}
      : { agentTeams: options.agentTeams }),
    ...(options.cPush === undefined ? {} : { cPush: options.cPush }),
    ...(options.autoCleanEmpty === undefined
      ? {}
      : { autoCleanEmpty: options.autoCleanEmpty }),
    ...(options.profileDir === undefined
      ? {}
      : { profileDir: options.profileDir }),
    ...(options.subagents === undefined
      ? {}
      : { subagents: options.subagents }),
    ...(options.sessionTitle === undefined
      ? {}
      : { sessionTitle: options.sessionTitle }),
    ...(options.sessionState === undefined
      ? {}
      : { sessionState: options.sessionState }),
    ...(options.sessionStateSaveMs === undefined
      ? {}
      : { sessionStateSaveMs: options.sessionStateSaveMs }),
    ...(options.panelRefreshMs === undefined
      ? {}
      : { panelRefreshMs: options.panelRefreshMs }),
    ...(options.resumedAtLaunch === undefined
      ? {}
      : { resumedAtLaunch: options.resumedAtLaunch }),
    ...(options.guard === undefined ? {} : { guard: options.guard }),
    ...(options.shellRunner === undefined
      ? {}
      : { shellRunner: options.shellRunner }),
    ...(options.shellLog === undefined ? {} : { shellLog: options.shellLog }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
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
