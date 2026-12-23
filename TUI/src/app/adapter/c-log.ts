// TUI/src/app/adapter/c-log.ts — 模型面工具 `c_log` 的数据面（shell / notice / tui / runtime 四来源）
//
// 职责: 按来源取日志原文 —— `shell` 读会话目录下 `shell.log`（`$` 模式的命令与输出，
//   1 MiB 轮转副本为 `.1`），`notice` 从宿主会话事件里抽 `source.form:'notice'` 消息
//   （被 compaction 折叠出上下文、日志里仍在的一次性事件交代）；`tui` / `runtime` 读
//   `local-notices.ts` 的进程内缓冲（TUI 本地提示 / stderr 桥接的外部日志行）。
// 边界: 只读; 不写任何自有库; 不改 `shell.log` 的写入格式与轮转口径（那在 `shell-log.ts`）。
//   notice 一律走宿主读取面（live `Session.readEvents()` → `sessionQuery.readSession` →
//   `readSurface`），不直读 zstd 日志、不新增依赖；`tui` / `runtime` 只读内存缓冲，不落盘。
// 口径: 参数只有来源 / 条数 / 起始时间三项（`IMPLEMENTATION.md` 5.21）；非法值在工具层
//   归一化并回明确失败，本文件只做数据读取与解析。

import { existsSync, readFileSync } from "node:fs";
import type { LocalNoticeRecord, LocalNoticeSource } from "./local-notices.ts";
import { SHELL_LOG_NAME, shellLogDir } from "./shell-log.ts";
import type { SessionQueryLike, SessionStoreLike } from "./types.ts";

/** 允许的日志来源。 */
export const CLOG_SOURCES = ["shell", "notice", "tui", "runtime"] as const;

/** 日志来源（`shell` = `$` 模式落盘，`notice` = 宿主 notice 历史，`tui` / `runtime` = 进程内缓冲）。 */
export type CLogSource = (typeof CLOG_SOURCES)[number];

/** 条数缺省 / 上限（沿用旧代口径）。 */
export const CLOG_DEFAULT_LIMIT = 20;
export const CLOG_MAX_LIMIT = 200;

/** 归一化条数：缺省值 / 非法回落缺省 / 超上限钳到上限。 */
export function normalizeLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return CLOG_DEFAULT_LIMIT;
  }
  return Math.min(Math.floor(value), CLOG_MAX_LIMIT);
}

/** 起始时间解析结果：`none` = 未给；`invalid` = 给了但解析不出。 */
export type SinceParse =
  { ok: true; value?: number } | { ok: false; error: string };

/** 解析起始时间：epoch 毫秒数字或 ISO 8601 字符串。 */
export function parseSince(value: unknown): SinceParse {
  if (value === undefined || value === null || value === "")
    return { ok: true };
  if (typeof value === "number" && Number.isFinite(value)) {
    return { ok: true, value };
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return { ok: true, value: ms };
  }
  return {
    ok: false,
    error: `起始时间无法解析（${String(value)}）：应为 ISO 8601 字符串或 epoch 毫秒`,
  };
}

/** 输出格式的 `HH:mm:ss`（时区跟随本机；只做展示）。 */
export function clock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// ---------------------------------------------------------------------------
// 来源一: shell.log
// ---------------------------------------------------------------------------

/** `shell.log` 里的一段（一次 `$` 命令记录，含 stdout / stderr / 退出摘要）。 */
export interface ShellLogBlock {
  /** 记录开始时刻（epoch ms，取自段首 ISO 时间戳）。 */
  startedAt: number;
  /** 段的原文（含段首与段尾）。 */
  text: string;
}

/** 段首行形制：`===== <ISO 时间> · $ <命令>`。 */
const SHELL_BLOCK_HEAD = /^===== (\S+) · \$ /;

/** 把 `shell.log` 文本切成记录段（纯函数）；无法解析段首的行归入上一段。 */
export function parseShellLogBlocks(text: string): ShellLogBlock[] {
  const blocks: ShellLogBlock[] = [];
  let current: { startedAt: number; lines: string[] } | undefined;
  for (const line of text.split("\n")) {
    const head = SHELL_BLOCK_HEAD.exec(line);
    if (head !== null) {
      if (current !== undefined) {
        blocks.push({
          startedAt: current.startedAt,
          text: current.lines.join("\n"),
        });
      }
      const startedAt = Date.parse(head[1] ?? "");
      current = {
        startedAt: Number.isNaN(startedAt) ? 0 : startedAt,
        lines: [line],
      };
      continue;
    }
    if (current !== undefined) current.lines.push(line);
  }
  if (current !== undefined) {
    blocks.push({
      startedAt: current.startedAt,
      text: current.lines.join("\n"),
    });
  }
  return blocks;
}

