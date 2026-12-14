// TUI/src/app/adapter/host-lists.ts — 共享列表面板的服务面读取与行归一
//
// 一份数据 = 一组 `CommandPanelRow`（面板渲染契约，见 `components/CommandPanelList` 的入参）：
// 每行带 `title` / `detail` / 可选 `status`（状态符号着色）/ `payload`（Enter 主操作的正文）。
//
// 数据源盘点（新代插件实际存在的只读面，缺面一律由调用方降级，不在此臆造）：
//   - 任务树：`cFlow.status()` → 未完成节点（先序）+ 当前节点与循环状态；
//   - 守卫：`cBoundary.list()`（判别与观察者）+ `cConstrain.list()`（静态约束）+
//     `cGuide.list()`（注入规则）；
//   - 编组：宿主 `sessions.list()`（在线会话）+ `cSync.aliasList()`（会话别名与在线标记）；
//     `c-group` 只有模型工具 `c_group`，**没有服务面**，故组对象本身读不到（见回执边界）；
//   - 记忆：`cMemory.read(["G","P","S"])` 条目；
//   - 文件：宿主 `fileReferences.list(agent, query, signal)`（与 `@` 提及同源）；
//     `c-file` 只登记三个模型工具、无服务面也无 slash 命令，故不走它。
//
// 形状守卫都在本文件：服务缺失 / 回执不成形 → 抛 `Error`（调用方 warn 且不开空面板）。

import type { CommandPanelRow } from "./types.ts";

// ── 服务面结构类型（只写本包用到的字段） ─────────────────────

/** `cFlow` 的只读面。 */
export interface CFlowLike {
  status?(input?: {
    sessionId?: string | undefined;
  }): Promise<unknown> | unknown;
}

/** `cMemory` 的只读面。 */
export interface CMemoryLike {
  read?(
    levels: readonly string[],
    category?: string,
    sessionId?: string,
  ): Promise<unknown> | unknown;
}

/** `cBoundary` 的只读面（`list` 返回 Promise）。 */
export interface CBoundaryLike {
  list?(): Promise<unknown> | unknown;
}

/** `cConstrain` 的只读面。 */
export interface CConstrainLike {
  list?(): readonly unknown[];
}

/** `cGuide` 的只读面。 */
export interface CGuideLike {
  list?(): readonly unknown[];
}

/** `cSync` 的别名面。 */
export interface CSyncLike {
  aliasList?(): Promise<unknown> | unknown;
}

/** 宿主 `sessions` 的列表面（`list()` 回 live 会话对象）。 */
export interface SessionsListLike {
  list?(): readonly unknown[];
}

/** 宿主 `fileReferences` 的候选面。 */
export interface FileReferencesLike {
  list?(agent: unknown, query: string, signal: AbortSignal): unknown;
}

// ── 形状守卫 ────────────────────────────────────────────────

function faceOf(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return value as Record<string, unknown>;
}

function hasFunction(value: unknown, name: string): boolean {
  const face = faceOf(value);
  return face !== undefined && typeof face[name] === "function";
}

export function asCFlow(value: unknown): CFlowLike | undefined {
  return hasFunction(value, "status") ? (value as CFlowLike) : undefined;
}

export function asCMemory(value: unknown): CMemoryLike | undefined {
  return hasFunction(value, "read") ? (value as CMemoryLike) : undefined;
}

export function asCBoundary(value: unknown): CBoundaryLike | undefined {
  return hasFunction(value, "list") ? (value as CBoundaryLike) : undefined;
}

export function asCConstrain(value: unknown): CConstrainLike | undefined {
  return hasFunction(value, "list") ? (value as CConstrainLike) : undefined;
}

export function asCGuide(value: unknown): CGuideLike | undefined {
  return hasFunction(value, "list") ? (value as CGuideLike) : undefined;
}

export function asCSync(value: unknown): CSyncLike | undefined {
  return hasFunction(value, "aliasList") ? (value as CSyncLike) : undefined;
}

export function asSessionsList(value: unknown): SessionsListLike | undefined {
  return hasFunction(value, "list") ? (value as SessionsListLike) : undefined;
}

export function asFileReferences(
  value: unknown,
): FileReferencesLike | undefined {
  return hasFunction(value, "list") ? (value as FileReferencesLike) : undefined;
}

// ── 通用小工具 ──────────────────────────────────────────────

/** 首行（面板行不进换行；正文详情走 Enter）。 */
function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? "";
  return line.trim();
}

