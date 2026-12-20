// TUI/src/app/adapter/normalize.ts — DSH 纯归一化函数（自 dsh.ts 拆出，无副作用）
//
// 只依赖 ./types.ts 的纯类型；dsh.ts 内部调用并以具名重导保持原导出不变。

import { randomUUID } from "node:crypto";
import { shortenWorkspacePath } from "../layout/tool-line.ts";
import type {
  AgentDefaultModelLike,
  AgentStatus,
  ApprovalRequest,
  DshUserMessageLike,
  ModelSelection,
} from "./types.ts";

/** 从宿主选择读数（结构面防御：服务缺失/字段缺失均容错） */
export function readDefaultSelection(
  svc: AgentDefaultModelLike | undefined,
): ModelSelection | undefined {
  if (!svc || typeof svc.currentSelection !== "function") return undefined;
  const cur = svc.currentSelection();
  if (!cur?.provider || !cur.model) return undefined;
  return {
    provider: cur.provider,
    model: cur.model,
    ...(cur.reasoningEffort ? { reasoningEffort: cur.reasoningEffort } : {}),
  };
}

/**
 * 解析 slash 命令行首段命令名。与官方 client 共用同一语法：
 * 小写字母开头[a-z][a-z0-9_-]*，后跟空白或行尾。非法返回 null。
 */
export function parseSlashCommand(line: string): string | null {
  const m = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/.exec(line);
  return m ? m[1]! : null;
}

/** 从表面事件 content 块数组提取纯文本（v1 仅取 text 块；reasoning/tool-result 省略）。
 *  多块**直连**（不插分隔符）：同一段正文被拆成的连续切片之间本就接续，模型自己写的
 *  换行在块内；再插 `\n` 会在正文开头/句中多出换行（与结算路径 `assistant/message`
 *  的 `join("")` 同口径，2026-10-04 统一）。 */
export function extractTextBlocks(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const b of content as Array<Record<string, unknown>>) {
    if (b && b.type === "text" && typeof b.text === "string")
      parts.push(b.text);
  }
  return parts.join("");
}

/** notice 摘要上限（对齐宿主 CONTEXT_SUMMARY_MAX_CHARS，超出截断） */
const NOTICE_SUMMARY_MAX = 120;

/**
 * 注入消息的 notice 形态判定（BACKLOG TUI#17）：`source.form === "notice"` 时返回
 * **一行摘要**——`summary` 优先；缺失或空白时取正文首个非空行（截断 ≤120 字符）。
 * 非 notice 形态 / 无法判定 → undefined（调用方按普通消息处理）。
 */
export function noticeSummaryOf(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const msg = message as Record<string, unknown>;
  const source = msg["source"] as Record<string, unknown> | undefined;
  if (source?.["form"] !== "notice") return undefined;
  const summary =
    typeof source["summary"] === "string" ? source["summary"].trim() : "";
  if (summary !== "") return summary;
  const line = extractTextBlocks(msg["content"])
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l !== "");
  if (line === undefined) return undefined;
  return line.length > NOTICE_SUMMARY_MAX
    ? line.slice(0, NOTICE_SUMMARY_MAX)
    : line;
}

/** 时间上下文注入（宿主 `time-context` 插件）折叠后的单行提示文案（2026-12-20 口径）。 */
export const TIME_CONTEXT_NOTICE = "时间上下文已更新";

/**
 * time-context 注入判定：`source.kind === "time-context"` 时返回固定提示文本，否则
 * undefined。实时与历史两路共用，保证同源折叠为一行提示、不露 `<system-reminder>` 外框。
 * 只认精确 kind，不扩大到 `form: "snapshot"` 的其他快照注入。
 */
export function timeContextNoticeOf(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const source = (message as Record<string, unknown>)["source"] as
    Record<string, unknown> | undefined;
  return source?.["kind"] === "time-context" ? TIME_CONTEXT_NOTICE : undefined;
}

/**
 * 按注入提示显示的来源：精确名，或以 `:` 结尾的前缀（c-guide 的 `source.kind` 是
 * `c-guide:<规则 id>`，两侧都要认）。
 */
const USER_BLOCK_INJECTION_KINDS: readonly string[] = [
  "rule-engine",
  "session-channel",
  "c-guide",
  "c-push",
  "c-memory",
];

/** 来源 kind 是否属于注入类（精确匹配，或 `前缀:` 形式）。 */
export function isInjectionKind(kind: string): boolean {
  return USER_BLOCK_INJECTION_KINDS.some(
    (candidate) => kind === candidate || kind.startsWith(`${candidate}:`),
  );
}

/**
 * 插件注入消息判定（BACKLOG TUI#49；session-channel 见 #30）：来源 kind 属于
 * `USER_BLOCK_INJECTION_KINDS` 时返回正文文本（用户块显示用，保留原样不截断）；
 * 非该来源 / 无可读正文 → undefined。
 * 与 `noticeSummaryOf` 独立：这些来源不走 notice 形态（rule-engine 自 #49 起）。
 */
export function ruleInjectionTextOf(message: unknown): string | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const msg = message as Record<string, unknown>;
  const source = msg["source"] as Record<string, unknown> | undefined;
  const kind = source?.["kind"];
  if (typeof kind !== "string" || !isInjectionKind(kind)) {
    return undefined;
  }
  const text = extractTextBlocks(msg["content"]).trim();
  return text === "" ? undefined : text;
}

