/**
 * 集成层装配器：用假宿主 / 假服务面拼出本包 `apply` 的真实接线与端到端裁定入口。
 *
 * 装配链：`createFakeHost(services)` → `apply(host, config)` → 取 `provided.get("autoApprove")`
 *   → 在 `apply` 之后注册模拟 TUI 人工面板（`approval/request`）、`tools/pre-execute` 的 fallback
 *   （返回 `{kind:"allow"}` 并计数）与 `approval/request` 的 fallback（返回 `"unavailable"`）。
 *
 * 新代服务面口径：
 * - 会话审计经 `cPath`（`ensure(sessionId)`）；项目审计经 `cMemory`（P 级 `write`）；
 * - 命令面经 `cCommand`（登记声明式命令树，`invokeCommand` 在树里按 path 找节点直调 `execute`）；
 * - LLM 经 `llm`（`stream`）；可选 `agents` / `sessions` 可经 `services` 注入，
 *   或用 `withAgents` / `withSessions` 在装配时把已建好的 agent / session 放进服务表；
 * - 会话对象同时提供 rc.4 读面（`readEvents()` / `requestHeader()`）与 `events` 数组。
 *
 * 只装配、不放断言；断言在 `auto-approve/tests/bundle.test.ts`（e1）与插件集成用例（e2）。
 */

import {
  COMMAND_NAME,
  type CommandResultLike,
  type CommandSpecLike,
} from "../src/command.ts";
import type { Config } from "../src/config.ts";
import { apply } from "../src/index.ts";
import type {
  ApprovalOutcome,
  ApprovalRequestLike,
  AutoApproveService,
  PreExecuteExecution,
  PreToolDecision,
} from "../src/types.ts";
import {
  createFakeCCommand,
  createFakeCMemory,
  createFakeCPath,
  createFakeHost,
  createFakeLlm,
  flush,
  reviewChunks,
  tempDir,
  type FakeCCommand,
  type FakeCMemory,
  type FakeCPath,
  type FakeHost,
  type FakeLlm,
} from "./fakes.ts";

/** 会话模型路由（`requestHeader()` 返回的 `config`）。 */
export interface SessionRoute {
  provider: string;
  model: string;
}

/**
 * `route` 选项可接受的取值：
 * - `{ provider, model }`：模型路由；
 * - `{ config: { provider, model } }`：直接给出 `requestHeader()` 的头形状；
 * - `null` / 返回 `null` 的函数：视为无路由（验证路由缺失的失败兜底）；
 * - 函数：每次调用 `requestHeader()` 时现算。
 */
export type RouteValue =
  | SessionRoute
  | { config?: { provider?: string; model?: string } }
  | null
  | undefined;

/** `route` 选项类型。 */
export type RouteOption = RouteValue | (() => RouteValue);

/** 缺省会话路由（经 `session.requestHeader()` 提供）。 */
const DEFAULT_ROUTE: SessionRoute = {
  provider: "deepseek",
  model: "deepseek-flash",
};

/** 缺省 LLM 流文本（low + allow）。 */
const DEFAULT_LLM_TEXT = '{"risk":"low","decision":"allow"}';

/** 宿主会话事件（结构化子集；`readEvents()` / `session/event` 用）。 */
export interface SessionEvent {
  type: string;
  data?: unknown;
}

/** 装配用会话对象：rc.4 读面 + `events` 数组（测试可直接改 `events`）。 */
export interface FakeSession {
  id: string;
  header: { cwd: string };
  /** 会话事件数组；测试可直接 push / 整体替换，`readEvents()` 实时读取它。 */
  events: SessionEvent[];
  /** 事件快照读面（`historyOf` 优先走它）。 */
  readEvents(): Promise<readonly SessionEvent[]>;
  /** 当前请求头的模型路由（`lastRoute` 的会话回退面）。 */
  requestHeader():
    { config?: { provider?: string; model?: string } } | undefined;
}

/** 装配用 agent：带会话（审批请求 / 工具执行都认 `agent.session`）。 */
export interface FakeAgent {
  id: string;
  session: FakeSession;
}

