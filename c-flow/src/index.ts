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

import { refreshChecklist, refreshChecklistFor } from "./checklist.ts";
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
import {
  isSideSession,
  isSubagentSession,
  readAgentsRegistry,
  readHostFaces,
  sessionIdOf,
} from "./hosts.ts";
import type { RunFace } from "./executor.ts";
import { nextRootId, rootIdOf } from "./ids.ts";
import { createStore, normalizeSessionId } from "./store.ts";
import type { FlowStore, FlowTree } from "./store.ts";
import {
  assertNodeSpec,
  buildNode,
  childrenOf,
  currentTaskOf,
  findNode,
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
  FlowNodeStatus,
  FlowSelectInput,
  FlowSelectResult,
  FlowStageDecl,
  FlowStatus,
  FlowTreeStatus,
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
  FlowTreeStatus,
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
    event: "turn/end" | "session/created",
    kind: "notify",
    callback: (...args: unknown[]) => void,
    options?: { readonly ctx?: unknown },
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
    const note = decl.note?.trim() ?? "";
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
      ...(note.length === 0 ? {} : { note }),
    };
  });
}

/**
 * 阶段骨架: 固定模式的每个阶段一个子节点（挂在被分解的节点下）。
 *
 * 阶段子节点按语义验收, 验收标准取该阶段的 `accept` 文本（为空取阶段名）; 同父顺序按阶段
 * `order` 升序依次给 1..N; 阶段归属取阶段声明, 因此只读阶段的门禁随子节点继承。
 */
