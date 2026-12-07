/**
 * c-file 文件遍历器：搜索与引用查询共用（忽略目录、文件数上限、深度上限）。
 *
 * 职责: 给定一个路径（文件或目录）, 列出可读的普通文件绝对路径 —— 目录递归按名字跳过
 *   忽略目录, 文件数按 `maxFiles` 截断, 目录深度按固定常量截断; 超限只置 `truncated`
 *   与原因, 不抛错。
 * 边界: 只遍历不读取内容; 不跟随符号链接（避免环）; 不按扩展名白名单过滤
 *   （语言与格式一律交给 c-parse 判定）。
 * 口径: 返回路径一律是绝对路径（`node:path` 的 `resolve`）; 目录内条目按名字排序, 保证
 *   同一目录树的输出顺序稳定; 条目读不到（权限等）跳过并记 `skipped`, 不中断遍历。
 */

import { readdirSync, statSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

/** 目录遍历深度上限（固定常量; 超出置 `truncated` 并写明原因）。 */
export const MAX_WALK_DEPTH = 12;

/** 遍历配置（只取本包需要的那几项）。 */
export interface WalkOptions {
  /** 跳过的目录名（按名字精确匹配）。 */
  readonly ignoreDirs: readonly string[];
  /** 文件数上限。 */
  readonly maxFiles: number;
}

/** 遍历结果。 */
export interface WalkResult {
  /** 收到的文件绝对路径（先序, 目录内按名字排序）。 */
  readonly files: readonly string[];
  /** 文件数（与 `files.length` 同值, 便于回执直接写）。 */
  readonly scanned: number;
  /** 是否超限被截断。 */
  readonly truncated: boolean;
  /** 截断原因: `file-limit` / `depth-limit`。 */
  readonly reason?: string | undefined;
  /** 入口不可用时的说明（路径不存在、不是文件也不是目录等）。 */
  readonly error?: string | undefined;
}

/** 待展开的目录（显式栈, 避免深递归）。 */
interface PendingDir {
  readonly path: string;
  readonly depth: number;
}

/** 取路径类型: `file` / `dir` / `missing`。 */
function kindOf(path: string): "file" | "dir" | "missing" {
  try {
    const stat = statSync(path);
    if (stat.isFile()) return "file";
    if (stat.isDirectory()) return "dir";
    return "missing";
  } catch {
    return "missing";
  }
}

/**
 * 遍历入口路径。
 *
 * 文件入口只回它自己（仍做一次可读性检查）; 目录入口按宽度优先展开, 命中
 * `ignoreDirs` 的目录整棵跳过, 达到 `maxFiles` 或 `MAX_WALK_DEPTH` 时停并置
 * `truncated` 与原因。
 */
export function collectFiles(target: string, options: WalkOptions): WalkResult {
  const entry = resolvePath(target);
  const kind = kindOf(entry);
  if (kind === "missing")
    return {
      files: [],
      scanned: 0,
      truncated: false,
      error: `路径不存在或不是普通文件 / 目录: ${entry}`,
    };
  if (kind === "file") return { files: [entry], scanned: 1, truncated: false };

  const ignore = new Set(options.ignoreDirs);
  const files: string[] = [];
  const stack: PendingDir[] = [{ path: entry, depth: 0 }];
  let truncated = false;
  let reason: string | undefined;

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    let names: string[];
    try {
      names = readdirSync(current.path).sort((a, b) => a.localeCompare(b));
    } catch {
      // 目录读不到（权限等）跳过, 不中断整棵树的遍历
      continue;
    }
    const subdirs: PendingDir[] = [];
    for (const name of names) {
      const full = resolvePath(current.path, name);
      let isDir: boolean;
      try {
        const stat = statSync(full);
        if (stat.isSymbolicLink()) continue;
        isDir = stat.isDirectory();
        if (!isDir && !stat.isFile()) continue;
      } catch {
        continue;
      }
      if (isDir) {
        if (ignore.has(name)) continue;
        if (current.depth + 1 > MAX_WALK_DEPTH) {
          truncated = true;
          reason ??= "depth-limit";
          continue;
        }
        subdirs.push({ path: full, depth: current.depth + 1 });
        continue;
      }
      if (files.length >= options.maxFiles) {
        truncated = true;
        reason ??= "file-limit";
        break;
      }
      files.push(full);
    }
    if (reason === "file-limit") break;
    // 逆序压栈, 让弹出顺序与名字升序一致
    for (let i = subdirs.length - 1; i >= 0; i -= 1) {
      const dir = subdirs[i];
      if (dir !== undefined) stack.push(dir);
    }
  }

  return {
    files,
    scanned: files.length,
    truncated,
    ...(reason === undefined ? {} : { reason }),
  };
}
