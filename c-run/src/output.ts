/**
 * 输出截断与溢写(第 4 条、第 7 节第 3 项)。
 *
 * 职责: 按块累积两条流, 超过 `maxOutputChars` 后丢头部只留尾部窗口(字节窗按字符上限的四倍
 *   封顶, 内存占用不随输出总量增长); 溢写目录落在会话目录 `c-run/tmp/` 下(经 c-path 取会话
 *   目录), 不可写时降级系统临时目录; 目录权限 0700、日志 0600; 清单按 `spillKeep` 删最旧,
 *   卸载清空。
 * 边界: 只做内存窗口与落盘, 不起子进程、不做解码验收; 非 UTF-8 字节按可解码前缀保留, 不抛错。
 */

import {
  chmodSync,
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  rmSync,
  type WriteStream,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { WarnOnce } from "./faces.ts";

/** 字节窗相对字符上限的倍数(UTF-8 单字符最多四字节)。 */
const BYTES_PER_CHAR = 4;

/** 溢写目录权限。 */
const SPILL_DIR_MODE = 0o700;

/** 溢写日志权限。 */
const SPILL_FILE_MODE = 0o600;

/** 系统临时区降级基目录名。 */
export const FALLBACK_SPILL_BASE = "dsh-c-run";

/** 一次流的快照。 */
export interface StreamSnapshot {
  /** 保留文本(尾部窗口)。 */
  readonly text: string;
  /** 是否发生了截断。 */
  readonly truncated: boolean;
}

/** 单条流的累积器。 */
export class StreamCollector {
  readonly #maxChars: number;
  readonly #maxBytes: number;
  readonly #chunks: Buffer[] = [];
  readonly #spillPath: string | undefined;
  #bytes = 0;
  #droppedBytes = 0;
  #spill: WriteStream | undefined;
  #spillBroken = false;

  constructor(options: {
    readonly maxChars: number;
    readonly spillPath?: string | undefined;
  }) {
    this.#maxChars = Math.max(1, options.maxChars);
    this.#maxBytes = this.#maxChars * BYTES_PER_CHAR;
    this.#spillPath = options.spillPath;
  }

  /** 追加一块输出(同时写溢写文件)。 */
  push(chunk: Buffer): void {
    this.#writeSpill(chunk);
    if (chunk.length === 0) return;
    this.#chunks.push(chunk);
    this.#bytes += chunk.length;
    this.#trim();
  }

  /** 取尾部窗口快照; 非 UTF-8 字节解成替换字符, 不抛错。 */
  snapshot(): StreamSnapshot {
    const decoded = new TextDecoder("utf-8").decode(
      Buffer.concat(this.#chunks),
    );
    const overChars = decoded.length > this.#maxChars;
    const text = overChars
      ? decoded.slice(decoded.length - this.#maxChars)
      : decoded;
    return { text, truncated: this.#droppedBytes > 0 || overChars };
  }

  /** 结束溢写写入(没有溢写时立即完成)。 */
  async close(): Promise<void> {
    const stream = this.#spill;
    this.#spill = undefined;
    if (stream === undefined) return;
    await new Promise<void>((resolve) => {
      stream.once("error", () => resolve());
      stream.end(() => resolve());
    });
  }

  /** 丢头部直到字节窗不超上限。 */
  #trim(): void {
    while (this.#bytes > this.#maxBytes && this.#chunks.length > 0) {
      const head = this.#chunks[0];
      if (head === undefined) return;
      const excess = this.#bytes - this.#maxBytes;
      if (head.length <= excess) {
        this.#chunks.shift();
        this.#bytes -= head.length;
        this.#droppedBytes += head.length;
        continue;
      }
      this.#chunks[0] = head.subarray(excess);
      this.#bytes -= excess;
      this.#droppedBytes += excess;
      return;
    }
  }

  /** 懒开溢写写入; 打开失败只关掉本条流的溢写, 不影响执行。 */
  #writeSpill(chunk: Buffer): void {
    if (this.#spillPath === undefined || this.#spillBroken) return;
    if (this.#spill === undefined) {
      try {
        this.#spill = createWriteStream(this.#spillPath, {
          mode: SPILL_FILE_MODE,
        });
        this.#spill.on("error", () => {
          this.#spillBroken = true;
        });
      } catch {
        this.#spillBroken = true;
        return;
      }
    }
    this.#spill.write(chunk);
  }
}