/** shell 来源读取结果。 */
export interface ShellLogRead {
  readonly ok: boolean;
  readonly blocks: readonly ShellLogBlock[];
  /** 实际读取的文件路径（主文件；不存在时给理论路径）。 */
  readonly path?: string;
  /** `ok=false` 的原因；`ok=true` 时用于「无记录」的补充说明。 */
  readonly note?: string;
}

/**
 * 读一个会话的 `$` 命令记录（轮转副本在前、主文件在后，合起来按时间顺序）。
 *
 * 会话目录定位复用 `session-paths.ts`（id 白名单 + realpath 包含性校验）。
 * 目录不存在 / 文件缺失都回 `ok=true` + 空记录（有效会话尚未执行过 `$` 命令不算错）。
 */
export function readShellLog(options: {
  sessionId: string;
  roots?: readonly string[] | undefined;
}): ShellLogRead {
  const found = shellLogDir(options.sessionId, options.roots ?? undefined);
  if (!found.ok) {
    return { ok: false, blocks: [], note: found.reason };
  }
  const path = `${found.path}/${SHELL_LOG_NAME}`;
  const rotated = `${path}.1`;
  const blocks: ShellLogBlock[] = [];
  const readOne = (file: string): void => {
    if (!existsSync(file)) return;
    try {
      blocks.push(...parseShellLogBlocks(readFileSync(file, "utf8")));
    } catch {
      /* 轮转副本读失败不影响主文件 */
    }
  };
  readOne(rotated);
  readOne(path);
  const note = blocks.length === 0 ? "会话目录下没有 shell.log" : undefined;
  return {
    ok: true,
    blocks,
    path,
    ...(note === undefined ? {} : { note }),
  };
}

// ---------------------------------------------------------------------------
// 来源二: 宿主 notice 历史
// ---------------------------------------------------------------------------

/** 一条 notice 记录（从会话事件抽取后的归一形态）。 */
export interface NoticeEntry {
  /** 消息 id（`user/message` 与 `agent/inbox/spliced.inserted` 同 id 双现，据此去重）。 */
  id: string;
  /** 生产者类别（`source.kind`）。 */
  kind: string;
  /** 一行摘要（`source.summary`）。 */
  summary?: string;
  /** 原文（content 里 text 块拼接）。 */
  content: string;
  /** 承载事件时间（epoch ms）。 */
  ts: number;
  /** 事件序号（保持日志顺序用）。 */
  seq: number;
}

/** 从 content 块数组取纯文本（只收 text 块）。 */
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const texts: string[] = [];
  for (const block of content) {
    if (block === null || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b["type"] === "text" && typeof b["text"] === "string") {
      texts.push(b["text"]);
    }
  }
  return texts.join("");
}

/** 单条消息 → notice 记录；不是 notice 时回 undefined。 */
function noticeEntryOf(
  message: Record<string, unknown>,
  ts: number,
  seq: number,
): NoticeEntry | undefined {
  const source = message["source"];
  if (source === null || typeof source !== "object") return undefined;
  const face = source as Record<string, unknown>;
  if (face["form"] !== "notice") return undefined;
  const id =
    typeof message["id"] === "string" && message["id"] !== ""
      ? message["id"]
      : `${seq}`;
  const summary =
    typeof face["summary"] === "string" ? face["summary"] : undefined;
  return {
    id,
    kind: typeof face["kind"] === "string" ? face["kind"] : "",
    ...(summary === undefined ? {} : { summary }),
    content: contentText(message["content"]),
    ts,
    seq,
  };
}

/**
 * 从会话事件里抽 notice 记录（保留日志顺序，按消息 id 去重）。
 *
 * 判别：`source.form === 'notice'`；来源两类：`user/message` 事件的 `data` 与
 * `agent/inbox/spliced` 事件的 `data.inserted[]`。同一 notice 会在两类事件里同 id 双现
 * （实测），按 id 去重保留先出现的一条。
 */
export function parseNoticeEvents(
  events: readonly Record<string, unknown>[],
): NoticeEntry[] {
  const entries: NoticeEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: NoticeEntry | undefined): void => {
    if (entry === undefined || seen.has(entry.id)) return;
    seen.add(entry.id);
    entries.push(entry);
  };
  for (const event of events) {
    const type = event["type"];
    const seq = typeof event["seq"] === "number" ? event["seq"] : 0;
    const ts = typeof event["time"] === "number" ? event["time"] : 0;
    const data = event["data"];
    if (data === null || typeof data !== "object") continue;
    const payload = data as Record<string, unknown>;
    if (type === "user/message") {
      push(noticeEntryOf(payload, ts, seq));
      continue;
    }
    if (type === "agent/inbox/spliced") {
      const inserted = payload["inserted"];
      if (!Array.isArray(inserted)) continue;
      for (const item of inserted) {
        if (item === null || typeof item !== "object") continue;
        push(noticeEntryOf(item as Record<string, unknown>, ts, seq));
      }
    }
  }
  return entries;
}

