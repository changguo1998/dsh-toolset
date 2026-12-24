/**
 * 审计双写（决策 4a：会话 JSONL 权威 + c-memory P 级跨会话留痕）：
 *
 * | 位置 | 载体 | 谁管 | 不可用时 |
 * | --- | --- | --- | --- |
 * | 会话份 | `<会话目录>/auto-approve-audit.jsonl`（目录经 `cPath.ensure`） | 本包（`appendFileSync`） | **退回人工面板 + 一次警告**（fail-closed） |
 * | 项目份 | c-memory P 级 `category = approval_audit`（逐行键写） | c-memory | 跳过（计数 + 一次 warn，不影响裁定） |
 *
 * 每行字段两处同形，**不记参数原文与命令全文**（避免把凭据 / 敏感路径写进日志）。
 * 会话那份单文件上限 16 MiB（可配置）；达上限保留最近一半并写一条 `truncated` marker 行。
 * 项目那份仅在会话份写入成功后异步 fire-and-forget 写入；失败不重试、不抛。
 */

import {
  appendFileSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { AuditHealth, AuditLine, FingerprintView } from "./types.ts";

/** 会话审计文件名。 */
export const AUDIT_FILE_NAME = "auto-approve-audit.jsonl";
/** c-memory 分类名。 */
export const AUDIT_KIND = "approval_audit";
/** 进程内保留的最近审计行数（`/autoapprove log` 与 `recent()`）。 */
export const RECENT_LIMIT = 200;

/** 宿主 `cPath` 服务面的最小面：确保会话目录存在（0700）并返回路径。 */
export interface CPathLike {
  ensure(sessionId: string): Promise<string>;
}

/** 宿主 `cMemory` 服务面的最小面：按（等级, 分类, 键）覆盖写。 */
export interface CMemoryLike {
  write(input: {
    level: "P";
    category: string;
    key: string;
    text: string;
    tags?: readonly string[];
    sessionId?: string;
  }): Promise<unknown>;
}

/** 审计写入口（判定层只依赖 `sessionUsable()`）。 */
export interface AuditWriter {
  /** 会话那份当前是否可写（`false` = 判定必须退回人工面板）。 */
  sessionUsable(): boolean;
  /** 记一行（会话那份成功后才写项目份；会话失败即降级，不抛错）。 */
  write(line: AuditLine): Promise<void>;
  /** 健康度快照（副本）。 */
  health(): AuditHealth;
  /** 进程内最近 n 行（新 → 旧）。 */
  recent(n: number): readonly AuditLine[];
  /** 释放（清空进程内最近记录）。 */
  dispose(): void;
}

/** 创建审计写入器。 */
export function createAudit(options: {
  cPath: CPathLike | undefined;
  /**
   * 项目那份的 cMemory 面；可传 getter 以延迟到首次使用再解析（真实宿主里
   * c-memory 依赖 cTool / cCommand / cPath，可能晚于本包 apply；apply 时直接读会永久缺失）。
   */
  cMemory: CMemoryLike | (() => CMemoryLike | undefined) | undefined;
  /** 是否写项目那份（`audit.project`）。 */
  projectEnabled: boolean;
  /** 会话那份单文件上限（字节）。 */
  maxBytes: number;
  warn: (message: string) => void;
}): AuditWriter {
  const recent: AuditLine[] = [];
  const health: AuditHealth = {
    sessionWritable: true,
    projectWritable:
      options.projectEnabled &&
      (typeof options.cMemory === "function" || options.cMemory !== undefined),
    projectSkipped: 0,
    sessionLines: 0,
    truncated: false,
  };
  let warnedProject = false;
  let seq = 0;

  /** 取当前 cMemory 面（getter 时延迟解析；抛错按不可用处理）。 */
  function memoryNow(): CMemoryLike | undefined {
    if (typeof options.cMemory !== "function") return options.cMemory;
    try {
      return options.cMemory();
    } catch {
      return undefined;
    }
  }

  /** 项目份是否可用；getter 返回 undefined 时告警一次，之后每次现取（服务晚到可恢复）。 */
  function projectUsable(): boolean {
    if (!options.projectEnabled) return false;
    if (typeof options.cMemory !== "function") return health.projectWritable;
    if (memoryNow() !== undefined) {
      health.projectWritable = true;
      return true;
    }
    health.projectWritable = false;
    if (!warnedProject) {
      warnedProject = true;
      options.warn(
        "cMemory 未挂载或不可用：项目那份审计行将被跳过（不影响裁定）",
      );
    }
    return false;
  }

  /** 会话那份降级（只生效一次：置不可写、记原因、告警一次）。 */
  function degrade(reason: string): void {
    if (!health.sessionWritable) return;
    health.sessionWritable = false;
    health.degradedReason = reason;
    options.warn(`${reason}：自动放行已停用，未命中判据的请求回到人工面板`);
  }

  if (options.cPath === undefined) {
    degrade("cPath 服务不可用（未挂载或会话目录不可得），会话审计不可用");
  }
  if (
    options.projectEnabled &&
    typeof options.cMemory !== "function" &&
    options.cMemory === undefined
  ) {
    health.projectWritable = false;
    warnedProject = true;
    options.warn(
      "cMemory 未挂载或不可用：项目那份审计行将被跳过（不影响裁定）",
    );
  }

  /** 达上限截断：保留最近一半并写 marker。 */
  function truncate(path: string): void {
    const raw = readFileSync(path, "utf8");
    const lines = raw.split("\n").filter((line) => line.length > 0);
    const keep = lines.slice(Math.floor(lines.length / 2));
    const marker = JSON.stringify({
      t: new Date().toISOString(),
      truncated: true,
      keptLines: keep.length,
    });
    writeFileSync(path, `${[marker, ...keep].join("\n")}\n`, "utf8");
    health.truncated = true;
  }

  /** 写会话那份；成功返回 true，失败降级并返回 false（不抛错）。 */
  async function writeSession(line: AuditLine): Promise<boolean> {
    const cPath = options.cPath;
    if (cPath === undefined) {
      degrade("cPath 服务不可用（未挂载或会话目录不可得），会话审计不可用");
      return false;
    }
    let dir: string;
    try {
      dir = await cPath.ensure(line.sessionId);
      if (typeof dir !== "string" || dir.length === 0) {
        throw new Error("cPath.ensure 未返回目录");
      }
    } catch (error) {
      degrade(`会话审计目录不可得（cPath.ensure 失败：${String(error)}）`);
      return false;
    }
    // 等待期间若已有写失败触发降级，本次不再落盘（保持 fail-closed）
    if (!health.sessionWritable) return false;
    const path = join(dir, AUDIT_FILE_NAME);
    try {
      if (existsSync(path) && statSync(path).size >= options.maxBytes) {
        try {
          truncate(path);
        } catch (error) {
          degrade(`会话审计文件达上限且截断失败（${String(error)}）`);
          return false;
        }
      }
      appendFileSync(path, `${JSON.stringify(line)}\n`, "utf8");
      health.sessionFilePath = path;
      health.sessionLines += 1;
      return true;
    } catch (error) {
      degrade(`会话审计文件写入失败（${String(error)}）`);
      return false;
    }
  }

  /** 写项目那份（c-memory P 级）：失败跳过，只计数、告警一次，不抛错。 */
  async function writeProject(line: AuditLine): Promise<void> {
    if (!projectUsable()) {
      health.projectSkipped += 1;
      return;
    }
    const memory = memoryNow();
    if (memory === undefined) {
      health.projectSkipped += 1;
      return;
    }
    try {
      const text = JSON.stringify(line);
      seq += 1;
      const key = `auto-approve:${line.sessionId}:${line.callId ?? "no-call"}:${line.t}:${seq}`;
      await memory.write({
        level: "P",
        category: AUDIT_KIND,
        key,
        text,
        tags: ["auto-approve"],
        sessionId: line.sessionId,
      });
    } catch (error) {
      health.projectSkipped += 1;
      health.projectWritable = false;
      if (!warnedProject) {
        warnedProject = true;
        options.warn(
          `cMemory 写入失败：项目那份审计行被跳过（不重试、不影响裁定）：${String(error)}`,
        );
      }
    }
  }

  return {
    sessionUsable(): boolean {
      return health.sessionWritable;
    },
    async write(line: AuditLine): Promise<void> {
      // 已降级：不再尝试写会话份，也不认这条记录（判定层退回人工面板，`log` 不虚报）
      if (!health.sessionWritable) return;
      const wrote = await writeSession(line);
      if (!wrote) return;
      recent.unshift(line);
      if (recent.length > RECENT_LIMIT) recent.length = RECENT_LIMIT;
      // 项目那份只在会话份本次写入成功后异步写；失败不影响会话与裁定
      if (options.projectEnabled) void writeProject(line);
    },
    health(): AuditHealth {
      projectUsable();
      return { ...health };
    },
    recent(n: number): readonly AuditLine[] {
      return recent.slice(0, Math.max(0, n));
    },
    dispose(): void {
      recent.length = 0;
    },
  };
}

/** 指纹视图（服务面 re-export 用）。 */
export type { FingerprintView };
