/**
 * 术语检查（旧代 `term-check` 并入本包）：拿整回合助手正文比对术语表快照，命中「禁止术语」
 * 表里的旧称时产出更正提示。**只报不改** —— 不改回复正文，也不改任何文件。
 *
 * 判据与 `dev/standard` 的术语检查对齐：条件型术语（模块 / 工具集 / 收口）不自动判定、豁免
 * 标记行跳过、已知误配按上下文跳过；**不加代码段掩码**（2026-11-05 用户裁定）。
 * 边界: 判定与反馈文案是纯函数（零 IO）；整回合正文累积、每会话去重与投递接线见
 *   `term-check.ts` 的会话状态与 `index.ts`；口径见 `docs/GLOSSARY.md`「禁止术语」。
 */

import { GLOSSARY_SNAPSHOT, type GlossaryRow } from "./glossary.generated.ts";
import { sessionIdOf } from "./dedupe.ts";
import { payloadText } from "./match.ts";
import type { WarnOnce } from "./faces.ts";
import { DEFAULT_TERM_MAX_HITS } from "./types.ts";
import type { ResolvedTermCheckConfig } from "./types.ts";

/** 注入消息的 summary（去重与反馈标识）。 */
export const TERM_FEEDBACK_SUMMARY = "术语提醒";

/** 术语检查的规则 id（`source.kind` 记作 `c-guide:term-check`）。 */
export const TERM_CHECK_RULE_ID = "term-check";

/**
 * 豁免标记：含这些词的行允许引用旧称（首次出现写「原名」的口径）。
 * 与 `dev/standard/rules.mjs` 的 `EXEMPT_MARKERS` 同口径，改动时两边同步。
 */
export const EXEMPT_MARKERS: readonly string[] = [
  "原名",
  "旧称",
  "历史对照",
  "不再使用",
];

/**
 * 已知误配：旧称恰好落在别的词里（如「夺回归属」里的「回归」），同句出现片段即跳过。
 * 与 `dev/standard/rules.mjs` 的 `FALSE_POSITIVES` 同口径，改动时两边同步。
 */
export const FALSE_POSITIVES: Readonly<Record<string, readonly string[]>> = {
  回归: ["夺回归属"],
};

/** 「应当使用」写作「见『推荐术语』」时的具体说法（GLOSSARY「推荐术语」表的分组）。 */
export const FALLBACK_SUGGESTION =
  "按语境改用具体说法（存储 / 审计 / 实现 / 投递 / 文档 / 条目）";

/** 术语表静态段名（全局唯一；重复注册会被宿主拒绝）。 */
export const GLOSSARY_SECTION_NAME = "term-check/glossary";

/** 术语表静态段排位（静态保持段统一 4xxx 段）。 */
export const GLOSSARY_SECTION_ORDER = 4200;

/** 「应当使用」列里指向推荐术语总表的占位文案（不当作具体术语）。 */
const POINTER = "见「推荐术语」";

/** 按出现顺序去重（跳过空、占位与组合占位）。 */
function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (value === "" || value === "-" || value === POINTER) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** 推荐术语（从各行「应当使用」列汇总，去掉组合占位）。 */
export function recommendedTerms(
  rows: readonly GlossaryRow[] = GLOSSARY_SNAPSHOT,
): string[] {
  return unique(rows.map((row) => row.to));
}

/**
 * 渲染静态术语表正文（推荐术语在前、禁止术语在后），行序与快照一致；
 * 零行也返回标题，保证段存在且稳定。
 */
export function renderGlossarySection(
  rows: readonly GlossaryRow[] = GLOSSARY_SNAPSHOT,
): string {
  const recommended = recommendedTerms(rows);
  const lines = [
    "[术语表] 本仓口径（静态术语表；回复与文档按此写）",
    `推荐术语: ${recommended.join(" / ")}`,
    "禁止术语（旧称 → 应当使用）:",
  ];
  for (const row of rows) {
    lines.push(`- ${row.from.join(" / ")} → ${row.to}`);
  }
  return lines.join("\n");
}

