// TUI/src/app/adapter/shell-log.ts — `$` 模式命令与输出的落盘（会话目录内，1 MiB 轮转）
//
// 落点（用户裁定）：**当前会话目录**下的 `shell.log`——每条命令一段，带起止时间戳与退出码；
// 单文件超过 1 MiB 时先轮转为 `shell.log.1`（旧的 `.1` 被覆盖，只留一份历史），再起新文件。
// 会话目录定位复用 `session-paths.ts`（单段 id 白名单 + realpath 包含性校验都在那边做），
// 本文件不自己拼 `<slug>/<id>` 路径。
//
// 输出**不进模型上下文**：`$` 模式的命令与输出只上屏（kind="shell" 行）与落本文件，
// 模型需要时按路径自行用工具读取。

import {
  appendFileSync,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  locateSessionDir,
  sessionRoots,
  type SessionDirLookup,
} from "./session-paths.ts";

/** 会话目录内的输出文件名（轮转副本为同名 + `.1`）。 */
export const SHELL_LOG_NAME = "shell.log";
/** 单文件上限（字节）：超过即轮转（1 MiB）。 */
export const SHELL_LOG_MAX_BYTES = 1024 * 1024;

/** 一次执行的原始事实（与执行器 `ShellRunResult` 同形，去掉了类型依赖）。 */
export interface ShellLogResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

/** 写入文件的一条命令记录（被 guard 拦截时只有 `blocked`，没有执行结果）。 */
export interface ShellLogRecord {
  command: string;
  cwd: string;
  /** 开始时刻（epoch ms） */
  startedAt: number;
  /** 用时（ms；拦截记录为 0） */
  elapsedMs: number;
  /** 执行结果；被拦截时缺省 */
  result?: ShellLogResult | undefined;
  /** guard 拦截回执（多行原文）；非空 = 本条未执行 */
  blocked?: string | undefined;
  /** 复查被跳过（fail-open 放行；命令未复查即执行） */
  guardSkipped?: boolean | undefined;
  timeoutMs?: number | undefined;
}

/** 落盘结果：成功给出实际路径与本次追加的行区间（1 基，闭区间）。 */
export type ShellLogWriteResult =
  | { ok: true; path: string; startLine: number; endLine: number }
  | { ok: false; reason: string };

/** 文本行数（记录恒以 `\n` 结尾，故 `\n` 计数即行数）。 */
function countLines(text: string): number {
  let n = 0;
  for (const ch of text) if (ch === "\n") n += 1;
  return n;
}

/** 命令多行（粘贴）折成一行，避免记录格式与行区间解析混淆。 */
function oneLine(text: string): string {
  const flat = text.replace(/\r\n/g, "\n").replace(/\n/g, " ; ").trim();
  return flat === "" ? "(空命令)" : flat;
}

/** 退出摘要（与上屏口径同源：超时 / 退出码 / 信号 / 启动失败）。 */
function outcomeOf(record: ShellLogRecord): string {
  const result = record.result;
  if (record.blocked !== undefined) return "blocked（未执行）";
  if (result === undefined) return "no-result";
  if (result.timedOut)
    return `timeout（${Math.round((record.timeoutMs ?? 0) / 1000)}s，已终止）`;
  if (result.code === 0) return "exit 0";
  if (result.code !== null) return `exit ${result.code}`;
  if (result.signal !== null) return `signal ${result.signal}`;
  return "spawn-failed";
}

/**
 * 一条记录 → 文件文本（纯函数，便于逐字段断言）。
 *
 * 形制（每条命令一段，段尾 `--- end ---` 收口，便于按行区间回读）：
 *
 *     ===== <ISO 时间> · $ <命令>
 *     cwd: <工作目录>
 *     [→ 未复查（security-guard 不可用，按放行执行）]
 *     --- stdout ---
 *     <stdout 原文>
 *     --- stderr ---
 *     <stderr 原文>
 *     --- 输出过长，已截断（单流上限 20000 字符） ---
 *     --- blocked ---
 *     <拦截回执原文>
 *     --- end: <退出摘要> · <用时>ms ---
 */
export function formatShellRecord(record: ShellLogRecord): string {
  const lines: string[] = [
    `===== ${new Date(record.startedAt).toISOString()} · $ ${oneLine(record.command)}`,
    `cwd: ${record.cwd}`,
  ];
  if (record.guardSkipped === true) {
    lines.push("→ 未复查（security-guard 不可用，按放行执行）");
  }
  const result = record.result;
  const stdout = (result?.stdout ?? "").replace(/\r\n/g, "\n");
  const stderr = (result?.stderr ?? "").replace(/\r\n/g, "\n");
  if (stdout !== "")
    lines.push("--- stdout ---", ...stdout.replace(/\n$/, "").split("\n"));
  if (stderr !== "")
    lines.push("--- stderr ---", ...stderr.replace(/\n$/, "").split("\n"));
  if (result?.truncated === true) {
    lines.push("--- 输出过长，已截断（单流上限 20000 字符） ---");
  }
  if (record.blocked !== undefined) {
    const receipt = record.blocked.replace(/\r\n/g, "\n").replace(/\n$/, "");
    lines.push("--- blocked ---", ...receipt.split("\n"));
  }
  lines.push(
    `--- end: ${outcomeOf(record)} · ${Math.max(0, Math.round(record.elapsedMs))}ms ---`,
  );
  return lines.join("\n") + "\n";
}

/** 会话目录定位（复用 session-paths 的安全校验）。 */
export function shellLogDir(
  sessionId: string,
  roots?: readonly string[],
): SessionDirLookup {
  return locateSessionDir(sessionId, roots ?? sessionRoots());
}

/** 输出文件路径（仅用于展示；目录不存在时也返回理论路径）。 */
export function shellLogPath(dir: string): string {
  return join(dir, SHELL_LOG_NAME);
}

/**
 * 追加一条记录到会话目录下的 `shell.log`。
 *
 * 顺序：定位会话目录 → 读现有大小 → 超限则轮转（`shell.log` → `shell.log.1`）→ 追加。
 * 会话目录不存在（会话尚未持久化）/ 读写失败 → `{ok:false}`：调用方只上屏并告警，不阻断。
 */
export function appendShellRecord(
  sessionId: string,
  record: ShellLogRecord,
  roots?: readonly string[],
): ShellLogWriteResult {
  const found = shellLogDir(sessionId, roots);
  if (!found.ok) return { ok: false, reason: found.reason };
  const path = shellLogPath(found.path);
  const rotated = shellLogPath(found.path) + ".1";
  const text = formatShellRecord(record);
  try {
    let existing = "";
    if (existsSync(path)) {
      const size = statSync(path).size;
      if (size + Buffer.byteLength(text, "utf8") > SHELL_LOG_MAX_BYTES) {
        // 轮转：旧副本直接覆盖（只留上一份），主文件重开
        if (existsSync(rotated)) unlinkSync(rotated);
        renameSync(path, rotated);
        writeFileSync(path, "", "utf8");
      } else {
        existing = readFileSync(path, "utf8");
      }
    }
    const startLine = countLines(existing) + 1;
    appendFileSync(path, text, "utf8");
    return {
      ok: true,
      path,
      startLine,
      endLine: startLine + countLines(text) - 1,
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