/** 一次执行的溢写目录。 */
export interface SpillSession {
  /** 本次执行的目录。 */
  readonly dir: string;
  /** 某条流的日志文件路径。 */
  fileFor(stream: "stdout" | "stderr"): string;
}

/**
 * 溢写目录清单: 建目录、按保留个数删最旧、卸载清空。
 *
 * 基目录由调用方按需算好(会话目录下 `c-run/tmp/` 或 `undefined` 表示不可用), 本类负责降级到
 * 系统临时目录、建本次目录、登记与清理。
 */
export class SpillStore {
  readonly #keep: number;
  readonly #warnOnce: WarnOnce;
  readonly #dirs: Array<{ readonly dir: string; readonly at: number }> = [];

  constructor(options: { readonly keep: number; readonly warnOnce: WarnOnce }) {
    this.#keep = Math.max(1, options.keep);
    this.#warnOnce = options.warnOnce;
  }

  /** 建本次执行的溢写目录; 两级基目录都不可用时回 `undefined`(不阻断执行)。 */
  create(base: string | undefined): SpillSession | undefined {
    const dir = this.#makeDir(base);
    if (dir === undefined) return undefined;
    return {
      dir,
      fileFor: (stream) => join(dir, `${stream}.log`),
    };
  }

  /** 丢弃一次执行的目录(未截断时用)。 */
  discard(session: SpillSession): void {
    this.#remove(session.dir);
  }

  /** 清空本进程建过的全部目录(卸载用, 幂等)。 */
  clearAll(): void {
    for (const entry of [...this.#dirs]) this.#remove(entry.dir);
  }

  /** 当前登记的目录(用例断言用)。 */
  dirs(): readonly string[] {
    return this.#dirs.map((entry) => entry.dir);
  }

  /** 建本次目录并登记; 会话目录给了却不可写时告警一次。 */
  #makeDir(base: string | undefined): string | undefined {
    if (base !== undefined) {
      const preferred = this.#ensureBase(base);
      if (preferred !== undefined) {
        const made = this.#mkdtemp(preferred);
        if (made !== undefined) return made;
      }
      // 会话目录不可写: 降级并告警一次; 会话 id 未知(未给基目录)时静默降级
      this.#warnOnce(
        "spill-fallback",
        "[c-run] warn: 会话目录不可写, 溢写降级到系统临时目录",
      );
    }
    const fallback = this.#ensureBase(join(tmpdir(), FALLBACK_SPILL_BASE));
    if (fallback === undefined) {
      this.#warnOnce(
        "spill-unavailable",
        "[c-run] warn: 溢写目录不可用, 本次输出只保留内存尾部窗口",
      );
      return undefined;
    }
    return this.#mkdtemp(fallback);
  }

  /** 确保基目录存在且权限 0700。 */
  #ensureBase(base: string): string | undefined {
    try {
      mkdirSync(base, { recursive: true, mode: SPILL_DIR_MODE });
      return base;
    } catch {
      return undefined;
    }
  }

  /** 建本次目录, 登记并裁剪保留个数。 */
  #mkdtemp(base: string): string | undefined {
    try {
      const dir = mkdtempSync(join(base, "run-"));
      chmodSync(dir, SPILL_DIR_MODE);
      this.#dirs.push({ dir, at: Date.now() });
      this.#trim();
      return dir;
    } catch {
      return undefined;
    }
  }

  /** 超过保留个数时删最旧。 */
  #trim(): void {
    while (this.#dirs.length > this.#keep) {
      const oldest = this.#dirs[0];
      if (oldest === undefined) return;
      this.#remove(oldest.dir);
    }
  }

  /** 删除一个目录并摘出登记表(删除失败只忽略)。 */
  #remove(dir: string): void {
    const index = this.#dirs.findIndex((entry) => entry.dir === dir);
    if (index >= 0) this.#dirs.splice(index, 1);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 目录已被外部清掉: 忽略。
    }
  }
}
