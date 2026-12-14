// TUI/src/app/adapter/host-jobs.ts — 宿主 jobs 服务的只读面（状态列 Jobs 块的数据面）
//
// 宿主 `ctx.jobs`（`@deepseek-ai/dsh-jobs` 的注册表缝，本 profile 由 `jobs-local` 挂载）：
// `list(caller?)` 回 `JobView[]`——调用方自己拥有的作业 + 无主作业（owner 隔离在宿主管）。
// 本文件只按结构读，不 import 宿主包；形状不符 → undefined（调用方按「缺面」整块省略）。
//
// 刷新口径：状态行节拍（1 秒）轮询 `list`，不用 `events.subscribe`——状态列只展示标签与状态，
// 1 秒节拍足够；订阅面留给 `/jobs` 面板实时刷新的后续接线。

import type { JobInfo } from "./types.ts";
import { collectJobs } from "./history-normalize.ts";

/**
 * `ctx.jobs` 的只读面：`list(caller?)` 回执按**未知**读（形状在 `readJobs` 里守），
 * 这样宿主换实现 / 回执换形状时本文件不用改。
 */
export interface JobsReadFace {
  list?(caller?: string): unknown;
}

/** 形状守卫：服务缺失 / 无 `list` → undefined。 */
export function asJobsFace(value: unknown): JobsReadFace | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  return typeof face["list"] === "function"
    ? (value as JobsReadFace)
    : undefined;
}

/**
 * 读一次快照（`caller` = 当前活跃会话 id）：`undefined` = 服务不可用 / 抛错 / 回执不是数组,
 * 调用方保持既有快照不动（不误清空）。空数组 = 没有作业（该块整块省略）。
 */
export function readJobs(
  face: JobsReadFace | undefined,
  caller: string,
): JobInfo[] | undefined {
  if (face?.list === undefined || caller === "") return undefined;
  let raw: unknown;
  try {
    raw = face.list(caller);
  } catch {
    return undefined;
  }
  if (!Array.isArray(raw)) return undefined;
  const rows: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    rows.push(item as Record<string, unknown>);
  }
  return collectJobs(rows);
}

/**
 * 从 `bash` 工具调用的参数里取 `description`（`{ description, command }`）。
 *
 * 宿主 `JobView` 不含 description（job 的 label 就是命令原文），故按命令原文建映射：
 * 返回 `[command, description]`，参数不是 JSON、缺字段或空串时回 `undefined`。
 */
export function jobDescriptionOf(
  args: string | undefined,
): [string, string] | undefined {
  if (args === undefined || args.trim() === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object") return undefined;
  const record = parsed as Record<string, unknown>;
  const description = record["description"];
  const command = record["command"];
  if (typeof description !== "string" || description.trim() === "") {
    return undefined;
  }
  if (typeof command !== "string" || command.trim() === "") return undefined;
  return [command, description.trim()];
}

/**
 * 用「命令原文 → description」映射改写 `bash` 作业的展示标签。
 *
 * 命中即把 `label` 换成 description（状态列 Jobs 块与 `/jobs` 面板读同一个字段）；
 * 未命中或非 bash 作业原样返回。
 */
export function applyJobDescriptions(
  jobs: readonly JobInfo[],
  byCommand: ReadonlyMap<string, string>,
): JobInfo[] {
  if (byCommand.size === 0) return [...jobs];
  return jobs.map((job) => {
    if (job.kind !== "bash") return job;
    const description = byCommand.get(job.label);
    return description === undefined ? job : { ...job, label: description };
  });
}
