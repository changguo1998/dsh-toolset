/**
 * c-flow 推进任务: 回合末触发、串行标记、一次推进一个节点、中止路径与两条终态。
 *
 * 职责: 经 `cCascade.subscribe("turn/end", "notify", …)` 拿时机（只认根会话, 跳过子代理与 side
 *   会话）, 置 `inFlight` 串行标记后跑一次推进 —— 刷新清单 → 执行后端 → 验收 → 写阶段记录与
 *   变更日志 → 节点状态与当前节点 → 刷新清单; 打回按 `maxRetries` 比较, 达上限与执行后端运行
 *   失败两条终态各自 `cPush.pause()` 停住; 可选面缺失标 `blocked` 且不推进。
 *   终态（整树完成 / blocked / failed / 当前任务已停住）不再登记一次性提示: 停住 / 完成说明
 *   追加进保持位（`refreshChecklist` 的 `notice`）并 `dropNote()`, 配合 c-push 回合末门闸
 *   实现零收尾回合; 非终态的进入节点 / 打回提示仍经 c-guide 一次性规则。
 *   对外提供 `whenSettled()` 供装配层登记到 c-push 的回合末门闸, 等本轮推进结算后再注入。
 * 边界: 不接管 c-push 的推进状态（只调 `advance` / `pause` / `status`, `c-flow/PLAN.md`
 *   第 7.4 节）; 不判活干得对不对（验收在 `c-flow/src/accept.ts`）; 不缓存任务树（每次现读）。
 * 中止: 卸载与 `flow rollback` 置中止位, 每次写节点与元数据前检查一次
 *   （`c-flow/DESIGN.md` 第 3.3 节）。
 */

import { acceptNode, stageNameOf } from "./accept.ts";
import type { AcceptDeps, AcceptOutcome } from "./accept.ts";
import {
  NODE_ORDER_LINE,
  refreshChecklist,
  refreshChecklistFor,
} from "./checklist.ts";
import type { RunFace } from "./executor.ts";
import { runBackend } from "./executor.ts";
import type { AgentsRegistryFace, HostFaces } from "./hosts.ts";
import {
  isSideSession,
  isSubagentSession,
  resolveParent,
  sessionIdOf,
} from "./hosts.ts";
import type { Warner } from "./log.ts";
import type { FlowStore, FlowTree } from "./store.ts";
import {
  advanceCurrent,
  childrenOf,
  currentTaskOf,
  findNode,
  rootNode,
  withRetries,
  withStatus,
} from "./tree.ts";
import type {
  FlowChangeLog,
  FlowLoopMode,
  FlowLoopState,
  FlowMeta,
  FlowNode,
  FlowStageRecord,
  ResolvedFlowConfig,
} from "./types.ts";

/** `cPush` 的结构面（只取 `advance` / `pause` / `status` 与可选门闸登记; 与 `CPush` 结构兼容）。 */
export interface PushFace {
  /** 开启自动推进。 */
  advance(): void;
  /** 暂停自动推进。 */
  pause(): void;
  /** 只读快照（本包只读 `mode`）。 */
  status(): { readonly mode: "paused" | "automatic" };
  /**
   * 登记回合末前置门闸（新 cPush 提供; 旧面缺失时静默跳过登记, 退回旧注入时序）。
   * 门闸在本轮推进结算后 resolve, c-push 据此在注入前复查模式。
   */
  registerTurnEndGate?(gate: () => void | Promise<void>): () => void;
}

/** `cGuide` 的结构面（只取 `register`; 与 `CGuide` 结构兼容）。 */
export interface GuideFace {
  /** 登记一条注入规则。 */
  register(rule: {
    readonly id: string;
    readonly match: string | readonly string[];
    readonly nodes: readonly string[];
    readonly text: string;
    readonly delivery?: string;
    readonly timesPerTurn?: number;
  }): { readonly id: string; dispose(): void };
}

