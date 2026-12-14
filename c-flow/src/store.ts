/**
 * c-flow 存续层: 四条存续键的读、写、删与写顺序。
 *
 * 职责: 把节点、树元数据、阶段记录与变更日志序列化进 cMemory 的 S 级（会话级）;
 *   提供 `readTree`（只读 `flow-meta` 与 `flow-node`）、四个分类的逐条读写删、待用模式读写
 *   与清单保持位覆盖写; 另提供一次推进的固定写顺序（记录 → 日志 → 节点 → 元数据）。
 * 边界: 不判业务（状态迁移在 `c-flow/src/tree.ts` 与 `c-flow/src/engine.ts`）; 落盘失败按运行
 *   失败上抛, 由调用方中止推进（`c-flow/DESIGN.md` 第 2.3 节与第 6 节第 1、8 条）。
 * 口径: `c-flow/PLAN.md` 第 7.2 节（细分到每条一条）与第 2.2 节（读树不读历史）。
 */

import {
  CATEGORY_LOG,
  CATEGORY_META,
  CATEGORY_NODE,
  CATEGORY_STAGE,
  META_KEY,
  PENDING_MODE_KEY,
  logKey,
  nodeKey,
  rootIdOf,
  stageKey,
} from "./ids.ts";
import type {
  FlowChangeLog,
  FlowMeta,
  FlowNode,
  FlowStageRecord,
} from "./types.ts";

/** cMemory 条目（本包用到的字段; 与 c-memory 的 `MemoryEntry` 结构兼容）。 */
export interface MemoryEntryLike {
  /** 条目分类。 */
  readonly category: string;
  /** 条目键。 */
  readonly key: string;
  /** 条目正文（本包存 JSON）。 */
  readonly text: string;
}

/** cMemory 写入入参（本包用到的字段）。 */
export interface MemoryWriteLike {
  /** 等级, 本包固定 `S`。 */
  readonly level: string;
  /** 分类。 */
  readonly category: string;
  /** 键。 */
  readonly key: string;
  /** 正文。 */
  readonly text: string;
  /** 会话 id。 */
  readonly sessionId?: string;
}

/** cMemory 删除入参（本包用到的字段）。 */
export interface MemoryDeleteLike {
  /** 等级, 本包固定 `S`。 */
  readonly level: string;
  /** 分类。 */
  readonly category: string;
  /** 键（不给即删整个分类）。 */
  readonly key?: string;
  /** 会话 id。 */
  readonly sessionId?: string;
}