/** 模拟 TUI 人工面板（注册在插件之后，模拟宿主装载顺序）。 */
export interface Panel {
  calls: number;
  /** `reject` = 返回 rejected；`throw` = 抛错（模拟下一位不可用）。 */
  behavior: "reject" | "throw";
}

/** 装配选项。 */
export interface AssembleOptions {
  /** 传给 `apply` 的配置（缺省由 `resolveConfig` 给出）。 */
  config?: Config;
  /** 是否挂假 `cPath`（缺省 true；false = 去掉，验证会话审计降级）。 */
  withCPath?: boolean;
  /** 令假 `cPath.ensure` 失败（缺省 false；验证首次写失败降级）。 */
  cPathFail?: boolean;
  /** 是否挂假 `cMemory`（缺省 true；false = 去掉，验证项目份跳过）。 */
  withMemory?: boolean;
  /** 是否挂假 `cCommand`（缺省 true；false = 去掉，验证命令面缺席）。 */
  withCommands?: boolean;
  /** 是否挂假 `llm`（缺省 true；false = 去掉，验证无 llm 服务的失败兜底）。 */
  withLlm?: boolean;
  /** LLM 流文本（缺省 `{"risk":"low","decision":"allow"}`）。 */
  llmText?: string;
  /** 自定义 LLM 假件（缺省按 `llmText` 造；超时等场景用）。 */
  llm?: FakeLlm;
  /**
   * 额外服务（`agents` / `sessions` / `sessionQuery` 等），同名覆盖默认假面。
   * 需要引用本装配器的 `agent` / `session` 时，可改用 `withAgents` / `withSessions`。
   */
  services?: Record<string, unknown>;
  /** 是否注入 `agents: { list: () => [agent] }`（缺省 false；验证 agents 路由 / activeSessionId）。 */
  withAgents?: boolean;
  /** 是否注入 `sessions: { get: id => ... }`（缺省 false；验证 sessions 取会话）。 */
  withSessions?: boolean;
  /** 会话 `requestHeader()` 的路由；缺省 `deepseek/deepseek-flash`，`null` = 无路由。 */
  route?: RouteOption;
}

/** 装配结果。 */
export interface Assembled {
  host: FakeHost;
  service: AutoApproveService;
  /** 缺省或自定义的假 LLM（`withLlm: false` 时未挂进服务表，但仍可检查 `.calls`）。 */
  llm: FakeLlm;
  /** 假 `cPath`（`withCPath: false` 时未挂进服务表，`.calls` 应为空）。 */
  cPath: FakeCPath;
  /** 假 `cMemory`（`withMemory: false` 时未挂进服务表，`.writes` 应为空）。 */
  cMemory: FakeCMemory;
  /** 假 `cCommand`（原始对象：`specs` / `registerOptions` / `disposed`）。 */
  commands: FakeCCommand;
  panel: Panel;
  /** 假 `tools/pre-execute` 的 next 被调次数（判断是否提前终结）。 */
  toolsNext: { calls: number };
  /** 会话审计根目录（`<root>/<sessionId>/auto-approve-audit.jsonl`）。 */
  root: string;
  /** 临时项目目录（会话 cwd；可放 `AGENTS.md`）。 */
  project: string;
  /** 假宿主里的 agent（带会话与 cwd）。 */
  agent: FakeAgent;
  /** 假会话对象（`readEvents()` / `events` / `requestHeader()`）。 */
  session: FakeSession;
  /** 走 `approval/request` waterfall（未命中落到模拟面板）。 */
  approval(req: ApprovalRequestLike): Promise<ApprovalOutcome>;
  /** 走 `tools/pre-execute` waterfall（未命中落到 `{kind:"allow"}`）。 */
  preExecute(exec: PreExecuteExecution): Promise<PreToolDecision>;
  /** 发一条 `session/event`，并把事件追加到会话的 `events` 数组（`readEvents()` 可见）。 */
  sessionEvent(session: unknown, event: unknown): void;
  /**
   * 在已注册命令树里按 `path` 找节点并调 `execute({ path, params, rawInput: "", attachments: [] })`。
   * `path` 可带或不带根命令名（如 `["off"]` / `["autoapprove", "off"]`）；找不到抛错。
   */
  invokeCommand(
    path: readonly string[],
    params?: Record<string, string | number | boolean>,
  ): Promise<CommandResultLike>;
  /** 卸载 `apply` 注册的监听器并调用命令 disposer（幂等）。 */
  dispose(): void;
}

