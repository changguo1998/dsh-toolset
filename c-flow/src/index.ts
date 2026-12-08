/**
 * c-flow 插件入口（DSH bundle 接入面）：服务面装配、四段接线与卸载。
 *
 * 职责: 声明 bundle 条目与服务面 `cFlow`, 归配置与模式表, 挂服务面四个方法
 *   （`register` / `decompose` / `status` / `select`）, 串联推进任务（`c-flow/src/engine.ts`）、
 *   阶段门禁（`c-flow/src/gate.ts`）、三个模型工具（`c-flow/src/tools.ts`）与五个 slash 命令
 *   （`c-flow/src/commands.ts`）, 并把卸载挂到 `ctx.effect`。
 * 边界: 不 import 依赖包源码（一律 `ctx.get` 加结构类型）; 装配期异常只告警, 不掀翻宿主启动;
 *   卸载幂等; 不缓存任务树（每次从 cMemory 现读）。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 c-flow 段、5.0.2 第 9 至 11 条、
 *   5.0.3 第 5 至 8 条、5.15; 装配口径见 `c-flow/PLAN.md` 第 7.13 节。
 */

import { refreshChecklist } from "./checklist.ts";
import { registerFlowCommands } from "./commands.ts";
import type { FlowCommandApi } from "./commands.ts";
import { resolveConfig } from "./config.ts";
import {
  asDisposer,
  attachEffect,
  createCtxWarner,
  readService,
} from "./ctx.ts";
import { createEngine } from "./engine.ts";
import type { FlowEngine, GuideFace, PushFace } from "./engine.ts";
import { registerGate } from "./gate.ts";
import { readHostFaces, sessionIdOf } from "./hosts.ts";
import type { RunFace } from "./executor.ts";
import { createStore, normalizeSessionId } from "./store.ts";
import type { FlowStore } from "./store.ts";
import {
  assertNodeSpec,
  buildNode,
  findNode,
  isAcceptable,
  maxChildOrder,
  preorder,
  rollbackMeta,
  rootNode,
  successorsOf,
  toNodeStage,
  unfinished,
  withStatus,
} from "./tree.ts";
import { registerFlowTools } from "./tools.ts";
import type { FlowToolApi } from "./tools.ts";
import type {
  CFlow,
  FlowChangeLog,
  FlowConfig,
  FlowDecomposeInput,
  FlowDecomposeResult,
  FlowLoopState,
  FlowMeta,
  FlowModeBuilder,
  FlowModeInput,
  FlowModeView,
  FlowNode,
  FlowNodeSpec,
  FlowSelectInput,
  FlowSelectResult,
  FlowStageDecl,
  FlowStatus,
  FlowStatusInput,
} from "./types.ts";

export type {
  CFlow,
  FlowAction,
  FlowAcceptKind,
  FlowBackend,
  FlowBackendKind,
  FlowBuildInput,
  FlowChangeLog,
  FlowConfig,
  FlowDecomposeInput,
  FlowDecomposeResult,
  FlowLoopMode,
  FlowLoopState,
  FlowMeta,
  FlowModeBuilder,
  FlowModeInput,
  FlowModeView,
  FlowNode,
  FlowNodeSpec,
  FlowNodeStage,
  FlowNodeStatus,
  FlowSelectInput,
  FlowSelectResult,
  FlowStageDecl,
  FlowStageRecord,
  FlowStageResult,
  FlowStatus,
  FlowStatusInput,
  ResolvedFlowConfig,
} from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-flow";

