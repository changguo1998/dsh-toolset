/**
 * c-flow 五个 slash 命令: `flow rollback <nodeId>` / `switch <mode>` / `task` / `goal` / `loop`。
 *
 * 职责: 声明五个命令（`ParamSpec` 的 `flag: true` 提供 `--json`）, 回执取 `{ kind, text }` 两字段 ——
 *   缺省文本是缩进树加状态行, `--json` 时把同一份结构化数据 `JSON.stringify` 后放进 `text`;
 *   错误回执取 `{ kind: "error", text }`。
 * 边界: 数据全部取服务面 `status` 与回滚动作, 不做循环开关（`goal` / `loop` 只读）; 会话 id 取
 *   「最近一次认到的会话」, 取不到回明确错误而不静默取默认树（PLAN 第 5 节第 8 条）。
 * 口径: `c-flow/PLAN.md` 第 1.3 节与第 7.12 节; 命令树见 `IMPLEMENTATION.md` 5.0.3 第 5 至 8 条。
 */

import { asDisposer } from "./ctx.ts";
import type { Warn } from "./log.ts";
import type {
  FlowLoopState,
  FlowNode,
  FlowNodeStatus,
  FlowStatus,
} from "./types.ts";
import { activeTreeOf, currentTaskOf, findNode, preorder } from "./tree.ts";

/** 回滚命令的顶层名。 */
export const FLOW_COMMAND = "flow";
/** 切换流程命令名。 */
export const SWITCH_COMMAND = "switch";
/** 任务树命令名。 */
export const TASK_COMMAND = "task";
/** 目标视图命令名。 */
export const GOAL_COMMAND = "goal";
/** 循环视图命令名。 */
export const LOOP_COMMAND = "loop";

/** 五个命令名（清单与用例核对用）。 */
export const FLOW_COMMAND_NAMES: readonly string[] = Object.freeze([
  FLOW_COMMAND,
  SWITCH_COMMAND,
  TASK_COMMAND,
  GOAL_COMMAND,
  LOOP_COMMAND,
]);

/**
 * 回滚命令的位置参数名。
 *
 * 取 `node-id` 而非 `nodeId`: `c-command` 的 `ParamSpec.name` 须匹配 `^[a-z][a-z0-9-]*$`,
 * 驼峰名会在注册期被拒（PLAN 第 8 节偏差记录）。
 */
export const ROLLBACK_PARAM = "node-id";

/** `flow set` 的子命令名与两个位置参数名（沿用 `node-id` 的命名口径）。 */
export const SET_SUBCOMMAND = "set";
export const SET_PARAM_NODE = "node-id";
export const SET_PARAM_STATE = "state";

/** `flow set` 接受的状态取值（与 `FlowNodeStatus` 一致）。 */
export const SET_STATES: readonly FlowNodeStatus[] = Object.freeze([
  "pending",
  "done",
  "failed",
  "blocked",
]);

/** 把字符串归一成节点状态；不在取值内回 `undefined`（调用方报错）。 */
export function toNodeStatus(value: unknown): FlowNodeStatus | undefined {
  if (typeof value !== "string") return undefined;
  return SET_STATES.find((state) => state === value);
}

/** 命令回执（与宿主命令回执同形）。 */
export type FlowCommandResult =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 归约后的具名参数。 */
export type CommandParams = Readonly<Record<string, string | number | boolean>>;

/** 命令执行入参（`c-command` 的 `RouteInput` 投影）。 */
export interface CommandInput {
  /** 命中的子命令路径。 */
  readonly path: readonly string[];
  /** 归约后的具名参数。 */
  readonly params: CommandParams;
  /** 目标会话 id（c-command 透传；没有时退回「最近一次认到的会话」）。 */
  readonly sessionId?: string | undefined;
}

/** 命令声明里本包用到的字段（与 `c-command` 的 `CommandSpec` 兼容的自持类型）。 */
export interface FlowCommandSpec {
  /** 命令名。 */
  readonly name: string;
  /** 说明。 */
  readonly description: string;
  /** 参数表。 */
  readonly params?: readonly {
    readonly name: string;
    readonly type: "string" | "number" | "boolean";
    readonly required?: boolean;
    readonly hint?: string;
    readonly flag?: boolean;
  }[];
  /** 子命令树。 */
  readonly subcommands?: readonly FlowCommandSpec[];
  /** 执行回调。 */
  readonly execute?: (
    input: CommandInput,
  ) => FlowCommandResult | Promise<FlowCommandResult>;
}

/** `cCommand` 的结构面（只取 `register`; 与 `CCommand` 结构兼容）。 */
export interface CommandFace {
  /** 登记一条命令声明。 */
  register(
    spec: FlowCommandSpec,
    options?: { readonly ctx?: unknown },
  ): unknown;
}