/** 推进任务的依赖（各面按调用时现取, 缺面由引擎降级）。 */
export interface EngineDeps {
  /** 告警去重面。 */
  readonly warner: Warner;
  /** 归一后的配置。 */
  readonly config: ResolvedFlowConfig;
  /** 存续层（`cMemory` 缺面时回 `undefined`）。 */
  readonly getStore: () => FlowStore | undefined;
  /** `cRun` 面。 */
  readonly getRun: () => RunFace | undefined;
  /** 两个宿主可选面。 */
  readonly getHosts: () => HostFaces;
  /** 宿主 `ctx.agents` 面（`turn/end` 实参不带 `agent` 时取父 agent 的回退入口; 缺省视为缺面）。 */
  readonly getAgents?: (() => AgentsRegistryFace | undefined) | undefined;
  /** `cPush` 面。 */
  readonly getPush: () => PushFace | undefined;
  /** `cGuide` 面。 */
  readonly getGuide: () => GuideFace | undefined;
  /** 读钟（Unix 毫秒）。 */
  readonly now: () => number;
}

/** 一次推进的结论。 */
export type AdvanceResult =
  | { readonly kind: "skipped"; readonly reason: string }
  | {
      readonly kind: "advanced";
      readonly nodeId: string;
      readonly nextNodeId: string | null;
    }
  | {
      readonly kind: "retried";
      readonly nodeId: string;
      readonly retries: number;
    }
  | {
      readonly kind: "failed";
      readonly nodeId: string;
      readonly reason: string;
    }
  | {
      readonly kind: "blocked";
      readonly nodeId: string;
      readonly reason: string;
    }
  | { readonly kind: "aborted"; readonly reason: string };

/** 推进任务句柄。 */
export interface FlowEngine {
  /** 是否正在跑推进任务（串行标记）。 */
  inFlight(): boolean;
  /**
   * 等当前推进结算: 有在跑（或刚由本回合末触发）的推进时等它完成; 空闲时立即 resolve。
   * 装配层把它登记为 c-push 的回合末门闸, 让注入晚于验收 / 停住判定。
   */
  whenSettled(): Promise<void>;
  /** 当前循环状态（`loop` 命令与 `status` 读它）。 */
  loop(): FlowLoopState;
  /** 记一次暂停/开启的结果（由服务面 `continue` / `pause` 与终态处调）。 */
  setPaused(paused: boolean): void;
  /** 记状态行（工具面与命令面跳过时用）。 */
  setMessage(message: string): void;
  /** 置中止位（卸载与回滚）。 */
  abort(reason: string): void;
  /** 清中止位（回滚后由 `continue` 调用, 恢复回合末推进）。 */
  clearAbort(): void;
  /** 复位中止位与易失状态（重新 `apply` 后恒为未中止）。 */
  reset(): void;
  /** 收一次 `turn/end` 实参并按需起推进任务（不排队、不合并）。 */
  onTurnEnd(args: readonly unknown[]): void;
  /** 推进一个节点（引擎内部与用例直调）。 */
  advance(sessionId: string, parent: unknown): Promise<AdvanceResult>;
  /** 投一条进入节点提示（建树后首节点、分解后首子节点用; 形态由子节点数现判）。 */
  announceEntry(nodes: readonly FlowNode[], node: FlowNode): void;
}

/** 组装一条变更日志。 */
function changeLog(
  seq: number,
  at: number,
  action: FlowChangeLog["action"],
  nodeId: string | undefined,
  fields: readonly string[],
  before: string,
  after: string,
): FlowChangeLog {
  return {
    seq,
    at,
    action,
    ...(nodeId === undefined ? {} : { nodeId }),
    fields,
    before,
    after,
  };
}

/** 替换数组里的一个节点（其余原样）。 */
function replaceNode(
  nodes: readonly FlowNode[],
  node: FlowNode,
): readonly FlowNode[] {
  return nodes.map((item) => (item.id === node.id ? node : item));
}

/** 节点进入形态: 叶子（可再拆分）与父节点验收轮（子任务已全部完成, 该做验收）。 */
export type EntryRole = "leaf" | "parent";

/**
 * 进入节点的提示文案（用户 2026-12-14 裁定）: 目标 + 阶段文案 + 验收口径 + 分支行 + 推进顺序约束
 * （末行与常驻清单共用 `NODE_ORDER_LINE`）。
 *
 * 阶段名与执行规划首条都不再进提示; 阶段文案来自模式声明（`FlowNodeStage.note`, 纯静态串,
 * 不做占位符替换）, 无阶段归属的自由分解节点不出这段。
 */