/** 服务面挂载声明：其他包经 `ctx.get("cFlow")` 取用。 */
export const provide = ["cFlow"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 任务树存 `cMemory`、执行取
 * `cRun`、推进取 `cPush`、提示投递取 `cGuide`、回合通知取 `cCascade`、阶段门禁取 `cBoundary`,
 * 工具与命令分别经 `cTool` / `cCommand` 登记。宿主 `subagents` / `workflowEngine` 是可选面,
 * 不进 `inject`（缺面按 fail-closed, 见 IMPLEMENTATION §3）。
 */
export const inject = [
  "cMemory",
  "cRun",
  "cPush",
  "cGuide",
  "cCascade",
  "cBoundary",
  "cTool",
  "cCommand",
];

/** 内置自由模式名（自由分解, 无阶段声明; `c_flow_run new` 起根用它）。 */
export const FREE_MODE = "free";

/** 自由根的目标缺省文案。 */
export const FREE_ROOT_GOAL = "当前任务";

/** `cCascade` 的结构面（只取 `subscribe`; 与 `CCascade` 结构兼容）。 */
interface CascadeFace {
  subscribe(
    event: "turn/end",
    kind: "notify",
    callback: (...args: unknown[]) => void,
  ): unknown;
}

/** 内存里的模式登记项。 */
interface ModeEntry {
  /** 只读视图。 */
  readonly view: FlowModeView;
  /** 构建回调（固定模式给, 自由模式不给）。 */
  readonly build: FlowModeBuilder | undefined;
}

/** 建自由模式的登记项（无阶段声明, 无构建回调）。 */
function freeModeEntry(): ModeEntry {
  return {
    view: {
      name: FREE_MODE,
      description: "自由分解（无阶段声明）",
      stages: [],
    },
    build: undefined,
  };
}

/** 归一模式声明的阶段表: 顺序缺失按声明次序补齐, 非法项抛错。 */
function normalizeStages(
  stages: readonly FlowStageDecl[] | undefined,
): readonly FlowStageDecl[] {
  if (stages === undefined) return [];
  return stages.map((decl, index) => {
    if (decl === null || typeof decl !== "object") {
      throw new TypeError(`c-flow: 阶段声明第 ${index + 1} 项不是对象`);
    }
    const stageName = decl.name;
    if (typeof stageName !== "string" || stageName.trim().length === 0) {
      throw new TypeError(`c-flow: 阶段声明第 ${index + 1} 项缺少非空 name`);
    }
    const order =
      typeof decl.order === "number" && Number.isFinite(decl.order)
        ? Math.floor(decl.order)
        : index + 1;
    return {
      name: stageName.trim(),
      order,
      ...(decl.readonly === true ? { readonly: true } : {}),
      ...(typeof decl.gate === "string" && decl.gate.length > 0
        ? { gate: decl.gate }
        : {}),
      ...(typeof decl.accept === "string" && decl.accept.length > 0
        ? { accept: decl.accept }
        : {}),
    };
  });
}

/**
 * 起根的阶段骨架: 根节点记录最终任务目标, 固定模式的每个阶段一个子节点。
 *
 * 根与阶段子节点都是容器（要等子节点全部 `done` 之后才进入待验收）且按语义验收:
 * 根取任务原文作验收标准, 阶段取该阶段的 `accept` 文本（为空取阶段名）。
 * 阶段子节点的同父顺序按阶段 `order` 升序依次给 1..N。
 */
function stageScaffold(
  goalText: string,
  stages: readonly FlowStageDecl[],
  createdAt: number,
): { readonly root: FlowNode; readonly children: readonly FlowNode[] } {
  const root = buildNode(
    {
      goal: goalText,
      acceptKind: "semantic",
      acceptCriteria: goalText,
      container: true,
    },
    null,
    1,
    createdAt,
  );
  const ordered = [...stages].sort((left, right) => left.order - right.order);
  const children = ordered.map((decl, index) => {
    const accept = decl.accept?.trim() ?? "";
    return buildNode(
      {
        goal: `${goalText} / ${decl.name}`,
        acceptKind: "semantic",
        acceptCriteria: accept.length === 0 ? decl.name : accept,
        container: true,
        stage: toNodeStage(decl),
      },
      root.id,
      index + 1,
      createdAt,
    );
  });
  return { root, children };
}

/** 挂载：装配服务面、四段接线与卸载；返回幂等卸载函数。 */
export function apply(ctx: unknown, config?: FlowConfig): () => void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[c-flow] warn: ctx 不可用, 服务面 cFlow 未注册\n");
    return (): void => {};
  }
  const record = ctx as Record<string, unknown>;
  const warner = createCtxWarner(ctx, name);
  const resolved = resolveConfig(config, warner);

  const modes = new Map<string, ModeEntry>();
  modes.set(FREE_MODE, freeModeEntry());

  // 装配期缺面各告警一次（不抛错, 由各段按语义降级 —— DESIGN 第 6 节）
  if (readService<unknown>(ctx, "cMemory") === undefined) {
    warner.warnOnce(
      "cMemory-missing",
      "cMemory 不可用，任务树无法存续（服务面读写都会回明确错误）",
    );
  }
  if (readService<unknown>(ctx, "cRun") === undefined) {
    warner.warnOnce(
      "cRun-missing",
      "cRun 不可用，command 后端与机械验收都会按 blocked 处理",
    );
  }
  if (readService<unknown>(ctx, "cPush") === undefined) {
    warner.warnOnce(
      "cPush-missing",
      "cPush 不可用，continue / pause 与两条终态都无法驱动心跳",
    );
  }
  if (readService<unknown>(ctx, "cGuide") === undefined) {
    warner.warnOnce(
      "cGuide-missing",
      "cGuide 不可用，一次性提示不投递（清单保持位仍会刷新）",
    );
  }

  let lastSessionId: string | undefined;
  let cachedMemory: unknown;
  let cachedStore: FlowStore | undefined;

  /** 现取 cMemory 面并造存续层（同一面只造一次）。 */
  const storeOf = (): FlowStore | undefined => {
    const memory = readService<unknown>(ctx, "cMemory");
    if (memory === undefined) return undefined;
    if (memory !== cachedMemory) {
      cachedMemory = memory;
      cachedStore = createStore(memory as Parameters<typeof createStore>[0]);
    }
    return cachedStore;
  };

  /** 取存续层, 缺面即抛明示例外（服务面只读调用与写操作都经它）。 */
  const requireStore = (): FlowStore => {
    const store = storeOf();
    if (store === undefined) {
      throw new Error(
        "c-flow: cMemory 不可用，任务树无法存续（服务面读写都不可用）",
      );
    }
    return store;
  };

  /** 记下最近一次认到的会话 id（工具面与回合面都记）。 */
  const noteSession = (sessionId: unknown): void => {
    const id = normalizeSessionId(sessionId);
    if (id !== undefined) lastSessionId = id;
  };

  /** 定位会话: 显式给的优先, 其次最近一次认到的; 都没有即抛明示例外。 */
  const requireSessionId = (explicit: unknown): string => {
    const id = normalizeSessionId(explicit) ?? lastSessionId;
    if (id === undefined) {
      throw new Error(
        "c-flow: 未定位到会话 id（先调一次工具或等一次回合结束后再试）",
      );
    }
    return id;
  };

  const engine: FlowEngine = createEngine({
    warner,
    config: resolved,
    getStore: storeOf,
    getRun: () => readService<RunFace>(ctx, "cRun"),
    getHosts: () => readHostFaces(ctx),
    getPush: () => readService<PushFace>(ctx, "cPush"),
    getGuide: () => readService<GuideFace>(ctx, "cGuide"),
    now: () => Date.now(),
  });

  /**
   * 组装 `status` 的数据（服务面、工具面与命令面同源）。
   *
   * 会话没有树时抛明示例外（不返回空壳状态, 避免被读成「树是空的」）。
   */
  const statusOf = async (
    sessionId: string,
    rootId?: string,
  ): Promise<FlowStatus> => {
    const store = requireStore();
    const tree = await store.readTree(sessionId);
    if (tree === undefined) {
      throw new Error(`c-flow: 会话 ${sessionId} 还没有任务树`);
    }
    if (rootId !== undefined && rootId !== tree.meta.rootId) {
      throw new Error(
        `c-flow: 根节点 ${rootId} 不在会话 ${sessionId} 的树里（该树的根是 ${tree.meta.rootId}）`,
      );
    }
    const [stages, logs] = await Promise.all([
      store.readStages(sessionId),
      store.readLogs(sessionId),
    ]);
    const current =
      findNode(tree.nodes, tree.meta.currentNodeId) ?? rootNode(tree.nodes);
    const loop = engine.loop();
    const ordered = preorder(tree.nodes, tree.meta.rootId);
    const pending = unfinished(tree.nodes, tree.meta.rootId);
    return {
      rootId: tree.meta.rootId,
      ...(tree.meta.mode === undefined ? {} : { mode: tree.meta.mode }),
      currentNodeId: tree.meta.currentNodeId,
      currentGoal: current?.goal ?? "",
      currentNode: current ?? null,
      pending,
      allDone: pending.length === 0,
      loop,
      paused: loop.paused,
      tree: ordered,
      stages,
      logs,
      sessionId,
    };
  };

  /** 组装一条变更日志（序号取元数据游标, 由调用方递增游标）。 */
  const makeLog = (
    meta: FlowMeta,
    action: FlowChangeLog["action"],
    nodeId: string | undefined,
    fields: readonly string[],
    before: string,
    after: string,
  ): FlowChangeLog => ({
    seq: meta.nextLogSeq,
    at: Date.now(),
    action,
    ...(nodeId === undefined ? {} : { nodeId }),
    fields,
    before,
    after,
  });

  /** 起根: 按模式（缺省自由模式）建根节点并落盘。 */
  const startRoot = async (
    sessionId: string,
    modeName: string,
    task: string | undefined,
  ): Promise<FlowDecomposeResult> => {
    const store = requireStore();
    const existing = await store.readTree(sessionId);
    if (existing !== undefined) {
      throw new Error(
        `c-flow: 会话 ${sessionId} 已有任务树（根 ${existing.meta.rootId}），起根会覆盖它；展开子节点请给 parentId`,
      );
    }
    const entry = modes.get(modeName);
    if (entry === undefined) {
      throw new Error(
        `c-flow: 模式 ${modeName} 未登记（已登记: ${[...modes.keys()].join(" / ")}）`,
      );
    }
    const taskText = task?.trim() ?? "";
    const goalText = taskText.length === 0 ? FREE_ROOT_GOAL : taskText;
    const stages = entry.view.stages;
    const createdAt = Date.now();
    // 模式给了 build 回调即沿用旧行为（只建它返回的那个根, 不自动生成阶段节点）
    let rootNodeBuilt: FlowNode;
    let stageNodes: readonly FlowNode[] = [];
    if (entry.build === undefined && stages.length > 0) {
      const scaffold = stageScaffold(goalText, stages, createdAt);
      rootNodeBuilt = scaffold.root;
      stageNodes = scaffold.children;
    } else {
      const spec: FlowNodeSpec =
        entry.build === undefined
          ? {
              goal: goalText,
              ...(stages[0] === undefined
                ? {}
                : { stage: toNodeStage(stages[0]) }),
            }
          : entry.build({ task: goalText, mode: modeName, stages });
      if (spec === null || typeof spec !== "object") {
        throw new TypeError(
          `c-flow: 模式 ${modeName} 的构建回调没有返回根节点声明`,
        );
      }
      rootNodeBuilt = buildNode(spec, null, 1, createdAt);
    }
    const created: readonly FlowNode[] = [rootNodeBuilt, ...stageNodes];
    // 当前节点取首个可验收节点: 阶段骨架的根是容器, 起根后要从第一阶段子节点开始
    const firstAcceptable =
      created.find((node) => isAcceptable(node, created)) ?? rootNodeBuilt;
    const meta: FlowMeta = {
      rootId: rootNodeBuilt.id,
      currentNodeId: firstAcceptable.id,
      ...(modeName === FREE_MODE ? {} : { mode: modeName }),
      createdAt,
      nextStageSeq: 1,
      nextLogSeq: 1,
    };
    const log = makeLog(
      meta,
      "create",
      rootNodeBuilt.id,
      ["rootId", "goal", "nodes"],
      "",
      `root=${rootNodeBuilt.id},goal=${rootNodeBuilt.goal},nodes=${created.length}`,
    );
    const metaAfter: FlowMeta = { ...meta, nextLogSeq: meta.nextLogSeq + 1 };
    // 起根一次提交: 根与阶段子节点同批写, 变更日志只一条 create
    await store.commit({ log, nodes: created, meta: metaAfter }, sessionId);
    await refreshChecklist(store, { meta: metaAfter, nodes: created }, warner);
    return {
      rootId: metaAfter.rootId,
      parentId: null,
      nodes: created,
    };
  };

  /** 展开: 在父节点下按同父顺序建子节点。 */
  const expandUnder = async (
    sessionId: string,
    parentId: string,
    specs: readonly FlowNodeSpec[],
  ): Promise<FlowDecomposeResult> => {
    const store = requireStore();
    const tree = await store.readTree(sessionId);
    if (tree === undefined) {
      throw new Error(`c-flow: 会话 ${sessionId} 还没有任务树，展开前先起根`);
    }
    const parent = findNode(tree.nodes, parentId);
    if (parent === undefined) {
      throw new Error(
        `c-flow: 父节点 ${parentId} 不在会话 ${sessionId} 的树里`,
      );
    }
    if (specs.length === 0) {
      throw new TypeError("c-flow: 展开至少给一个节点（nodes 为空）");
    }
    let order = maxChildOrder(tree.nodes, parent.id);
    const createdAt = Date.now();
    const created: FlowNode[] = [];
    for (const spec of specs) {
      order += 1;
      created.push(buildNode(spec, parent.id, order, createdAt));
    }
    // 同父顺序接在该父节点已有子节点之后（一轮展开内自增已在上面完成）
    const meta: FlowMeta = {
      ...tree.meta,
      nextLogSeq: tree.meta.nextLogSeq + 1,
    };
    const log = makeLog(
      { ...tree.meta },
      "expand",
      parent.id,
      ["children"],
      `children=${tree.nodes.filter((node) => node.parentId === parent.id).length}`,
      `children=${tree.nodes.filter((node) => node.parentId === parent.id).length + created.length}`,
    );
    await store.commit({ log, nodes: created, meta }, sessionId);
    const nodesAfter = [...tree.nodes, ...created];
    await refreshChecklist(store, { meta, nodes: nodesAfter }, warner);
    return { rootId: meta.rootId, parentId: parent.id, nodes: created };
  };

  /** 服务面 `decompose`: 给父节点即挂子节点, 不给即按模式起根。 */
  const decompose = async (
    input: FlowDecomposeInput,
  ): Promise<FlowDecomposeResult> => {
    const sessionId = requireSessionId(input.sessionId);
    noteSession(sessionId);
    const specs = (input.nodes ?? []).map((spec, index) =>
      assertNodeSpec(spec, index),
    );
    if (input.parentId !== undefined) {
      return await expandUnder(sessionId, input.parentId, specs);
    }
    const store = requireStore();
    const pending = await store.readPendingMode(sessionId);
    const modeName = input.mode ?? pending;
    if (modeName === undefined) {
      throw new TypeError(
        "c-flow: 父节点与模式至少给一个（都不给即拒绝; switch 之后起根可省略模式）",
      );
    }
    if (specs.length > 0) {
      throw new TypeError(
        "c-flow: 起根只建根节点, 子节点请先起根后再给 parentId 展开",
      );
    }
    return await startRoot(sessionId, modeName, input.task);
  };

  /** 服务面 `select`: 无任务描述回候选清单, 有描述且唯一候选才选定。 */
  const select = async (
    input: FlowSelectInput | undefined,
  ): Promise<FlowSelectResult> => {
    // 记下会话 id: 命令面按「最近一次认到的会话」定位（PLAN 第 5 节第 8 条）
    noteSession(input?.sessionId);
    const type = input?.type?.trim();
    const candidates = [...modes.values()]
      .map((entry) => entry.view)
      .filter(
        (view) => type === undefined || type.length === 0 || view.name === type,
      );
    const task = input?.task?.trim() ?? "";
    if (task.length === 0) {
      return {
        kind: "candidates",
        candidates,
        reason:
          candidates.length === 0
            ? "没有与流程类型匹配的已登记模式"
            : "未给任务描述，返回已登记模式候选清单（本批不自动顶替）",
      };
    }
    if (candidates.length === 1) {
      const only = candidates[0];
      if (only === undefined) {
        return {
          kind: "candidates",
          candidates: [],
          reason: "没有可用模式",
        };
      }
      return {
        kind: "selected",
        mode: only,
        candidates,
        reason: "唯一候选，直接选定",
      };
    }
    return {
      kind: "candidates",
      candidates,
      reason:
        candidates.length === 0
          ? "没有与流程类型匹配的已登记模式"
          : "候选多于一个，需显式指定模式（本批不自动顶替）",
    };
  };

  /** 服务面 `register`: 登记固定模式。 */
  const register = (mode: FlowModeInput): (() => void) => {
    if (mode === null || typeof mode !== "object") {
      throw new TypeError("c-flow: 模式声明必须是对象");
    }
    const modeName = mode.name?.trim();
    if (typeof modeName !== "string" || modeName.length === 0) {
      throw new TypeError("c-flow: 模式声明缺少非空 name");
    }
    if (/\s/u.test(modeName)) {
      throw new TypeError(`c-flow: 模式名不能含空白（收到 ${modeName}）`);
    }
    const stages = normalizeStages(mode.stages);
    const build = mode.build;
    if (build !== undefined && typeof build !== "function") {
      throw new TypeError(`c-flow: 模式 ${modeName} 的 build 必须是函数`);
    }
    if (modeName === FREE_MODE) {
      throw new TypeError(
        `c-flow: 模式名 ${FREE_MODE} 是内置模式，不能重复登记`,
      );
    }
    const description = mode.description?.trim();
    const entry: ModeEntry = {
      view: {
        name: modeName,
        description:
          description === undefined || description.length === 0
            ? `固定模式 ${modeName}`
            : description,
        stages,
      },
      build,
    };
    modes.set(modeName, entry);
    let disposed = false;
    return (): void => {
      if (disposed) return;
      disposed = true;
      if (modes.get(modeName) === entry) modes.delete(modeName);
    };
  };

  /** 回滚: 先写日志, 再删后继节点, 目标节点置回 pending, 最后改元数据。 */
  const rollback = async (
    sessionId: string,
    nodeId: string,
  ): Promise<FlowStatus> => {
    const store = requireStore();
    const tree = await store.readTree(sessionId);
    if (tree === undefined) {
      throw new Error(`c-flow: 会话 ${sessionId} 还没有任务树，无法回滚`);
    }
    const target = findNode(tree.nodes, nodeId);
    if (target === undefined) {
      throw new Error(`c-flow: 节点 ${nodeId} 不在会话 ${sessionId} 的树里`);
    }
    const doomed = successorsOf(tree.nodes, tree.meta.rootId, nodeId);
    const targetAfter = withStatus(target, "pending", 0);
    const meta: FlowMeta = rollbackMeta(
      { ...tree.meta, nextLogSeq: tree.meta.nextLogSeq + 1 },
      target.id,
    );
    const log = makeLog(
      tree.meta,
      "rollback",
      target.id,
      ["nodes", "status", "retries", "currentNodeId"],
      `current=${tree.meta.currentNodeId},nodes=${tree.nodes.length},status=${target.status},retries=${target.retries}`,
      `current=${target.id},nodes=${tree.nodes.length - doomed.length},status=pending,retries=0`,
    );
    // 回滚期间正在跑的推进任务不再往树上写（DESIGN 第 3.3 节第 2 行）
    engine.abort(`回滚到节点 ${target.id}`);
    await store.commit(
      {
        log,
        deleteNodeIds: doomed.map((node) => node.id),
        nodes: [targetAfter],
        meta,
      },
      sessionId,
    );
    const nodesAfter = tree.nodes
      .filter((node) => !doomed.some((item) => item.id === node.id))
      .map((node) => (node.id === target.id ? targetAfter : node));
    await refreshChecklist(store, { meta, nodes: nodesAfter }, warner);
    engine.setMessage(`已回滚到节点 ${target.id}`);
    return await statusOf(sessionId);
  };

  /** 切换流程: 只写待用模式, 不动当前树（PLAN 第 7.10 节）。 */
  const switchMode = async (
    sessionId: string,
    modeName: string,
  ): Promise<{ readonly mode: string }> => {
    if (!modes.has(modeName)) {
      throw new Error(
        `c-flow: 模式 ${modeName} 未登记（已登记: ${[...modes.keys()].join(" / ")}）`,
      );
    }
    const store = requireStore();
    await store.savePendingMode(modeName, sessionId);
    return { mode: modeName };
  };

  /** 工具面 `c_flow_run` 的回执: 根节点、当前节点与循环状态。 */
  const summaryOf = async (
    sessionId: string,
  ): Promise<{
    readonly root: string | null;
    readonly rootNode: FlowNode | null;
    readonly currentNode: FlowNode | null;
    readonly loop: FlowLoopState;
  }> => {
    const store = storeOf();
    const tree =
      store === undefined ? undefined : await store.readTree(sessionId);
    if (tree === undefined) {
      return {
        root: null,
        rootNode: null,
        currentNode: null,
        loop: engine.loop(),
      };
    }
    return {
      root: tree.meta.rootId,
      rootNode: rootNode(tree.nodes) ?? null,
      currentNode:
        findNode(tree.nodes, tree.meta.currentNodeId) ??
        rootNode(tree.nodes) ??
        null,
      loop: engine.loop(),
    };
  };

  /** `cPush` 面（`continue` / `pause` 必须）。 */
  const requirePush = (): PushFace => {
    const push = readService<PushFace>(ctx, "cPush");
    if (push === undefined) {
      throw new Error(
        "c-flow: cPush 不可用，continue / pause 无法执行（推进状态归 c-push）",
      );
    }
    return push;
  };

  const service: CFlow = {
    register,
    decompose,
    status: async (input?: FlowStatusInput): Promise<FlowStatus> => {
      const sessionId = requireSessionId(input?.sessionId);
      noteSession(sessionId);
      return await statusOf(sessionId, input?.rootId);
    },
    select,
  };

  /** 工具面的三个动作（服务面与命令面共用同一批实现）。 */
  const toolApi: FlowToolApi = {
    run: async (action, input, sessionId) => {
      const sid = requireSessionId(sessionId);
      noteSession(sid);
      if (action === "continue") {
        requirePush().advance();
        engine.setPaused(false);
      } else if (action === "pause") {
        requirePush().pause();
        engine.setPaused(true);
      } else {
        const goal = input["goal"];
        await startRoot(
          sid,
          FREE_MODE,
          typeof goal === "string" ? goal : undefined,
        );
      }
      return await summaryOf(sid);
    },
    decompose: async (input, sessionId) => {
      const sid = requireSessionId(sessionId);
      noteSession(sid);
      const nodes = Array.isArray(input["nodes"])
        ? (input["nodes"] as readonly FlowNodeSpec[])
        : undefined;
      const result = await decompose({
        ...(typeof input["parentId"] === "string"
          ? { parentId: input["parentId"] }
          : {}),
        ...(typeof input["mode"] === "string" ? { mode: input["mode"] } : {}),
        ...(typeof input["task"] === "string" ? { task: input["task"] } : {}),
        ...(nodes === undefined ? {} : { nodes }),
        sessionId: sid,
      });
      return {
        rootId: result.rootId,
        parentId: result.parentId,
        nodes: result.nodes,
      };
    },
    status: async (input, sessionId) => {
      const sid = requireSessionId(sessionId);
      noteSession(sid);
      const rootId =
        typeof input["rootId"] === "string" ? input["rootId"] : undefined;
      const status = await statusOf(sid, rootId);
      return {
        tree: status.tree,
        loop: status.loop,
        stages: status.stages,
        logs: status.logs,
      };
    },
  };

  const commandApi: FlowCommandApi = {
    currentSessionId: () => lastSessionId,
    status: async (sessionId) => await statusOf(sessionId),
    rollback: async (nodeId, sessionId) => await rollback(sessionId, nodeId),
    switchMode: async (mode, sessionId) => await switchMode(sessionId, mode),
    modeNames: () => [...modes.keys()],
  };

  // 服务面挂载: cordis provide 优先, 极简 ctx 退回直接属性挂载
  const provideFn = record["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cFlow",
        service,
      );
    } catch (error) {
      warner.warn(`服务面 cFlow 注册失败：${String(error)}`);
    }
  } else {
    try {
      record["cFlow"] = service;
    } catch (error) {
      warner.warn(`服务面 cFlow 注册失败：${String(error)}`);
    }
  }

  const disposers: Array<() => void> = [];
  let disposed = false;

  // 回合末触发: c-cascade 的 turn/end（notify）
  const cascade = readService<CascadeFace>(ctx, "cCascade");
  if (cascade === undefined) {
    warner.warnOnce(
      "cCascade-missing",
      "cCascade 不可用，回合末自动推进不可用（仍可由 c_flow_run continue 触发首个回合）",
    );
  } else {
    try {
      disposers.push(
        asDisposer(
          cascade.subscribe("turn/end", "notify", (...args: unknown[]) => {
            noteSession(sessionIdOf(args));
            engine.onTurnEnd(args);
          }),
        ),
      );
    } catch (error) {
      warner.warnOnce(
        "cascade-subscribe",
        `订阅 turn/end 失败，回合末自动推进不可用：${String(error)}`,
      );
    }
  }

  // 阶段门禁: 只注册一次, 阶段属性从树里现读
  disposers.push(
    registerGate(ctx, {
      currentNodeOf: async (sessionId) => {
        const sid = normalizeSessionId(sessionId) ?? lastSessionId;
        if (sid === undefined) return undefined;
        const store = storeOf();
        if (store === undefined) return undefined;
        try {
          const tree = await store.readTree(sid);
          if (tree === undefined) return undefined;
          return (
            findNode(tree.nodes, tree.meta.currentNodeId) ??
            rootNode(tree.nodes)
          );
        } catch {
          return undefined;
        }
      },
      warner,
    }),
  );

  /** 登记工具与命令: 缺面时等宿主 `ready` 再重试一次。 */
  const registerFaces = (): void => {
    const toolWarn = (message: string): void =>
      warner.warnOnce("cTool-register", message);
    const commandWarn = (message: string): void =>
      warner.warnOnce("cCommand-register", message);
    const tools = registerFlowTools(ctx, toolApi, toolWarn);
    if (tools.registered) {
      disposers.push(tools.dispose);
    } else if (tools.reason === "missing") {
      retryOnReady(() => {
        const retry = registerFlowTools(ctx, toolApi, toolWarn);
        if (retry.registered) disposers.push(retry.dispose);
      });
    }
    const commands = registerFlowCommands(ctx, commandApi, commandWarn);
    if (commands.registered) {
      disposers.push(commands.dispose);
    } else if (commands.reason === "missing") {
      retryOnReady(() => {
        const retry = registerFlowCommands(ctx, commandApi, commandWarn);
        if (retry.registered) disposers.push(retry.dispose);
      });
    }
  };

  /** 挂一次 `ready` 钩子（无该钩子时上面的告警就是全部降级路径）。 */
  const retryOnReady = (callback: () => void): void => {
    const on = record["on"];
    if (typeof on !== "function") return;
    try {
      const undo = (on as (event: string, handler: () => void) => unknown).call(
        ctx,
        "ready",
        () => {
          if (disposed) return;
          callback();
        },
      );
      if (typeof undo === "function") disposers.push(asDisposer(undo));
    } catch {
      // 无 ready 钩子: 只告警
    }
  };

  registerFaces();

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    engine.abort("插件卸载");
    for (const undo of disposers.splice(0).reverse()) {
      try {
        undo();
      } catch {
        // 单项撤销失败不影响其余项与状态复位
      }
    }
    engine.reset();
    modes.clear();
    cachedStore = undefined;
    cachedMemory = undefined;
    lastSessionId = undefined;
  };

  if (!attachEffect(ctx, dispose)) {
    warner.warnOnce(
      "effect-missing",
      "ctx.effect 不可用，卸载不会随插件自动发生（请调用 apply 返回的退出函数）",
    );
  }
  return dispose;
}
