// TUI/src/app/adapter/local-notices.ts — TUI 本地提示与外部日志行的进程内缓冲
//
// 职责: 保存两类只存在于当前进程的提示——`tui`（TUI 本地提示：操作回执、`/help`、配置告警等
//   经 `#notice` / `#noticeLines` 上屏的内容）与 `runtime`（运行期 stderr 桥接的宿主或插件
//   外部日志行），供 `c_log` 工具按来源读取。
// 边界: 纯内存，不落盘、不写 `shell.log`、不读会话事件；进程重启即清空。按条数与总字节
//   双上限淘汰最旧记录；最新一条本身超过字节上限时保留该条并淘汰其余记录。
// 口径: 记录 `{ ts, source, tone, text }`；`tone` 缺省时 `tui` 记 `info`、`runtime` 记 `log`；
//   读取按记录先后取最近 N 条并支持 `since` 时间下限；“仅当前进程”的空结果提示由工具层渲染。

import type { NoticeTone } from "./types.ts";

/** 允许的本地提示来源。 */
export const LOCAL_NOTICE_SOURCES = ["tui", "runtime"] as const;

/** 本地提示来源：`tui` = TUI 本地提示；`runtime` = stderr 桥接的外部日志行。 */
export type LocalNoticeSource = (typeof LOCAL_NOTICE_SOURCES)[number];

/** 条数缺省上限（超出淘汰最旧记录）。 */
export const LOCAL_NOTICE_MAX_ENTRIES = 500;

/** 总字节缺省上限（按正文 UTF-8 字节计；超出淘汰最旧记录）。 */
export const LOCAL_NOTICE_MAX_BYTES = 256 * 1024;

/** 一条本地提示记录。 */
export interface LocalNoticeRecord {
  /** 记录时刻（epoch ms）。 */
  readonly ts: number;
  /** 来源。 */
  readonly source: LocalNoticeSource;
  /** 展示分级。 */
  readonly tone: NoticeTone;
  /** 正文（`tui` 多行提示保留换行）。 */
  readonly text: string;
}

/** 写入一条记录时的入参。 */
export interface LocalNoticeInput {
  /** 来源。 */
  readonly source: LocalNoticeSource;
  /** 正文。 */
  readonly text: string;
  /** 展示分级；缺省按来源（`tui` → `info`，`runtime` → `log`）。 */
  readonly tone?: NoticeTone | undefined;
  /** 记录时刻（epoch ms）；缺省取缓冲时钟（`Date.now`）。 */
  readonly ts?: number | undefined;
}

/** 读取选项。 */
export interface LocalNoticeReadOptions {
  /** 时间下限（epoch ms；只取 `ts >= since` 的记录）。 */
  readonly since?: number | undefined;
  /** 取最近 N 条；缺省不截断，非正或非法回空数组。 */
  readonly limit?: number | undefined;
}

/** 缓冲构造选项（测试可调小上限并注入时钟）。 */
export interface LocalNoticeBufferOptions {
  /** 条数上限；非正整数回退缺省。 */
  readonly maxEntries?: number | undefined;
  /** 总字节上限；非正整数回退缺省。 */
  readonly maxBytes?: number | undefined;
  /** 时钟（缺省 `Date.now`）。 */
  readonly now?: (() => number) | undefined;
}

/** 写入面（App 侧接线依赖它）。 */
export interface LocalNoticeRecorder {
  record(input: LocalNoticeInput): LocalNoticeRecord;
}

/** 读取面（`c_log` 工具依赖它）。 */
export interface LocalNoticeReader {
  read(options?: LocalNoticeReadOptions): readonly LocalNoticeRecord[];
}

/** 正整数归一：非法值回退缺省。 */
function positiveInt(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : fallback;
}

/** 合法时刻（取整到毫秒）；非法值回 `undefined`。 */
function validTs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.floor(value)
    : undefined;
}

/** 正文的 UTF-8 字节数。 */
function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * 本地提示内存环形缓冲。
 *
 * 写入即追加，随后按条数与总字节双上限从最旧一端淘汰；读取返回按记录先后的新数组。
 */
export class LocalNoticeBuffer
  implements LocalNoticeRecorder, LocalNoticeReader
{
  readonly #entries: LocalNoticeRecord[] = [];
  readonly #maxEntries: number;
  readonly #maxBytes: number;
  readonly #now: () => number;
  #bytes = 0;

  constructor(options: LocalNoticeBufferOptions = {}) {
    this.#maxEntries = positiveInt(
      options.maxEntries,
      LOCAL_NOTICE_MAX_ENTRIES,
    );
    this.#maxBytes = positiveInt(options.maxBytes, LOCAL_NOTICE_MAX_BYTES);
    this.#now = options.now ?? Date.now;
  }

  /** 当前保留条数。 */
  get size(): number {
    return this.#entries.length;
  }

  /** 当前保留正文的 UTF-8 总字节数。 */
  get bytes(): number {
    return this.#bytes;
  }

  /** 写入一条记录并返回归一化后的记录；超上限时淘汰最旧记录。 */
  record(input: LocalNoticeInput): LocalNoticeRecord {
    const ts = validTs(input.ts) ?? validTs(this.#now()) ?? Date.now();
    const tone: NoticeTone =
      input.tone ?? (input.source === "runtime" ? "log" : "info");
    const entry: LocalNoticeRecord = {
      ts,
      source: input.source,
      tone,
      text: input.text,
    };
    this.#entries.push(entry);
    this.#bytes += utf8Bytes(entry.text);
    this.#evict();
    return entry;
  }

  /** 读取记录（按记录先后）：先按 `since` 过滤，再取最近 `limit` 条。 */
  read(options: LocalNoticeReadOptions = {}): readonly LocalNoticeRecord[] {
    const since = validTs(options.since);
    const matched =
      since === undefined
        ? [...this.#entries]
        : this.#entries.filter((entry) => entry.ts >= since);
    if (options.limit === undefined) return matched;
    if (
      typeof options.limit !== "number" ||
      !Number.isFinite(options.limit) ||
      options.limit < 1
    ) {
      return [];
    }
    const limit = Math.floor(options.limit);
    return limit < 1 ? [] : matched.slice(-limit);
  }

  /** 清空全部记录。 */
  clear(): void {
    this.#entries.length = 0;
    this.#bytes = 0;
  }

  /** 双上限淘汰：从最旧一端移除，直到条数与字节都不超限；仅剩一条时保留。 */
  #evict(): void {
    while (
      this.#entries.length > this.#maxEntries ||
      (this.#bytes > this.#maxBytes && this.#entries.length > 1)
    ) {
      const oldest = this.#entries.shift();
      if (oldest === undefined) break;
      this.#bytes -= utf8Bytes(oldest.text);
    }
  }
}
