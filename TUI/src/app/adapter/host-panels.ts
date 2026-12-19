// TUI/src/app/adapter/host-panels.ts — 面板读面（旧代 dsh-panels.ts 的运行时可达版）
//
// 只做「宿主服务面 → 面板行」的归一化，不碰状态与渲染：服务缺失一律抛错（调用方 warn 且
// 不开空面板），读取失败由调用方提示，绝不静默返回空行当成「没有数据」。
//
// 形状守卫都在本文件（服务结构面只写本包用到的字段）。

import type { CommandPanelRow } from "./types.ts";
import { collectJobs } from "./history-normalize.ts";

// ── 服务面结构类型 ─────────────────────────────────────────

/** 宿主 `jobs` 服务（后台任务）。 */
export interface JobsLike {
  list?(caller?: string): readonly Record<string, unknown>[];
  kill?(id: string, caller?: string): unknown;
}

/** 宿主技能服务（`skills.list/get`）。 */
export interface SkillsLike {
  list?(): Promise<readonly SkillEntryLike[]> | readonly SkillEntryLike[];
  get?(name: string): Promise<{ content?: string } | undefined>;
}

interface SkillEntryLike {
  name?: unknown;
  description?: unknown;
  whenToUse?: unknown;
}

/** 宿主工具服务（rc.4：`tools.getAll(scope?)` / `tools.get(name, scope?)`；`schemas` 已移除）。 */
export interface ToolsLike {
  getAll?(scope?: unknown): readonly unknown[];
  get?(name: string, scope?: unknown): Record<string, unknown> | undefined;
}

/** 宿主搜索 seam（`web.search`）。 */
export interface WebLike {
  search?(input: {
    query: string;
    maxResults?: number;
  }): Promise<{ sources?: readonly Record<string, unknown>[] }>;
}

function hasFunction(value: unknown, name: string): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>)[name] === "function"
  );
}

export function asJobs(value: unknown): JobsLike | undefined {
  return hasFunction(value, "list") ? (value as JobsLike) : undefined;
}

export function asSkills(value: unknown): SkillsLike | undefined {
  return hasFunction(value, "list") ? (value as SkillsLike) : undefined;
}

export function asTools(value: unknown): ToolsLike | undefined {
  return hasFunction(value, "getAll") ? (value as ToolsLike) : undefined;
}

export function asWeb(value: unknown): WebLike | undefined {
  return hasFunction(value, "search") ? (value as WebLike) : undefined;
}

// ── 归一化 ─────────────────────────────────────────────────

/** `/jobs` 行：任务 id 作标题，`kind · status` 作副文本；payload 保留 id（Enter 取消用） */
export function normalizeJobRows(
  rows: readonly Record<string, unknown>[],
): CommandPanelRow[] {
  return collectJobs(rows).map((job) => ({
    title: job.label,
    detail: `${job.kind} · ${job.status}`,
    status:
      job.status === "running"
        ? "running"
        : job.status === "failed"
          ? "failed"
          : "inactive",
    payload: job.id,
  }));
}

/** `/skills` 行：名称 + 描述首行；payload 保留名称（Enter 取正文） */
export function normalizeSkillRows(
  entries: readonly SkillEntryLike[],
  filter = "",
): CommandPanelRow[] {
  const needle = filter.toLowerCase();
  const rows: CommandPanelRow[] = [];
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? entry.name : "";
    if (name === "") continue;
    const description =
      typeof entry.description === "string"
        ? entry.description
        : typeof entry.whenToUse === "string"
          ? entry.whenToUse
          : "";
    if (
      needle !== "" &&
      `${name} ${description}`.toLowerCase().includes(needle) === false
    ) {
      continue;
    }
    rows.push({
      title: name,
      detail: description.split("\n")[0] ?? "",
      payload: name,
    });
  }
  return rows;
}

/** `/tools` 行与详情用到的工具三字段投影（rc.4 `ToolDefinition` 只取模型面三项）。 */
export interface ToolRowView {
  readonly name: string;
  readonly description: string;
  readonly parameters?: unknown;
}

/**
 * 把一条 rc.4 `ToolDefinition` 投影为 `/tools` 所需三字段（`name` / `description` /
 * `parameters`）；非对象或取不到名字（且无 `fallbackName`）→ undefined。
 */
function projectToolView(
  definition: unknown,
  fallbackName?: string,
): ToolRowView | undefined {
  if (definition === null || typeof definition !== "object") return undefined;
  const record = definition as Record<string, unknown>;
  const rawName = record["name"];
  const name =
    typeof rawName === "string" && rawName !== "" ? rawName : fallbackName;
  if (name === undefined || name === "") return undefined;
  const rawDescription = record["description"];
  const parameters = record["parameters"];
  return {
    name,
    description: typeof rawDescription === "string" ? rawDescription : "",
    ...(parameters === undefined ? {} : { parameters }),
  };
}

