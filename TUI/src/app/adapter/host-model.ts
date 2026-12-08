// TUI/src/app/adapter/host-model.ts — 模型目录 / 推理元数据 / 会话模型切换的结构面
//
// 三个宿主面（形状见 `docs/host/DSH-CTX-API.md` 与 `HOST-UPGRADE-0.2.2-rc.1.md` §4）：
//   - `ctx.get("llm")`：`listProviders()` / `listModels(provider)` / `resolveModelInfo(provider, model)`；
//   - `ctx.get("agentDefaultModel")`：`currentSelection()`（会话无记录时的路由回落）；
//   - `Agent.model`：`current()` / `select(selection)`（rc.1 起模型与推理档的正规入口）。
// 所有读取都按结构面窄化并容错：服务缺失 / 抛错一律降级，不掀翻界面。

import type { AgentDefaultModelLike, LlmLike } from "./types/runtime.ts";
import type {
  ModelCatalog,
  ModelInfo,
  ModelReasoning,
  ModelSelection,
} from "./types/model.ts";

/** `Agent.model` 的结构面（只取 current / select）。 */
interface AgentModelFace {
  model?: {
    current?: () => unknown;
    select?: (selection: {
      provider: string;
      model: string;
      reasoningEffort?: string;
    }) => unknown;
  };
}

/** 选择读数守卫：provider 与 model 都非空才算一次完整选择。 */
function asSelection(raw: unknown): ModelSelection | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const provider = record["provider"];
  const model = record["model"];
  if (typeof provider !== "string" || provider === "") return undefined;
  if (typeof model !== "string" || model === "") return undefined;
  const effort = record["reasoningEffort"];
  return {
    provider,
    model,
    ...(typeof effort === "string" && effort !== ""
      ? { reasoningEffort: effort }
      : {}),
  };
}

/** `llm` 服务面守卫：至少要能列 provider。 */
export function asLlm(value: unknown): LlmLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["listProviders"] !== "function") return undefined;
  return value as LlmLike;
}

/** 宿主默认模型（`ctx.agentDefaultModel.currentSelection()`）→ 选择读数。 */
export function readDefaultSelection(
  service: unknown,
): ModelSelection | undefined {
  if (service === null || typeof service !== "object") return undefined;
  const face = service as AgentDefaultModelLike;
  if (typeof face.currentSelection !== "function") return undefined;
  try {
    return asSelection(face.currentSelection());
  } catch {
    return undefined;
  }
}

/** 会话当前模型（`Agent.model.current()`）→ 选择读数；宿主未记录时回 undefined。 */
export function readAgentSelection(agent: unknown): ModelSelection | undefined {
  if (agent === null || typeof agent !== "object") return undefined;
  const model = (agent as AgentModelFace).model;
  if (model === undefined || typeof model.current !== "function")
    return undefined;
  try {
    return asSelection(model.current());
  } catch {
    return undefined;
  }
}

/** 模型目录读取依赖（三项都是 `ctx.get` 惰读结果，缺失按降级处理）。 */
export interface ModelCatalogOptions {
  /** `ctx.get("llm")` */
  llm?: unknown;
  /** `ctx.get("agentDefaultModel")` */
  defaultModel?: unknown;
  /** 会话 agent（取 `Agent.model.current()`） */
  agent?: unknown;
}

/**
 * 读模型目录：providers 来自 `llm.listProviders()`，models 逐 provider 用 `listModels()` 拉。
 *
 * 当前选择优先取会话记录（`Agent.model.current()`），没有才回落到宿主默认模型——
 * 恢复会话时不能被配置默认值盖掉。单个 provider 的目录拉取失败只少那一列模型。
 */
export async function readModelCatalog(
  options: ModelCatalogOptions,
): Promise<ModelCatalog> {
  const current =
    readAgentSelection(options.agent) ??
    readDefaultSelection(options.defaultModel);
  const llm = asLlm(options.llm);
  const providers: ModelCatalog["providers"] = [];
  const models: ModelInfo[] = [];
  if (llm !== undefined) {
    let listed: readonly { id?: string; name?: string }[] = [];
    try {
      listed = llm.listProviders?.() ?? [];
    } catch {
      listed = [];
    }
    for (const entry of listed) {
      const provider = entry.id;
      if (typeof provider !== "string" || provider === "") continue;
      providers.push({
        provider,
        ...(typeof entry.name === "string" && entry.name !== ""
          ? { name: entry.name }
          : {}),
      });
      if (typeof llm.listModels !== "function") continue;
      try {
        const rows = await Promise.resolve(llm.listModels(provider));
        for (const row of rows ?? []) {
          if (typeof row.id !== "string" || row.id === "") continue;
          models.push({
            provider,
            id: row.id,
            name:
              typeof row.name === "string" && row.name !== ""
                ? row.name
                : row.id,
            ...(typeof row.description === "string" && row.description !== ""
              ? { description: row.description }
              : {}),
          });
        }
      } catch {
        // 该 provider 的目录不可读：少一列模型，不影响其它 provider
      }
    }
  }
  return {
    providers,
    models,
    current,
  };
}

/**
 * 推理元数据（`llm.resolveModelInfo` 的 `reasoning`）：可选思考等级 + provider 默认等级。
 * 等级名宿主给首字母大写（Off/Low/High/Max），归一小写再展示；非思考模型回 undefined。
 */
