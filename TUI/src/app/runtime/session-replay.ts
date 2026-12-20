// TUI/src/app/runtime/session-replay.ts — 启动即恢复：既有消息与工具记录逐条重放到会话区
//
// 起点（`-c` / `--resume <id>`）时宿主不再重放历史事件，界面得自己把已有内容铺回来：
//   1. 读归一化消息（adapter 的 `readHistoryMessages`：live `Session.readEvents()` → `readSurface` → `readSession`）；
//   2. `surfaceToBuffer` 折成历史行（回合分隔线 / step 头 / 工具行 / 正文；thinking 不还原，
//      整条纯空白的消息丢弃）；
//   3. `history-restore` 落状态（会话 id 与标题 + 视图复位），再经 App 把行重放成节缓存
//      （`sectionsFromBuffer(rows, {history:true})` → 历史节归会话区）。
//
// 读取失败只给一条 warn notice（不抛、不阻塞启动）：缺历史不掀翻界面，后续新内容照常上屏。

import type { HistoryMessage, NoticeTone } from "../adapter/types.ts";
import { surfaceToBuffer } from "../commands.ts";
import type { HistoryRow, StateAction } from "../state.ts";

/** 重放所需的副作用出口（App 注入）。 */
export interface SessionReplayHost {
  /** 当前活跃会话 id（null = 尚无会话，直接跳过） */
  sessionId(): string | null;
  /** 当前会话标题（随状态一起复位；正式标题由 `session/title` 事件另路刷新） */
  title(): string;
  /** 读归一化消息（宿主读口降级链在 adapter 侧） */
  readMessages(id: string): Promise<HistoryMessage[]>;
  dispatch(action: StateAction): void;
  /** 历史行 → 节缓存（历史节标 `history`，路由到会话区） */
  replay(rows: readonly HistoryRow[]): void;
  notice(text: string, tone?: NoticeTone): void;
  /** 会话是否仍是当前会话（异步回执回来时防陈旧：用户可能已切走 / 已释放） */
  isCurrent(id: string): boolean;
}

/**
 * 重放启动时恢复的会话。
 *
 * 空历史（刚建的新会话 / 读不到内容）→ 不动状态；读取失败 → warn notice 并返回。
 */
export async function replayResumedSession(
  host: SessionReplayHost,
): Promise<void> {
  const id = host.sessionId();
  if (id === null) return;
  let messages: HistoryMessage[];
  try {
    messages = await host.readMessages(id);
  } catch (error) {
    if (!host.isCurrent(id)) return;
    host.notice(
      `历史重放失败：${
        error instanceof Error ? error.message : String(error)
      }（既有记录未上屏，仅显示后续新内容）`,
      "warn",
    );
    return;
  }
  if (!host.isCurrent(id)) return;
  const rows = surfaceToBuffer(messages);
  if (rows.length === 0) return;
  host.dispatch({ type: "history-restore", id, title: host.title(), rows });
  host.replay(rows);
}
