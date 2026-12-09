// TUI/src/app/runtime/status-column.ts — 状态列九块的数据保鲜（随状态行 1 秒节拍）
//
// 三处数据面各读一次快照，**值变化才落状态**（落状态即重绘）：
//   - Task / Flow：本仓 `cFlow.status({ sessionId })`（同一份任务树，两块各取一面）；
//   - Jobs：宿主 `jobs.list(caller)`（`adapter/host-jobs.ts`）；
//   - Agents：宿主 `subagents.listDescendants(sessionId)` + `cSync.aliasList()`
//     （`adapter/host-subagents.ts`）。
// Pin / Daemon / Group 三块在新代没有服务面（`c-group` 只有模型工具、无 `pinNotes` /
// `background-daemon` 面），**整块省略**，见回执边界。
//
// 节拍口径与 `probes.ts` 的 plan 段位一致：单飞（上一次未回不叠加）、异步回执到达才落状态、
// 服务缺失 / 形状不符 / 抛错一律不动状态（不误清空既有快照）、不阻塞出帧。
//
// 不 import 宿主包与 `@dsh-toolset/*`：服务面用本地结构类型描述（写法同 `probes.ts`）。

import type { AgentRowInfo, JobInfo } from "../adapter/types.ts";
import { asCFlow } from "../adapter/host-lists.ts";
import { asJobsFace, readJobs } from "../adapter/host-jobs.ts";
import {
  agentRowsOf,
  aliasMapOf,
  asAliasFace,
  asSubagentsFace,
} from "../adapter/host-subagents.ts";
import type { StatusExtras } from "../state.ts";

/** `cFlow.status()` 回执的结构面（只读状态列用到的字段）。 */
interface FlowStatusLike {
  rootId?: unknown;
  mode?: unknown;
  currentNodeId?: unknown;
  currentNode?: unknown;
  loop?: { state?: unknown } | null | undefined;
  tree?: unknown;
}

/**
 * 八段固定模式的模式名（`c-flow-pipeline8` 的 `MODE_NAME`）：标题栏 flow-track 符号据此判定
 * 「当前会话是否在 pipeline8 流程中」。模式名由 c-flow 的 `status.mode` 回执带出。
 */
const PIPELINE8_MODE = "pipeline8";

/** `cFlow` 节点结构面（`c-flow/src/types.ts` 的 FlowNode 子集）。 */
interface FlowNodeLike {
  id?: unknown;
  parentId?: unknown;
  goal?: unknown;
  status?: unknown;
  stage?: { name?: unknown } | null | undefined;
}

/** 首行（状态列条目只放首行，多行目标不撑高块）。 */
function firstLine(text: string): string {
  const line = text.split("\n").find((part) => part.trim() !== "");
  return (line ?? "").trim();
}

/** 回执里的节点列表（先序；缺 `id` 的节点跳过）。 */
function nodesOf(raw: unknown): FlowNodeLike[] {
  const tree = (raw as FlowStatusLike | null | undefined)?.tree;
  if (!Array.isArray(tree)) return [];
  const nodes: FlowNodeLike[] = [];
  for (const item of tree) {
    if (item === null || typeof item !== "object") continue;
    const node = item as FlowNodeLike;
    if (typeof node.id !== "string" || node.id === "") continue;
    nodes.push(node);
  }
  return nodes;
}

/** 当前节点 id（回执给的 id 必须能在树里找到，否则视为「指不出当前帧」）。 */
function currentIdOf(
  raw: unknown,
  nodes: readonly FlowNodeLike[],
): string | undefined {
  const id = (raw as FlowStatusLike | null | undefined)?.currentNodeId;
  if (typeof id !== "string" || id === "") return undefined;
  return nodes.some((node) => node.id === id) ? id : undefined;
}

/** 循环状态（idle / running / paused）；缺省 undefined。 */
function loopStateOf(raw: unknown): string | undefined {
  const state = (raw as FlowStatusLike | null | undefined)?.loop?.state;
  return typeof state === "string" && state !== "" ? state : undefined;
}

