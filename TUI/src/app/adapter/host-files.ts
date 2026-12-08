// TUI/src/app/adapter/host-files.ts — 宿主文件引用服务（`ctx.get("fileReferences")`）的结构面
//
// 形状按宿主 `@deepseek-ai/dsh-file-reference` 的 `FileReferenceService` 核对后手写（不 import 宿主包）：
//   list(agent, query, signal) → Promise<FileReferenceCandidate[]>
//   FileReferenceCandidate = { path: string; kind: "file" | "directory" }
// 提供实现的插件是 `dsh-file-reference-local`；服务未挂载时整条 `@` 提及特性关闭（`@` 按普通字符输入）。
// 新代另有 `c-path` 包，但它给的是**会话目录**（resolve / ensure / projectCwd），与「工作区路径候选」
// 不是同一件事，故不作文件提及的候选来源。

import type { FileMentionCandidate } from "../file-mention.ts";

/** `ctx.fileReferences` 的最小面。 */
export interface FileReferencesFace {
  list?(agent: unknown, query: string, signal: AbortSignal): unknown;
}

/** 形状守卫：有可调用的 `list` 才当作文件引用服务。 */
export function asFileReferences(
  value: unknown,
): FileReferencesFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["list"] !== "function") return undefined;
  return value as FileReferencesFace;
}

/** 候选归一：只留 `path` 为非空字符串的项，`kind` 缺省按文件。 */
export function normalizeFileCandidates(raw: unknown): FileMentionCandidate[] {
  if (!Array.isArray(raw)) return [];
  const out: FileMentionCandidate[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const path = record["path"];
    if (typeof path !== "string" || path === "") continue;
    const kind = record["kind"] === "directory" ? "directory" : "file";
    out.push({ path, kind });
  }
  return out;
}

/**
 * 取一个 `@` 查询的候选（宿主侧异步、可取消）。
 *
 * 服务缺失 / agent 缺失 / 形状不符 / 抛错 / 被取消都回空数组：面板只是空候选，不报错。
 */
export async function listFileCandidates(options: {
  /** `ctx.get("fileReferences")`（惰读结果） */
  service: unknown;
  agent: unknown;
  query: string;
  signal: AbortSignal;
}): Promise<FileMentionCandidate[]> {
  const files = asFileReferences(options.service);
  if (files?.list === undefined) return [];
  if (options.agent === null || options.agent === undefined) return [];
  try {
    const raw = files.list(options.agent, options.query, options.signal);
    return normalizeFileCandidates(await Promise.resolve(raw));
  } catch {
    return [];
  }
}
