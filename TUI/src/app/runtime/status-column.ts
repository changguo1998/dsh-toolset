// TUI/src/app/runtime/status-column.ts — 状态列九块的数据保鲜（随状态行 1 秒节拍）
//
// 三处数据面各读一次快照，**值变化才落状态**（落状态即重绘）：
//   - Task / Todo：本仓 `cFlow.status({ sessionId })`（同一份任务树：Task 取「根 → 当前」
//     路径, Todo 取「当前节点 + 同父兄弟」）；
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
  mode?: unknown;
  currentNodeId?: unknown;
  currentNode?: unknown;
  loop?: { state?: unknown } | null | undefined;
  trees?: unknown;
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

/** 活跃树的节点（多树回执: 取 `trees` 里 `active` 为真的那棵；旧回执退回 `tree`）。 */
function nodesOf(raw: unknown): FlowNodeLike[] {
  const data = raw as (FlowStatusLike & { tree?: unknown }) | null | undefined;
  const trees = data?.trees;
  let list: unknown;
  if (Array.isArray(trees)) {
    const active = trees.find(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        (item as { active?: unknown }).active === true,
    ) as { nodes?: unknown } | undefined;
    list = active?.nodes;
  }
  // 兼容旧形状（只有 `tree` 的回执）：TUI 先于 c-flow 升级时的中间态
  if (!Array.isArray(list)) list = data?.tree;
  if (!Array.isArray(list)) return [];
  const nodes: FlowNodeLike[] = [];
  for (const item of list) {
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
    // 每项带状态：渲染按各自状态取符号（当前节点不再特殊化，用户 2026-12-13 裁定）
    stack: pathToRoot(currentId, byId).map((id) => ({
      title: titleOf(id),
      status:
        typeof byId.get(id)?.status === "string"
          ? (byId.get(id)?.status as string)
          : "pending",
    })),
  };
}

/**
 * Todo 块快照（纯函数）：当前节点 + 同父兄弟（同一层并列, 不缩进）,
 * `done` / `total` 按这批兄弟算, `current` 标出当前节点。
 * `undefined` = 不建块（没有任务树 / 当前节点指不出）。
 */
export function siblingsExtrasOf(
  raw: unknown,
): StatusExtras["todo"] | undefined {
  const nodes = nodesOf(raw);
  if (nodes.length === 0) return undefined;
  const currentId = currentIdOf(raw, nodes);
  if (currentId === undefined) return undefined;
  const current = nodes.find((node) => node.id === currentId);
  if (current === undefined) return undefined;
  // 同父 = parentId 相同（根层节点 parentId 为 null）
  const parentId =
    typeof current.parentId === "string" ? current.parentId : null;
  const siblings = nodes.filter((node) =>
    typeof node.parentId === "string"
      ? node.parentId === parentId
      : parentId === null,
  );
  if (siblings.length === 0) return undefined;
  const titleOf = (node: FlowNodeLike): string => {
    const goal = node.goal;
    const text = typeof goal === "string" ? firstLine(goal) : "";
    return text === "" ? (node.id as string) : text;
  };
  return {
    done: siblings.filter((node) => node.status === "done").length,
    total: siblings.length,
    items: siblings.map((node) => ({
      title: titleOf(node),
      status: typeof node.status === "string" ? node.status : "pending",
      current: node.id === currentId,
    })),
  };
}

/** 状态列数据保鲜依赖。 */
export interface StatusColumnProbeOptions {
  /** `cFlow` 服务惰读（Task / Todo 两块） */
  readCFlow?: (() => unknown) | undefined;
  /** 宿主 `jobs` 服务惰读（Jobs 块） */
  readJobs?: (() => unknown) | undefined;
  /** 宿主 `subagents` 服务惰读（Agents 块） */
  readSubagents?: (() => unknown) | undefined;
  /** 本仓 `cSync` 惰读（Agents 块的会话别名；缺失只是没有别名） */
  readAliases?: (() => unknown) | undefined;
  /** 本仓 `cMemory` 惰读（Memory 块：`recall()` 的 C 级保持项） */
  readMemory?: (() => unknown) | undefined;
  /** 状态列是否可见（不可见时不探测：省掉每拍的服务读与重绘） */
  enabled?: (() => boolean) | undefined;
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
  /** `cPush` 服务惰读（标题栏靶子符号：读 `status().mode`，按目标+心跳口径落态） */
  readPush?: (() => unknown) | undefined;
  /** 标题栏靶子符号（目标+心跳口径）：有任务树时按推进模式落态
   *  （`automatic` 心跳开 / `paused` 心跳停；`none` = 无任务树或读不到推进状态） */
  applyTaskTarget?:
    ((state: "none" | "automatic" | "paused") => void) | undefined;
}

