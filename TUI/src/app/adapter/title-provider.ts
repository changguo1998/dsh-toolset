// TUI/src/app/adapter/title-provider.ts — 自动会话标题 provider（宿主 ctx.sessionTitle 的唯一 provider）
//
// 触发策略 `all-prompts`：每条真实用户消息后由宿主调度一次生成（`/rename` 的 pin 语义由宿主
// 保证：`source.kind === "user"` 之后不再自动生成，本模块不干预）。
// 参考窗口 = 最近一次 `git commit` 之后的人类消息（纯函数与记账见 title-cutoff.ts）。
// 生成路线：运行时解析宿主 helper `@deepseek-ai/dsh-session-title-llm`（与宿主内置 provider
// 同口径），不新增 provider / model 配置——路由取宿主给的 `request.route`，
// 缺失时回退 `session.requestHeader().config`，仍缺失则 reject（下一条消息再试）。
//
// helper 有两种形态（同一个包的两代），按「0.2.2 优先、旧代回退」分派：
//  - 0.2.2（运行时实际加载，`~/.dsh/profiles/node_modules`）：`executeSessionTitleLlm(ctx, config,
//    request, titleProviderId, prepared)`——措辞（system / input）由 provider 提供，见下方
//    `titleSystemPrompt` / `frameTitleMessages`（与宿主 `session-title-first-prompt-llm` 逐字同款；
//    该包 0.2.2 的 `lib/index.js:44-56` 定义，`:42` 是推理档选择器）；
//  - 0.1.5 及更早：`generateSessionTitleWithLlm(ctx, config, request, selectedMessages,
//    titleProviderId)`——措辞与执行都在 helper 内，本模块只递选好的消息子集。
// 解析不到任何可用形态 → 告警一次、provider 不注册（标题回落宿主确定性 fallback）。

import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { readService } from "../runtime/context.ts";
import {
  CommitCutoffTracker,
  CUTOFF_CAPACITY,
  latestCommitSeq,
  selectSinceCommit,
} from "./title-cutoff.ts";
import type {
  SessionTitleProviderLike,
  SessionTitleProviderRequestLike,
  SessionTitleProviderResultLike,
  SessionTitleRouteLike,
  SessionTitleUserMessageLike,
} from "./types/session.ts";

/** 注册进宿主 `ctx.sessionTitle` 的 provider id（同宿主口径：稳定字符串 id）。 */
export const TITLE_PROVIDER_ID = "tui-title-cutoff";

/** helper 的包名（运行时按宿主官方兜底路径解析，与宿主同版副本）。 */
const TITLE_LLM_PACKAGE = "@deepseek-ai/dsh-session-title-llm";

/** 本模块可配置项（只给执行 / 措辞上限，**不含 provider / model**）。 */
export interface TitleProviderConfig {
  /** 非 CJK 标题目标词数（缺省 5） */
  targetWords?: number | undefined;
  /** CJK 标题目标字数（缺省 15） */
  targetCjkCharacters?: number | undefined;
  /** 入模提示体积上限（UTF-8 字节，缺省 32768） */
  maxInputBytes?: number | undefined;
  /** 标题生成输出 token 上限（缺省 512） */
  maxOutputTokens?: number | undefined;
  /** 标题请求超时 ms（缺省 60000） */
  timeoutMs?: number | undefined;
}

/** 缺省值（与宿主官方 provider 在 base 层的 patch 同口径）。 */
const DEFAULT_TITLE_CONFIG = {
  targetWords: 5,
  targetCjkCharacters: 15,
  maxInputBytes: 32768,
  maxOutputTokens: 512,
  timeoutMs: 60000,
} as const;