/** 五个命令背后的服务动作（由入口装配实现, 便于用例替换）。 */
export interface FlowCommandApi {
  /** 最近一次认到的会话 id（工具调用或回合末记下）。 */
  currentSessionId(): string | undefined;
  /** 读任务树与推进状态。 */
  status(sessionId: string): Promise<FlowStatus>;
  /** 回滚到指定节点。 */
  rollback(nodeId: string, sessionId: string): Promise<FlowStatus>;
  /**
   * 人工把某个节点置为指定状态（用户 2026-12-14 裁定）。
   *
   * 允许越过自动判据（有未完成子节点也能置 `done`）; `unfinishedChildren` 供回执注明。
   */
  setNodeStatus(
    nodeId: string,
    status: FlowNodeStatus,
    sessionId: string,
  ): Promise<{
    readonly status: FlowStatus;
    readonly unfinishedChildren: number;
  }>;
  /** 记「下次分解的缺省模式」。 */
  switchMode(
    mode: string,
    sessionId: string,
  ): Promise<{ readonly mode: string }>;
  /** 已登记模式名（`switch` 校验用）。 */
  modeNames(): readonly string[];
}

/** `--json` 参数声明（每个命令都带）。 */
const JSON_PARAM = {
  name: "json",
  type: "boolean",
  flag: true,
  hint: "输出 JSON 文本",
} as const;

/**
 * 缺省回滚目标: 先序遍历里当前节点的上一个节点。
 *
 * 当前节点 = 树现算的当前任务（后序第一个未完成叶子, 与推进同口径）; 它已经是先序首节点
 * （通常是 `root`）时没有可回退目标, 回明确错误而不是退成自己。
 */
async function previousNodeId(
  api: FlowCommandApi,
  sessionId: string,
): Promise<string> {
  const status = await api.status(sessionId);
  const active = activeTreeOf(status);
  const noTree = new TypeError(
    "flow rollback: 当前会话没有任务树，无法回退到上一个节点",
  );
  if (active === undefined) throw noTree;
  const rootId = active.rootId;
  const nodes = active.nodes;
  const order = preorder(nodes, rootId);
  // 基准节点: 有当前任务就用它; 整树已完成（没有当前任务）时用先序末节点,
  // 这样「回退一格」在完成态也成立（退到倒数第二个节点）
  const current = currentTaskOf(nodes, rootId);
  const base =
    current === undefined ? order.at(-1) : findNode(nodes, current.id);
  if (base === undefined) throw noTree;
  const index = order.findIndex((node) => node.id === base.id);
  const target = index > 0 ? order[index - 1] : undefined;
  if (target === undefined || findNode(nodes, target.id) === undefined) {
    throw new TypeError(
      "flow rollback: 当前节点已是先序首节点（root），没有可回退的上一个节点（需要退回时请显式给目标节点 id）",
    );
  }
  return target.id;
}

/** 会话区失败文案。 */
const NO_SESSION_TEXT =
  "c-flow: 未定位到会话 id（先调用 c_flow_status 或等一次回合结束后再试）";

/** 节点状态记号（与任务清单同一套）。 */
function statusMark(node: FlowNode): string {
  if (node.status === "done") return "✓";
  if (node.status === "failed") return "✗";
  if (node.status === "blocked") return "□";
  return node.retries > 0 ? "△" : "○";
}

/** 缩进树（活跃树先序; 缩进按层级两格一档, 当前节点标 `▶`）。 */
function renderTree(
  status: FlowStatus,
  nodes: readonly FlowNode[],
): readonly string[] {
  const depthOf = (node: FlowNode): number => {
    let depth = 0;
    let cursor = node;
    let guard = 0;
    while (cursor.parentId !== null && guard < nodes.length) {
      const parent = nodes.find((item) => item.id === cursor.parentId);
      if (parent === undefined) break;
      depth += 1;
      cursor = parent;
      guard += 1;
    }
    return depth;
  };
  return nodes.map((node) => {
    const indent = "  ".repeat(depthOf(node));
    const marker = node.id === status.currentNodeId ? "▶" : " ";
    return `${indent}${marker} ${statusMark(node)} ${node.id} ${node.goal}`;
  });
}

/** 已完成树的摘要行（根 id、目标、完成数与总节点数）。 */
function renderTreeHeads(status: FlowStatus): readonly string[] {
  const others = status.trees.filter((tree) => !tree.active);
  if (others.length === 0) return [];
  return [
    `已完成的树 ${others.length} 棵：`,
    ...others.map(
      (tree) =>
        `  ${tree.rootId}  ${tree.goal}（${tree.status}，完成 ${tree.doneCount}/${tree.nodeCount}）`,
    ),
  ];
}