/** 模式名（plan / pipeline8 / free；自由分解的树可能没有）。 */
function modeOf(raw: unknown): string | undefined {
  const mode = (raw as FlowStatusLike | null | undefined)?.mode;
  return typeof mode === "string" && mode !== "" ? mode : undefined;
}

/** 节点阶段名（模式声明的阶段表；自由分解的节点没有）。 */
function stageNameOf(node: FlowNodeLike): string | undefined {
  const name = node.stage?.name;
  return typeof name === "string" && name !== "" ? name : undefined;
}

/** 沿 `parentId` 上溯得到「根 → 当前节点」的链（父链断开即停，成环靠 seen 截断）。 */
function pathToRoot(
  current: string,
  byId: ReadonlyMap<string, FlowNodeLike>,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined = current;
  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor);
    chain.push(cursor);
    const parentId: unknown = byId.get(cursor)?.parentId;
    cursor =
      typeof parentId === "string" && byId.has(parentId) ? parentId : undefined;
  }
  return chain.reverse();
}

/**
 * Task 块快照（纯函数）：任务栈 = 「根 → 当前节点」的链路（末位 = 当前帧），
 * `active` = 未完成节点数、`total` = 树内节点总数。
 * `undefined` = 不建块（没有任务树 / 当前节点指不出）。
 */
export function taskExtrasOf(raw: unknown): StatusExtras["task"] | undefined {
  const nodes = nodesOf(raw);
  if (nodes.length === 0) return undefined;
  const currentId = currentIdOf(raw, nodes);
  if (currentId === undefined) return undefined;
  const byId = new Map<string, FlowNodeLike>();
  for (const node of nodes) byId.set(node.id as string, node);
  const titleOf = (id: string): string => {
    const goal = byId.get(id)?.goal;
    const text = typeof goal === "string" ? firstLine(goal) : "";
    return text === "" ? id : text;
  };
  return {
    active: nodes.filter((node) => node.status !== "done").length,
    total: nodes.length,
    stack: pathToRoot(currentId, byId).map(titleOf),
  };
}

/**
 * Flow 块快照（纯函数）：标题 = `当前节点@阶段`（阶段名缺省时退模式名、循环状态），
 * 明细每节点一行（`slug@阶段 状态`，当前节点为 active、已完成为 done）。
 * `undefined` = 不建块（没有任务树）。
 */
export function flowExtrasOf(raw: unknown): StatusExtras["flow"] | undefined {
  const nodes = nodesOf(raw);
  if (nodes.length === 0) return undefined;
  const currentId = currentIdOf(raw, nodes);
  const loop = loopStateOf(raw);
  const mode = modeOf(raw);
  // 自由分解的节点没有阶段名：退模式名（plan / pipeline8 / free），再退循环状态
  const fallback = mode ?? loop;
  const stageOf = (node: FlowNodeLike): string =>
    stageNameOf(node) ??
    fallback ??
    (typeof node.status === "string" ? node.status : "");
  const current = nodes.find((node) => node.id === currentId);
  const head =
    current === undefined
      ? (fallback ?? "idle")
      : `${current.id as string}@${stageOf(current)}`;
  return {
    stage: head,
    items: nodes.map((node) => {
      const status = typeof node.status === "string" ? node.status : "pending";
      return {
        slug: node.id as string,
        stage: stageOf(node),
        status,
        active: node.id === currentId,
      };
    }),
  };
}

/** 状态列数据保鲜依赖。 */
export interface StatusColumnProbeOptions {
  /** `cFlow` 服务惰读（Task / Flow 两块） */
  readCFlow?: (() => unknown) | undefined;
  /** 宿主 `jobs` 服务惰读（Jobs 块） */
  readJobs?: (() => unknown) | undefined;
  /** 宿主 `subagents` 服务惰读（Agents 块） */
  readSubagents?: (() => unknown) | undefined;
  /** 本仓 `cSync` 惰读（Agents 块的会话别名；缺失只是没有别名） */
  readAliases?: (() => unknown) | undefined;
  /** 当前活跃会话 id（空 = 还没会话，不读） */
  sessionId: () => string | null;
  /** 当前状态里的快照（判等用，避免无变化重绘） */
  currentExtras: () => StatusExtras | undefined;
  currentJobs: () => readonly JobInfo[];
  currentAgents: (sessionId: string) => readonly AgentRowInfo[];
  /** 快照变化时落状态（App 侧走 dispatch） */
  applyExtras: (extras: StatusExtras | undefined) => void;
  applyJobs: (jobs: JobInfo[]) => void;
  applyAgents: (sessionId: string, agents: AgentRowInfo[]) => void;
  /** 标题栏 flow-track 符号：同一份 `cFlow.status` 快照里的模式名 → 是否在 pipeline8 流程中 */
  applyFlowTrack?: ((enabled: boolean) => void) | undefined;
}