/** 取 `route` 选项归一后的请求头形状；`null` / 非法 → `undefined`。 */
function headerOfRoute(
  value: RouteValue,
): { config?: { provider?: string; model?: string } } | undefined {
  if (value === null || value === undefined) return undefined;
  const record = value as Record<string, unknown>;
  if (record["config"] !== undefined) {
    const config = record["config"];
    if (config === null || typeof config !== "object") return undefined;
    return { config: config as { provider?: string; model?: string } };
  }
  const provider = record["provider"];
  const model = record["model"];
  if (typeof provider !== "string" || typeof model !== "string") {
    return undefined;
  }
  return { config: { provider, model } };
}

/** 造假会话：`readEvents()` 实时读 `session.events`，`requestHeader()` 按 `route` 返回。 */
function createFakeSession(
  id: string,
  cwd: string,
  route: RouteOption | undefined,
): FakeSession {
  const routeOption = route === undefined ? DEFAULT_ROUTE : route;
  const session: FakeSession = {
    id,
    header: { cwd },
    events: [],
    async readEvents(): Promise<readonly SessionEvent[]> {
      return Array.isArray(session.events) ? [...session.events] : [];
    },
    requestHeader() {
      const raw =
        typeof routeOption === "function" ? routeOption() : routeOption;
      return headerOfRoute(raw);
    },
  };
  return session;
}

/** 追加会话事件（`session.events` 存在时；不抛错）。 */
function appendSessionEvent(target: unknown, event: unknown): void {
  if (target === null || typeof target !== "object") return;
  const events = (target as { events?: unknown }).events;
  if (Array.isArray(events)) events.push(event);
}

/** 在命令树里按 `path` 找节点并直调 `execute`（`path` 不含根名传给 `execute`）。 */
async function invokeCommandOf(
  commands: FakeCCommand,
  path: readonly string[],
  params: Record<string, string | number | boolean>,
): Promise<CommandResultLike> {
  const rootSpec = commands.specs[0];
  if (rootSpec === undefined) throw new Error("没有已注册的命令");
  let segments = [...path];
  if (segments[0] === rootSpec.name) segments = segments.slice(1);
  let node: CommandSpecLike = rootSpec;
  for (const segment of segments) {
    const next = (node.subcommands ?? []).find(
      (child) => child.name === segment,
    );
    if (next === undefined) {
      throw new Error(`找不到命令: ${[rootSpec.name, ...segments].join(" ")}`);
    }
    node = next;
  }
  const execute = node.execute;
  if (execute === undefined) {
    throw new Error(
      `命令没有 execute: ${[rootSpec.name, ...segments].join(" ")}`,
    );
  }
  const result: unknown = await execute({
    path: segments,
    params,
    rawInput: "",
    attachments: [],
  });
  if (result === undefined || result === null) {
    throw new Error(
      `命令没有返回回执: ${[rootSpec.name, ...segments].join(" ")}`,
    );
  }
  return result as CommandResultLike;
}

