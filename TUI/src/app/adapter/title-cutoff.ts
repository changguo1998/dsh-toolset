// TUI/src/app/adapter/title-cutoff.ts — 自动会话标题的「提交窗口」纯函数与按会话记账
//
// 语义照旧代插件 `session-title-cutoff`（1.0.0，`git show 1.0.0:session-title-cutoff/src/index.ts:54-310`）：
// 参考窗口 = 最近一次会话内 `git commit` 之后的人类消息；无 cutoff 记录 / 过滤后为空 → 回退全量。
// 本模块只有纯函数与内存记账，不碰宿主面（宿主 `session/event` 的消费方在 main.ts）。

/** 每会话 cutoff 的记账容量（FIFO 淘汰，避免长跑进程无限增长）。 */
export const CUTOFF_CAPACITY = 256;

/**
 * 提交动作判定：命令按 `;` / `&&` / `||` / `|` / 换行切段后，某段以 `git commit` 开头才算提交
 * （放行 `sudo` 与 `git -C <目录>` 前缀；`--amend` / `-a` 自然覆盖）。
 * 只按「文本里出现 git commit」判定会误判：核对脚本、命令里提到文档正文都会被算成提交
 * （旧代 2026-09-29 真机日志实证：核查脚本把 cutoff 顶高）。
 */
export const COMMIT_SEGMENT_RE =
  /^\s*(?:sudo\s+)?git(?:\s+-C\s+\S+)?\s+commit\b/u;

/** 命令是否包含一次提交调用（按命令段落判定，不看工具名）。 */
export function isCommitCommand(command: string): boolean {
  return command
    .split(/\r?\n|;|&&|\|\||\|/u)
    .some((segment) => COMMIT_SEGMENT_RE.test(segment));
}

/** 从工具参数 JSON 里取命令文本（无命令字段 → undefined；JSON 解析失败 → 原文兜底匹配）。 */
export function commandOf(argumentsJson: unknown): string | undefined {
  if (typeof argumentsJson !== "string" || argumentsJson === "") {
    return undefined;
  }
  try {
    const parsed = JSON.parse(argumentsJson) as Record<string, unknown>;
    for (const key of ["command", "cmd"]) {
      const value = parsed[key];
      if (typeof value === "string" && value !== "") return value;
    }
    return undefined;
  } catch {
    // 参数不是合法 JSON：退化为原文匹配（命令里出现 git commit 的可能性仍在）
    return argumentsJson;
  }
}

/** 是否「会话内提交」类工具调用（只看命令文本，不绑定具体工具名）。 */
export function isCommitCall(argumentsJson: unknown): boolean {
  const command = commandOf(argumentsJson);
  return command !== undefined && isCommitCommand(command);
}

/** 取窗口内消息：`seq > cutoff`；无 cutoff 或过滤后为空 → 全量（回退）。 */
export function selectSinceCommit<T extends { seq: number }>(
  messages: readonly T[],
  cutoff: number | undefined,
): readonly T[] {
  if (cutoff === undefined) return messages;
  const selected = messages.filter((message) => message.seq > cutoff);
  return selected.length === 0 ? messages : selected;
}

/** 每会话「最近一次提交 seq」记账（容量上限内 FIFO 淘汰）。 */
export class CommitCutoffTracker {
  readonly #cutoffs = new Map<string, number>();
  readonly #capacity: number;

  constructor(capacity = CUTOFF_CAPACITY) {
    this.#capacity = capacity;
  }

  /**
   * 记一条提交（同会话重复记账只保留最新；先删再 set 使该会话挪到队尾，
   * 淘汰时按「最久未推进」而不是「最早登记」）。
   */
  note(sessionId: string, seq: number): void {
    if (sessionId === "" || !Number.isFinite(seq)) return;
    this.#cutoffs.delete(sessionId);
    this.#cutoffs.set(sessionId, seq);
    while (this.#cutoffs.size > this.#capacity) {
      const oldest = this.#cutoffs.keys().next().value;
      if (oldest === undefined) break;
      this.#cutoffs.delete(oldest);
    }
  }

  /** 该会话的 cutoff（无记录 → undefined）。 */
  get(sessionId: string): number | undefined {
    return this.#cutoffs.get(sessionId);
  }

  /** 清掉一条（省略 id 时清空；会话结束 / 重建记账用）。 */
  clear(sessionId?: string): void {
    if (sessionId === undefined) {
      this.#cutoffs.clear();
      return;
    }
    this.#cutoffs.delete(sessionId);
  }

  /** 当前记账的会话数（测试与诊断用）。 */
  size(): number {
    return this.#cutoffs.size;
  }
}

/**
 * 从会话事件里取最近一次提交的 seq（无 → undefined）。
 *
 * 只认 `tool/call`，取 `data.arguments` 里的命令文本判定；seq 取事件信封上的值。
 * 重启后经 `sessionQuery.readSession()` 读到的事件流就是同一形状。
 */
export function latestCommitSeq(
  events: readonly { seq?: unknown; type?: unknown; data?: unknown }[],
): number | undefined {
  let latest: number | undefined;
  for (const event of events) {
    if (event.type !== "tool/call") continue;
    const data = event.data as { arguments?: unknown } | undefined;
    if (!isCommitCall(data?.arguments)) continue;
    const seq = Number(event.seq);
    if (Number.isFinite(seq) && (latest === undefined || seq > latest)) {
      latest = seq;
    }
  }
  return latest;
}