/** 状态列数据保鲜句柄。 */
export interface StatusColumnProbe {
  /** 节拍入口（同步返回；回执到达后异步落状态） */
  tick(): void;
  dispose(): void;
}

export function createStatusColumnProbe(
  options: StatusColumnProbeOptions,
): StatusColumnProbe {
  let inFlight = false;
  let disposed = false;

  /** 快照判等：JSON 形态一致即视为没变（字段少、稳定序列化）。 */
  const same = (left: unknown, right: unknown): boolean =>
    JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

  /** Jobs 块（同步面，不占单飞名额）。 */
  const readJobsOnce = (sessionId: string): void => {
    const jobs = readJobs(asJobsFace(options.readJobs?.()), sessionId);
    if (jobs === undefined || same(jobs, options.currentJobs())) return;
    options.applyJobs(jobs);
  };

  /** Task / Flow 两块（同一份 `cFlow.status` 快照）。 */
  const readExtrasOnce = async (sessionId: string): Promise<void> => {
    const face = asCFlow(options.readCFlow?.());
    if (face?.status === undefined) return;
    let raw: unknown;
    try {
      raw = await Promise.resolve(face.status({ sessionId }));
    } catch {
      return; // 读失败：保持既有快照，下个节拍再试
    }
    if (disposed) return;
    // 标题栏 flow-track 符号：模式名命中 `pipeline8`（c-flow-pipeline8 注册的八段固定模式）→ 绿
    if (options.applyFlowTrack !== undefined) {
      const mode =
        raw !== null && typeof raw === "object"
          ? (raw as FlowStatusLike).mode
          : undefined;
      options.applyFlowTrack(mode === PIPELINE8_MODE);
    }
    const extras: StatusExtras = {};
    const task = taskExtrasOf(raw);
    if (task !== undefined) extras.task = task;
    const flow = flowExtrasOf(raw);
    if (flow !== undefined) extras.flow = flow;
    const next = Object.keys(extras).length === 0 ? undefined : extras;
    if (same(next, options.currentExtras())) return;
    options.applyExtras(next);
  };

  /** Agents 块（宿主目录 + 别名；别名读取失败只是没有别名）。 */
  const readAgentsOnce = async (sessionId: string): Promise<void> => {
    const face = asSubagentsFace(options.readSubagents?.());
    if (face?.listDescendants === undefined) return;
    let aliasById = new Map<string, string>();
    const aliases = asAliasFace(options.readAliases?.());
    if (aliases?.aliasList !== undefined) {
      try {
        aliasById = aliasMapOf(await Promise.resolve(aliases.aliasList()));
      } catch {
        // 别名是增强项，失败不阻塞目录刷新
      }
    }
    let entries: unknown;
    try {
      entries = await Promise.resolve(face.listDescendants(sessionId));
    } catch {
      return;
    }
    if (disposed) return;
    const rows = agentRowsOf(entries, aliasById);
    if (same(rows, options.currentAgents(sessionId))) return;
    options.applyAgents(sessionId, rows);
  };

  return {
    tick(): void {
      if (disposed || inFlight) return;
      const sessionId = options.sessionId();
      if (sessionId === null || sessionId === "") return;
      readJobsOnce(sessionId);
      inFlight = true;
      void (async (): Promise<void> => {
        try {
          await readExtrasOnce(sessionId);
          await readAgentsOnce(sessionId);
        } finally {
          inFlight = false;
        }
      })().catch(() => {
        // 兜底：任何未预期异常不外抛，下个节拍重试
      });
    },
    dispose(): void {
      disposed = true;
    },
  };
}
