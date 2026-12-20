// app/adapter/session-paths.ts — 持久化会话目录定位（会话根 / id 白名单 / <slug>/<id> 查找 / 日志首行探测）
//
// 从 dsh.ts 抽出，供「会话目录删除」与「TUI 侧会话状态快照（tui-state.json）」共用；
// dsh.ts 仍原样再导出 `isSafeSessionId` / `sessionRoots`（外部 import 路径不变）。

import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { constants, zstdDecompressSync } from "node:zlib";

/** 会话 id 必须是单段安全路径段（UUID / tui-<uuid> / session-<uuid>）：
 *  白名单与官方 dsh-tui 一致（仅字母数字与 `_`/`-`），分隔符与点段自然被拒 */
export function isSafeSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
}

/**
 * 会话存储根目录（顺序与官方 dsh-tui sessionsRoots 一致）：
 * DSH_TUI_SESSION_ROOT → $DSH_HOME（缺省 ~/.dsh）/sessions → ~/.dsh-tui/sessions。
 */
export function sessionRoots(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  const roots: string[] = [];
  const override = env.DSH_TUI_SESSION_ROOT?.trim();
  if (override) roots.push(override);
  const dshHome = env.DSH_HOME?.trim();
  roots.push(join(dshHome ? dshHome : join(home, ".dsh"), "sessions"));
  roots.push(join(home, ".dsh-tui", "sessions"));
  return [...new Set(roots)];
}

/** 会话目录定位结果：ok=true 时 path 为 realpath 解析后的会话目录（防符号链接逃逸） */
export type SessionDirLookup =
  { ok: true; path: string } | { ok: false; reason: string };

/**
 * 各根下按 `<project-slug>/<id>` 定位持久化会话目录（首个命中根生效）。
 * 安全线：单段 id 白名单校验 → realpath 包含性校验（根或会话目录为指向根外的
 * 符号链接 → 跳过，不返回）。未找到 → 失败。
 */
export function locateSessionDir(
  id: string,
  roots: readonly string[] = sessionRoots(),
): SessionDirLookup {
  if (!isSafeSessionId(id)) {
    return { ok: false, reason: "会话 id 非法" };
  }
  for (const root of roots) {
    if (!existsSync(root)) continue;
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      continue;
    }
    let entries: string[];
    try {
      entries = readdirSync(realRoot);
    } catch {
      continue;
    }
    for (const entry of entries) {
      let real: string;
      try {
        real = realpathSync(join(realRoot, entry, id));
      } catch {
        continue; // 该 slug 下无此会话目录
      }
      // 包含性校验：解析后必须仍在根内（防符号链接越界）
      if (!real.startsWith(realRoot + sep)) continue;
      return { ok: true, path: real };
    }
  }
  return { ok: false, reason: "未找到该会话的持久化目录" };
}

/** 会话生成日志文件名：`session.jsonl`（v0）或 `session.v<版本>.jsonl`，可带 `.zstd` 后缀。 */
const SESSION_LOG_NAME = /^session(?:\.v([1-9][0-9]*))?\.jsonl(\.zstd)?$/u;

/** 会话头探测窗口：头行是日志首行（zstd 时首帧只含头行），正常远小于该值。 */
const SESSION_HEAD_PROBE_BYTES = 64 * 1024;

/** 在会话目录内选最新生成日志：版本号最大者；同版本优先明文（正常目录只有一种编码）。 */
function findSessionLogFile(
  dir: string,
): { path: string; zstd: boolean } | undefined {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return undefined;
  }
  let latest: { path: string; version: number; zstd: boolean } | undefined;
  for (const name of names) {
    const match = SESSION_LOG_NAME.exec(name);
    if (match === null) continue;
    const version = match[1] === undefined ? 0 : Number(match[1]);
    const zstd = match[2] === ".zstd";
    if (
      latest === undefined ||
      version > latest.version ||
      (version === latest.version && latest.zstd && !zstd)
    ) {
      latest = { path: join(dir, name), version, zstd };
    }
  }
  return latest === undefined
    ? undefined
    : { path: latest.path, zstd: latest.zstd };
}

/** 读文件开头最多 `maxBytes` 字节（打不开 / 读失败回 undefined）。 */
function readPrefix(path: string, maxBytes: number): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return undefined;
  }
  try {
    const buffer = Buffer.allocUnsafe(maxBytes);
    const bytesRead = readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } catch {
    return undefined;
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* 关闭失败无可恢复动作 */
    }
  }
}

/** 把日志字节解成文本：zstd 按 flush 容忍截断尾帧，便于只读开头一段。 */
function decodeLogBytes(bytes: Buffer, zstd: boolean): string {
  return zstd
    ? zstdDecompressSync(bytes, {
        finishFlush: constants.ZSTD_e_flush,
      }).toString("utf8")
    : bytes.toString("utf8");
}

/**
 * 会话目录是否属于 `origin: "side"` 会话（best-effort）：读目录内最新生成日志首行 JSON
 * 的 `origin` 字段。缺目录 / 无日志 / 不可读 / 解析失败一律按非 side 保留（保守回退旧行为）。
 *
 * 仅用于 `-c` 的 `cPath` 回落（`sessionQuery` 读不出候选时）；不写任何文件。
 */
export function isSideSessionDir(dir: string): boolean {
  const file = findSessionLogFile(dir);
  if (file === undefined) return false;
  let text: string | undefined;
  const prefix = readPrefix(file.path, SESSION_HEAD_PROBE_BYTES);
  if (prefix !== undefined && prefix.length > 0) {
    try {
      const decoded = decodeLogBytes(prefix, file.zstd);
      if (decoded.includes("\n")) text = decoded;
    } catch {
      /* 前缀解不出首行（极端头行或首帧超出窗口）→ 整文件兜底 */
    }
  }
  if (text === undefined) {
    try {
      text = decodeLogBytes(readFileSync(file.path), file.zstd);
    } catch {
      return false;
    }
  }
  const newline = text.search(/\r?\n/u);
  const line = newline === -1 ? text : text.slice(0, newline);
  if (line.trim() === "") return false;
  try {
    const parsed: unknown = JSON.parse(line);
    return (
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as Record<string, unknown>)["origin"] === "side"
    );
  } catch {
    return false;
  }
}
