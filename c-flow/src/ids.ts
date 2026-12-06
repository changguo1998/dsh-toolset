/**
 * c-flow 的节点 id 与存续键分派。
 *
 * 职责: 按元数据的序号游标分配节点 id（根 `root`, 其后 `n1` / `n2`…）, 并给出四类存续键的键名。
 * 边界: 纯函数, 不读不写; 游标的推进在 `c-flow/src/store.ts` 的写元数据处。
 * 口径: `c-flow/PLAN.md` 第 7.3 节（短 id 便于命令面手写; 序号游标保证键单调）。
 */

/** 根节点 id（恒定）。 */
export const ROOT_NODE_ID = "root";

/** 根节点的序号占用值（元数据 `nextNodeSeq` 从 2 起分配 `n1`）。 */
export const ROOT_NODE_SEQ = 1;

/** 按序号取节点 id: 1 为 `root`, 其后依次 `n1` / `n2`…。 */
export function nodeIdForSeq(seq: number): string {
  if (!Number.isInteger(seq) || seq < ROOT_NODE_SEQ) {
    throw new TypeError(`c-flow: 节点序号不合法（收到 ${String(seq)}）`);
  }
  return seq === ROOT_NODE_SEQ ? ROOT_NODE_ID : `n${seq - ROOT_NODE_SEQ}`;
}

/** 建根后的下一个节点序号（根占用序号 1）。 */
export function nodeSeqAfterRoot(): number {
  return ROOT_NODE_SEQ + 1;
}

/** 节点键: `node/<节点 id>`（分类 `flow-node`）。 */
export function nodeKey(id: string): string {
  return `node/${id}`;
}

/** 阶段记录键: `stage/<序号>`（分类 `flow-stage`）。 */
export function stageKey(seq: number): string {
  return `stage/${seq}`;
}

/** 变更日志键: `log/<序号>`（分类 `flow-log`）。 */
export function logKey(seq: number): string {
  return `log/${seq}`;
}

/** 树元数据键 `meta` 与待用模式键 `pending-mode`（分类都是 `flow-meta`）。 */
export const META_KEY = "meta";
export const PENDING_MODE_KEY = "pending-mode";

/** 四个存续分类名（PLAN 第 7.2 节）。 */
export const CATEGORY_META = "flow-meta";
export const CATEGORY_NODE = "flow-node";
export const CATEGORY_STAGE = "flow-stage";
export const CATEGORY_LOG = "flow-log";

/** 全部分类（卸载清理与用例核对用）。 */
export const FLOW_CATEGORIES: readonly string[] = Object.freeze([
  CATEGORY_META,
  CATEGORY_NODE,
  CATEGORY_STAGE,
  CATEGORY_LOG,
]);