export function enterNote(node: FlowNode, role: EntryRole): string {
  const lines = [`进入节点 ${node.id}：${node.goal}`];
  const stageNote = node.stage?.note?.trim() ?? "";
  if (stageNote.length > 0) lines.push(stageNote);
  if (node.acceptCommand !== undefined) {
    lines.push(`验收命令：${node.acceptCommand}`);
  }
  if (node.acceptCriteria !== undefined) {
    lines.push(`验收标准：${node.acceptCriteria}`);
  }
  lines.push(role === "leaf" ? LEAF_ENTRY_LINE : PARENT_ENTRY_LINE);
  lines.push(NODE_ORDER_LINE);
  return lines.join("\n");
}

/** 叶子分支行: 先判断能否拆分, 不能拆分才按验收口径执行。 */
export const LEAF_ENTRY_LINE =
  "先判断本节点能否拆分：能拆分就用 c_flow_decompose 拆分当前节点；不能拆分就按上面的验收口径执行。";

/** 父节点验收轮分支行: 子任务已全部完成, 现在做验收工作。 */
export const PARENT_ENTRY_LINE =
  "本节点的子任务已全部完成，现在做验收：按验收命令/验收标准逐条核对（需要的检查自己执行）。";

/** 异常节点的停住说明（既不拆分也无执行内容、也没有验收口径）。 */
export const ABNORMAL_ENTRY_LINE =
  "本节点既未拆分也无执行内容（无命令、无验收口径），推进已停住：请用 c_flow_decompose 拆分当前节点，或给它补执行/验收口径后用 c_flow_run continue 重跑一次。";

/** 按子节点数判进入形态: 无子节点即叶子, 有子节点（子任务已全完成）即父节点验收轮。 */
export function entryRoleOf(
  nodes: readonly FlowNode[],
  node: FlowNode,
): EntryRole {
  return childrenOf(nodes, node.id).length === 0 ? "leaf" : "parent";
}

/**
 * 异常判据: 叶子（无子节点）+ `command` 后端无脚本 + 验收方式 `skipped` 且无验收标准。
 *
 * 这种节点既没有可拆分的机会（不会自己去拆）, 也没有执行内容与验收口径, 旧实现会按
 * `skipped` 静默判过; 用户 2026-12-14 裁定「要么拆分、要么执行, 否则属异常」→ 判 `blocked`。
 * 有子节点的节点是被分解过的（子任务全部完成后回到父节点做验收）, 不算异常。
 */
export function isAbnormalLeaf(
  nodes: readonly FlowNode[],
  node: FlowNode,
): boolean {
  if (childrenOf(nodes, node.id).length > 0) return false;
  if (node.acceptKind !== "skipped") return false;
  if (node.acceptCriteria !== undefined) return false;
  const script = node.backend.script?.trim() ?? "";
  return node.backend.kind === "command" && script.length === 0;
}

/** 执行后端出口的阶段记录（结果按失败或阻塞记）。 */
function backendRecord(
  node: FlowNode,
  meta: FlowMeta,
  at: number,
  result: "failed" | "blocked",
  summary: string,
  code: number | undefined,
): FlowStageRecord {
  return {
    seq: meta.nextStageSeq,
    nodeId: node.id,
    stage: stageNameOf(node),
    result,
    ...(node.backend.script === undefined
      ? {}
      : { command: node.backend.script }),
    ...(code === undefined ? {} : { code }),
    stdoutSummary: "",
    stderrSummary: summary.slice(0, 600),
    at,
    retries: node.retries,
  };
}