/** 一处命中。 */
export interface TermHit {
  /** 命中所在行号（1 起）。 */
  readonly line: number;
  /** 回复正文里的旧称。 */
  readonly from: string;
  /** 应当使用。 */
  readonly to: string;
  /** 术语表的条件与例外原文。 */
  readonly note: string;
  /** 是否界面名称（`term.interface`）。 */
  readonly isInterface: boolean;
}

/** 判定选项。 */
export interface CheckOptions {
  /** 每条反馈最多列出几处（缺省 8；`0` = 不限）。 */
  readonly maxHits?: number;
}

/** 判定结果：`hits` 受上限截断，`total` 是命中的旧称种数（全量）。 */
export interface CheckResult {
  readonly hits: TermHit[];
  readonly total: number;
}

/** 上限取值：有限非负数按值 —— `0` = 不设上限；未设 / 非法值回退 `fallback`。 */
function limitOrInfinity(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value === 0 ? Number.POSITIVE_INFINITY : Math.floor(value);
}

/**
 * 逐行扫描正文：条件型术语行跳过、豁免标记行跳过、已知误配跳过，其余行做子串命中；
 * 同一旧称只记首次出现（每回合每词一条）。
 */
export function checkTerms(text: string, options?: CheckOptions): CheckResult {
  const maxHits = limitOrInfinity(options?.maxHits, DEFAULT_TERM_MAX_HITS);
  const hits: TermHit[] = [];
  const seen = new Set<string>();
  let total = 0;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (EXEMPT_MARKERS.some((marker) => line.includes(marker))) continue;
    for (const row of GLOSSARY_SNAPSHOT) {
      if (row.conditional) continue;
      for (const from of row.from) {
        if (seen.has(from) || !line.includes(from)) continue;
        if (
          (FALSE_POSITIVES[from] ?? []).some((snippet) =>
            line.includes(snippet),
          )
        ) {
          continue;
        }
        seen.add(from);
        total += 1;
        if (hits.length < maxHits) {
          hits.push({
            line: i + 1,
            from,
            to: row.to,
            note: row.note,
            isInterface: row.isInterface,
          });
        }
      }
    }
  }
  return { hits, total };
}

/**
 * 渲染注入正文（无命中返回 `null`）：逐条给出行号、旧称与应当使用，末尾要求模型更正后完整重发。
 * 文案口径：只针对回复正文、不改仓库文件；并对「不加掩码」的已知噪声写明
 * 「引用示例 / 历史对照可忽略本条」。
 */
export function renderFeedback(
  text: string,
  options?: CheckOptions,
): { text: string; summary: string } | null {
  const { hits, total } = checkTerms(text, options);
  if (hits.length === 0) return null;
  const out: string[] = [
    "[term-check] 上一条回复正文里出现了「禁止术语」表里的旧称（本提示只针对回复正文，与仓库文件无关）：",
  ];
  for (const hit of hits) {
    const suggestion = hit.to.includes("推荐术语")
      ? FALLBACK_SUGGESTION
      : hit.to;
    const kind = hit.isInterface ? "，界面名称" : "";
    out.push(
      `- 第 ${hit.line} 行：「${hit.from}」→ 用「${suggestion}」${kind}`,
    );
  }
  if (total > hits.length) out.push(`另有 ${total - hits.length} 处未列出。`);
  out.push(
    "请按表里的「应当使用」更正这些说法后，把上一条回复完整重发一次；若某条属引用示例或历史对照，可忽略本条；不要修改仓库里的任何文件或文档。",
  );
  return { text: out.join("\n"), summary: TERM_FEEDBACK_SUMMARY };
}

/** 一次术语反馈（已过每会话去重，交投递段）。 */
export interface TermFeedback {
  readonly sessionId: string;
  readonly text: string;
  readonly summary: string;
}