/** 状态列数据保鲜句柄。 */
export interface StatusColumnProbe {
  /** 节拍入口（同步返回；回执到达后异步落状态） */
  tick(): void;
  /** 记一条工具调用（会话级样本，供 Agents 行的 `work` 段） */
  noteToolCall(sessionId: string, summary: string): void;
  /** 记一次输出用量（会话级样本，供 Agents 行的 `tps` 闪烁分档） */
  noteUsage(sessionId: string, tokens: number, at: number): void;
  dispose(): void;
}

export function createStatusColumnProbe(
  options: StatusColumnProbeOptions,
): StatusColumnProbe {
  let inFlight = false;
  let disposed = false;
  /** 最近一次探测的会话（会话切换时清掉跨会话的 Task / Todo 快照） */
  let lastSessionId: string | null = null;
  /** 会话级样本：最近一次工具调用摘要（Agents 行的 `work`） */
  const lastTool = new Map<string, string>();
  /** 会话级样本：输出速率 tokens/s（Agents 行的 `tps` 闪烁分档） */
  const rate = new Map<string, number>();
  /** 上一次用量样本的时刻（会话 id → 毫秒） */
  const usageAt = new Map<string, number>();

  /** 快照判等：JSON 形态一致即视为没变（字段少、稳定序列化）。 */
  const same = (left: unknown, right: unknown): boolean =>
    JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

  /** Jobs 块（同步面，不占单飞名额）。 */
  const readJobsOnce = (sessionId: string): void => {
    const jobs = readJobs(asJobsFace(options.readJobs?.()), sessionId);
    if (jobs === undefined || same(jobs, options.currentJobs())) return;
    options.applyJobs(jobs);
  };

  /** c-push 的推进模式（`automatic` 心跳开 / `paused` 心跳停）；缺面或形状不符回 `undefined`。 */
  const pushModeOf = (): "automatic" | "paused" | undefined => {
    const service = options.readPush?.();
    if (service === null || typeof service !== "object") return undefined;
    const status = (service as { status?: unknown }).status;
    if (typeof status !== "function") return undefined;
    try {
      const raw: unknown = (status as () => unknown).call(service);
      const mode =
        raw !== null && typeof raw === "object"
          ? (raw as { mode?: unknown }).mode
          : undefined;
      return mode === "automatic" || mode === "paused" ? mode : undefined;
    } catch {
      return undefined;
    }
  };

  /** Task / Todo 两块（同一份 `cFlow.status` 快照）+ 标题栏靶子态（目标+心跳）。
   *  `titleOnly`：状态列隐藏时只刷标题栏靶子 / flow-track 符号，不碰状态列快照。 */
  const readExtrasOnce = async (
    sessionId: string,
    titleOnly = false,
  ): Promise<void> => {
    // 会话切换：上一会话的 Task / Todo 快照不属于新会话，先清空；同会话读失败仍保留旧快照。
    // 首拍（`lastSessionId` 还是 null）没有上一会话，不算切换。
    if (!titleOnly && lastSessionId !== null && lastSessionId !== sessionId) {
      if (options.currentExtras() !== undefined) options.applyExtras(undefined);
    }
    if (!titleOnly) lastSessionId = sessionId;
    const face = asCFlow(options.readCFlow?.());
    if (face?.status === undefined) return;
    let raw: unknown;
    try {
      raw = await Promise.resolve(face.status({ sessionId }));
    } catch {
      // 没有任务树（服务面按抛错表达）: 靶子符号回落为「无目标」，flow-track 不残留为绿
      options.applyTaskTarget?.("none");
      options.applyFlowTrack?.(false);
      return; // 读失败：保持既有 Task / Todo 快照，下个节拍再试
    }
    if (disposed) return;
    // 靶子符号（目标+心跳）: 有树 + automatic（心跳开）→ 绿, 有树 + paused（心跳停）→ 黄, 读不到推进状态 → 灰
    const mode = pushModeOf();
    options.applyTaskTarget?.(mode === undefined ? "none" : mode);
    if (disposed) return;
    // 标题栏 flow-track 符号：模式名命中 `pipeline8`（c-flow-pipeline8 注册的八段固定模式）→ 绿
    if (options.applyFlowTrack !== undefined) {
      const mode =
        raw !== null && typeof raw === "object"
          ? (raw as FlowStatusLike).mode
          : undefined;
      options.applyFlowTrack(mode === PIPELINE8_MODE);
    }
    if (titleOnly) return;
    const extras: StatusExtras = {};
    const task = taskExtrasOf(raw);
    if (task !== undefined) extras.task = task;
    const todo = siblingsExtrasOf(raw);
    if (todo !== undefined) extras.todo = todo;
    // Memory 由独立探针读（cMemory.recall），这里只为不误清空而带上既有快照
    const memory = options.currentExtras()?.memory;
    if (memory !== undefined) extras.memory = memory;
    const next = Object.keys(extras).length === 0 ? undefined : extras;
    if (same(next, options.currentExtras())) return;
    options.applyExtras(next);
  };

  /**
   * Memory 块（`cMemory.recall()`）：与 Task / Todo 并列的一块。
   *
   * 缺面 / 抛错 / 形状不符一律保留既有快照（不误清空）；读到空列表则去掉该块。
   */
  const readMemoryOnce = async (): Promise<void> => {
    const service = options.readMemory?.();
    if (service === null || typeof service !== "object") return;
    const recall = (service as { recall?: unknown }).recall;
    if (typeof recall !== "function") return;
    let raw: unknown;
    try {
      raw = await Promise.resolve((recall as () => unknown).call(service));
    } catch {
      return;
    }
    if (disposed) return;
    const memory = memoryExtrasOf(raw);
    const current = options.currentExtras();
    const next: StatusExtras = { ...(current ?? {}) };
    if (memory === undefined) delete next.memory;
    else next.memory = memory;
    const normalized = Object.keys(next).length === 0 ? undefined : next;
    if (same(normalized, current)) return;
    options.applyExtras(normalized);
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
    // 非数组回执按「读失败」处理（保持既有行集），不把面板误清空成空列表
    if (!Array.isArray(entries)) return;
    const rows = agentRowsOf(entries, aliasById, { lastTool, rate });
    if (same(rows, options.currentAgents(sessionId))) return;
    options.applyAgents(sessionId, rows);
  };

  return {
    noteToolCall(sessionId: string, summary: string): void {
      if (sessionId === "" || summary === "") return;
      lastTool.set(sessionId, summary);
    },
    noteUsage(sessionId: string, tokens: number, at: number): void {
      if (sessionId === "" || tokens <= 0) return;
      const prevAt = usageAt.get(sessionId);
      usageAt.set(sessionId, at);
      if (prevAt === undefined) return;
      const deltaMs = at - prevAt;
      if (deltaMs <= 0) return;
      // 相邻两次用量样本换算速率（tokens/s），再与上一次估计取均值做平滑
      const sample = tokens / (deltaMs / 1000);
      const smoothed = rate.get(sessionId);
      rate.set(
        sessionId,
        smoothed === undefined ? sample : (smoothed + sample) / 2,
      );
    },
    tick(): void {
      if (disposed || inFlight) return;
      const sessionId = options.sessionId();
      if (sessionId === null || sessionId === "") return;
      const visible =
        options.enabled === undefined || options.enabled() === true;
      if (visible) readJobsOnce(sessionId);
      inFlight = true;
      void (async (): Promise<void> => {
        try {
          // 状态列隐藏时仍刷新标题栏靶子 / flow-track（旧代接线不随状态列显隐失效）
          await readExtrasOnce(sessionId, !visible);
          if (!visible) return;
          await readMemoryOnce();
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

/** 不在状态列展示的 owner：c-tool 的揭示全文只供模型注入（`c-tool` / `c-tool:*`）。 */
function isHiddenMemoryOwner(owner: string): boolean {
  return owner === "c-tool" || owner.startsWith("c-tool:");
}

/**
 * Memory 块快照（纯函数）：`cMemory.recall()` 的保持项列表 → 每 owner 一条。
 *
 * `text` 取正文首行（状态列条目只放首行，多行正文不撑高块）；条目按 owner 字典序。
 * c-tool 的揭示全文只供模型注入（owner 为 `c-tool` / `c-tool:*`），不在状态列展示。
 * `undefined` = 不建块（回执不是数组 / 空列表）。
 */
export function memoryExtrasOf(
  raw: unknown,
): StatusExtras["memory"] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: Array<{ owner: string; text: string }> = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== "object") continue;
    const record = entry as { owner?: unknown; text?: unknown };
    const owner = typeof record.owner === "string" ? record.owner.trim() : "";
    if (owner === "") continue;
    // c-tool 的揭示全文只给模型注入，不在状态列展示
    if (isHiddenMemoryOwner(owner)) continue;
    const text = typeof record.text === "string" ? firstLine(record.text) : "";
    // 正文写空即视作已撤销（c-memory 的保持位语义），不进块
    if (text === "") continue;
    items.push({ owner, text });
  }
  if (items.length === 0) return undefined;
  items.sort((left, right) => left.owner.localeCompare(right.owner));
  return { count: items.length, items };
}