/** 循环状态行（`loop` 命令与状态行共用同一份字段）。 */
export function loopText(loop: FlowLoopState): string {
  return `循环：${loop.state}，重试 ${loop.retries}，暂停 ${loop.paused ? "是" : "否"}`;
}

/** 状态行（循环、进度、未完成任务与会话定位）。 */
function renderStatusLine(status: FlowStatus): string {
  const active = activeTreeOf(status);
  const total = active?.nodeCount ?? 0;
  const done = active?.doneCount ?? 0;
  const pendingIds = status.pending.map((node) => node.id).join(", ");
  return [
    loopText(status.loop),
    `进度：完成 ${done}/${total}，阶段记录 ${status.stages.length} 条，变更日志 ${status.logs.length} 条`,
    status.pending.length === 0
      ? "未完成：无（全部完成）"
      : `未完成 ${status.pending.length} 个：${pendingIds}`,
    `会话：${status.sessionId ?? "未定位"}`,
  ].join("；");
}

/** `task` 的文本视图（活跃树缩进树、已完成树摘要与状态行）。 */
export function taskText(status: FlowStatus): string {
  const active = activeTreeOf(status);
  return [
    `任务树（根 ${active?.rootId ?? "无"}，模式 ${status.mode ?? "free"}，当前节点 ${status.currentNodeId}）`,
    ...renderTree(status, active?.nodes ?? []),
    ...renderTreeHeads(status),
    renderStatusLine(status),
  ].join("\n");
}

/** `goal` 的文本视图（当前节点目标, 与 `status.currentGoal` 逐字一致）。 */
export function goalText(status: FlowStatus): string {
  return status.currentGoal;
}

/** `loop` 的文本视图（循环状态、重试计数与暂停状态）。 */
export function loopViewText(status: FlowStatus): string {
  return `${loopText(status.loop)}；状态行：${status.loop.message}`;
}

/** 是不是要 JSON 文本。 */
function wantsJson(params: CommandParams): boolean {
  return params["json"] === true;
}

/** 统一收口: 取会话、跑动作、按 `--json` 决定回执文本; 异常转错误回执。 */
async function runWithSession(
  api: FlowCommandApi,
  input: CommandInput,
  action: (sessionId: string) => Promise<{
    readonly text: string;
    readonly json: unknown;
  }>,
): Promise<FlowCommandResult> {
  const sessionId = input.sessionId ?? api.currentSessionId();
  if (sessionId === undefined) return { kind: "error", text: NO_SESSION_TEXT };
  try {
    const outcome = await action(sessionId);
    return {
      kind: "success",
      text: wantsJson(input.params)
        ? JSON.stringify(outcome.json)
        : outcome.text,
    };
  } catch (error) {
    return { kind: "error", text: `c-flow: ${String(error)}` };
  }
}