function stageChildren(
  parent: FlowNode,
  stages: readonly FlowStageDecl[],
): readonly FlowNodeSpec[] {
  const ordered = [...stages].sort((left, right) => left.order - right.order);
  return ordered.map((decl) => {
    const accept = decl.accept?.trim() ?? "";
    return {
      goal: `${parent.goal} / ${decl.name}`,
      acceptKind: "semantic" as const,
      acceptCriteria: accept.length === 0 ? decl.name : accept,
      stage: toNodeStage(decl),
    };
  });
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
      cachedStore = createStore(memory as Parameters<typeof createStore>[0], {
        stagesKeep: resolved.stagesKeep,
        logsKeep: resolved.logsKeep,
      });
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
    getAgents: () => readAgentsRegistry(ctx),
    getPush: () => readService<PushFace>(ctx, "cPush"),
    getGuide: () => readService<GuideFace>(ctx, "cGuide"),
    now: () => Date.now(),
  });

  /**
   * 组装 `status` 的数据（服务面、工具面与命令面同源）。
   *
   * 会话没有树时抛明示例外（不返回空壳状态, 避免被读成「树是空的」）。
   * 返回全部树：活跃树（`meta.rootId`）带整棵节点, 已完成的树只给目标、状态与计数。
   */
  const statusOf = async (
    sessionId: string,
    rootId?: string,
  ): Promise<FlowStatus> => {
    const store = requireStore();
    const meta = await store.readMeta(sessionId);
    const groups = await store.readTrees(sessionId);
    if (meta === undefined || groups.length === 0) {
      throw new Error(`c-flow: 会话 ${sessionId} 还没有任务树`);
    }
    const active = groups.find((group) => group.rootId === meta.rootId);
    if (active === undefined) {
      throw new Error(
        `c-flow: 会话 ${sessionId} 的活跃树 ${meta.rootId} 不在存续数据里`,
      );
    }
    if (rootId !== undefined && rootId !== meta.rootId) {
      throw new Error(
        `c-flow: 根节点 ${rootId} 不是会话 ${sessionId} 的活跃树（活跃根是 ${meta.rootId}）`,
      );
    }
    const [allStages, allLogs] = await Promise.all([
      store.readStages(sessionId),
      store.readLogs(sessionId),
    ]);
    // 阶段记录与日志只回活跃树那部分（按 nodeId 归树; 无 nodeId 的日志算活跃树）
    const belongsToActive = (nodeId: string | undefined): boolean =>
      nodeId === undefined || rootIdOf(nodeId) === meta.rootId;
    const stages = allStages.filter((record) => belongsToActive(record.nodeId));
    const logs = allLogs.filter((log) => belongsToActive(log.nodeId));
    // 当前任务按活跃树现算; 整树完成时回落到游标（保留末节点）
    const current =
      currentTaskOf(active.nodes, meta.rootId) ??
      findNode(active.nodes, meta.currentNodeId) ??
      rootNode(active.nodes);
    const loop = engine.loop();
    const pending = unfinished(active.nodes, meta.rootId);
    const trees: FlowTreeStatus[] = groups
      .map((group) => {
        const root = rootNode(group.nodes);
        const isActive = group.rootId === meta.rootId;
        const doneCount = group.nodes.filter(
          (node) => node.status === "done",
        ).length;
        return {
          rootId: group.rootId,
          goal: root?.goal ?? "",
          status: root?.status ?? "pending",
          active: isActive,
          createdAt: root?.createdAt ?? 0,
          ...(isActive && meta.mode !== undefined ? { mode: meta.mode } : {}),
          nodeCount: group.nodes.length,
          doneCount,
          nodes: preorder(group.nodes, group.rootId),
        };
      })
      .sort((left, right) => {
        if (left.active !== right.active) return left.active ? -1 : 1;
        return right.createdAt - left.createdAt;
      });
    return {
      trees,
      ...(meta.mode === undefined ? {} : { mode: meta.mode }),
      currentNodeId: current?.id ?? meta.currentNodeId,
      currentGoal: current?.goal ?? "",
      currentNode: current ?? null,
      pending,
      loop,
      paused: loop.paused,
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

  /**
   * 起根: 建自由根节点并落盘（唯一建根入口, 由 `c_flow_run new` 调）。
   *
   * 一个会话只许一个**活跃**树, 已完成的树留在 S 级、数量不限（用户 2026-12-14 裁定）:
   * 活跃树（`meta.rootId`）的根未完成时起根报错; 根已完成时按已有根 id 递增出新根
   * （`root` → `root2` → `root3`…）, 旧树的节点、阶段记录与日志原样保留。
   */
  const startRoot = async (
    sessionId: string,
    task: string | undefined,
  ): Promise<FlowDecomposeResult> => {
    const store = requireStore();
    const existing = await store.readTree(sessionId);
    const groups = await store.readTrees(sessionId);
    if (existing !== undefined) {
      const previousRoot = rootNode(existing.nodes);
      if (previousRoot !== undefined && previousRoot.status !== "done") {
        const pending = unfinished(existing.nodes, existing.meta.rootId).length;
        throw new Error(
          `c-flow: 会话 ${sessionId} 已有活跃任务树（根 ${existing.meta.rootId}，尚有 ${pending} 个未完成节点）；分解任务请用 c_flow_decompose`,
        );
      }
    }
    const rootId = nextRootId(groups.map((group) => group.rootId));
    const taskText = task?.trim() ?? "";
    const goalText = taskText.length === 0 ? FREE_ROOT_GOAL : taskText;
    const createdAt = Date.now();
    const root = buildNode({ goal: goalText }, null, 1, createdAt, rootId);
    const meta: FlowMeta = {
      rootId: root.id,
      currentNodeId: root.id,
      createdAt,
      // 阶段记录与日志的键是全局序号: 起新树接着上一棵树的游标走, 不回头
      nextStageSeq: existing?.meta.nextStageSeq ?? 1,
      nextLogSeq: existing?.meta.nextLogSeq ?? 1,
    };
    const log = makeLog(
      meta,
      "create",
      root.id,
      ["rootId", "goal", "nodes"],
      "",
      `root=${root.id},goal=${root.goal},nodes=1`,
    );
    const metaAfter: FlowMeta = { ...meta, nextLogSeq: meta.nextLogSeq + 1 };
    const created: readonly FlowNode[] = [root];
    await store.commit({ log, nodes: created, meta: metaAfter }, sessionId);
    await refreshChecklist(store, { meta: metaAfter, nodes: created }, warner);
    // 建根后一律先停住推进: 模型选「完成」经 continue 才开推进（裁定第 12 条）
    requirePush().pause();
    engine.setPaused(true);
    engine.setMessage(
      `已建根 ${root.id}，推进已暂停（c_flow_run continue 开启）`,
    );
    // 进入根节点: 投一条进入提示（用户 2026-12-14 裁定, 投递补齐建树这一处）
    engine.announceEntry(created, root);
    return { rootId: root.id, parentId: null, nodes: created };
  };

  /**
   * 分解: 在当前任务节点下追加子节点, 并把当前任务前移到第一个新子节点。
   *
   * 子节点一律继承父节点的阶段归属（不做显式声明）; 父节点自身状态与验收声明都不动
   * —— 它的验收仍在子节点全部 `done` 之后由推进触发。
   */
  const decomposeUnder = async (
    sessionId: string,
    tree: FlowTree,
    parent: FlowNode,
    specs: readonly FlowNodeSpec[],
    modeName: string | undefined,
  ): Promise<FlowDecomposeResult> => {
    const store = requireStore();
    if (specs.length === 0) {
      throw new TypeError("c-flow: 分解至少给一个子节点（nodes 为空）");
    }
    let order = maxChildOrder(tree.nodes, parent.id);
    const createdAt = Date.now();
    const created: FlowNode[] = [];
    for (const spec of specs) {
      order += 1;
      const inherited: FlowNodeSpec =
        parent.stage === undefined ? spec : { ...spec, stage: parent.stage };
      created.push(buildNode(inherited, parent.id, order, createdAt));
    }
    const first = created[0];
    const meta: FlowMeta = {
      ...tree.meta,
      ...(modeName === undefined || tree.meta.mode !== undefined
        ? {}
        : { mode: modeName }),
      currentNodeId: first === undefined ? parent.id : first.id,
      nextLogSeq: tree.meta.nextLogSeq + 1,
    };
    const log = makeLog(
      tree.meta,
      "expand",
      parent.id,
      ["children", "currentNodeId"],
      `children=${tree.nodes.filter((node) => node.parentId === parent.id).length},current=${tree.meta.currentNodeId}`,
      `children=${tree.nodes.filter((node) => node.parentId === parent.id).length + created.length},current=${meta.currentNodeId}`,
    );
    await store.commit({ log, nodes: created, meta }, sessionId);
    const nodesAfter = [...tree.nodes, ...created];
    await refreshChecklist(store, { meta, nodes: nodesAfter }, warner);
    // 进入首个子节点: 投一条进入提示（用户 2026-12-14 裁定, 投递补齐分解这一处）
    if (first !== undefined) engine.announceEntry(nodesAfter, first);
    return { rootId: meta.rootId, parentId: parent.id, nodes: created };
  };

  /**
   * 校验分解声明: 每个子任务都要显式声明验收方式, 且不接受显式阶段归属。
   *
   * 机械验收要带 `acceptCommand`, 语义验收要带 `acceptCriteria`（可另带 `acceptCommand` 作验收前
   * 先跑的证据命令）; 缺声明、只给 `skipped`、声明不完整都整次拒绝（裁定第 21 条）, 避免分解出
   * 无法验收的子任务。
   */
  const assertChildSpecs = (specs: readonly FlowNodeSpec[]): void => {
    specs.forEach((spec, index) => {
      const label = `第 ${index + 1} 项（${spec.goal.trim()}）`;
      if (spec.stage !== undefined) {
        throw new TypeError(
          `c-flow: 子任务${label}不接受显式 stage（阶段归属继承当前任务）`,
        );
      }
      if (spec.acceptKind === "mechanical") {
        if ((spec.acceptCommand?.trim() ?? "").length === 0) {
          throw new TypeError(
            `c-flow: 子任务${label}声明 mechanical 验收但没有 acceptCommand`,
          );
        }
        return;
      }
      if (spec.acceptKind === "semantic") {
        if ((spec.acceptCriteria?.trim() ?? "").length === 0) {
          throw new TypeError(
            `c-flow: 子任务${label}声明 semantic 验收但没有 acceptCriteria`,
          );
        }
        return;
      }
      throw new TypeError(
        `c-flow: 子任务${label}必须显式声明 acceptKind 为 mechanical（带 acceptCommand）或 semantic（带 acceptCriteria）`,
      );
    });
  };

  /**
   * 服务面 `decompose`: 在当前任务下挂子节点（阶段骨架或显式子任务）。
   *
   * 只能分解当前任务（裁定第 10 与 19 条）: `parentId` 缺省取当前任务, 显式指向别的节点
   * 一律拒绝。带 `mode` 时按模式阶段表建阶段骨架, 带 `nodes` 时按声明建子任务, 两者不可
   * 同时给。不给 `parentId` 也不给 `mode` 时, 取 `switch` 留下的待用模式。
   */
  const decompose = async (
    input: FlowDecomposeInput,
  ): Promise<FlowDecomposeResult> => {
    const sessionId = requireSessionId(input.sessionId);
    noteSession(sessionId);
    const specs = (input.nodes ?? []).map((spec, index) =>
      assertNodeSpec(spec, index),
    );
    const store = requireStore();
    const tree = await store.readTree(sessionId);
    if (tree === undefined) {
      throw new Error(
        `c-flow: 会话 ${sessionId} 还没有任务树，分解前先用 c_flow_run new 起根`,
      );
    }
    const current =
      currentTaskOf(tree.nodes, tree.meta.rootId) ??
      findNode(tree.nodes, tree.meta.currentNodeId) ??
      rootNode(tree.nodes);
    if (current === undefined) {
      throw new Error(`c-flow: 会话 ${sessionId} 的任务树里没有节点，无法分解`);
    }
    const parentId = input.parentId?.trim() ?? current.id;
    if (parentId !== current.id) {
      throw new Error(
        `c-flow: 只能分解当前任务 ${current.id}（收到 ${input.parentId ?? ""}）`,
      );
    }
    const pending =
      input.parentId === undefined && input.mode === undefined
        ? await store.readPendingMode(sessionId)
        : undefined;
    const modeName = input.mode ?? pending;
    if (modeName !== undefined) {
      if (specs.length > 0) {
        throw new TypeError("c-flow: 模式分解按阶段表建骨架，不能同时给 nodes");
      }
      const entry = modes.get(modeName);
      if (entry === undefined) {
        throw new Error(
          `c-flow: 模式 ${modeName} 未登记（已登记: ${[...modes.keys()].join(" / ")}）`,
        );
      }
      if (entry.view.stages.length === 0) {
        throw new TypeError(
          `c-flow: 模式 ${modeName} 没有阶段声明，无法建阶段骨架（自由分解请直接给 nodes）`,
        );
      }
      return await decomposeUnder(
        sessionId,
        tree,
        current,
        stageChildren(current, entry.view.stages),
        modeName,
      );
    }
    if (specs.length === 0) {
      throw new TypeError(
        "c-flow: 分解要么给 mode（建阶段骨架）, 要么给 nodes（子任务列表）",
      );
    }
    assertChildSpecs(specs);
    return await decomposeUnder(sessionId, tree, current, specs, undefined);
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

  /**
   * 人工把某个节点置为指定状态（`flow set`; 用户 2026-12-14 裁定）。
   *
   * 越过自动判据（有未完成子节点也能置 `done`, 由回执注明）; 不写阶段记录; 追加一条
   * `advance` 日志且字段带 `source=manual`; 置 `pending` 清重试计数; 置 `failed` / `blocked`
   * 同时暂停推进; 刷新清单; 不动 `currentNodeId`（当前任务仍按树现算）。
   */
  const setNodeStatus = async (
    sessionId: string,
    nodeId: string,
    state: FlowNodeStatus,
  ): Promise<{
    readonly status: FlowStatus;
    readonly unfinishedChildren: number;
  }> => {
    const store = requireStore();
    const tree = await store.readTree(sessionId);
    if (tree === undefined) {
      throw new Error(
        `c-flow: 会话 ${sessionId} 还没有任务树，无法设置节点状态`,
      );
    }
    const target = findNode(tree.nodes, nodeId);
    if (target === undefined) {
      throw new Error(`c-flow: 节点 ${nodeId} 不在会话 ${sessionId} 的树里`);
    }
    const unfinishedChildren = childrenOf(tree.nodes, target.id).filter(
      (node) => node.status !== "done",
    ).length;
    const retries = state === "pending" ? 0 : target.retries;
    const nodeAfter = withStatus(target, state, retries);
    const meta: FlowMeta = {
      ...tree.meta,
      nextLogSeq: tree.meta.nextLogSeq + 1,
    };
    const log = makeLog(
      tree.meta,
      "advance",
      target.id,
      ["status", "retries", "source"],
      `status=${target.status},retries=${target.retries}`,
      `status=${state},retries=${retries},source=manual`,
    );
    await store.commit({ log, nodes: [nodeAfter], meta }, sessionId);
    const nodesAfter = tree.nodes.map((node) =>
      node.id === target.id ? nodeAfter : node,
    );
    await refreshChecklist(store, { meta, nodes: nodesAfter }, warner);
    if (state === "failed" || state === "blocked") {
      engine.setPaused(true);
      const push = readService<PushFace>(ctx, "cPush");
      if (push === undefined) {
        warner.warnOnce(
          "cPush-missing",
          "cPush 不可用，人工置终态后无法暂停心跳（节点状态仍已落盘）",
        );
      } else {
        try {
          push.pause();
        } catch (error) {
          warner.warnOnce(
            "cPush-pause",
            `cPush.pause 调用失败: ${String(error)}`,
          );
        }
      }
    }
    engine.setMessage(`节点 ${target.id} 已人工置为 ${state}`);
    return { status: await statusOf(sessionId), unfinishedChildren };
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
        currentTaskOf(tree.nodes, tree.meta.rootId) ??
        findNode(tree.nodes, tree.meta.currentNodeId) ??
        rootNode(tree.nodes) ??
        null,
      loop: engine.loop(),
    };
  };

  /**
   * `continue` 前把停住的当前任务置回待验收（用户指令驱动的重试, 裁定第 14 条）。
   *
   * 只处理 `failed` / `blocked`: 写一次节点变更（状态置回 `pending`、重试计数清零）并记一条
   * `advance` 日志, 随后的推进即按普通 `pending` 节点跑执行后端与验收。
   */
  const resetStoppedCurrent = async (sessionId: string): Promise<boolean> => {
    const store = storeOf();
    if (store === undefined) return false;
    const tree = await store.readTree(sessionId);
    if (tree === undefined) return false;
    const current = currentTaskOf(tree.nodes, tree.meta.rootId);
    if (
      current === undefined ||
      (current.status !== "failed" && current.status !== "blocked")
    ) {
      return false;
    }
    const nodeAfter = withStatus(current, "pending", 0);
    const meta: FlowMeta = {
      ...tree.meta,
      currentNodeId: current.id,
      nextLogSeq: tree.meta.nextLogSeq + 1,
    };
    const log = makeLog(
      tree.meta,
      "advance",
      current.id,
      ["status", "retries"],
      `status=${current.status},retries=${current.retries}`,
      "status=pending,retries=0",
    );
    await store.commit({ log, nodes: [nodeAfter], meta }, sessionId);
    const nodesAfter = tree.nodes.map((node) =>
      node.id === current.id ? nodeAfter : node,
    );
    await refreshChecklist(store, { meta, nodes: nodesAfter }, warner);
    engine.setMessage(`当前任务 ${current.id} 已置回待验收，重跑一次`);
    return true;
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
        // 回滚置上的中止位在这里清掉: continue 是用户明确的「恢复推进」（裁定第 12 条）
        engine.clearAbort();
        // 先按「用户要求重跑」处理停住的当前任务, 再开启推进
        const retried = await resetStoppedCurrent(sid);
        requirePush().advance();
        engine.setPaused(false);
        if (!retried) engine.setMessage("推进已开启（c_flow_run continue）");
      } else if (action === "pause") {
        requirePush().pause();
        engine.setPaused(true);
      } else {
        const goal = input["goal"];
        await startRoot(sid, typeof goal === "string" ? goal : undefined);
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
        trees: status.trees,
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
    setNodeStatus: async (nodeId, state, sessionId) =>
      await setNodeStatus(sessionId, nodeId, state),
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

  // 回合末门闸: 登记到 c-push, 回合末注入前先等本轮推进结算（验收 / 停住判定完成）;
  // 旧 cPush 没有 registerTurnEndGate 时静默跳过, 退回旧注入时序。
  // 装配时 cPush 尚未就绪的装配顺序下, 首次回合末再补登记（c-push 的周期延后一拍微任务,
  // 能等到本回调同步登记的门闸）。
  let gateDispose: (() => void) | undefined;
  const registerTurnEndGate = (): void => {
    if (disposed || gateDispose !== undefined) return;
    const push = readService<PushFace>(ctx, "cPush");
    if (push?.registerTurnEndGate === undefined) return;
    try {
      gateDispose = push.registerTurnEndGate(() => engine.whenSettled());
    } catch (error) {
      warner.warnOnce(
        "cPush-gate",
        `登记回合末门闸失败（退回旧注入时序）: ${String(error)}`,
      );
    }
  };
  registerTurnEndGate();

  // 回合末触发与会话初始化: c-cascade 的 turn/end、session/created（notify）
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
          cascade.subscribe(
            "turn/end",
            "notify",
            (...args: unknown[]) => {
              // 先补登记门闸再交推进: c-push 的回合末周期已延后一拍微任务
              registerTurnEndGate();
              noteSession(sessionIdOf(args));
              engine.onTurnEnd(args);
            },
            { ctx },
          ),
        ),
      );
    } catch (error) {
      warner.warnOnce(
        "cascade-subscribe",
        `订阅 turn/end 失败，回合末自动推进不可用：${String(error)}`,
      );
    }
    try {
      disposers.push(
        asDisposer(
          cascade.subscribe(
            "session/created",
            "notify",
            (session: unknown) => {
              if (disposed) return;
              if (isSubagentSession(session) || isSideSession(session)) return;
              const sessionId = sessionIdOf([session]);
              if (sessionId === undefined) return;
              noteSession(sessionId);
              void refreshChecklistFor(storeOf(), sessionId, warner);
            },
            { ctx },
          ),
        ),
      );
    } catch (error) {
      warner.warnOnce(
        "cascade-session-subscribe",
        `订阅 session/created 失败，会话初始化保持位不可用：${String(error)}`,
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
            currentTaskOf(tree.nodes, tree.meta.rootId) ??
            findNode(tree.nodes, tree.meta.currentNodeId) ??
            rootNode(tree.nodes)
          );
        } catch {
          return undefined;
        }
      },
      warner,
      readonlyShellAllow: resolved.readonlyShellAllow,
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

  // 装配期种子: cMemory 可用时先写常驻提示; 缺面则由 ready 补写一次（仍不可用则由会话初始化兜底）
  let checklistSeeded = false;
  const seedInitialChecklist = (): void => {
    if (disposed || checklistSeeded) return;
    const store = storeOf();
    if (store === undefined) return;
    checklistSeeded = true;
    void refreshChecklist(store, undefined, warner);
  };

  registerFaces();
  seedInitialChecklist();
  if (!checklistSeeded) retryOnReady(seedInitialChecklist);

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
    try {
      gateDispose?.();
    } catch {
      // 门闸注销失败不影响其余项与状态复位
    }
    gateDispose = undefined;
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
