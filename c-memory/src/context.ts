/**
 * c-memory 的 C 级注入通道：宿主运行时上下文快照（主）与 `cCascade` 订阅（降级）。
 *
 * 职责：主通道经 `ctx.get("systemPrompt").context()` 注册段 `c-memory:retain`（`order` 130、
 * `required: true`、`text` 每次装配现渲染），去重与「取代旧快照」交宿主；`systemPrompt` 面
 * 缺失或注册失败时降级为经 `cCascade` 订阅 `agent/pre-step`（hook，折叠进判定消息）与
 * `compaction/end`（notify，清「本步已投」标记），并告警一次。
 *
 * 边界：不投递消息、不调 `session.append` / `flush`（快照由宿主投影）、不持有保持位
 * （`c-memory/src/retain.ts`）、不渲染正文（`c-memory/src/inject.ts`）。
 * 失败语义：渲染异常与 hook 异常只告警并降级为空串 / 原样交回判定，不影响回合（PLAN 第 5 节第 5 条）。
 */

import {
  createWarnOnce,
  describeError,
  readService,
  type WarnOnce,
} from "./faces.ts";
import {
  RETAIN_CONTEXT_NAME,
  RETAIN_CONTEXT_ORDER,
  retainMessage,
} from "./inject.ts";

/** `systemPrompt` 服务面的消费侧结构类型（`ctx.get("systemPrompt")`）。 */
export interface SystemPromptFace {
  context(spec: RetainContextSpec): () => void;
}

/** 运行时上下文段声明（宿主 `PromptContext` 的形状子集）。 */
export interface RetainContextSpec {
  readonly name: string;
  readonly order: number;
  readonly text: () => string;
  readonly required: boolean;
}

/** `cCascade` 服务面的消费侧结构类型（`ctx.get("cCascade")`）。 */
export interface CascadeFace {
  subscribe(
    event: "agent/pre-step" | "compaction/end",
    kind: "notify" | "hook",
    callback: (...args: unknown[]) => unknown,
    options?: { readonly prepend?: boolean; readonly ctx?: unknown },
  ): () => void;
}

/** 注入通道的装配结果：走的是哪条路。 */
export type RetainChannelMode =
  "snapshot" | "degraded" | "disabled" | "unavailable";

/** 注入通道句柄：`mode` 供日志与用例判定，`dispose` 摘除注册或订阅。 */
export interface RetainAttachment {
  readonly mode: RetainChannelMode;
  dispose(): void;
}

/** 装配入参。 */
export interface AttachRetainInput {
  /** 插件 ctx。 */
  readonly ctx: unknown;
  /** 渲染段正文（无保持位时返回空串）。 */
  readonly render: () => string;
  /** 配置 `enabled`：false 时不注册任何注入通道。 */
  readonly enabled: boolean;
  /** 告警器（同一原因只告警一次）；缺省自建。 */
  readonly warn?: WarnOnce;
}

/** 一条消息的文本（无文本块返回 `undefined`）。 */
function messageText(message: unknown): string | undefined {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const block of content) {
    const piece = block as { type?: unknown; text?: unknown } | undefined;
    if (piece?.type === "text" && typeof piece.text === "string") {
      parts.push(piece.text);
    }
  }
  return parts.length === 0 ? undefined : parts.join("\n");
}

/** 判定消息里是否已有同正文（按正文相等，不看来源）。 */
function textInMessages(messages: readonly unknown[], text: string): boolean {
  return messages.some((message) => messageText(message) === text);
}

/** 会话当前上下文里是否已有同正文（`deriveMessages` 是宿主推荐读面，缺失即跳过比对）。 */
function textInSession(payload: unknown, text: string): boolean {
  const session = (
    payload as
      { agent?: { session?: { deriveMessages?: unknown } } } | undefined
  )?.agent?.session;
  if (session === undefined) return false;
  const derive = session.deriveMessages;
  if (typeof derive !== "function") return false;
  try {
    const messages = (derive as () => unknown).call(session);
    return Array.isArray(messages) && textInMessages(messages, text);
  } catch {
    return false;
  }
}