/** 请求里的人类消息（宿主 `SessionTitleUserMessage` 的结构面，只取两项）。 */
interface TitleHelperModule {
  /** 0.2.2 形态：校验执行控制键（provider / model 可省）。 */
  resolveSessionTitleLlmConfig?: ((config: unknown) => unknown) | undefined;
  /** 0.2.2 形态：执行一次已预备的标题请求。 */
  executeSessionTitleLlm?: (
    ctx: unknown,
    config: unknown,
    request: unknown,
    titleProviderId: string,
    prepared: unknown,
  ) => Promise<unknown>;
  /** 0.1.5 形态：措辞 + 执行 + 标题抽取全在 helper 内。 */
  generateSessionTitleWithLlm?: (
    ctx: unknown,
    config: unknown,
    request: unknown,
    selectedMessages: readonly SessionTitleUserMessageLike[],
    titleProviderId: string,
  ) => Promise<unknown>;
}

/** helper 解析器（测试可替换：缺省走 `createRequire` + 动态 import）。 */
export type TitleHelperLoader = () => Promise<TitleHelperModule | undefined>;

/** 宿主 DSH_HOME（缺省 `~/.dsh`）。 */
function dshHome(): string {
  const fromEnv = process.env["DSH_HOME"];
  return fromEnv !== undefined && fromEnv !== ""
    ? fromEnv
    : join(homedir(), ".dsh");
}

/** helper 是否可用（两种形态任一齐全即可）。 */
export function isUsableTitleLlmHelper(
  mod: TitleHelperModule | undefined,
): mod is TitleHelperModule {
  if (mod === undefined) return false;
  return (
    (typeof mod.executeSessionTitleLlm === "function" &&
      typeof mod.resolveSessionTitleLlmConfig === "function") ||
    typeof mod.generateSessionTitleWithLlm === "function"
  );
}

/**
 * 运行时解析宿主同版 helper：从 `$DSH_HOME/profiles/node_modules` 起解析（宿主官方兜底路径），
 * 解析或形态不符只回 `undefined`（由调用方告警一次），不抛。
 */
export async function loadTitleLlmHelper(): Promise<
  TitleHelperModule | undefined
> {
  try {
    const require = createRequire(
      join(dshHome(), "profiles", "node_modules", "x.js"),
    );
    const entry = require.resolve(TITLE_LLM_PACKAGE);
    const mod = (await import(pathToFileURL(entry).href)) as TitleHelperModule;
    return isUsableTitleLlmHelper(mod) ? mod : undefined;
  } catch {
    return undefined;
  }
}

/** 合并配置缺省（空串 / 非正数一律回缺省）。 */
function resolveTitleConfig(config: TitleProviderConfig | undefined): {
  targetWords: number;
  targetCjkCharacters: number;
  maxInputBytes: number;
  maxOutputTokens: number;
  timeoutMs: number;
} {
  const pick = (value: number | undefined, fallback: number): number =>
    typeof value === "number" && Number.isInteger(value) && value > 0
      ? value
      : fallback;
  return {
    targetWords: pick(config?.targetWords, DEFAULT_TITLE_CONFIG.targetWords),
    targetCjkCharacters: pick(
      config?.targetCjkCharacters,
      DEFAULT_TITLE_CONFIG.targetCjkCharacters,
    ),
    maxInputBytes: pick(
      config?.maxInputBytes,
      DEFAULT_TITLE_CONFIG.maxInputBytes,
    ),
    maxOutputTokens: pick(
      config?.maxOutputTokens,
      DEFAULT_TITLE_CONFIG.maxOutputTokens,
    ),
    timeoutMs: pick(config?.timeoutMs, DEFAULT_TITLE_CONFIG.timeoutMs),
  };
}

/**
 * 语言感知的标题系统提示。
 *
 * 与宿主 `@deepseek-ai/dsh-session-title-first-prompt-llm` 0.2.2 的 `systemPrompt` **逐字同款**
 * （该包 `lib/index.js:44-52`）：0.2.1 起 helper 不再内置措辞，官方 provider 自带这段文案，
 * 本包照抄以保持「与宿主内置 provider 同口径」。
 */
export function titleSystemPrompt(config: {
  targetWords: number;
  targetCjkCharacters: number;
}): string {
  return [
    "Create a concise title for an AI coding-assistant session from the supplied human messages.",
    "Return only the title on one line, **in plain text of natural language**, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.",
    "Use the language of the messages.",
    `Aim for about ${config.targetWords} words in non-CJK languages or ${config.targetCjkCharacters} CJK characters.`,
    "If the messages give little to name, still return a short best-effort title, such as Greeting, instead of explaining.",
  ].join("\n");
}