/** cMemory 的结构面（本包只用六个方法里的四个, `memorize` 缺省按缺面处理）。 */
export interface MemoryFace {
  /** 按等级与分类整批读。 */
  read(
    levels: readonly string[],
    category?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntryLike[]>;
  /** 按（等级, 分类, 键）覆盖写。 */
  write(input: MemoryWriteLike): Promise<unknown>;
  /** 删条目或整个分类。 */
  delete(input: MemoryDeleteLike): Promise<unknown>;
  /** 写 C 级保持位（正文写空即撤销）。 */
  memorize?(owner: string, text: string): Promise<void>;
}

/** 本包固定的记忆等级（会话级）。 */
export const STORE_LEVEL = "S";

/** 清单保持位归属。 */
export const CHECKLIST_OWNER = "c-flow";

/** 归档到 P 级的分类（阶段记录与变更日志超出保留条数时搬过去）。 */
export const ARCHIVE_CATEGORY = "c-flow-archive";

/** 会话 id 归一: 非空字符串原样（去空白）, 其余回 `undefined`。 */
export function normalizeSessionId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/** 读到的一棵树（元数据与节点）。 */
export interface FlowTree {
  /** 树元数据。 */
  readonly meta: FlowMeta;
  /** 全部节点。 */
  readonly nodes: readonly FlowNode[];
}

/** 会话里的一棵树（多树共存时按根 id 分组; 不含元数据）。 */
export interface FlowTreeGroup {
  /** 根节点 id。 */
  readonly rootId: string;
  /** 该树的全部节点。 */
  readonly nodes: readonly FlowNode[];
}

/** 一次落盘的完整内容; 缺省的项不写。 */
export interface FlowCommit {
  /** 改后的节点（逐个键写）。 */
  readonly nodes?: readonly FlowNode[];
  /** 要删的节点 id（回滚用）。 */
  readonly deleteNodeIds?: readonly string[];
  /** 新的阶段记录（先写）。 */
  readonly stage?: FlowStageRecord;
  /** 新的变更日志（次写）。 */
  readonly log?: FlowChangeLog;
  /** 改后的树元数据（最后写）。 */
  readonly meta?: FlowMeta;
}

/** 存续层。 */
export interface FlowStore {
  /** 底层 cMemory 面（用例断言调用）。 */
  readonly memory: MemoryFace;
  /** 读树元数据。 */
  readMeta(sessionId?: string): Promise<FlowMeta | undefined>;
  /** 读全部节点。 */
  readNodes(sessionId?: string): Promise<readonly FlowNode[]>;
  /** 读全部阶段记录（按序号升序）。 */
  readStages(sessionId?: string): Promise<readonly FlowStageRecord[]>;
  /** 读全部变更日志（按序号升序）。 */
  readLogs(sessionId?: string): Promise<readonly FlowChangeLog[]>;
  /** 读树（元数据加节点）; 无元数据即该会话还没有树。 */
  readTree(sessionId?: string): Promise<FlowTree | undefined>;
  /** 读会话里全部树（按根 id 分组; 含已完成的树）。 */
  readTrees(sessionId?: string): Promise<readonly FlowTreeGroup[]>;
  /** 写树元数据。 */
  saveMeta(meta: FlowMeta, sessionId?: string): Promise<void>;
  /** 写一个节点。 */
  saveNode(node: FlowNode, sessionId?: string): Promise<void>;
  /** 删一个节点。 */
  deleteNode(id: string, sessionId?: string): Promise<void>;
  /** 写一条阶段记录。 */
  saveStage(record: FlowStageRecord, sessionId?: string): Promise<void>;
  /** 写一条变更日志。 */
  saveLog(log: FlowChangeLog, sessionId?: string): Promise<void>;
  /** 读待用模式（`switch` 只写它）。 */
  readPendingMode(sessionId?: string): Promise<string | undefined>;
  /** 写待用模式。 */
  savePendingMode(mode: string, sessionId?: string): Promise<void>;
  /** 覆盖写清单保持位（正文写空即撤销）。 */
  memorizeChecklist(text: string): Promise<void>;
  /** 按固定顺序落盘一次变更（记录 → 日志 → 删节点 → 写节点 → 元数据）。 */
  commit(commit: FlowCommit, sessionId?: string): Promise<void>;
}

/** 安全解析一条 JSON 正文; 失败回 `undefined`（畸形条目跳过, 不打断读树）。 */
function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** 读非空字符串字段。 */
function readString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

/** 读数字字段（非有限数回缺省）。 */
function readNumber(
  record: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 把一个节点条目反序列化; 关键字段缺失时回 `undefined`。 */
function toNode(text: string): FlowNode | undefined {
  const record = parseJson(text);
  if (record === undefined) return undefined;
  const id = readString(record, "id");
  const goal = readString(record, "goal");
  if (id === undefined || goal === undefined) return undefined;
  const parentId = record["parentId"];
  const plan = Array.isArray(record["plan"])
    ? record["plan"].filter((item): item is string => typeof item === "string")
    : [];
  const backend = record["backend"];
  return {
    id,
    parentId: typeof parentId === "string" ? parentId : null,
    order: readNumber(record, "order", 1),
    goal,
    plan,
    ...(readString(record, "acceptCommand") === undefined
      ? {}
      : { acceptCommand: readString(record, "acceptCommand") }),
    ...(readString(record, "acceptCriteria") === undefined
      ? {}
      : { acceptCriteria: readString(record, "acceptCriteria") }),
    acceptKind:
      record["acceptKind"] === "semantic" || record["acceptKind"] === "skipped"
        ? record["acceptKind"]
        : "mechanical",
    backend:
      backend !== null && typeof backend === "object"
        ? {
            kind:
              (backend as Record<string, unknown>)["kind"] === "subagent"
                ? "subagent"
                : (backend as Record<string, unknown>)["kind"] === "workflow"
                  ? "workflow"
                  : "command",
            ...(readString(backend as Record<string, unknown>, "script") ===
            undefined
              ? {}
              : {
                  script: readString(
                    backend as Record<string, unknown>,
                    "script",
                  ),
                }),
            ...(readString(backend as Record<string, unknown>, "prompt") ===
            undefined
              ? {}
              : {
                  prompt: readString(
                    backend as Record<string, unknown>,
                    "prompt",
                  ),
                }),
          }
        : { kind: "command" },
    ...(record["stage"] !== null && typeof record["stage"] === "object"
      ? {
          stage: {
            name:
              readString(record["stage"] as Record<string, unknown>, "name") ??
              id,
            order: readNumber(
              record["stage"] as Record<string, unknown>,
              "order",
              1,
            ),
            readonly:
              (record["stage"] as Record<string, unknown>)["readonly"] === true,
          },
        }
      : {}),
    status:
      record["status"] === "done" ||
      record["status"] === "failed" ||
      record["status"] === "blocked"
        ? record["status"]
        : "pending",
    retries: readNumber(record, "retries", 0),
    createdAt: readNumber(record, "createdAt", 0),
  };
}

/** 把一条阶段记录条目反序列化。 */
function toStage(text: string): FlowStageRecord | undefined {
  const record = parseJson(text);
  if (record === undefined) return undefined;
  const nodeId = readString(record, "nodeId");
  const stage = readString(record, "stage");
  if (nodeId === undefined || stage === undefined) return undefined;
  const result = record["result"];
  return {
    seq: readNumber(record, "seq", 0),
    nodeId,
    stage,
    result:
      result === "passed" ||
      result === "failed" ||
      result === "skipped" ||
      result === "blocked"
        ? result
        : "blocked",
    ...(readString(record, "command") === undefined
      ? {}
      : { command: readString(record, "command") }),
    ...(typeof record["code"] === "number" && Number.isFinite(record["code"])
      ? { code: record["code"] }
      : {}),
    stdoutSummary: readString(record, "stdoutSummary") ?? "",
    stderrSummary: readString(record, "stderrSummary") ?? "",
    at: readNumber(record, "at", 0),
    retries: readNumber(record, "retries", 0),
  };
}

/** 把一条变更日志条目反序列化。 */
function toLog(text: string): FlowChangeLog | undefined {
  const record = parseJson(text);
  if (record === undefined) return undefined;
  const action = readString(record, "action");
  if (action === undefined) return undefined;
  const fields = Array.isArray(record["fields"])
    ? record["fields"].filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  return {
    seq: readNumber(record, "seq", 0),
    at: readNumber(record, "at", 0),
    action: action as FlowChangeLog["action"],
    ...(readString(record, "nodeId") === undefined
      ? {}
      : { nodeId: readString(record, "nodeId") }),
    fields,
    before: readString(record, "before") ?? "",
    after: readString(record, "after") ?? "",
  };
}

/** 把一条元数据条目反序列化; 关键字段缺失时回 `undefined`。 */
function toMeta(text: string): FlowMeta | undefined {
  const record = parseJson(text);
  if (record === undefined) return undefined;
  const rootId = readString(record, "rootId");
  const currentNodeId = readString(record, "currentNodeId");
  if (rootId === undefined || currentNodeId === undefined) return undefined;
  return {
    rootId,
    currentNodeId,
    ...(readString(record, "mode") === undefined
      ? {}
      : { mode: readString(record, "mode") }),
    createdAt: readNumber(record, "createdAt", 0),
    nextStageSeq: readNumber(record, "nextStageSeq", 1),
    nextLogSeq: readNumber(record, "nextLogSeq", 1),
  };
}

/** 建存续层（同一 cMemory 面只造一次, 无状态）。 */
export function createStore(
  memory: MemoryFace,
  options: {
    readonly stagesKeep?: number | undefined;
    readonly logsKeep?: number | undefined;
  } = {},
): FlowStore {
  const withSession = <T extends object>(input: T, sessionId?: string): T => {
    const id = normalizeSessionId(sessionId);
    return id === undefined ? input : { ...input, sessionId: id };
  };

  const readCategory = async (
    category: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntryLike[]> => {
    const id = normalizeSessionId(sessionId);
    return memory.read([STORE_LEVEL], category, id);
  };

  const writeEntry = async (
    category: string,
    key: string,
    text: string,
    sessionId?: string,
  ): Promise<void> => {
    await memory.write(
      withSession(
        { level: STORE_LEVEL, category, key, text },
        sessionId,
      ) as MemoryWriteLike,
    );
  };

  const store: FlowStore = {
    memory,
    readMeta: async (sessionId): Promise<FlowMeta | undefined> => {
      const entries = await readCategory(CATEGORY_META, sessionId);
      const entry = entries.find((item) => item.key === META_KEY);
      return entry === undefined ? undefined : toMeta(entry.text);
    },
    readNodes: async (sessionId): Promise<readonly FlowNode[]> => {
      const entries = await readCategory(CATEGORY_NODE, sessionId);
      const nodes: FlowNode[] = [];
      for (const entry of entries) {
        const node = toNode(entry.text);
        if (node !== undefined) nodes.push(node);
      }
      return nodes;
    },
    readStages: async (sessionId): Promise<readonly FlowStageRecord[]> => {
      const entries = await readCategory(CATEGORY_STAGE, sessionId);
      const stages: FlowStageRecord[] = [];
      for (const entry of entries) {
        const record = toStage(entry.text);
        if (record !== undefined) stages.push(record);
      }
      return stages.sort((left, right) => left.seq - right.seq);
    },
    readLogs: async (sessionId): Promise<readonly FlowChangeLog[]> => {
      const entries = await readCategory(CATEGORY_LOG, sessionId);
      const logs: FlowChangeLog[] = [];
      for (const entry of entries) {
        const log = toLog(entry.text);
        if (log !== undefined) logs.push(log);
      }
      return logs.sort((left, right) => left.seq - right.seq);
    },
    readTree: async (sessionId): Promise<FlowTree | undefined> => {
      const meta = await store.readMeta(sessionId);
      if (meta === undefined) return undefined;
      const all = await store.readNodes(sessionId);
      // 多棵树共存: 只把活跃树（`meta.rootId`）下的节点交给调用方
      const nodes = all.filter((node) => rootIdOf(node.id) === meta.rootId);
      return { meta, nodes };
    },
    readTrees: async (sessionId): Promise<readonly FlowTreeGroup[]> => {
      const nodes = await store.readNodes(sessionId);
      const grouped = new Map<string, FlowNode[]>();
      for (const node of nodes) {
        const rootId = rootIdOf(node.id);
        const bucket = grouped.get(rootId);
        if (bucket === undefined) grouped.set(rootId, [node]);
        else bucket.push(node);
      }
      return [...grouped].map(([rootId, bucket]) => ({
        rootId,
        nodes: bucket,
      }));
    },
    saveMeta: async (meta, sessionId): Promise<void> => {
      await writeEntry(
        CATEGORY_META,
        META_KEY,
        JSON.stringify(meta),
        sessionId,
      );
    },
    saveNode: async (node, sessionId): Promise<void> => {
      await writeEntry(
        CATEGORY_NODE,
        nodeKey(node.id),
        JSON.stringify(node),
        sessionId,
      );
    },
    deleteNode: async (id, sessionId): Promise<void> => {
      await memory.delete(
        withSession(
          { level: STORE_LEVEL, category: CATEGORY_NODE, key: nodeKey(id) },
          sessionId,
        ) as MemoryDeleteLike,
      );
    },
    saveStage: async (record, sessionId): Promise<void> => {
      await writeEntry(
        CATEGORY_STAGE,
        stageKey(record.seq),
        JSON.stringify(record),
        sessionId,
      );
    },
    saveLog: async (log, sessionId): Promise<void> => {
      await writeEntry(
        CATEGORY_LOG,
        logKey(log.seq),
        JSON.stringify(log),
        sessionId,
      );
    },
    readPendingMode: async (sessionId): Promise<string | undefined> => {
      const entries = await readCategory(CATEGORY_META, sessionId);
      const entry = entries.find((item) => item.key === PENDING_MODE_KEY);
      if (entry === undefined) return undefined;
      const record = parseJson(entry.text);
      if (record === undefined) return undefined;
      const mode = readString(record, "mode");
      return mode === undefined || mode.length === 0 ? undefined : mode;
    },
    savePendingMode: async (mode, sessionId): Promise<void> => {
      await writeEntry(
        CATEGORY_META,
        PENDING_MODE_KEY,
        JSON.stringify({ mode }),
        sessionId,
      );
    },
    memorizeChecklist: async (text): Promise<void> => {
      if (typeof memory.memorize !== "function") {
        throw new Error("c-flow: cMemory 缺 memorize, 清单无法写入保持位");
      }
      await memory.memorize(CHECKLIST_OWNER, text);
    },
    commit: async (commit: FlowCommit, sessionId): Promise<void> => {
      // 写顺序固定: 记录 → 日志 → 删节点 → 写节点 → 元数据（PLAN 第 7.2 节）
      if (commit.stage !== undefined) {
        await store.saveStage(commit.stage, sessionId);
      }
      if (commit.log !== undefined) {
        await store.saveLog(commit.log, sessionId);
      }
      await archiveOverflow(memory, sessionId, options);
      for (const id of commit.deleteNodeIds ?? []) {
        await store.deleteNode(id, sessionId);
      }
      for (const node of commit.nodes ?? []) {
        await store.saveNode(node, sessionId);
      }
      if (commit.meta !== undefined) {
        await store.saveMeta(commit.meta, sessionId);
      }
    },
  };
  return store;
}

/**
 * 超出保留条数的阶段记录 / 变更日志搬到 P 级归档。
 *
 * 只有配置给了正的保留条数才动（缺省不清理，行为与改造前一致）：
 * 把最早的几条写进 P 级分类 `c-flow-archive`（键带种类与序号），再从 S 级删掉；
 * 任一步抛错都按「本次不清理」处理（不阻塞推进）。
 */
async function archiveOverflow(
  memory: MemoryFace,
  sessionId: string | undefined,
  options: {
    readonly stagesKeep?: number | undefined;
    readonly logsKeep?: number | undefined;
  },
): Promise<void> {
  const session = normalizeSessionId(sessionId);
  const keepStages = options.stagesKeep ?? 0;
  const keepLogs = options.logsKeep ?? 0;
  if (keepStages <= 0 && keepLogs <= 0) return;
  const read = async (category: string): Promise<readonly MemoryEntryLike[]> =>
    memory.read([STORE_LEVEL], category, session);
  const archive = async (
    entries: readonly MemoryEntryLike[],
    kind: string,
  ): Promise<void> => {
    for (const entry of entries) {
      const input: MemoryWriteLike = {
        level: "P",
        category: ARCHIVE_CATEGORY,
        key: `${kind}-${entry.key}`,
        text: entry.text,
        ...(session === undefined ? {} : { sessionId: session }),
      };
      await memory.write(input);
    }
  };
  const prune = async (
    category: string,
    kind: string,
    keep: number,
  ): Promise<void> => {
    const entries = [...(await read(category))];
    if (entries.length <= keep) return;
    const sorted = entries.sort((left, right) =>
      left.key.localeCompare(right.key, undefined, { numeric: true }),
    );
    const overflow = sorted.slice(0, sorted.length - keep);
    if (overflow.length === 0) return;
    await archive(overflow, kind);
    for (const entry of overflow) {
      await memory.delete({
        level: STORE_LEVEL,
        category,
        key: entry.key,
        ...(session === undefined ? {} : { sessionId: session }),
      });
    }
  };
  try {
    await prune(CATEGORY_STAGE, "stage", keepStages);
    await prune(CATEGORY_LOG, "log", keepLogs);
  } catch {
    // 归档是后台整理：失败按「本次不清理」处理，不阻塞推进（下轮会再试）
  }
}