/** 审批草稿明细（由 tool/call 参数抽取；3.3.3） */
export interface ApprovalDetail {
  /** 工具名（与 req.toolName 同源，供明细行核对） */
  tool: string;
  /** 命令全文（arguments.command；多行保留换行，便于审批者通读） */
  command?: string;
  /** 单行参数摘要（summarizeToolArguments 结果，命令缺失时兜底） */
  summary?: string;
}

/**
 * 从 DSH ApprovalRequest 构造 app 审批提示文案（3.3.3 起支持多行）：
 * 首行沿用「允许工具 X 执行?<reason>」；带明细时追加「命令：」段（命令全文另起一行）
 * 与「参数：」单行摘要。明细缺失（宿主未给 callId / 已过期）时退化为单行旧文案。
 * 展示期把工作区根前缀省掉（`shortenWorkspacePath`）——**只影响显示**，
 * 审批决议与执行用的是宿主原始命令。
 */
export function buildApprovalPrompt(
  req: ApprovalRequest,
  detail?: ApprovalDetail,
): string {
  const reason = req.reason ? "：" + req.reason : "";
  const head = `允许工具 ${req.toolName} 执行?${reason}`;
  const lines: string[] = [];
  const command = detail?.command?.trim();
  if (command) lines.push("命令：", command);
  const summary = detail?.summary?.trim();
  if (summary && summary !== command) lines.push("参数：" + summary);
  if (lines.length === 0) return shortenWorkspacePath(head);
  return shortenWorkspacePath([head, ...lines].join("\n"));
}

/**
 * 构造结构型用户消息（真机字段同 createUserMessage 输出）。
 * 必须带唯一 id：DSH 持久化校验以消息 id 判定 identified（agent/inbox/spliced
 * 与 user/message 缺 id 会导致后续 resume 时 SessionPersistenceCorruptionError：
 * "session event at seq N lacks an identified message"）。
 */
export function buildUserMessage(text: string): DshUserMessageLike {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: "user" },
  };
}

/**
 * 本地兜底会话标题核心：空白折叠 + 截断到 ≤30 显示字符。
 * 空/空白输入返回 undefined（列表行占位（新会话）由渲染层补）。
 * 供列表行与 resume 切换后状态行标题在无官方标题事件时兜底。
 */
export function localTitleFromText(
  text: string | undefined,
): string | undefined {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  return t.length > 30 ? t.slice(0, 30) + "..." : t;
}

/** DSH 'running'|'idle' → app AgentStatus */
export function normalizeAgentStatus(s: string | undefined): AgentStatus {
  switch (s) {
    case "running":
      return "thinking";
    case "tool":
      return "tool";
    case "idle":
      return "idle";
    default:
      return "idle";
  }
}

/**
 * tool/call.arguments（原始 JSON 字符串）→ 单行摘要：优先关键字段启发式
 * （path/file/url/command/pattern/query/dir——read/write/edit→路径、bash→命令等），
 * 无关键字段回落原始紧凑串；JSON 解析失败兜底原样。
 * 不做固定字符数截断（固定字符数与窗口宽度无关，窄/宽终端下都不匹配）；
 * 完整摘要交给渲染层按窗口宽度换行。
 */
export function summarizeToolArguments(args: string): string {
  const raw = args.trim();
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const preferred = [
        "path",
        "file",
        "url",
        "command",
        "pattern",
        "query",
        "dir",
      ];
      for (const key of preferred) {
        const v = obj[key];
        if (typeof v === "string" && v !== "") return v;
      }
      const flat = Object.entries(obj)
        .map(
          ([k, v]) => k + "=" + (typeof v === "string" ? v : JSON.stringify(v)),
        )
        .join(" ");
      if (flat !== "") return flat;
    } catch {
      /* 非 JSON：回落原始串 */
    }
  }
  return raw === "" ? "(无参数)" : raw;
}

/** 工具参数条目（展示用）：`name` 为空 = 无名兜底（非 JSON 参数，值 = 原文） */
export interface ToolParam {
  readonly name: string;
  readonly value: string;
}

/**
 * tool/call.arguments（原始 JSON 字符串）→ **参数列表**（工具块逐参数成行用）。
 * 口径（用户 2026-10-13 裁定）：JSON 对象按**原序**逐项取出，不重排、不设条数上限；
 * 值：字符串原样、其余 `JSON.stringify`（对象 / 数组 / 数字 / 布尔 / null 一行紧凑）；
 * 非对象（纯文本 / 数组 / 数字）或解析失败 → 单条**无名兜底**（`name: ""`，值 = 原文）。
 * 与 `summarizeToolArguments`（取单一关键字段的单行摘要）并存：后者仍是摘要口径的消费者。
 */
export function toolParams(args: string): ToolParam[] {
  const raw = args.trim();
  if (raw.startsWith("{")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (obj !== null && typeof obj === "object" && !Array.isArray(obj)) {
        const out: ToolParam[] = [];
        for (const [name, v] of Object.entries(obj)) {
          out.push({
            name,
            value: typeof v === "string" ? v : JSON.stringify(v),
          });
        }
        if (out.length > 0) return out;
      }
    } catch {
      /* 非 JSON：落无名兜底 */
    }
  }
  return [{ name: "", value: raw }];
}