/** 把选定消息帧成 JSON（用户文本不能破坏结构定界符）；同款见宿主包 `lib/index.js:54-56`。 */
export function frameTitleMessages(
  messages: readonly SessionTitleUserMessageLike[],
): string {
  return `Generate the session title from this JSON array of human messages:\n${JSON.stringify(messages)}`;
}

/** 选 route 支持的最低推理努力（标题请求用最省档）；同款见宿主包 `lib/index.js:42`。 */
export function selectReasoningEffort(model: unknown): string | undefined {
  const reasoning = (
    model as { reasoning?: { efforts?: readonly { id?: unknown }[] } }
  )?.reasoning;
  const first = reasoning?.efforts?.[0]?.id;
  return typeof first === "string" && first !== "" ? first : undefined;
}

/** 整行星号强调包裹（`**Title**`）；同款见宿主包 `lib/index.js:58`。 */
const EMPHASIS_WRAPPER = /^(?<marker>\*{1,3})(?<inner>\S(?:.*\S)?)\k<marker>$/u;

/** 清洗标题：去掉终端控制字符、折成单行（字节上限交给宿主 `maxTitleBytes` 统一裁剪）。 */
export function normalizeTitleText(input: string): string {
  return input
    .replace(
      // eslint-disable-next-line no-control-regex
      /[\u001b\u009b]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|[\u202a-\u202e]/gu,
      "",
    )
    .replace(/\s+/gu, " ")
    .trim();
}

/** 模型输出 → 单行标题（首行、去整行星号强调）；同款见宿主包 `lib/index.js:67-73`。 */
export function titleFromOutput(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .map((item) => item.trim())
      .find((item) => item.length > 0) ?? "";
  const groups = EMPHASIS_WRAPPER.exec(line)?.groups;
  const marker = groups?.["marker"];
  const inner = groups?.["inner"];
  return marker === undefined || inner === undefined || inner.includes(marker)
    ? line
    : inner;
}

/** 标题模型响应结构面（0.2.2 `executeSessionTitleLlm` 的回执）。 */
interface TitleLlmResponseLike {
  blocks?: readonly { type?: unknown; text?: unknown }[] | undefined;
  finish?: { kind?: unknown } | undefined;
  model?: unknown;
}

/** 响应 → 非空标题（拒收工具调用 / 截断两类终态）；同款见宿主包 `lib/index.js:75-90`。 */
export function titleFromResponse(response: TitleLlmResponseLike): string {
  const kind = response.finish?.kind;
  if (kind === "tool-calls") {
    throw new Error("session-title-llm: title output must contain text only");
  }
  if (kind === "max-tokens") {
    throw new Error("session-title-llm: title output reached maxOutputTokens");
  }
  const blocks = Array.isArray(response.blocks) ? response.blocks : [];
  if (blocks.some((block) => block.type === "tool-call")) {
    throw new Error("session-title-llm: title output must contain text only");
  }
  const joined = blocks
    .filter((block) => block.type === "text")
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .join(" ");
  const title = normalizeTitleText(titleFromOutput(joined));
  if (title === "") {
    throw new Error("session-title-llm: title model produced no text");
  }
  return title;
}

/** 会话 id（非字符串 / 空串 → undefined）。 */
function sessionIdOf(session: unknown): string | undefined {
  if (session === null || typeof session !== "object") return undefined;
  const id = (session as { id?: unknown }).id;
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** 路由归一（provider / model 都是非空字符串才算数）。 */
function routeOf(value: unknown): SessionTitleRouteLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as { provider?: unknown; model?: unknown };
  const provider = face.provider;
  const model = face.model;
  return typeof provider === "string" &&
    provider !== "" &&
    typeof model === "string" &&
    model !== ""
    ? { provider, model }
    : undefined;
}