/** 装配本包 `apply` 与宿主接线。 */
export function assemble(options: AssembleOptions = {}): Assembled {
  const root = tempDir();
  const project = tempDir();
  const session = createFakeSession("s1", project, options.route);
  const agent: FakeAgent = { id: "agent-1", session };
  const cPath = createFakeCPath(
    root,
    options.cPathFail === true ? { fail: true } : {},
  );
  const cMemory = createFakeCMemory();
  const commands = createFakeCCommand();
  const llm =
    options.llm ??
    createFakeLlm(reviewChunks(options.llmText ?? DEFAULT_LLM_TEXT));
  const panel: Panel = { calls: 0, behavior: "reject" };
  const toolsNext = { calls: 0 };

  // 先建会话 / 代理，再并入服务表：withAgents / withSessions 在 host 创建前即可引用它们
  const base: Record<string, unknown> = {};
  if (options.withCPath !== false) base["cPath"] = cPath;
  if (options.withMemory !== false) base["cMemory"] = cMemory;
  if (options.withCommands !== false) base["cCommand"] = commands;
  if (options.withLlm !== false) base["llm"] = llm;
  if (options.withAgents === true) base["agents"] = { list: () => [agent] };
  if (options.withSessions === true) {
    base["sessions"] = {
      get: (id: string) => (id === session.id ? session : undefined),
    };
  }
  const services: Record<string, unknown> = {
    ...base,
    ...(options.services ?? {}),
  };
  const host = createFakeHost(services);
  const dispose = apply(host, options.config);
  const provided = host.provided.get("autoApprove");
  if (provided === undefined) {
    throw new Error("apply 没有提供 autoApprove 服务");
  }
  const service = provided as AutoApproveService;

  // 面板注册在插件之后：注册顺序即宿主装载顺序（本插件先裁，未命中调 next 到面板）
  host.on("approval/request", (async () => {
    panel.calls += 1;
    if (panel.behavior === "throw") throw new Error("下一位应答者不可用");
    return "rejected";
  }) as never);

  return {
    host,
    service,
    llm,
    cPath,
    cMemory,
    commands,
    panel,
    toolsNext,
    root,
    project,
    agent,
    session,
    approval(req) {
      return host.waterfall(
        "approval/request",
        req,
        () => "unavailable",
      ) as Promise<ApprovalOutcome>;
    },
    preExecute(exec) {
      return host.waterfall("tools/pre-execute", exec, () => {
        toolsNext.calls += 1;
        return { kind: "allow" };
      }) as Promise<PreToolDecision>;
    },
    sessionEvent(target, event) {
      appendSessionEvent(target, event);
      host.emit("session/event", target, event);
    },
    invokeCommand(path, params = {}) {
      return invokeCommandOf(commands, path, params);
    },
    dispose,
  };
}

/** 一次审批请求（缺省 bash + 假 agent）。 */
export function approvalRequest(
  assembled: Assembled,
  overrides: Partial<ApprovalRequestLike> = {},
): ApprovalRequestLike {
  return {
    toolName: "bash",
    callId: "c1",
    agent: assembled.agent,
    ...overrides,
  };
}

/** 一次工具执行（`tools/pre-execute` 的载荷；缺省 bash + 假 agent）。 */
export function preExecuteExecution(
  assembled: Assembled,
  overrides: Partial<PreExecuteExecution> = {},
): PreExecuteExecution {
  return {
    name: "bash",
    arguments: '{"command":"ls"}',
    callId: "c1",
    agent: assembled.agent,
    ...overrides,
  };
}

/** 会话对象（返回装配器的会话对象，便于 `sessionEvent` / `events` 断言）。 */
export function sessionOf(assembled: Assembled): FakeSession {
  return assembled.session;
}

/** `session/event`：观测到一次请求头（提供 LLM 审查的模型路由）。 */
export function requestHeaderEvent(
  provider: string,
  model: string,
): SessionEvent {
  return {
    type: "request/header",
    data: { header: { config: { provider, model } } },
  };
}

/** `session/event`：观测到一次工具调用（补齐审批请求拿不到的参数）。 */
export function toolCallEvent(
  callId: string,
  name: string,
  args: string | Record<string, unknown>,
): SessionEvent {
  return {
    type: "tool/call",
    data: { callId, name, arguments: args },
  };
}

/** 宿主形状的人工消息事件（`historyFromEvents` 只收 `role: "user"` + `source.kind: "user" | "goal"`）。 */
export function userMessageEvent(
  text: string,
  source: { kind: string } | string = { kind: "user" },
): SessionEvent {
  return {
    type: "user/message",
    data: {
      role: "user",
      source: typeof source === "string" ? { kind: source } : source,
      content: [{ type: "text", text }],
    },
  };
}

/** 宿主形状的 assistant 消息事件（不进审查历史，用于验证过滤）。 */
export function assistantMessageEvent(text: string): SessionEvent {
  return {
    type: "assistant/message",
    data: {
      role: "assistant",
      message: { content: [{ type: "text", text }] },
    },
  };
}

/** 等两拍，让项目那份审计行（异步 fire-and-forget）落地。 */
export async function flushAudit(): Promise<void> {
  await flush();
  await flush();
}

/** 命令名（供断言引用，避免测试里写死字符串）。 */
export { COMMAND_NAME };
