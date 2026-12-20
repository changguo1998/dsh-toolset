// TUI/src/app/runtime/history-panel.ts — 历史会话面板（`/session`、`/new`、`/continue`）
//
// 十阶段状态机全在状态层（`state/history` 的 HistoryPanelState + reducer）；本文件只做编排：
//   打开面板 → 异步拉列表（列表顺序 = 编辑时间倒序，来自 `adapter/session-records.ts`）→
//   键位（`↑/↓` 移动、`Tab` 切范围、`Space` 标记、`a` 全选、`c` 清标记、`d/Delete` 删除、
//   `x` 清理空会话、`Enter` 切换、`Esc` 关闭）→ 切换 / 删除 / 清理的异步副作用。
//
// 两条护栏沿用旧代口径：
//   - **陈旧守卫**：切换完成后重新读 `state.history`，面板已关或目标已换 → 丢弃迟到结果；
//   - **可删判据**：`deletableSession`（已持久化 + 非 live + 非当前）与 `cleanableSessionIds`
//     全在状态层，本文件只负责把它们翻译成提示文案，不重复判据。
//
// `/new` 与 `/continue` 沿用旧代语义，但恢复路径按新代宿主接口重写：App 侧
// `agents.resume` / `agents.create`（`adapter/host-agents.ts`）→ 采纳句柄 → 回填历史行。

import type { KeyEvent } from "../../renderer/index.ts";
import type {
  HistoryMessage,
  SessionDeleteResult,
  SessionInfo,
} from "../adapter/types.ts";
import type { NoticeTone } from "../adapter/types.ts";
import {
  pickContinueTarget,
  type ContinueTarget,
} from "../adapter/session-records.ts";
import { deriveTitle, surfaceToBuffer } from "../commands.ts";
import {
  cleanableSessionIds,
  currentProjectCwd,
  historyVisibleRecords,
  isUserMessage,
  markableSessionIds,
} from "../state.ts";
import type { AppState, HistoryRow, StateAction } from "../state.ts";

/** 面板宿主出口（App 注入：列表 / 内容 / 标题 / 切换 / 新建 / 删除）。 */
export interface HistoryPanelHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 一条提示：状态层 + 会话区 notice 双写 */
  notice(text: string, tone?: NoticeTone): void;
  /** 历史行写入节缓存（内容真源；切换后重放读到的历史） */
  replay(rows: readonly HistoryRow[]): void;
  /** 回合区可视行数（view 阶段翻页用） */
  pageRows(): number;
  /** 会话列表读取；服务未挂载返回 undefined（面板不空开） */
  listRecords(): Promise<SessionInfo[]> | undefined;
  /** 读一个会话的归一化消息（标题兜底与切换后重放共用） */
  readMessages(id: string): Promise<HistoryMessage[]>;
  /** 官方标题（缺失回 undefined，调用方本地兜底） */
  readTitle(id: string): Promise<string | undefined>;
  /** 切到目标会话（在册 fork 子句柄直接采纳，否则 `agents.resume`；均释放旧句柄）；忙时回 `false`，其余失败抛错 */
  resumeTo(id: string): Promise<boolean>;
  /** 该 live 会话是否可由本 TUI 采纳在册 `/fork` 子句柄直接切换 */
  canAdoptLive(id: string): boolean;
  /** 新建会话（释放旧句柄 → agents.create → 采纳新 agent）；失败抛错 */
  newSession(): Promise<{ id: string }>;
  /** 删除一个持久化会话目录 */
  deleteSession(id: string): Promise<SessionDeleteResult>;
}

/** 面板内结果提示 + 会话区 notice：面板占回合区时 notice 不可见，故两处都写。 */
function historyNotice(
  host: HistoryPanelHost,
  text: string,
  tone?: NoticeTone,
): void {
  host.dispatch({ type: "history-result", text });
  host.notice(text, tone);
}

/** 单条会话不可删除的原因（可删返回 undefined）；标记 / 单删共用的护栏文案。 */
export function deleteBlockReason(rec: SessionInfo): string | undefined {
  if (rec.current === true) return "当前活跃会话不可删除";
  if (rec.live) return "live 会话不可删除（仅可删除已持久化的非活跃会话）";
  if (rec.persisted !== true) return "该会话未持久化，没有可删除的文件";
  return undefined;
}

/** 会话展示名：列表标题优先，缺失用短 id（提示文案用）。 */
function recordLabel(host: HistoryPanelHost, id: string): string {
  const rec = host.getState().history?.records.find((r) => r.id === id);
  const title = rec?.title?.trim();
  return title ? title : id.slice(0, 8);
}