/** 截断到 n 个字符（行宽由渲染层再裁，这里只防超长正文塞进行）。 */
function clip(text: string, n = 80): string {
  return text.length <= n ? text : text.slice(0, n) + "…";
}

/** 非空字符串字段（结构面宽松读取）。 */
function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

// ── 任务树（cFlow.status） ──────────────────────────────────

/** `cFlow.status()` 回执的结构面（只读本面板用到的字段）。 */
interface FlowStatusLike {
  currentNodeId?: unknown;
  currentGoal?: unknown;
  pending?: unknown;
  trees?: unknown;
  /** 兼容旧形状：只有一棵树时给的整树（新回执改走 `trees`） */
  tree?: unknown;
  loop?: unknown;
  mode?: unknown;
}

/** `cFlow` 节点结构面。 */
interface FlowNodeLike {
  id?: unknown;
  parentId?: unknown;
  goal?: unknown;
  status?: unknown;
  plan?: unknown;
  acceptCommand?: unknown;
  acceptCriteria?: unknown;
  backend?: unknown;
  retries?: unknown;
}

/** 节点详情正文（Enter 主操作）：目标、执行规划、验收与执行后端。 */
function flowNodeDetail(
  node: FlowNodeLike,
  extra: { loop: string[]; isCurrent: boolean },
): string {
  const lines: string[] = [];
  const goal = str(node.goal) ?? "（无目标）";
  lines.push(
    `节点 ${str(node.id) ?? "?"}（${str(node.status) ?? "未知状态"}）`,
  );
  lines.push(`目标：${goal}`);
  const plan = Array.isArray(node.plan)
    ? node.plan.filter((item): item is string => typeof item === "string")
    : [];
  for (const item of plan) lines.push(`  · ${item}`);
  const accept = str(node.acceptCommand) ?? str(node.acceptCriteria);
  if (accept !== undefined) lines.push(`验收：${accept}`);
  const backend = faceOf(node.backend);
  const backendKind = str(backend?.["kind"]) ?? str(node.backend);
  if (backendKind !== undefined) lines.push(`执行：${backendKind}`);
  const retries = typeof node.retries === "number" ? node.retries : 0;
  if (retries > 0) lines.push(`打回：${retries}`);
  if (extra.isCurrent) for (const line of extra.loop) lines.push(line);
  return lines.join("\n");
}

/**
/**
 * 任务树行（`trees` 为会话里的全部树：活跃树在前，已完成的树只给摘要）。
 *
 * 行分两类：树头行 `▽ root2  第二棵树（1/1）` 与节点行 `  ✓ a4  批1 修复类…`。
 * 符号口径：`●` 当前进行中 / `•` 待办 / `✓` 完成 / `✗` 失败与阻塞；折叠符号 `▽` 展开 / `▷` 折叠。
 * 折叠键：树头行 `tree:<rootId>`、节点行 `node:<节点 id>`；节点行的父折叠键指向父节点或树头。
 * 默认折叠口径（用户 2026-12-14）：活跃树展开；已完成的树与已完成节点折叠。
 */
