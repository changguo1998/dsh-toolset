/**
 * 会话观测面：只**读**宿主会话日志（不写、不新增事件词汇），为三件事供料：
 *
 * 1. 会话 cwd 与请求头（`request/header` 观测折叠、rc.4 `Session.requestHeader()` /
 *    `Session.header.cwd` → LLM 审查段的路由与 `ENVIRONMENT` 段）；
 * 2. `callId → 参数` 的反查（`tool/call` 事件；参数表被清空 / 恢复会话时的兜底）；
 * 3. 过滤后的历史（`FILTERED_HISTORY` 段：只取人工指令与工具调用事实，排除 assistant 正文、
 *    reasoning 与工具结果原文 —— 见验收 13）：live 会话优先 `readEvents()` 异步读取，回退 `events`。
 *
 * 项目规则（`AGENTS.md`）由 `projectInstructionsFrom`（单层）与 `createInstructionReader`
 * （cwd 向上最多 4 层，按 cwd 缓存）读取。
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ReviewHistoryItem, ReviewInstructionItem } from "./types.ts";

/** 会话日志事件（结构化子集）。 */
export interface SessionEventLike {
  seq?: number;
  type: string;
  data?: unknown;
}

/** 会话对象（结构化子集）。 */
export interface SessionLike {
  id?: string;
  header?: { cwd?: string };
  /** rc.4 事件读面：异步不可变快照（含内存中尚未落盘的事件）。 */
  readEvents?(): Promise<readonly SessionEventLike[]>;
  /** 旧代 / 测试夹具的事件数组（`readEvents` 缺席时的回退）。 */
  events?: readonly SessionEventLike[];
  /** rc.4 当前请求头（`config.provider` / `config.model` 为当前模型路由）。 */
  requestHeader?():
    { config?: { provider?: string; model?: string } } | undefined;
}

/** 会话快照（按会话 id 累积）。 */
interface SessionSnapshot {
  cwd?: string;
  provider?: string;
  model?: string;
  /** 最近看到的工具调用（`callId → {name, arguments}`），有界。 */
  calls: Map<string, { name: string; arguments: string }>;
}

/** 工具调用数上限（每会话）。 */
const CALL_HISTORY_LIMIT = 200;
/** 历史条目上限（送进审查的条数）。 */
const REVIEW_HISTORY_LIMIT = 24;
/** 单条历史文本上限（字符）。 */
const REVIEW_ITEM_MAX_CHARS = 1200;
/** 项目规则文件（与宿主同名的项目指令文件）。 */
export const INSTRUCTION_FILE = "AGENTS.md";
/** 向上查找的项目规则文件数上限（cwd → 根）。 */
export const INSTRUCTION_DEPTH = 4;

/** 会话观测器：事件驱动的小状态机（无 I/O）。 */
export class SessionObserver {
  readonly #sessions = new Map<string, SessionSnapshot>();

  /** 吸收一条会话事件。 */
  observe(sessionId: string, event: SessionEventLike): void {
    const snapshot = this.#snapshot(sessionId);
    if (event.type === "request/header") {
      const header = asRecord(event.data)?.["header"];
      const config = asRecord(header)?.["config"];
      const provider = asRecord(config)?.["provider"];
      const model = asRecord(config)?.["model"];
      if (typeof provider === "string") snapshot.provider = provider;
      if (typeof model === "string") snapshot.model = model;
      return;
    }
    if (event.type === "tool/call") {
      const data = asRecord(event.data);
      const callId = data?.["callId"];
      const name = data?.["name"];
      const args = data?.["arguments"];
      if (typeof callId !== "string" || typeof name !== "string") return;
      snapshot.calls.set(callId, {
        name,
        arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}),
      });
      while (snapshot.calls.size > CALL_HISTORY_LIMIT) {
        const oldest = snapshot.calls.keys().next();
        if (oldest.done === true) break;
        snapshot.calls.delete(oldest.value);
      }
    }
  }

  /** 记一次会话的 cwd（来自 `exec.agent.session.header.cwd` 或配置）。 */
  setCwd(sessionId: string, cwd: string | undefined): void {
    if (cwd === undefined || cwd.length === 0) return;
    this.#snapshot(sessionId).cwd = cwd;
  }

  /** 会话 cwd（未观测到 → undefined）。 */
  cwdOf(sessionId: string): string | undefined {
    return this.#sessions.get(sessionId)?.cwd;
  }

  /** 会话最近一次请求的模型路由。 */
  routeOf(sessionId: string): { provider: string; model: string } | undefined {
    const snapshot = this.#sessions.get(sessionId);
    if (snapshot?.provider === undefined || snapshot.model === undefined) {
      return undefined;
    }
    return { provider: snapshot.provider, model: snapshot.model };
  }

  /** 按 `callId` 反查工具调用（本进程观测到的）。 */
  callOf(
    sessionId: string,
    callId: string,
  ): { name: string; arguments: string } | undefined {
    return this.#sessions.get(sessionId)?.calls.get(callId);
  }

  /** 清空（dispose 用）。 */
  clear(): void {
    this.#sessions.clear();
  }

  #snapshot(sessionId: string): SessionSnapshot {
    let snapshot = this.#sessions.get(sessionId);
    if (snapshot === undefined) {
      snapshot = { calls: new Map() };
      this.#sessions.set(sessionId, snapshot);
    }
    return snapshot;
  }
}