/**
 * 打开历史会话面板并拉列表。
 *
 * 服务未挂载 → warn 且不开面板；拉取失败 → 面板进 error 阶段（Esc 关闭），
 * 空面板不空开（loading-list 只作一次性过渡）。
 */
export async function openHistoryPanel(host: HistoryPanelHost): Promise<void> {
  const pending = host.listRecords();
  if (pending === undefined) {
    host.notice("历史会话服务不可用（宿主未挂载 sessionQuery）", "warn");
    return;
  }
  // 互斥：历史面板打开时先关掉其它面板（列表族 / 模型选择 / 状态选项 / 任务）
  const state = host.getState();
  if (state.commandPanel !== null)
    host.dispatch({ type: "command-panel-close" });
  if (state.picker !== null) host.dispatch({ type: "picker-close" });
  if (state.statusPanel !== null) host.dispatch({ type: "status-panel-close" });
  host.dispatch({ type: "history-open" });
  try {
    const records = await pending;
    host.dispatch({ type: "history-list", records });
  } catch (error) {
    host.dispatch({
      type: "history-list-error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** `/session clean`：打开面板后直接进入空会话清理确认。 */
export async function openHistoryClean(host: HistoryPanelHost): Promise<void> {
  await openHistoryPanel(host);
  if (host.getState().history?.phase !== "list") return;
  confirmClean(host);
}

/** 删除/清理成功后重拉列表（保留高亮位置并 clamp；失败不报错——本地列表已收敛）。 */
async function refreshHistoryList(host: HistoryPanelHost): Promise<void> {
  const pending = host.listRecords();
  if (pending === undefined) return;
  try {
    const records = await pending;
    host.dispatch({ type: "history-refresh", records });
  } catch {
    // 删除已生效：面板保持本地结果，不清空
  }
}

/** `d/Delete`：无标记 → 单条删除；有标记 → 批量删除（判据在 reducer 逐个复核）。 */
function confirmDeleteRecord(host: HistoryPanelHost): void {
  const h = host.getState().history;
  if (h === null) return;
  if ((h.marked?.length ?? 0) > 0) {
    host.dispatch({ type: "history-confirm-delete" });
    return;
  }
  const rec = historyVisibleRecords(host.getState())[h.index];
  if (rec === undefined) return;
  const reason = deleteBlockReason(rec);
  if (reason !== undefined) {
    historyNotice(host, reason, "warn");
    return;
  }
  host.dispatch({ type: "history-confirm-delete" });
}

/** `Space`：切换高亮行标记（不可删项提示原因；标记由 reducer 置并下移一行）。 */
function toggleMarkRecord(host: HistoryPanelHost): void {
  const state = host.getState();
  const h = state.history;
  if (h === null) return;
  const rec = historyVisibleRecords(state)[h.index];
  if (rec === undefined) return;
  const reason = deleteBlockReason(rec);
  if (reason !== undefined) {
    historyNotice(host, reason, "warn");
    return;
  }
  host.dispatch({ type: "history-mark-toggle" });
}

/** `a`：全选当前范围的可删项。 */
function markAllRecords(host: HistoryPanelHost): void {
  const state = host.getState();
  if (state.history === null) return;
  if (markableSessionIds(state).length === 0) {
    historyNotice(
      host,
      state.history.scope === "all"
        ? "全部目录没有可标记的会话"
        : "当前项目没有可标记的会话",
      "info",
    );
    return;
  }
  host.dispatch({ type: "history-mark-all" });
}

/** `c`：清空批量删除标记。 */
function clearMarkedRecords(host: HistoryPanelHost): void {
  const h = host.getState().history;
  if (h === null) return;
  if ((h.marked?.length ?? 0) === 0) {
    historyNotice(host, "当前没有批量删除标记", "info");
    return;
  }
  host.dispatch({ type: "history-mark-clear" });
}

/** `x`：进入清理空会话二次确认（范围 = 当前列表范围）。 */
function confirmClean(host: HistoryPanelHost): void {
  const state = host.getState();
  const ids = cleanableSessionIds(state);
  if (ids.length === 0) {
    historyNotice(
      host,
      state.history?.scope === "all"
        ? "全部目录没有可清理的空会话"
        : "当前项目没有可清理的空会话",
      "info",
    );
    return;
  }
  host.dispatch({ type: "history-confirm-clean" });
}

/** 确认后执行删除 / 清理（`y` 或 `Enter`）：逐条串行删除 → 结果提示 → 重拉列表。 */
async function runPendingHistoryOp(host: HistoryPanelHost): Promise<void> {
  const h = host.getState().history;
  if (h === null) return;
  if (h.phase === "confirm-delete") {
    const ids =
      h.pendingDeleteIds ?? (h.pendingDelete ? [h.pendingDelete] : []);
    if (ids.length === 0) return;
    const isBatch = h.pendingDeleteIds !== undefined;
    // 先取标题再删：删后列表已无该记录，提示只剩短 id
    const labels = ids.map((id) => recordLabel(host, id));
    host.dispatch({ type: "history-delete" });
    const removed: string[] = [];
    let failed = 0;
    let reason: string | undefined;
    for (const id of ids) {
      try {
        const result = await host.deleteSession(id);
        if (result.ok) removed.push(id);
        else {
          failed += 1;
          reason ??= result.reason;
        }
      } catch (error) {
        failed += 1;
        reason ??= error instanceof Error ? error.message : String(error);
      }
    }
    host.dispatch({ type: "history-delete-done", ids: removed });
    if (removed.length === 0) {
      historyNotice(host, `删除失败：${reason ?? "未知原因"}`, "error");
      return;
    }
    if (isBatch) {
      historyNotice(
        host,
        failed > 0
          ? `已删除 ${removed.length} 个会话（${failed} 个失败）`
          : `已删除 ${removed.length} 个会话`,
        failed > 0 ? "warn" : "success",
      );
    } else {
      historyNotice(host, `已删除会话「${labels[0] ?? ""}」`, "success");
    }
    await refreshHistoryList(host);
    return;
  }
  if (h.phase === "confirm-clean") {
    const ids = h.pendingClean ?? [];
    if (ids.length === 0) return;
    host.dispatch({ type: "history-clean" });
    const removed: string[] = [];
    let failed = 0;
    // 串行删除：会话数通常个位数，避免并发 IO 与错误归属混乱
    for (const id of ids) {
      try {
        const result = await host.deleteSession(id);
        if (result.ok) removed.push(id);
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    host.dispatch({ type: "history-clean-done", ids: removed });
    if (removed.length === 0) {
      historyNotice(host, "清理失败：没有会话被删除", "error");
      return;
    }
    historyNotice(
      host,
      failed > 0
        ? `已清理 ${removed.length} 个空会话（${failed} 个失败）`
        : `已清理 ${removed.length} 个空会话`,
      failed > 0 ? "warn" : "success",
    );
    await refreshHistoryList(host);
  }
}

/**
 * 切换到持久化会话：`resumeTo`（宿主 agents.resume）→ 读历史 → 回填标题与历史行 → 关面板。
 *
 * 陈旧守卫：宿主调用返回后重新读面板状态，已关或目标已换则丢弃（面板可能已被 Esc 关掉，
 * 或用户在等待期间又选了另一个会话）。
 */
async function resumeToSession(
  host: HistoryPanelHost,
  id: string,
): Promise<void> {
  host.dispatch({ type: "history-resume", id });
  try {
    const switched = await host.resumeTo(id);
    // 会话忙: 提示行已由宿主出口给出, 面板退回列表（不留 resuming 阶段）
    if (!switched) {
      host.dispatch({ type: "history-open" });
      return;
    }
    const messages = await host.readMessages(id);
    const current = host.getState().history;
    if (
      current === null ||
      current.phase !== "resuming" ||
      current.pendingResume !== id
    ) {
      return;
    }
    const firstUser = messages.find((m) => isUserMessage(m.role));
    const official = await host.readTitle(id);
    const title = official ?? deriveTitle(firstUser?.text);
    const rows = surfaceToBuffer(messages);
    host.dispatch({ type: "history-resume-ok", id, title, rows });
    // 切换后的历史行重放成节缓存：否则下一次交付按「会话已换」重建空节缓存，历史不可见
    host.replay(rows);
    // 排队块属切换前的会话：显示登记清空（核心队列里那条仍在原会话）
    host.dispatch({ type: "queued-clear" });
    host.notice(`已切换到会话「${title}」`, "success");
  } catch (error) {
    host.dispatch({
      type: "history-resume-error",
      id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * `/continue`：恢复当前目录下最新的会话。
 *
 * 候选口径见 `pickContinueTarget`：同目录已持久化非 live 会话 ∪ 当前会话（仅当它已有用户消息）；
 * 当前会话就是最新 → 只提示不切换。加载复用 `/session` 的切换路径（resuming 阶段一闪而过）。
 */
export async function continueRecentSession(
  host: HistoryPanelHost,
): Promise<void> {
  const pending = host.listRecords();
  if (pending === undefined) {
    host.notice("历史会话服务不可用（宿主未挂载 sessionQuery）", "warn");
    return;
  }
  let target: ContinueTarget | undefined;
  try {
    const records = await pending;
    const cwd =
      records.find((r) => r.current === true)?.cwd ??
      currentProjectCwd(host.getState()) ??
      process.cwd();
    target = pickContinueTarget(records, cwd);
  } catch (error) {
    host.notice(
      `会话列表读取失败：${error instanceof Error ? error.message : String(error)}`,
      "warn",
    );
    return;
  }
  if (target === undefined) {
    host.notice("当前目录下没有可恢复的会话", "info");
    return;
  }
  if (target.kind === "current") {
    host.notice("当前会话已是最新，无需恢复", "info");
    return;
  }
  host.dispatch({ type: "history-open" });
  await resumeToSession(host, target.record.id);
}

/**
 * `/new`：不重启进程新建会话（释放当前 agent handle → `agents.create` → 切到新会话）。
 *
 * 旧会话已持久化在磁盘上，可经 `/session` 切回；缓冲、滚动与排队登记按空会话归零
 * （`session-switch`），模型 / 模式等按会话隔离的状态由新会话事件重新填充。
 */
export async function startNewSession(host: HistoryPanelHost): Promise<void> {
  try {
    const created = await host.newSession();
    host.dispatch({ type: "session-switch", id: created.id, title: "" });
    host.dispatch({ type: "queued-clear" });
    host.notice(
      `已新建会话 ${created.id}（原会话可用 /session 切回）`,
      "success",
    );
  } catch (error) {
    host.notice(
      `新建会话失败：${error instanceof Error ? error.message : "未知错误"}`,
      "warn",
    );
  }
}

/** 历史会话面板键位（面板打开时整键分派进来；未列出的阶段吞键）。 */
export function handleHistoryPanelKey(
  key: KeyEvent,
  host: HistoryPanelHost,
): void {
  const h = host.getState().history;
  if (h === null) return;
  switch (h.phase) {
    case "list":
      switch (key.name) {
        case "up":
          host.dispatch({ type: "history-move", delta: -1 });
          return;
        case "down":
          host.dispatch({ type: "history-move", delta: 1 });
          return;
        case "enter": {
          const rec = historyVisibleRecords(host.getState())[h.index];
          if (rec === undefined) return;
          if (rec.live) {
            if (rec.current === true) {
              historyNotice(host, "已是当前活跃会话", "info");
              return;
            }
            if (!host.canAdoptLive(rec.id)) {
              historyNotice(
                host,
                "live 会话不可切换（仍由其它进程或本 TUI 之外持有）",
                "warn",
              );
              return;
            }
          }
          void resumeToSession(host, rec.id);
          return;
        }
        case "tab":
          host.dispatch({ type: "history-scope-toggle" });
          return;
        case " ":
        case "space":
          toggleMarkRecord(host);
          return;
        case "a":
          markAllRecords(host);
          return;
        case "c":
          clearMarkedRecords(host);
          return;
        case "d":
        case "delete":
        case "backspace":
          confirmDeleteRecord(host);
          return;
        case "x":
          confirmClean(host);
          return;
        case "escape":
          host.dispatch({ type: "history-close" });
          return;
        default:
          return;
      }
    case "view":
      switch (key.name) {
        case "up":
          host.dispatch({ type: "history-scroll", delta: -1 });
          return;
        case "down":
          host.dispatch({ type: "history-scroll", delta: 1 });
          return;
        case "pageup":
          host.dispatch({ type: "history-scroll", delta: -host.pageRows() });
          return;
        case "pagedown":
          host.dispatch({ type: "history-scroll", delta: host.pageRows() });
          return;
        case "escape":
          host.dispatch({ type: "history-back" });
          return;
        default:
          return;
      }
    case "confirm-delete":
    case "confirm-clean":
      switch (key.name) {
        case "y":
        case "enter":
          void runPendingHistoryOp(host);
          return;
        case "n":
        case "escape":
          host.dispatch({ type: "history-confirm-cancel" });
          return;
        default:
          // 其余键吞掉，避免误触
          return;
      }
    case "deleting":
    case "cleaning":
      // 进行中：吞键；完成后由 history-delete-done / history-clean-done 回列表
      return;
    case "error":
      if (key.name === "escape") host.dispatch({ type: "history-close" });
      return;
    case "loading-list":
    case "loading-view":
    case "resuming":
      // 过渡态：Esc 可关闭（切换请求仍在途，陈旧守卫会丢弃其迟到结果）
      if (key.name === "escape") host.dispatch({ type: "history-close" });
      return;
    default:
      return;
  }
}