export function normalizeFlowRows(status: unknown): CommandPanelRow[] {
  const data = faceOf(status) as FlowStatusLike | undefined;
  if (data === undefined) throw new Error("cFlow.status 回执不成形");
  const trees = Array.isArray(data.trees)
    ? (data.trees as readonly unknown[])
    : [];
  // 兼容旧形状（只有 `tree` 的回执）：按单棵树渲染, 不画树头行
  if (trees.length === 0) return legacyFlowRows(data);
  const currentNodeId = str(data.currentNodeId);
  const loopFace = faceOf(data.loop);
  const loopLines: string[] = [];
  if (loopFace !== undefined) {
    const state = str(loopFace["state"]);
    const paused = loopFace["paused"] === true;
    const message = str(loopFace["message"]);
    if (state !== undefined)
      loopLines.push(`循环：${state}${paused ? "（暂停）" : ""}`);
    if (message !== undefined) loopLines.push(`状态行：${message}`);
  }
  const rows: CommandPanelRow[] = [];
  for (const raw of trees) {
    const tree = faceOf(raw);
    if (tree === undefined) continue;
    const rootId = str(tree["rootId"]);
    if (rootId === undefined) continue;
    const active = tree["active"] === true;
    const goal = str(tree["goal"]) ?? "（无目标）";
    const treeKey = `tree:${rootId}`;
    const nodes = Array.isArray(tree["nodes"])
      ? (tree["nodes"] as readonly unknown[])
      : [];
    const nodeIds = new Set<string>();
    for (const node of nodes) {
      const id = str(faceOf(node)?.["id"]);
      if (id !== undefined) nodeIds.add(id);
    }
    const hasChildrenOf = (id: string): boolean =>
      [...nodeIds].some((other) => other.startsWith(`${id}/`));
    const root = nodes.length > 0 ? faceOf(nodes[0]) : undefined;
    const rootStatus = str(root?.["status"]);
    const nodeCount =
      typeof tree["nodeCount"] === "number" ? tree["nodeCount"] : nodes.length;
    const doneCount =
      typeof tree["doneCount"] === "number" ? tree["doneCount"] : 0;
    rows.push({
      title: clip(
        `${flowNodeMark(rootStatus, active)} ${rootId}  ${firstLine(goal)}（${doneCount}/${nodeCount}）`,
      ),
      foldKey: treeKey,
      foldable: nodes.length > 0,
      foldDefault: !active,
      muted: !active,
      payload: [
        `树 ${rootId}（${active ? "活跃" : "已完成"}）`,
        `目标：${goal}`,
        `节点：完成 ${doneCount}/${nodeCount}`,
      ].join("\n"),
    });
    for (const rawNode of nodes) {
      const node = faceOf(rawNode) as FlowNodeLike | undefined;
      if (node === undefined) continue;
      const id = str(node.id);
      if (id === undefined) continue;
      const nodeGoal = str(node.goal) ?? "（无目标）";
      const status = str(node.status);
      const isCurrent =
        active && currentNodeId !== undefined && id === currentNodeId;
      const parentId = str(node.parentId);
      const indent = "  ".repeat(depthOfId(id) + 1);
      rows.push({
        title: clip(
          `${indent}${flowNodeMark(status, isCurrent)} ${shortIdOf(id)}  ${firstLine(nodeGoal)}`,
        ),
        foldKey: `node:${id}`,
        foldParent:
          parentId === undefined || parentId === null
            ? treeKey
            : `node:${parentId}`,
        foldable: hasChildrenOf(id),
        // 已完成的节点默认折叠（活跃树里的已完成节点同样折叠）
        foldDefault: status === "done",
        muted: status === "done",
        payload: flowNodeDetail(node, { loop: loopLines, isCurrent }),
      });
    }
  }
  return rows;
}

/** 节点 id 的层级（`root` 与 `root2` 为 0，`root/a1` 为 1，逐段加一）。 */
/**
 * 旧回执形状（只有 `tree`）的渲染：按整棵树逐节点出行，不画树头行、支持折叠。
 *
 * 新回执一律走 `trees`；这里只为「TUI 先于 c-flow 升级」的中间态与守成用例保留。
 */
function legacyFlowRows(data: FlowStatusLike): CommandPanelRow[] {
  const tree = Array.isArray(data.tree)
    ? (data.tree as readonly unknown[])
    : undefined;
  const pending = Array.isArray(data.pending)
    ? (data.pending as readonly unknown[])
    : [];
  const currentNodeId = str(data.currentNodeId);
  const loopLines = flowLoopLines(data.loop);
  const source = tree ?? pending;
  const rows: CommandPanelRow[] = [];
  for (const raw of source) {
    const node = faceOf(raw) as FlowNodeLike | undefined;
    if (node === undefined) continue;
    const id = str(node.id);
    if (id === undefined) continue;
    const goal = str(node.goal) ?? "（无目标）";
    const status = str(node.status);
    const isCurrent = currentNodeId !== undefined && id === currentNodeId;
    const indent = tree === undefined ? "" : "  ".repeat(depthOfId(id));
    const parentId = str(node.parentId);
    rows.push({
      title: clip(
        `${indent}${flowNodeMark(status, isCurrent)} ${shortIdOf(id)}  ${firstLine(goal)}`,
      ),
      ...(parentId === undefined
        ? {}
        : {
            foldKey: `node:${id}`,
            foldParent: `node:${parentId}`,
            foldable: false,
          }),
      payload: flowNodeDetail(node, { loop: loopLines, isCurrent }),
    });
  }
  return rows;
}