export async function readModelReasoning(
  llm: unknown,
  provider: string,
  model: string,
): Promise<ModelReasoning | undefined> {
  const face = llm as LlmLike | undefined;
  if (face === undefined || typeof face.resolveModelInfo !== "function") {
    return undefined;
  }
  let info;
  try {
    info = await Promise.resolve(face.resolveModelInfo(provider, model));
  } catch {
    return undefined;
  }
  const efforts: { id: string; name: string }[] = [];
  for (const entry of info?.reasoning?.efforts ?? []) {
    if (typeof entry.id !== "string" || entry.id === "") continue;
    efforts.push({
      id: entry.id,
      name: (typeof entry.name === "string" && entry.name !== ""
        ? entry.name
        : entry.id
      ).toLowerCase(),
    });
  }
  const defaultEffort = info?.reasoning?.defaultEffort;
  if (efforts.length === 0 && defaultEffort === undefined) return undefined;
  return {
    ...(efforts.length === 0 ? {} : { efforts }),
    ...(typeof defaultEffort === "string" && defaultEffort !== ""
      ? { defaultEffort: defaultEffort.toLowerCase() }
      : {}),
  };
}

/**
 * 上下文窗口缓存（状态行 `/stats` 的占用百分比分母）。
 *
 * 宿主 `llm.resolveModelInfo(provider, model)` 是异步且可能抛错（adapter 未披露窗口）；
 * 状态行每次 usage 都要分母，故按 `provider/model` 缓存读数：命中直接给值、未命中发一次
 * 解析，失败（含未披露）也记一条「无窗口」，不反复重试。
 */
export interface ContextWindowCache {
  /** 已解析读数（未解析过 / 未披露 → undefined） */
  known(provider: string, model: string): number | undefined;
  /** 解析一次（命中缓存直接回；在途复用同一 Promise；失败 → undefined 并记住失败） */
  resolve(provider: string, model: string): Promise<number | undefined>;
}

export function createContextWindowCache(
  readLlm: () => unknown,
): ContextWindowCache {
  /** key → 窗口（缺省 = 已查过但宿主未披露，用 `null` 区分「未查」） */
  const windows = new Map<string, number | null>();
  const inflight = new Map<string, Promise<number | undefined>>();
  const keyOf = (provider: string, model: string): string =>
    `${provider}/${model}`;
  const apply = (
    provider: string,
    model: string,
    info: unknown,
  ): number | undefined => {
    const window = (
      info as { context?: { contextWindow?: unknown } } | undefined
    )?.context?.contextWindow;
    const ok =
      typeof window === "number" && Number.isInteger(window) && window > 0;
    windows.set(keyOf(provider, model), ok ? window : null);
    return ok ? window : undefined;
  };
  return {
    known(provider: string, model: string): number | undefined {
      const hit = windows.get(keyOf(provider, model));
      return typeof hit === "number" ? hit : undefined;
    },
    resolve(provider: string, model: string): Promise<number | undefined> {
      const hit = windows.get(keyOf(provider, model));
      if (hit !== undefined) {
        return Promise.resolve(typeof hit === "number" ? hit : undefined);
      }
      const pending = inflight.get(keyOf(provider, model));
      if (pending !== undefined) return pending;
      const face = asLlm(readLlm());
      if (face === undefined || typeof face.resolveModelInfo !== "function") {
        windows.set(keyOf(provider, model), null);
        return Promise.resolve(undefined);
      }
      let called: unknown;
      try {
        called = face.resolveModelInfo(provider, model);
      } catch {
        // 同步抛错（adapter 未注册 / 未披露窗口）：记「无窗口」，不比异步失败更特殊
        windows.set(keyOf(provider, model), null);
        return Promise.resolve(undefined);
      }
      const task = Promise.resolve(called).then(
        (info) => apply(provider, model, info),
        () => {
          windows.set(keyOf(provider, model), null);
          return undefined;
        },
      );
      inflight.set(keyOf(provider, model), task);
      return task.finally(() => {
        inflight.delete(keyOf(provider, model));
      });
    },
  };
}

/**
 * 写会话模型选择（宿主 `Agent.model.select`）：只改会话内引用、对下一步生效，不写宿主设置。
 * 宿主未暴露该方法时抛错，调用方据此提示不可用。
 */
export function selectAgentModel(
  agent: unknown,
  selection: ModelSelection,
): void {
  const model = (agent as AgentModelFace | undefined)?.model;
  if (model === undefined || typeof model.select !== "function") {
    throw new Error("宿主未暴露 agent.model.select，无法切换模型");
  }
  model.select({
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: selection.reasoningEffort }),
  });
}

/**
 * 状态行 model 段的思考后缀（与旧代 `resolveThinking` 同口径）：
 * `none` = 不支持思考 / `off` = 支持但未开启 / `on` = 单等级开启 / 多等级时给实际等级名。
 * 未显式选等级时取 provider 默认等级，保证状态行与实际请求生效值一致。
 */
export function thinkingSuffix(
  reasoning: ModelReasoning | undefined,
  effort: string | undefined,
): string {
  const efforts = reasoning?.efforts;
  if (efforts === undefined || efforts.length === 0) return "none";
  if (effort === undefined || effort === "")
    return reasoning?.defaultEffort ?? "off";
  if (efforts.length > 1) {
    const picked = efforts.find((entry) => entry.id === effort);
    return picked?.name ?? effort;
  }
  return "on";
}