/** 五个命令的声明（供登记与用例核对）。 */
export function buildCommandSpecs(
  api: FlowCommandApi,
): readonly FlowCommandSpec[] {
  return [
    {
      name: FLOW_COMMAND,
      description: "流程回滚（须由用户下指令触发, 不可逆）",
      subcommands: [
        {
          name: "rollback",
          description:
            "回滚到指定节点（缺省退到先序上一个节点）: 删其后节点、置回未验收、追加 rollback 日志",
          params: [
            {
              name: ROLLBACK_PARAM,
              type: "string",
              hint: "目标节点 id（可省: 缺省退到先序上一个节点）",
            },
            JSON_PARAM,
          ],
          execute: (input) =>
            runWithSession(api, input, async (sessionId) => {
              const explicit = input.params[ROLLBACK_PARAM];
              const nodeId =
                typeof explicit === "string" && explicit.length > 0
                  ? explicit
                  : await previousNodeId(api, sessionId);
              const status = await api.rollback(nodeId, sessionId);
              return {
                text: `已回滚到节点 ${nodeId}\n${taskText(status)}`,
                json: status,
              };
            }),
        },
        {
          name: SET_SUBCOMMAND,
          description:
            "人工把某个节点置为指定状态（越过自动判据; 追加一条 source=manual 的 advance 日志）",
          params: [
            {
              name: SET_PARAM_NODE,
              type: "string",
              required: true,
              hint: "目标节点 id",
            },
            {
              name: SET_PARAM_STATE,
              type: "string",
              required: true,
              hint: `目标状态（${SET_STATES.join(" / ")}）`,
            },
            JSON_PARAM,
          ],
          execute: (input) =>
            runWithSession(api, input, async (sessionId) => {
              const rawNode = input.params[SET_PARAM_NODE];
              const nodeId = typeof rawNode === "string" ? rawNode.trim() : "";
              if (nodeId.length === 0) {
                throw new TypeError(`${SET_SUBCOMMAND} 需要节点 id`);
              }
              const rawState = input.params[SET_PARAM_STATE];
              const state = toNodeStatus(rawState);
              if (state === undefined) {
                throw new TypeError(
                  `${SET_SUBCOMMAND} 的状态须是 ${SET_STATES.join(" / ")}（收到 ${String(rawState)}）`,
                );
              }
              const outcome = await api.setNodeStatus(nodeId, state, sessionId);
              const forced =
                state === "done" && outcome.unfinishedChildren > 0
                  ? `\n注意: 该节点还有 ${outcome.unfinishedChildren} 个未完成子节点, 已按人工指令强制置 done（未核验子节点）`
                  : "";
              return {
                text: `已把节点 ${nodeId} 人工置为 ${state}${forced}\n${taskText(outcome.status)}`,
                json: { nodeId, state, ...outcome },
              };
            }),
        },
      ],
    },
    {
      name: SWITCH_COMMAND,
      description: "切换流程（只记下次分解的缺省模式, 不动当前树）",
      params: [
        {
          name: "mode",
          type: "string",
          required: true,
          hint: "已登记的模式名",
        },
        JSON_PARAM,
      ],
      execute: (input) =>
        runWithSession(api, input, async (sessionId) => {
          const mode = input.params["mode"];
          if (typeof mode !== "string" || mode.length === 0) {
            throw new TypeError(`switch 需要模式名`);
          }
          const outcome = await api.switchMode(mode, sessionId);
          return {
            text: `下次分解使用模式 ${outcome.mode}（当前树不变）`,
            json: { mode: outcome.mode, applied: "next-decompose" },
          };
        }),
    },
    {
      name: TASK_COMMAND,
      description: "只读任务树与推进状态",
      params: [JSON_PARAM],
      execute: (input) =>
        runWithSession(api, input, async (sessionId) => {
          const status = await api.status(sessionId);
          return { text: taskText(status), json: status };
        }),
    },
    {
      name: GOAL_COMMAND,
      description: "只读当前节点目标",
      params: [JSON_PARAM],
      execute: (input) =>
        runWithSession(api, input, async (sessionId) => {
          const status = await api.status(sessionId);
          return {
            text: goalText(status),
            json: {
              rootId: activeTreeOf(status)?.rootId ?? null,
              currentNodeId: status.currentNodeId,
              goal: status.currentGoal,
            },
          };
        }),
    },
    {
      name: LOOP_COMMAND,
      description: "只读当前节点循环状态（推进是否在跑、重试计数、暂停状态）",
      params: [JSON_PARAM],
      execute: (input) =>
        runWithSession(api, input, async (sessionId) => {
          const status = await api.status(sessionId);
          return { text: loopViewText(status), json: status.loop };
        }),
    },
  ];
}

/** 登记结果: 拿到注销句柄或未登记原因。 */
export type CommandRegisterOutcome =
  | { readonly registered: true; readonly dispose: () => void }
  | { readonly registered: false; readonly reason: "missing" | "failed" };

/** 从 ctx 读 `cCommand` 面。 */
function readCommandFace(ctx: unknown): CommandFace | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const get = (ctx as Record<string, unknown>)["get"];
  if (typeof get !== "function") return undefined;
  try {
    const value = (get as (key: string) => unknown).call(ctx, "cCommand");
    if (value === null || value === undefined) return undefined;
    const face = value as Record<string, unknown>;
    return typeof face["register"] === "function"
      ? (value as unknown as CommandFace)
      : undefined;
  } catch {
    return undefined;
  }
}

/** 读 `cCommand` 面并登记五个命令（缺面回 `missing`, 由调用方在 `ready` 后重试一次）。 */
export function registerFlowCommands(
  ctx: unknown,
  api: FlowCommandApi,
  warn: Warn,
): CommandRegisterOutcome {
  const registrar = readCommandFace(ctx);
  if (registrar === undefined) {
    warn("cCommand 未就绪，五个 flow 命令暂未登记（等命令面就绪后重试一次）");
    return { registered: false, reason: "missing" };
  }
  const disposers: Array<() => void> = [];
  try {
    for (const spec of buildCommandSpecs(api)) {
      disposers.push(asDisposer(registrar.register(spec, { ctx })));
    }
  } catch (error) {
    for (const dispose of disposers.splice(0)) dispose();
    warn(`flow 命令登记失败: ${String(error)}`);
    return { registered: false, reason: "failed" };
  }
  let disposed = false;
  return {
    registered: true,
    dispose: (): void => {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.splice(0).reverse()) dispose();
    },
  };
}