/** 会话事件读取结果。 */
export type EventLogRead =
  | { readonly ok: true; readonly events: readonly Record<string, unknown>[] }
  | { readonly ok: false; readonly error: string };

/**
 * 读一个会话的原始事件日志（live `Session.readEvents()` → `readSession` 完整日志 → `readSurface` fold）。
 *
 * live 读取失败或为空时回落持久读取面；`readSession` 对混合日志会抛校验错，故失败后回落
 * `readSurface`；三者都不可用或都抛错才回失败（附各读取面的失败原因）。
 */
export async function readSessionEventLog(options: {
  sessionId: string;
  sessionQuery?: SessionQueryLike | undefined;
  sessionStore?: SessionStoreLike | undefined;
}): Promise<EventLogRead> {
  const { sessionId } = options;
  const store = options.sessionStore;
  if (store !== undefined) {
    try {
      const live = store.get(sessionId);
      const readEvents = live?.readEvents;
      if (live !== undefined && readEvents !== undefined) {
        const events = await readEvents.call(live);
        if (events.length > 0) return { ok: true, events };
      }
    } catch {
      /* live 读取失败 → 走持久读取面 */
    }
  }
  const query = options.sessionQuery;
  if (query === undefined) {
    return {
      ok: false,
      error: "宿主 sessionQuery 服务不可用，无法读 notice 历史",
    };
  }
  const errors: string[] = [];
  const readSession = query.readSession;
  if (typeof readSession === "function") {
    try {
      const snapshot = await readSession.call(query, sessionId);
      if (Array.isArray(snapshot.events)) {
        return { ok: true, events: snapshot.events };
      }
      errors.push("readSession 回执无 events");
    } catch (error) {
      errors.push(`readSession: ${String(error)}`);
    }
  }
  const readSurface = query.readSurface;
  if (typeof readSurface === "function") {
    try {
      const snapshot = await readSurface.call(query, sessionId);
      if (Array.isArray(snapshot.events)) {
        return { ok: true, events: snapshot.events };
      }
      errors.push("readSurface 回执无 events");
    } catch (error) {
      errors.push(`readSurface: ${String(error)}`);
    }
  }
  return {
    ok: false,
    error: `读会话事件失败（${errors.length > 0 ? errors.join("; ") : "无可用读取面"}）`,
  };
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

/** 截取最近 N 条（保持原顺序）；`since` 可给下限。 */
export function takeRecent<T>(
  items: readonly T[],
  limit: number,
  timestampOf: (item: T) => number,
  since?: number | undefined,
): readonly T[] {
  const filtered =
    since === undefined
      ? items
      : items.filter((item) => timestampOf(item) >= since);
  return filtered.length <= limit ? filtered : filtered.slice(-limit);
}

/** shell 来源的文本回执。 */
export function renderShellLog(
  sessionId: string,
  blocks: readonly ShellLogBlock[],
  path: string | undefined,
): string {
  if (blocks.length === 0) {
    return `会话 ${sessionId}: 无 $ 命令记录`;
  }
  const lines = [
    `会话 ${sessionId}: 最近 ${blocks.length} 条 $ 命令记录${path === undefined ? "" : `（${path}）`}`,
  ];
  for (const block of blocks) {
    lines.push("", block.text.replace(/\n+$/, ""));
  }
  return lines.join("\n");
}

/** notice 来源的文本回执。 */
export function renderNoticeLog(
  sessionId: string,
  entries: readonly NoticeEntry[],
): string {
  if (entries.length === 0) {
    return `会话 ${sessionId}: 无 notice 记录`;
  }
  const lines = [`会话 ${sessionId}: 最近 ${entries.length} 条 notice 原文`];
  entries.forEach((entry, index) => {
    const summary =
      entry.summary !== undefined && entry.summary !== ""
        ? `\n摘要: ${entry.summary}`
        : "";
    lines.push(
      "",
      `#${index + 1} [${clock(entry.ts)}] kind=${entry.kind} (${entry.id})${summary}`,
      entry.content,
    );
  });
  return lines.join("\n");
}

/** 本地提示来源（`tui` / `runtime`：仅当前进程）的文本回执。 */
export function renderLocalNoticeLog(
  sessionId: string,
  source: LocalNoticeSource,
  records: readonly LocalNoticeRecord[],
): string {
  if (records.length === 0) {
    return `会话 ${sessionId}: 无 ${source} 记录（仅当前进程，重启后清空）`;
  }
  const lines = [
    `会话 ${sessionId}: 最近 ${records.length} 条 ${source} 记录（仅当前进程）`,
  ];
  records.forEach((record, index) => {
    lines.push(
      "",
      `#${index + 1} [${clock(record.ts)}] tone=${record.tone}`,
      record.text,
    );
  });
  return lines.join("\n");
}