/** 术语检查运行期依赖。 */
export interface TermCheckerDeps {
  readonly config: ResolvedTermCheckConfig;
  readonly warn: WarnOnce;
  /** 命中且通过每会话去重后的投递回调（index.ts 接到 Deliverer；用例注入记录器）。 */
  readonly onFeedback?: ((feedback: TermFeedback) => void) | undefined;
}

/** 从事件实参取会话 id（`(session, event)` 或单参形态）。 */
function sessionIdFromArgs(args: readonly unknown[]): string | undefined {
  for (const arg of args) {
    const id = sessionIdOf(arg);
    if (id !== undefined) return id;
  }
  return undefined;
}

/** 从事件实参取事件载荷（`session/event` 的 `event.data`；兜底 `payload` / 原值）。 */
function eventDataFromArgs(args: readonly unknown[]): unknown {
  const event = args[1] ?? args[0];
  if (event !== null && typeof event === "object") {
    const record = event as Record<string, unknown>;
    if (record["data"] !== undefined) return record["data"];
    if (record["payload"] !== undefined) return record["payload"];
  }
  return event;
}

/**
 * 术语检查运行期：按会话累积整回合助手正文（`assistant/message`），`turn/end` 结算并扫描；
 * 命中且过每会话去重后交 `onFeedback`。只持有进程内状态（重启清空），卸载时清空。
 */
export class TermChecker {
  readonly #config: ResolvedTermCheckConfig;
  readonly #warn: WarnOnce;
  readonly #onFeedback: ((feedback: TermFeedback) => void) | undefined;
  /** 会话 id → 本回合已累积的助手正文段。 */
  readonly #turns = new Map<string, string[]>();
  /** 去重计数键（会话 id + summary）→ 已放行条数。 */
  readonly #delivered = new Map<string, number>();

  constructor(deps: TermCheckerDeps) {
    this.#config = deps.config;
    this.#warn = deps.warn;
    this.#onFeedback = deps.onFeedback;
  }

  /** 累积一条 `assistant/message` 的正文（多步拼成整回合正文）。 */
  observeAssistant(args: readonly unknown[]): void {
    const sessionId = sessionIdFromArgs(args);
    if (sessionId === undefined) {
      this.#warn(
        "term:no-session",
        "术语检查：assistant/message 未带会话 id，本条跳过",
      );
      return;
    }
    const text = payloadText("assistant-text", eventDataFromArgs(args));
    if (text === undefined || text.length === 0) return;
    const parts = this.#turns.get(sessionId);
    if (parts === undefined) this.#turns.set(sessionId, [text]);
    else parts.push(text);
  }

  /** 结算一回合 `turn/end`：扫描整回合正文，命中且过每会话去重后交 `onFeedback`。 */
  settleTurn(args: readonly unknown[]): void {
    const sessionId = sessionIdFromArgs(args);
    if (sessionId === undefined) {
      this.#warn("term:no-session", "术语检查：turn/end 未带会话 id，本次跳过");
      return;
    }
    const parts = this.#turns.get(sessionId);
    this.#turns.delete(sessionId);
    if (parts === undefined || parts.length === 0) return;
    if (!this.#config.enabled) return;
    const feedback = renderFeedback(parts.join("\n"), {
      maxHits: this.#config.maxHits,
    });
    if (feedback === null) return;
    const key = `${sessionId}\u0000${feedback.summary}`;
    const used = this.#delivered.get(key) ?? 0;
    const limit = this.#config.dedupeInRecord;
    if (limit > 0 && used >= limit) return;
    this.#delivered.set(key, used + 1);
    try {
      this.#onFeedback?.({
        sessionId,
        text: feedback.text,
        summary: feedback.summary,
      });
    } catch (error) {
      this.#warn(
        "term:feedback",
        `术语检查反馈回调异常，已隔离：${String(error)}`,
      );
    }
  }

  /** 卸载：清空回合累积与去重计数（重复调用幂等）。 */
  dispose(): void {
    this.#turns.clear();
    this.#delivered.clear();
  }
}
