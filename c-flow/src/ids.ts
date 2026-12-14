/**
 * c-flow 的节点 id 与存续键分派。
 *
 * 节点 id 是层级路径: 根为 `root`, 其子为 `root/a1` / `root/a2`, 再下为 `root/a1/b1`。
 * 每段 = 深度字母 + 同父顺序, 深度字母按 a → z → aa… 编, 顺序从 1 起（用户 2026-12-06 口径）。
 */

/** 根节点 id 前缀（第一棵树为 `root`, 之后 `root2`、`root3`…）。 */
export const ROOT_NODE_ID = "root";

/** 根 id 的判定规则: `root` 或以 `root` 开头的序号（`root2`、`root3`…）。 */
const ROOT_ID_PATTERN = /^root(?:[1-9][0-9]*)?$/u;

/** 是不是根节点 id（`root`、`root2`…）。 */
export function isRootId(id: string): boolean {
  return ROOT_ID_PATTERN.test(id.trim());
}

/**
 * 取节点 id 所属的根 id（`root2/a1/b1` → `root2`; 非法 id 抛错）。
 *
 * 多棵树共存时, 用根 id 前缀把节点、阶段记录与日志归到各自的树。
 */
export function rootIdOf(id: string): string {
  const text = id.trim();
  const first = text.split("/")[0] ?? "";
  if (!ROOT_ID_PATTERN.test(first)) {
    throw new TypeError(`c-flow: 节点 id 不合法（收到 ${String(id)}）`);
  }
  return first;
}

/** 下一个可用的根 id: 首棵树 `root`, 之后按已有根的最大序号加一（`root2`、`root3`…）。 */
export function nextRootId(existing: Iterable<string>): string {
  let max = 0;
  for (const id of existing) {
    const text = id.trim();
    if (!isRootId(text)) continue;
    const suffix = text.slice(ROOT_NODE_ID.length);
    const index = suffix === "" ? 1 : Number.parseInt(suffix, 10);
    if (Number.isFinite(index) && index > max) max = index;
  }
  return max === 0 ? ROOT_NODE_ID : `${ROOT_NODE_ID}${max + 1}`;
}

/** 深度字母: 1 → `a`, 26 → `z`, 27 → `aa`（双射 26 进制）。 */
export function depthLetter(depth: number): string {
  if (!Number.isInteger(depth) || depth < 1) {
    throw new TypeError(`c-flow: 节点深度不合法（收到 ${String(depth)}）`);
  }
  let rest = depth;
  let text = "";
  while (rest > 0) {
    const offset = (rest - 1) % 26;
    text = String.fromCharCode(97 + offset) + text;
    rest = Math.floor((rest - 1) / 26);
  }
  return text;
}

/** 节点 id 的深度（`root` 与 `root2` 为 0, `root/a1` 为 1, `root/a1/b2` 为 2）。 */
export function depthOfId(id: string): number {
  const text = id.trim();
  if (isRootId(text)) return 0;
  const segments = text.split("/");
  if (segments.length < 2 || !ROOT_ID_PATTERN.test(segments[0] ?? "")) {
    throw new TypeError(`c-flow: 节点 id 不合法（收到 ${String(id)}）`);
  }
  return segments.length - 1;
}

/** 子节点 id: `<父 id>/<深度字母><同父顺序>`。 */
export function childIdFor(parentId: string, order: number): string {
  if (!Number.isInteger(order) || order < 1) {
    throw new TypeError(`c-flow: 同父顺序不合法（收到 ${String(order)}）`);
  }
  const depth = depthOfId(parentId) + 1;
  return `${parentId}/${depthLetter(depth)}${order}`;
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

/** 树元数据键（分类 `flow-meta`）。 */
export const META_KEY = "meta";

/** 待用模式键（`switch` 记下的下次分解缺省模式, 分类 `flow-meta`）。 */
export const PENDING_MODE_KEY = "pending-mode";

/** 四个存续分类。 */
export const CATEGORY_META = "flow-meta";
export const CATEGORY_NODE = "flow-node";
export const CATEGORY_STAGE = "flow-stage";
export const CATEGORY_LOG = "flow-log";