/** `/tools` 行：只按工具名匹配过滤词（描述不参与，避免误命中） */
export function normalizeToolRows(
  views: readonly ToolRowView[],
  filter = "",
): CommandPanelRow[] {
  const needle = filter.toLowerCase();
  const rows: CommandPanelRow[] = [];
  for (const view of views) {
    if (needle !== "" && !view.name.toLowerCase().includes(needle)) continue;
    rows.push({
      title: view.name,
      detail: view.description.split("\n")[0] ?? "",
      payload: view.name,
    });
  }
  return rows;
}

/** `/search` 行：标题缺省回落 URL host；副文本 = url + 摘要首段；payload = url */
export function normalizeSearchRows(
  sources: readonly Record<string, unknown>[],
): CommandPanelRow[] {
  const rows: CommandPanelRow[] = [];
  for (const source of sources) {
    const url = source["url"];
    if (typeof url !== "string" || url === "") continue;
    const title =
      typeof source["title"] === "string" && source["title"] !== ""
        ? source["title"]
        : urlHost(url);
    const snippet =
      typeof source["snippet"] === "string" ? source["snippet"] : "";
    rows.push({
      title,
      detail: snippet === "" ? url : `${url} · ${snippet}`,
      payload: url,
    });
  }
  return rows;
}

function urlHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// ── 读面（缺失即抛错；调用方 warn） ─────────────────────────

export function readJobRows(
  jobs: JobsLike | undefined,
  sessionId: string | undefined,
): CommandPanelRow[] {
  if (jobs === undefined || typeof jobs.list !== "function") {
    throw new Error("jobs 服务不可用");
  }
  return normalizeJobRows(jobs.list(sessionId));
}

export async function killJob(
  jobs: JobsLike | undefined,
  id: string,
  sessionId: string | undefined,
): Promise<void> {
  if (jobs === undefined || typeof jobs.kill !== "function") {
    throw new Error("jobs 服务不可用（无法取消任务）");
  }
  await Promise.resolve(jobs.kill(id, sessionId));
}

export async function readSkillRows(
  skills: SkillsLike | undefined,
  filter: string,
): Promise<CommandPanelRow[]> {
  if (skills === undefined || typeof skills.list !== "function") {
    throw new Error("宿主技能服务不可用");
  }
  return normalizeSkillRows(await Promise.resolve(skills.list()), filter);
}

export async function readSkillDetail(
  skills: SkillsLike | undefined,
  name: string,
): Promise<string | undefined> {
  if (skills === undefined || typeof skills.get !== "function")
    return undefined;
  const def = await Promise.resolve(skills.get(name));
  return typeof def?.content === "string" ? def.content : undefined;
}

export function readToolRows(
  tools: ToolsLike | undefined,
  filter: string,
  scope?: unknown,
): CommandPanelRow[] {
  if (tools === undefined || typeof tools.getAll !== "function") {
    throw new Error("宿主工具服务不可用");
  }
  const definitions =
    scope === undefined ? tools.getAll() : tools.getAll(scope);
  if (!Array.isArray(definitions)) {
    throw new Error("宿主工具服务 getAll() 回执不是数组");
  }
  const views = definitions
    .map((definition) => projectToolView(definition))
    .filter((view): view is ToolRowView => view !== undefined);
  return normalizeToolRows(views, filter);
}

export function readToolDetail(
  tools: ToolsLike | undefined,
  name: string,
  scope?: unknown,
): string | undefined {
  if (tools === undefined || typeof tools.get !== "function") return undefined;
  const definition =
    scope === undefined ? tools.get(name) : tools.get(name, scope);
  const view = projectToolView(definition, name);
  if (view === undefined) return undefined;
  const lines = [view.name];
  if (view.description !== "") lines.push("", view.description);
  if (view.parameters !== undefined) {
    lines.push("", "参数：", JSON.stringify(view.parameters, null, 2) ?? "");
  }
  return lines.join("\n");
}

export async function readSearchRows(
  web: WebLike | undefined,
  query: string,
  maxResults = 10,
): Promise<CommandPanelRow[]> {
  if (web === undefined || typeof web.search !== "function") {
    throw new Error("宿主搜索服务不可用");
  }
  const result = await Promise.resolve(web.search({ query, maxResults }));
  return normalizeSearchRows(result.sources ?? []);
}