/** 取路由：`request.route` 优先，缺失回退 `session.requestHeader().config`（都没有 → undefined）。 */
function resolveRequestRoute(
  request: SessionTitleProviderRequestLike,
): SessionTitleRouteLike | undefined {
  const direct = routeOf(request.route);
  if (direct !== undefined) return direct;
  const session = request.session;
  if (session === undefined || typeof session.requestHeader !== "function") {
    return undefined;
  }
  try {
    const header = session.requestHeader();
    return routeOf((header as { config?: unknown } | undefined)?.config);
  } catch {
    return undefined;
  }
}

/** 读会话原始事件（重启后重建 cutoff 用；不可读 → 空数组）。 */
async function readSessionEvents(
  ctx: unknown,
  sessionId: string,
): Promise<readonly { seq?: unknown; type?: unknown; data?: unknown }[]> {
  const query = readService<{
    readSession?: (id: string) => Promise<{ events?: unknown }>;
  }>(ctx, "sessionQuery");
  try {
    const snapshot = await query?.readSession?.(sessionId);
    const events = snapshot?.events;
    return Array.isArray(events)
      ? (events as readonly { seq?: unknown; type?: unknown; data?: unknown }[])
      : [];
  } catch {
    return [];
  }
}

/** 取 cutoff：内存记账优先；无记录且会话 id 可用时按持久化事件重建一次（失败回退全量）。 */
async function cutoffOf(
  ctx: unknown,
  tracker: CommitCutoffTracker,
  sessionId: string,
): Promise<number | undefined> {
  const cached = tracker.get(sessionId);
  if (cached !== undefined || sessionId === "") return cached;
  const rebuilt = latestCommitSeq(await readSessionEvents(ctx, sessionId));
  if (rebuilt !== undefined) tracker.note(sessionId, rebuilt);
  return rebuilt;
}