/** 建推进任务。 */
export function createEngine(deps: EngineDeps): FlowEngine {
  const { warner, config } = deps;
  let inFlight = false;
  let aborted = false;
  let abortReason = "";
  let paused = false;
  let retries = 0;
  let message = "空闲";
  let rootSessionId: string | undefined;
  let noteHandle: { readonly id: string; dispose(): void } | undefined;
  /** 最近一次推进的结算信号（c-push 回合末门闸等它）；没有在跑时为已 resolve 的 Promise。 */
  let settled: Promise<void> = Promise.resolve();

  /** 登记一次推进的结算信号并原样返回该 Promise。 */
  const trackWork = <T>(work: Promise<T>): Promise<T> => {
    settled = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  };

  /** 循环状态按「在跑 / 已暂停 / 空闲」三值算。 */
  const loop = (): FlowLoopState => {
    const state: FlowLoopMode = inFlight
      ? "running"
      : paused
        ? "paused"
        : "idle";
    return { state, retries, paused, message };
  };

  /** 摘掉现行一次性提示规则（保证「一次性」）。 */
  const dropNote = (): void => {
    const handle = noteHandle;
    noteHandle = undefined;
    if (handle === undefined) return;
    try {
      handle.dispose();
    } catch {
      // 摘旧规则失败不影响新规则登记
    }
  };

  /**
   * 投递一条一次性提示（进入节点、打回原因）。
   *
   * 匹配文本取配置的 `pushMessage`（缺省与 c-push 的固定推进消息同文）: 规则在模型看到推进
   * 消息的那一步命中, 因此「心跳把人叫起来、c-guide 顺手递上这一步要做什么」是一条链
   * （`c-flow/DESIGN.md` 第 4.3 节）。停住 / 完成提示不走这里, 改由 `refreshChecklist` 写保持位
   * （终态零收尾回合, 没有推送消息可匹配）。
   */
  const deliverNote = (text: string): void => {
    const guide = deps.getGuide();
    if (guide === undefined) {
      warner.warnOnce(
        "cGuide-missing",
        "cGuide 不可用，一次性提示暂不投递（清单保持位仍会刷新）",
      );
      return;
    }
    dropNote();
    try {
      noteHandle = guide.register({
        id: "c-flow:step",
        match: config.pushMessage,
        nodes: ["user-message"],
        text,
        delivery: "steer",
        timesPerTurn: 1,
      });
    } catch (error) {
      warner.warnOnce(
        "guide-register",
        `一次性提示登记失败（已忽略）: ${String(error)}`,
      );
    }
  };

  /** 让 c-push 停住的统一出口（终态用）。 */
  const pausePush = (): void => {
    paused = true;
    const push = deps.getPush();
    if (push === undefined) {
      warner.warnOnce(
        "cPush-missing",
        "cPush 不可用，终态无法暂停心跳（节点状态仍已落盘）",
      );
      return;
    }
    try {
      push.pause();
    } catch (error) {
      warner.warnOnce("cPush-pause", `cPush.pause 调用失败: ${String(error)}`);
    }
  };

  /**
   * 一次推进的落盘: 先落记录与日志, 再（未中止时）落节点与元数据。
   *
   * 中止位在写节点与元数据前检查一次: 已置位时不再往树上写, 已写的记录与日志保留
   * （`c-flow/DESIGN.md` 第 3.3 节）。
   */
  const persist = async (
    store: FlowStore,
    sessionId: string,
    stage: FlowStageRecord | undefined,
    log: FlowChangeLog | undefined,
    nodes: readonly FlowNode[],
    meta: FlowMeta | undefined,
  ): Promise<"ok" | "aborted"> => {
    await store.commit(
      {
        ...(stage === undefined ? {} : { stage }),
        ...(log === undefined ? {} : { log }),
      },
      sessionId,
    );
    if (aborted) return "aborted";
    await store.commit(
      {
        ...(nodes.length === 0 ? {} : { nodes }),
        ...(meta === undefined ? {} : { meta }),
      },
      sessionId,
    );
    return "ok";
  };

  /** 验收出口 → 写盘与后续动作（通过 / 打回 / 达上限 / 阻塞）。 */
  const applyAccept = async (
    store: FlowStore,
    sessionId: string,
    tree: FlowTree,
    node: FlowNode,
    outcome: AcceptOutcome,
  ): Promise<AdvanceResult> => {
    const at = deps.now();
    const stageSeq = tree.meta.nextStageSeq;
    const logSeq = tree.meta.nextLogSeq;
    const record: FlowStageRecord = { ...outcome.record, seq: stageSeq };
    const metaWithCursor: FlowMeta = {
      ...tree.meta,
      nextStageSeq: stageSeq + 1,
      nextLogSeq: logSeq + 1,
    };

    if (outcome.kind === "passed" || outcome.kind === "skipped") {
      const nodeDone = withStatus(node, "done");
      const nodesAfter = replaceNode(tree.nodes, nodeDone);
      const metaAfter = advanceCurrent(metaWithCursor, nodesAfter);
      const moved = metaAfter.currentNodeId !== node.id;
      const log = changeLog(
        logSeq,
        at,
        "advance",
        node.id,
        ["status", "currentNodeId"],
        `status=${node.status},current=${node.id}`,
        `status=done,current=${metaAfter.currentNodeId}`,
      );
      const persisted = await persist(
        store,
        sessionId,
        record,
        log,
        [nodeDone],
        metaAfter,
      );
      retries = 0;
      if (persisted === "aborted") {
        return { kind: "aborted", reason: abortReason };
      }
      const nextNode = findNode(nodesAfter, metaAfter.currentNodeId);
      if (!moved || nextNode === undefined) {
        message = `节点 ${node.id} 已通过，整树推进完成`;
        // 整树完成即停（零收尾回合）: 完成提示写保持位, 不登记一次性提示; c-push 门闸等本轮结算后
        // 复查模式为 paused, 不再注入收尾回合。
        await refreshChecklist(
          store,
          { meta: metaAfter, nodes: nodesAfter },
          warner,
          `整树推进完成：最后一个节点 ${node.id} 已通过验收（推进已暂停，等待用户指示）。`,
        );
        dropNote();
        // 任务清单已全部完成: 停掉推进循环（用户 2026-12-06 口径: 回合末检查是否全部完成, 完成即停）
        pausePush();
        return { kind: "advanced", nodeId: node.id, nextNodeId: null };
      }
      await refreshChecklist(
        store,
        { meta: metaAfter, nodes: nodesAfter },
        warner,
      );
      message = `节点 ${node.id} 已通过（${outcome.kind}），当前节点 ${nextNode.id}`;
      deliverNote(enterNote(nextNode, entryRoleOf(nodesAfter, nextNode)));
      return {
        kind: "advanced",
        nodeId: node.id,
        nextNodeId: nextNode.id,
      };
    }

    if (outcome.kind === "blocked") {
      const nodeBlocked = withStatus(node, "blocked");
      // 停住原因同时进变更日志: 状态行会被后续回合覆盖, 事后按日志回溯
      const log = changeLog(
        logSeq,
        at,
        "advance",
        node.id,
        ["status", "blockedReason"],
        `status=${node.status}`,
        `status=blocked,reason=${outcome.reason}`,
      );
      const persisted = await persist(
        store,
        sessionId,
        record,
        log,
        [nodeBlocked],
        { ...metaWithCursor, currentNodeId: node.id },
      );
      retries = node.retries;
      if (persisted === "aborted") {
        return { kind: "aborted", reason: abortReason };
      }
      const notice = `节点 ${node.id}（${stageNameOf(node)}）阻塞，推进已停住：${outcome.reason}`;
      await refreshChecklist(
        store,
        {
          meta: { ...metaWithCursor, currentNodeId: node.id },
          nodes: replaceNode(tree.nodes, nodeBlocked),
        },
        warner,
        notice,
      );
      message = `节点 ${node.id} 阻塞：${outcome.reason}`;
      // 停住口径（裁定 13）：blocked 与 failed 一样当回合即 pause，不等下一回合末的检查;
      // 停住提示写保持位并摘掉旧的一次性提示（零收尾回合）。
      dropNote();
      pausePush();
      return { kind: "blocked", nodeId: node.id, reason: outcome.reason };
    }

    // 打回: 重试计数 +1, 达上限置 failed 并停住
    const nextRetries = node.retries + 1;
    const reachedLimit = nextRetries >= config.maxRetries;
    const nodeAfter = reachedLimit
      ? withStatus(node, "failed", nextRetries)
      : withRetries(node, nextRetries);
    const log = changeLog(
      logSeq,
      at,
      "accept",
      node.id,
      reachedLimit ? ["retries", "status"] : ["retries"],
      `retries=${node.retries},status=${node.status}`,
      `retries=${nextRetries},status=${nodeAfter.status}`,
    );
    // 打回不动当前任务, 但把游标对齐到它（旧树或外部改写后游标可能落后）
    const metaRetry: FlowMeta = { ...metaWithCursor, currentNodeId: node.id };
    const persisted = await persist(
      store,
      sessionId,
      { ...record, result: "failed" },
      log,
      [nodeAfter],
      metaRetry,
    );
    retries = nextRetries;
    if (persisted === "aborted") {
      return { kind: "aborted", reason: abortReason };
    }
    const notice = reachedLimit
      ? `节点 ${node.id}（${stageNameOf(node)}）验收连续不通过，打回已达上限 ${config.maxRetries}，推进已暂停。最后一次原因：${outcome.reason}`
      : undefined;
    await refreshChecklist(
      store,
      { meta: metaRetry, nodes: replaceNode(tree.nodes, nodeAfter) },
      warner,
      notice,
    );
    if (reachedLimit) {
      message = `节点 ${node.id} 打回达上限（${config.maxRetries}），推进已停止`;
      // 达上限停住: 停住提示写保持位, 摘掉旧的一次性提示（零收尾回合）。
      dropNote();
      pausePush();
      return { kind: "failed", nodeId: node.id, reason: outcome.reason };
    }
    message = `节点 ${node.id} 打回第 ${nextRetries} 次（上限 ${config.maxRetries}）`;
    deliverNote(
      `节点 ${node.id} 打回第 ${nextRetries} 次（上限 ${config.maxRetries}）。原因：${outcome.reason}\n请重做本节点后等待下一轮验收。`,
    );
    return { kind: "retried", nodeId: node.id, retries: nextRetries };
  };

  /** 跑一次推进（串行标记在入口置位, 在收尾处复位）。 */
  const runOnce = async (
    sessionId: string,
    parent: unknown,
  ): Promise<AdvanceResult> => {
    inFlight = true;
    message = "推进中";
    const store = deps.getStore();
    if (store === undefined) {
      inFlight = false;
      message = "cMemory 不可用，推进跳过";
      return { kind: "skipped", reason: "cMemory 不可用" };
    }
    try {
      const tree = await store.readTree(sessionId);
      if (tree === undefined) {
        message = "该会话没有任务树，推进跳过";
        return { kind: "skipped", reason: "没有任务树" };
      }
      // 进入 running 时先刷新一次清单（幂等覆盖写, 重复无害）
      await refreshChecklist(store, tree, warner);
      const found =
        findNode(tree.nodes, tree.meta.currentNodeId) ?? rootNode(tree.nodes);
      if (found === undefined) {
        message = "任务树没有节点，推进跳过";
        return { kind: "skipped", reason: "树为空" };
      }
      // 当前任务按树现算（后序第一个未完成叶子）: 元数据里的 currentNodeId 只记上次位置
      const current = currentTaskOf(tree.nodes, tree.meta.rootId);
      if (current === undefined) {
        message = "没有待验收的节点，整树推进完成";
        // 全部完成即停掉推进循环（同上一处口径）; 完成提示写保持位（零收尾回合）。
        await refreshChecklist(
          store,
          tree,
          warner,
          "整树推进完成：没有待验收的节点（推进已暂停，等待用户指示）。",
        );
        dropNote();
        pausePush();
        return { kind: "skipped", reason: "整树推进完成" };
      }
      retries = current.retries;
      // 停住的当前任务不再自动推进: 等用户指令或模型先分解它（裁定第 13 条）
      if (current.status === "failed" || current.status === "blocked") {
        message = `当前任务 ${current.id} 已 ${current.status}，推进停住`;
        // 停住提示写保持位, 摘掉旧的一次性提示（零收尾回合）。
        await refreshChecklist(
          store,
          tree,
          warner,
          `当前任务 ${current.id}（${stageNameOf(current)}）状态为 ${current.status}，推进已停住。\n可以把它分解成子任务（c_flow_decompose），或用 c_flow_run continue 让它重跑一次。`,
        );
        dropNote();
        pausePush();
        return { kind: "skipped", reason: `当前任务已 ${current.status}` };
      }

      // 执行后端
      const exec = await runBackend(current, {
        run: deps.getRun(),
        hosts: deps.getHosts(),
        parent,
        config,
      });
      if (exec.kind === "blocked" || exec.kind === "failed") {
        const at = deps.now();
        const summary = exec.kind === "blocked" ? exec.reason : exec.summary;
        const code = exec.kind === "failed" ? exec.code : undefined;
        const record = backendRecord(
          current,
          tree.meta,
          at,
          exec.kind,
          summary,
          code,
        );
        const nodeAfter = withStatus(current, exec.kind);
        const log = changeLog(
          tree.meta.nextLogSeq,
          at,
          "advance",
          current.id,
          ["status"],
          `status=${current.status}`,
          `status=${nodeAfter.status}`,
        );
        const metaAfter: FlowMeta = {
          ...tree.meta,
          currentNodeId: current.id,
          nextStageSeq: tree.meta.nextStageSeq + 1,
          nextLogSeq: tree.meta.nextLogSeq + 1,
        };
        const persisted = await persist(
          store,
          sessionId,
          record,
          log,
          [nodeAfter],
          metaAfter,
        );
        if (persisted === "aborted") {
          return { kind: "aborted", reason: abortReason };
        }
        const notice =
          exec.kind === "blocked"
            ? `节点 ${current.id}（${stageNameOf(current)}）阻塞，推进已停住：${summary}`
            : `节点 ${current.id}（${stageNameOf(current)}）执行失败，推进已暂停：${summary}`;
        await refreshChecklist(
          store,
          { meta: metaAfter, nodes: replaceNode(tree.nodes, nodeAfter) },
          warner,
          notice,
        );
        if (exec.kind === "blocked") {
          message = `节点 ${current.id} 阻塞：${summary}`;
          // 停住即停: 补齐执行后端 blocked 的 pause（原先漏调, 零收尾回合下会多推一次注入）。
          dropNote();
          pausePush();
          return { kind: "blocked", nodeId: current.id, reason: summary };
        }
        message = `节点 ${current.id} 执行失败：${summary}`;
        dropNote();
        pausePush();
        return { kind: "failed", nodeId: current.id, reason: summary };
      }

      // 异常节点（用户 2026-12-14 裁定「要么拆分、要么执行, 否则属异常」）:
      // 叶子既无执行内容也无验收口径, 旧实现按 skipped 静默判过, 这里判 blocked 停住。
      if (isAbnormalLeaf(tree.nodes, current)) {
        const at = deps.now();
        const reason = "叶子节点既未拆分也无执行内容（无命令、无验收口径）";
        const record = backendRecord(
          current,
          tree.meta,
          at,
          "blocked",
          reason,
          undefined,
        );
        const nodeBlocked = withStatus(current, "blocked");
        const log = changeLog(
          tree.meta.nextLogSeq,
          at,
          "advance",
          current.id,
          ["status", "blockedReason"],
          `status=${current.status}`,
          `status=blocked,reason=${reason}`,
        );
        const metaAfter: FlowMeta = {
          ...tree.meta,
          currentNodeId: current.id,
          nextStageSeq: tree.meta.nextStageSeq + 1,
          nextLogSeq: tree.meta.nextLogSeq + 1,
        };
        const persisted = await persist(
          store,
          sessionId,
          record,
          log,
          [nodeBlocked],
          metaAfter,
        );
        if (persisted === "aborted") {
          return { kind: "aborted", reason: abortReason };
        }
        await refreshChecklist(
          store,
          { meta: metaAfter, nodes: replaceNode(tree.nodes, nodeBlocked) },
          warner,
          `${enterNote(current, "leaf")}\n${ABNORMAL_ENTRY_LINE}`,
        );
        message = `节点 ${current.id} 异常停住：${reason}`;
        dropNote();
        pausePush();
        return { kind: "blocked", nodeId: current.id, reason };
      }

      // 验收
      const acceptDeps: AcceptDeps = {
        run: deps.getRun(),
        hosts: deps.getHosts(),
        parent,
        config,
        seq: tree.meta.nextStageSeq,
        at: deps.now(),
      };
      const outcome = await acceptNode(current, acceptDeps);
      return await applyAccept(store, sessionId, tree, current, outcome);
    } catch (error) {
      warner.warnOnce(
        "advance-failed",
        `推进任务中止（写入或取面失败, 不改节点与元数据）: ${String(error)}`,
      );
      message = `推进中止：${String(error)}`;
      return { kind: "skipped", reason: String(error) };
    } finally {
      inFlight = false;
    }
  };

  return {
    inFlight: (): boolean => inFlight,
    whenSettled: (): Promise<void> => settled,
    loop,
    setPaused: (value: boolean): void => {
      paused = value;
    },
    setMessage: (value: string): void => {
      message = value;
    },
    abort: (reason: string): void => {
      aborted = true;
      abortReason = reason;
    },
    clearAbort: (): void => {
      aborted = false;
      abortReason = "";
    },
    reset: (): void => {
      aborted = false;
      abortReason = "";
      inFlight = false;
      paused = false;
      retries = 0;
      message = "空闲";
      rootSessionId = undefined;
      settled = Promise.resolve();
      dropNote();
    },
    onTurnEnd: (args: readonly unknown[]): void => {
      const session = args[0];
      if (isSubagentSession(session)) {
        message = "子代理会话的回合末不推进（推进只服务根会话）";
        return;
      }
      if (isSideSession(session)) {
        // side 会话要在锁定根会话之前跳过: 既不推进, 也不占用根会话 id
        message = "side 会话的回合末不推进（推进只服务根会话）";
        return;
      }
      const sessionId = sessionIdOf(args);
      if (sessionId === undefined) {
        message = "取不到会话 id，本次回合末不推进";
        return;
      }
      if (rootSessionId === undefined) {
        rootSessionId = sessionId;
      } else if (rootSessionId !== sessionId) {
        warner.warnOnce(
          "root-session-locked",
          "推进只服务一个根会话，别的会话的回合末已跳过",
        );
        message = "别的根会话的回合末已跳过";
        return;
      }
      if (aborted) {
        message = `推进已中止（${abortReason || "已中止"}），本次跳过`;
        return;
      }
      if (inFlight) {
        message = "推进任务正在跑，本次回合末跳过";
        return;
      }
      // 暂停 / 缺面 / 取不到状态时不推进, 但按当前会话树刷新保持位, 覆盖恢复会话首回合
      const refreshForSession = (): void => {
        const store = deps.getStore();
        if (store !== undefined) {
          void refreshChecklistFor(store, sessionId, warner);
        }
      };
      // 推进状态归 c-push: 暂停态下心跳与回合末都不推进（裁定第 12 条）;
      // 面缺失按暂停处理（fail-closed）
      const push = deps.getPush();
      if (push === undefined) {
        refreshForSession();
        message = "cPush 不可用，按暂停处理，本次回合末不推进";
        return;
      }
      try {
        if (push.status().mode === "paused") {
          refreshForSession();
          message = "推进已暂停，本次回合末不推进";
          return;
        }
      } catch (error) {
        warner.warnOnce(
          "cPush-status",
          `cPush.status 调用失败（按暂停处理）: ${String(error)}`,
        );
        refreshForSession();
        message = "取不到推进状态，按暂停处理，本次回合末不推进";
        return;
      }
      if (deps.getStore() === undefined) {
        warner.warnOnce(
          "cMemory-missing",
          "cMemory 不可用，任务树无法存续，推进任务跳过",
        );
        message = "cMemory 不可用，本次跳过";
        return;
      }
      const parent = resolveParent(session, sessionId, deps.getAgents?.());
      // 登记本轮推进的结算信号：c-push 回合末门闸等它完成后再复查模式、决定是否注入
      const work = trackWork(runOnce(sessionId, parent));
      void work.catch((error: unknown) => {
        warner.warnOnce(
          "advance-throw",
          `推进任务抛错（已忽略, 不改宿主事件）: ${String(error)}`,
        );
      });
    },
    advance: async (
      sessionId: string,
      parent: unknown,
    ): Promise<AdvanceResult> => {
      if (inFlight) return { kind: "skipped", reason: "推进任务正在跑" };
      return trackWork(runOnce(sessionId, parent));
    },
    announceEntry: (nodes: readonly FlowNode[], node: FlowNode): void => {
      deliverNote(enterNote(node, entryRoleOf(nodes, node)));
    },
  };
}