/** 循环状态提示行（树头行与节点详情共用）。 */
function flowLoopLines(loop: unknown): string[] {
  const loopFace = faceOf(loop);
  const loopLines: string[] = [];
  if (loopFace === undefined) return loopLines;
  const state = str(loopFace["state"]);
  const paused = loopFace["paused"] === true;
  const message = str(loopFace["message"]);
  if (state !== undefined)
    loopLines.push(`循环：${state}${paused ? "（暂停）" : ""}`);
  if (message !== undefined) loopLines.push(`状态行：${message}`);
  return loopLines;
}

function depthOfId(id: string): number {
  const parts = id.split("/").filter((part) => part !== "");
  return Math.max(parts.length - 1, 0);
}

/** 节点短名：取 id 末段（`root/a4` → `a4`，`root` → `root`）。 */
function shortIdOf(id: string): string {
  const parts = id.split("/").filter((part) => part !== "");
  return parts[parts.length - 1] ?? id;
}

/**
 * 行首状态符号：当前进行中 `●`，待办 `•`（与状态列同口径的小实心圆点），
 * 完成 `✓`，失败与阻塞 `✗`；当前节点已成终态时按终态显示，不画 `●`。
 */
function flowNodeMark(status: string | undefined, isCurrent: boolean): string {
  if (status === "done") return "✓";
  if (status === "failed" || status === "blocked") return "✗";
  return isCurrent ? "●" : "•";
}

// ── 守卫（cBoundary + cConstrain + cGuide） ─────────────────

/** 边界判别/观察者行。 */
function boundaryRows(list: readonly unknown[]): CommandPanelRow[] {
  const rows: CommandPanelRow[] = [];
  for (const raw of list) {
    const item = faceOf(raw);
    if (item === undefined) continue;
    const kind = str(item["kind"]);
    if (kind === "face-unavailable") {
      const face = str(item["face"]) ?? "?";
      const reason = str(item["reason"]) ?? "";
      rows.push({
        title: clip(`△ 缺面 ${face}`),
        detail: clip(reason, 60),
        status: "diagnostic",
        payload: `面不可用：${face}\n原因：${reason}`,
      });
      continue;
    }
    const id = str(item["id"]);
    if (id === undefined) continue;
    const use = str(item["use"]) ?? "";
    const stage = str(item["stage"]) ?? "";
    const order = typeof item["order"] === "number" ? item["order"] : undefined;
    rows.push({
      title: clip(id),
      detail: clip(
        [use, stage, order === undefined ? "" : `#${order}`]
          .filter((part) => part !== "")
          .join(" · "),
      ),
      ...(order === undefined ? { status: "inactive" } : {}),
      payload: [
        `判别 ${id}`,
        `注册者：${str(item["owner"]) ?? id}`,
        `用途：${use}`,
        `时机：${stage}`,
        `顺序：${order === undefined ? "（观察者，不计序）" : String(order)}`,
      ].join("\n"),
    });
  }
  return rows;
}

/** 静态约束行（工具名单 + 固定提示）。 */
function constrainRows(list: readonly unknown[]): CommandPanelRow[] {
  const rows: CommandPanelRow[] = [];
  for (const raw of list) {
    const item = faceOf(raw);
    if (item === undefined) continue;
    const tools = Array.isArray(item["tools"])
      ? item["tools"].filter((t): t is string => typeof t === "string")
      : [];
    const message = str(item["message"]) ?? "";
    rows.push({
      title: clip(`约束 ${tools.join(",") || "（空名单）"}`),
      detail: clip(firstLine(message), 60),
      payload: [`静态约束：${tools.join(", ")}`, `提示：${message}`].join("\n"),
    });
  }
  return rows;
}

/** 注入规则行（c-guide：匹配文本 + 投递方式）。 */
function guideRows(list: readonly unknown[]): CommandPanelRow[] {
  const rows: CommandPanelRow[] = [];
  for (const raw of list) {
    const item = faceOf(raw);
    if (item === undefined) continue;
    const id = str(item["id"]);
    if (id === undefined) continue;
    const match = Array.isArray(item["match"])
      ? item["match"].filter((m): m is string => typeof m === "string")
      : [];
    const delivery = str(item["delivery"]) ?? "";
    const text = str(item["text"]) ?? "";
    rows.push({
      title: clip(`规则 ${id}`),
      detail: clip(
        [match.slice(0, 3).join(" | "), delivery]
          .filter((part) => part !== "")
          .join(" · "),
        60,
      ),
      payload: [
        `注入规则 ${id}`,
        `匹配：${match.join(" | ")}`,
        `投递：${delivery}`,
        `正文：${text}`,
      ].join("\n"),
    });
  }
  return rows;
}