/** 窗口文本哈希（去重 1 用；FNV-1a，32 位足够判别同窗口）。 */
function windowHash(messages: readonly SessionTitleUserMessageLike[]): string {
  let hash = 0x811c9dc5;
  for (const message of messages) {
    const text = `${message.seq}\u0000${message.text}\n`;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return `${messages.length}:${hash.toString(16)}`;
}

/** 已生成过标题的窗口（去重 1：同窗口不重复调模型）。 */
interface KnownWindow {
  hash: string;
  title: string;
}

/** 每条会话记住最近一次成功生成的窗口与标题（容量同 cutoff 记账）。 */
class WindowMemory {
  readonly #known = new Map<string, KnownWindow>();

  note(sessionId: string, hash: string, title: string): void {
    if (sessionId === "") return;
    this.#known.delete(sessionId);
    this.#known.set(sessionId, { hash, title });
    while (this.#known.size > CUTOFF_CAPACITY) {
      const oldest = this.#known.keys().next().value;
      if (oldest === undefined) break;
      this.#known.delete(oldest);
    }
  }

  get(sessionId: string): KnownWindow | undefined {
    return this.#known.get(sessionId);
  }

  size(): number {
    return this.#known.size;
  }
}

/**
 * 「本轮无需产出新标题」的跳过信号：窗口未变（去重 1）或生成结果与当前标题相同（去重 2）。
 * provider reject 后宿主不追加 `session/title`，旧标题原样保留。
 */
export class TitleSkipError extends Error {
  readonly name = "TitleSkipError";
}

/** provider 内部把 helper 回执归一成宿主结果（`messageSeqs` 一律用本次窗口的 seq）。 */
function toResult(
  value: unknown,
  selected: readonly SessionTitleUserMessageLike[],
): SessionTitleProviderResultLike {
  const face = value as { title?: unknown; model?: unknown } | undefined;
  const title =
    typeof face?.title === "string" ? normalizeTitleText(face.title) : "";
  if (title === "") {
    throw new Error("自动会话标题：helper 未返回标题");
  }
  const model = routeOf(face?.model);
  return {
    title,
    messageSeqs: selected.map((message) => message.seq),
    ...(model === undefined ? {} : { model }),
  };
}

/** `buildTitleProvider` 的依赖（ctx / 记账 / 可替换的 helper 解析与告警，测试注入用）。 */
export interface BuildTitleProviderDeps {
  ctx: unknown;
  tracker: CommitCutoffTracker;
  config?: TitleProviderConfig | undefined;
  /** 测试注入：helper 解析（缺省运行时 `createRequire` + 动态 import） */
  loadHelper?: TitleHelperLoader | undefined;
  /** 告警出口（缺省写 stderr；装配期由 main.ts 传入宿主 logger 出口） */
  warn?: ((message: string) => void) | undefined;
}

/** 同一 key 只告警一次。 */
function createWarnOnce(
  warn: (message: string) => void,
): (key: string, message: string) => void {
  const seen = new Set<string>();
  return (key: string, message: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    warn(message);
  };
}

/**
 * 建宿主形状的标题 provider：`id` / `automatic: "all-prompts"` / `generate`。
 * `generate` 内：扣掉 cutoff 前的消息（窗口为空回退全量）→ 解析 helper →
 * 用宿主路由生成 → 返回宿主结果（`messageSeqs` 为本次窗口 seq）。
 */
export function buildTitleProvider(
  deps: BuildTitleProviderDeps,
): SessionTitleProviderLike {
  const { ctx, tracker } = deps;
  const config = resolveTitleConfig(deps.config);
  const warn =
    deps.warn ??
    ((message: string): void => {
      process.stderr.write(`[${TITLE_PROVIDER_ID}] warn: ${message}\n`);
    });
  const warnOnce = createWarnOnce(warn);
  const loadHelper = deps.loadHelper ?? loadTitleLlmHelper;
  const windows = new WindowMemory();
  let helperPromise: Promise<TitleHelperModule | undefined> | undefined;

  const helperOf = (): Promise<TitleHelperModule | undefined> => {
    helperPromise ??= loadHelper()
      .catch(() => undefined)
      .then((helper) => {
        if (!isUsableTitleLlmHelper(helper)) {
          warnOnce(
            "helper",
            `未能加载宿主 ${TITLE_LLM_PACKAGE}（约定路径 $DSH_HOME/profiles/node_modules），自动会话标题不生效`,
          );
          return undefined;
        }
        return helper;
      });
    return helperPromise;
  };

  return {
    id: TITLE_PROVIDER_ID,
    automatic: "all-prompts",
    async generate(
      request: SessionTitleProviderRequestLike,
    ): Promise<SessionTitleProviderResultLike> {
      const helper = await helperOf();
      if (helper === undefined) {
        throw new Error("自动会话标题不可用：宿主标题 helper 未加载");
      }
      const messages = Array.isArray(request.messages) ? request.messages : [];
      const sessionId = sessionIdOf(request.session) ?? "";
      const cutoff = await cutoffOf(ctx, tracker, sessionId);
      const selected = selectSinceCommit(messages, cutoff);
      if (selected.length === 0) {
        throw new Error("自动会话标题：本轮没有可用的人类消息");
      }
      // 去重 1：同一窗口且当前标题就是该窗口产出的标题 → 不再调模型
      const hash = windowHash(selected);
      const known = windows.get(sessionId);
      const currentTitle =
        typeof request.currentTitle?.title === "string"
          ? normalizeTitleText(request.currentTitle.title)
          : undefined;
      if (
        known !== undefined &&
        known.hash === hash &&
        currentTitle !== undefined &&
        currentTitle === known.title
      ) {
        throw new TitleSkipError(
          "自动会话标题：窗口与当前标题均未变化，跳过生成",
        );
      }
      const route = resolveRequestRoute(request);
      if (route === undefined) {
        throw new Error(
          "自动会话标题：会话尚无已记录的模型路由（request.route 与 session.requestHeader().config 都缺失）",
        );
      }
      // 路由注入为 request.route：helper 侧不配置 provider / model，一律沿用会话当前模型
      const pinnedRequest: SessionTitleProviderRequestLike = {
        ...request,
        route,
      };
      const result = await generateTitle(
        helper,
        ctx,
        config,
        pinnedRequest,
        selected,
      );
      // 去重 2：生成结果与当前标题相同 → 不产出新标题（宿主保留旧标题）
      if (currentTitle !== undefined && currentTitle === result.title) {
        windows.note(sessionId, hash, result.title);
        throw new TitleSkipError("自动会话标题：生成结果与当前标题相同，跳过");
      }
      windows.note(sessionId, hash, result.title);
      return result;
    },
  };
}

/** 按 helper 形态分派生成（0.2.2 execute 优先，0.1.5 generate 回退）。 */
async function generateTitle(
  helper: TitleHelperModule,
  ctx: unknown,
  config: ReturnType<typeof resolveTitleConfig>,
  request: SessionTitleProviderRequestLike,
  selected: readonly SessionTitleUserMessageLike[],
): Promise<SessionTitleProviderResultLike> {
  const execute = helper.executeSessionTitleLlm;
  const resolveConfig = helper.resolveSessionTitleLlmConfig;
  if (typeof execute === "function" && typeof resolveConfig === "function") {
    // 0.2.2 形态：执行控制键，不含 provider / model（helper 用 request.route）
    const execution = resolveConfig({
      maxInputBytes: config.maxInputBytes,
      maxOutputTokens: config.maxOutputTokens,
      timeoutMs: config.timeoutMs,
    });
    const messageSeqs = selected.map((message) => message.seq);
    const response = (await execute(
      ctx,
      execution,
      request,
      TITLE_PROVIDER_ID,
      {
        system: titleSystemPrompt(config),
        input: frameTitleMessages(selected),
        messageSeqs,
        selectReasoningEffort,
      },
    )) as TitleLlmResponseLike;
    return toResult(
      { title: titleFromResponse(response), model: response.model },
      selected,
    );
  }
  const generate = helper.generateSessionTitleWithLlm;
  if (typeof generate === "function") {
    // 0.1.5 形态：措辞与执行都在 helper 内，config 带措辞两键但不含 provider / model
    const value = await generate(
      ctx,
      { ...config },
      request,
      selected,
      TITLE_PROVIDER_ID,
    );
    return toResult(value, selected);
  }
  throw new Error(
    `自动会话标题：宿主 ${TITLE_LLM_PACKAGE} 无可用导出（需 executeSessionTitleLlm 或 generateSessionTitleWithLlm）`,
  );
}

/** `registerTitleProvider` 的依赖。 */
export interface RegisterTitleProviderDeps {
  provider: SessionTitleProviderLike;
  /** 告警出口（缺省写 stderr） */
  warn?: ((message: string) => void) | undefined;
}

/** 把宿主 `register` 的返回值归一成同步注销函数。 */
function toDisposer(returned: unknown): () => void {
  const call = (): void => {
    try {
      if (typeof returned === "function") {
        void (returned as () => unknown)();
        return;
      }
      const dispose = (returned as { dispose?: unknown } | undefined)?.dispose;
      if (typeof dispose === "function") {
        void (dispose as () => unknown).call(returned);
      }
    } catch {
      // 已释放 / fiber 失效：收尾继续
    }
  };
  return call;
}

/**
 * 注册 provider（宿主 `ctx.sessionTitle.register`，只允许一个 provider）。
 * 缺服务 / 已存在 provider（宿主抛 `already registered`）只告警、返回空注销函数。
 */
export function registerTitleProvider(
  ctx: unknown,
  deps: RegisterTitleProviderDeps,
): () => void {
  const warn =
    deps.warn ??
    ((message: string): void => {
      process.stderr.write(`[${TITLE_PROVIDER_ID}] warn: ${message}\n`);
    });
  const warnOnce = createWarnOnce(warn);
  const service = readService<{ register?: (provider: unknown) => unknown }>(
    ctx,
    "sessionTitle",
  );
  if (service === undefined || typeof service.register !== "function") {
    warnOnce(
      "no-service",
      "ctx.sessionTitle 不可用：自动会话标题 provider 未注册",
    );
    return () => {};
  }
  let returned: unknown;
  try {
    returned = service.register(deps.provider);
  } catch (error) {
    warnOnce(
      "register-failed",
      `自动会话标题 provider 注册失败（宿主可能已有 provider）：${String(error)}`,
    );
    return () => {};
  }
  return toDisposer(returned);
}