/**
 * 历史过滤（人工指令 + 工具调用事实）：只收 `source.kind` 为 `user` / `goal` 的
 * `user/message` 与 `tool/call`；注入类、assistant 正文与工具结果原文排除。
 */
export function historyFromEvents(
  events: readonly SessionEventLike[],
): ReviewHistoryItem[] {
  const items: ReviewHistoryItem[] = [];
  for (const event of events) {
    if (event.type === "user/message") {
      const data = asRecord(event.data);
      const role = data?.["role"];
      const source = asRecord(data)?.["source"];
      const kind = asRecord(source)?.["kind"];
      // 只收真正来自人类（`source.kind: "user"`）与目标续作轮（`goal`）的消息；
      // 注入类（skill / 通知 / 模型切换等）不是指令，排除
      if (role !== "user") continue;
      if (kind !== "user" && kind !== "goal") continue;
      const text = textOfContent(data?.["content"]);
      if (text.length === 0) continue;
      items.push({
        role: kind === "goal" ? "checkpoint" : "human-instruction",
        kind: "user-message",
        text: clip(text),
      });
      continue;
    }
    if (event.type === "tool/call") {
      const data = asRecord(event.data);
      const name = data?.["name"];
      const args = data?.["arguments"];
      if (typeof name !== "string") continue;
      items.push({
        role: "fact",
        kind: "tool-call",
        text: clip(
          `${name}(${typeof args === "string" ? args : JSON.stringify(args ?? {})})`,
        ),
      });
    }
  }
  return items.slice(-REVIEW_HISTORY_LIMIT);
}

/**
 * 过滤后的历史（人工指令 + 工具调用事实）。
 * 优先 `await session.readEvents()`（rc.4 异步快照；读取失败按空集，不抛）；
 * 其次 `session.events` 数组；否则空集。
 */
export async function historyOf(
  session: SessionLike | undefined,
): Promise<ReviewHistoryItem[]> {
  if (session === undefined) return [];
  try {
    if (typeof session.readEvents === "function") {
      const events = await session.readEvents();
      return Array.isArray(events) ? historyFromEvents(events) : [];
    }
    const events = session.events;
    return Array.isArray(events) ? historyFromEvents(events) : [];
  } catch {
    // 会话日志读取失败不让审查连带失败
    return [];
  }
}

/**
 * 从 rc.4 `Session.requestHeader()` 读模型路由；
 * 缺字段 / 形状不符 / 抛错返回 undefined。
 */
export function routeOfSession(
  session: SessionLike | undefined,
): { provider: string; model: string } | undefined {
  if (session === undefined) return undefined;
  let header: unknown;
  try {
    if (typeof session.requestHeader !== "function") return undefined;
    header = session.requestHeader();
  } catch {
    return undefined;
  }
  const config = asRecord(asRecord(header)?.["config"]);
  const provider = config?.["provider"];
  const model = config?.["model"];
  if (typeof provider !== "string" || provider.length === 0) return undefined;
  if (typeof model !== "string" || model.length === 0) return undefined;
  return { provider, model };
}

/** 从会话头读 cwd（`session.header?.cwd`；缺失或空值返回 undefined）。 */
export function cwdOfSession(
  session: SessionLike | undefined,
): string | undefined {
  const cwd = session?.header?.cwd;
  return typeof cwd === "string" && cwd.length > 0 ? cwd : undefined;
}

/**
 * 项目规则（`<cwd>/AGENTS.md`）—— 由调用方读盘后传入，本函数不做 I/O；
 * 非空才收，单条截 4000 字。
 */
export function projectInstructionsFrom(
  readFile: (path: string) => string | undefined,
  cwd: string,
): ReviewInstructionItem[] {
  const sources = [`${cwd}/${INSTRUCTION_FILE}`];
  const out: ReviewInstructionItem[] = [];
  for (const source of sources) {
    const text = readFile(source);
    if (text === undefined || text.trim() === "") continue;
    out.push({ source, text: clip(text, 4000) });
  }
  return out;
}

/**
 * 项目规则读取器：从 cwd 向上最多 `depth` 层收集 `AGENTS.md`（外层在前、内层在后），
 * 空内容跳过；结果按 cwd 缓存。缺省读取走 `readFileSync`（不存在 / 读失败视为缺失）。
 */
export function createInstructionReader(
  readFile: (path: string) => string | undefined = defaultRead,
  depth = INSTRUCTION_DEPTH,
): (cwd: string) => readonly ReviewInstructionItem[] {
  const cache = new Map<string, readonly ReviewInstructionItem[]>();
  return (cwd: string) => {
    const hit = cache.get(cwd);
    if (hit !== undefined) return hit;
    const out: ReviewInstructionItem[] = [];
    const dirs: string[] = [];
    let current = cwd;
    for (let i = 0; i < depth; i += 1) {
      dirs.push(current);
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    // 从外层到内层（内层更具体，排在后面）
    for (const dir of dirs.reverse()) {
      const path = join(dir, INSTRUCTION_FILE);
      const text = readFile(path);
      if (text === undefined || text.trim() === "") continue;
      out.push({ source: path, text });
    }
    cache.set(cwd, out);
    return out;
  };
}

function defaultRead(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const record = asRecord(block);
    if (record?.["type"] === "text" && typeof record["text"] === "string") {
      parts.push(record["text"]);
    }
  }
  return parts.join("\n");
}

function clip(text: string, max = REVIEW_ITEM_MAX_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, max)}…`;
}