/** 守卫面板行：判别/观察者 → 静态约束 → 注入规则（三类都缺 → 抛错，调用方 warn）。 */
export function normalizeGuardRows(sources: {
  boundary?: readonly unknown[] | undefined;
  constrain?: readonly unknown[] | undefined;
  guide?: readonly unknown[] | undefined;
}): CommandPanelRow[] {
  const { boundary, constrain, guide } = sources;
  if (
    boundary === undefined &&
    constrain === undefined &&
    guide === undefined
  ) {
    throw new Error("cBoundary / cConstrain / cGuide 均不可用");
  }
  return [
    ...boundaryRows(boundary ?? []),
    ...constrainRows(constrain ?? []),
    ...guideRows(guide ?? []),
  ];
}

// ── 编组（sessions.list + cSync.aliasList） ────────────────

/** 在线会话行：别名优先作标题，其余标会话短 id。 */
export function normalizeMemberRows(sources: {
  sessions?: readonly unknown[] | undefined;
  aliases?: readonly unknown[] | undefined;
}): CommandPanelRow[] {
  const { sessions, aliases } = sources;
  if (sessions === undefined && aliases === undefined) {
    throw new Error("宿主 sessions 与 cSync 均不可用");
  }
  const aliasBySession = new Map<string, { alias: string; online: boolean }>();
  for (const raw of aliases ?? []) {
    const item = faceOf(raw);
    if (item === undefined) continue;
    const alias = str(item["alias"]);
    const sessionId = str(item["sessionId"]);
    if (alias === undefined || sessionId === undefined) continue;
    aliasBySession.set(sessionId, {
      alias,
      online: item["online"] === true,
    });
  }
  const ids = new Set<string>();
  for (const raw of sessions ?? []) {
    const item = faceOf(raw);
    const id = str(item?.["id"]) ?? str(faceOf(item?.["header"])?.["id"]);
    if (id !== undefined) ids.add(id);
  }
  for (const id of aliasBySession.keys()) ids.add(id);
  const rows: CommandPanelRow[] = [];
  for (const id of ids) {
    const alias = aliasBySession.get(id);
    rows.push({
      title: clip(
        alias === undefined ? id : `${alias.alias}  ${id.slice(0, 8)}`,
      ),
      detail: [
        alias === undefined ? "" : "别名",
        alias?.online === true ? "在线" : "",
      ]
        .filter((part) => part !== "")
        .join(" · "),
      payload: [
        `会话 ${id}`,
        ...(alias === undefined ? [] : [`别名：${alias.alias}`]),
        `在线：${alias?.online === true ? "是" : "否"}`,
      ].join("\n"),
    });
  }
  rows.sort((a, b) => a.title.localeCompare(b.title));
  return rows;
}

// ── 记忆（cMemory.read） ───────────────────────────────────

/** 记忆条目行：`等级/分类/键` + 正文首行。 */
export function normalizeMemoryRows(entries: unknown): CommandPanelRow[] {
  if (!Array.isArray(entries)) throw new Error("cMemory.read 回执不是数组");
  const rows: CommandPanelRow[] = [];
  for (const raw of entries) {
    const item = faceOf(raw);
    if (item === undefined) continue;
    const key = str(item["key"]);
    if (key === undefined) continue;
    const level = str(item["level"]) ?? "?";
    const category = str(item["category"]) ?? "";
    const text = str(item["text"]) ?? "";
    rows.push({
      title: clip(`${level}/${category === "" ? "-" : category}/${key}`),
      detail: clip(firstLine(text), 60),
      payload: `记忆 ${level}/${category === "" ? "-" : category}/${key}\n\n${text}`,
    });
  }
  return rows;
}

// ── 文件查询（宿主 fileReferences.list） ───────────────────

/** 文件候选行：路径 + 文件/目录；Enter 展示路径（不读文件内容，与 `@` 提及同口径）。 */
export function normalizeFileRows(raw: unknown): CommandPanelRow[] {
  if (!Array.isArray(raw)) throw new Error("fileReferences.list 回执不是数组");
  const rows: CommandPanelRow[] = [];
  for (const item of raw) {
    const record = faceOf(item);
    if (record === undefined) continue;
    const path = str(record["path"]);
    if (path === undefined) continue;
    const kind = record["kind"] === "directory" ? "目录" : "文件";
    rows.push({
      title: clip(path),
      detail: kind,
      payload: `${kind}：${path}`,
    });
  }
  return rows;
}