/** 降级路径：注册 `agent/pre-step` 与 `compaction/end` 两个订阅。 */
function attachDegraded(
  cascade: CascadeFace,
  render: () => string,
  warn: WarnOnce,
  ctx: unknown,
): RetainAttachment {
  const disposers: Array<() => void> = [];
  /** 本步是否已投（压缩结束后清）。 */
  let delivered = false;

  const handlePreStep = async (...args: unknown[]): Promise<unknown> => {
    const next = args.at(-1);
    if (typeof next !== "function") return undefined;
    const payload = args[0];
    // 先交回宿主判定，再在判定对象上折叠保持位（异常时原样交回判定）
    const decision = await (next as () => unknown)();
    if (delivered) return decision;
    try {
      const text = render();
      const message = retainMessage(text);
      if (message === undefined) return decision;
      const shaped = (decision ?? {}) as {
        kind?: unknown;
        messages?: unknown;
      };
      if (shaped.kind !== "enter" || !Array.isArray(shaped.messages)) {
        return decision;
      }
      const messages = shaped.messages as readonly unknown[];
      if (textInMessages(messages, text) || textInSession(payload, text)) {
        delivered = true;
        return decision;
      }
      delivered = true;
      return { ...shaped, messages: [...messages, message] };
    } catch (error) {
      warn(
        "degraded-inject",
        `agent/pre-step 降级注入失败，原样交回判定：${describeError(error)}`,
      );
      return decision;
    }
  };

  try {
    disposers.push(
      cascade.subscribe("agent/pre-step", "hook", handlePreStep, { ctx }),
    );
    disposers.push(
      cascade.subscribe("compaction/end", "notify", () => {
        delivered = false;
      }),
    );
  } catch (error) {
    warn(
      "degraded-subscribe",
      `cCascade 订阅失败，C 级保持位不注入（仍可经 recall 读）：${describeError(error)}`,
    );
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        /* 摘除失败不影响装配结果 */
      }
    }
    return { mode: "unavailable", dispose: () => {} };
  }

  return {
    mode: "degraded",
    dispose: () => {
      for (const dispose of disposers) {
        try {
          dispose();
        } catch {
          /* 宿主已摘除或 fiber 失效 */
        }
      }
    },
  };
}

/**
 * 装配注入通道：快照优先，缺面降级，两层都不可用时只告警（保持位仍可 `recall`）。
 */
export function attachRetainContext(
  input: AttachRetainInput,
): RetainAttachment {
  const warn = input.warn ?? createWarnOnce();
  if (!input.enabled) {
    return { mode: "disabled", dispose: () => {} };
  }
  const render = (): string => {
    try {
      return input.render();
    } catch (error) {
      warn(
        "render",
        `保持位渲染异常，本段不贡献（返回空串）：${describeError(error)}`,
      );
      return "";
    }
  };

  const prompt = readService<SystemPromptFace>(input.ctx, "systemPrompt");
  if (prompt !== undefined && typeof prompt.context === "function") {
    try {
      const dispose = prompt.context(
        Object.freeze({
          name: RETAIN_CONTEXT_NAME,
          order: RETAIN_CONTEXT_ORDER,
          text: () => render(),
          required: true,
        }),
      );
      return {
        mode: "snapshot",
        dispose: () => {
          try {
            dispose();
          } catch {
            /* 宿主已摘除或 fiber 失效 */
          }
        },
      };
    } catch (error) {
      warn(
        "degrade",
        `运行时上下文快照注册失败（${describeError(error)}），降级为 cCascade 订阅`,
      );
    }
  } else {
    warn(
      "degrade",
      "宿主 systemPrompt 面不可用，C 级保持位降级为 cCascade 的 agent/pre-step 订阅",
    );
  }

  const cascade = readService<CascadeFace>(input.ctx, "cCascade");
  if (cascade === undefined || typeof cascade.subscribe !== "function") {
    warn(
      "no-cascade",
      "cCascade 面也不可用，C 级保持位不注入（仍可经 recall 读）",
    );
    return { mode: "unavailable", dispose: () => {} };
  }
  return attachDegraded(cascade, render, warn, input.ctx);
}
