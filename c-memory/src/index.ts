/**
 * c-memory 插件入口（DSH bundle 接入面）：服务面实现与装配。
 *
 * 职责：实现 `cMemory` 服务面（read / search / recall / write / delete / memorize），
 * 装配四段 —— 服务面挂载、C 级注入通道（快照优先，缺面降级）、两个模型工具登记、
 * `memory` 命令登记 —— 并记录全部卸载函数（含库句柄关闭）。
 * 文件划分：类型在 `c-memory/src/types.ts`，路径在 `c-memory/src/layout.ts`，打开面在
 * `c-memory/src/db.ts`，三级库在 `c-memory/src/store.ts`，保持位在 `c-memory/src/retain.ts`，
 * 渲染在 `c-memory/src/inject.ts`，通道在 `c-memory/src/context.ts`，工具与命令在 tools / command。
 * 边界：不 import c-path / c-tool / c-command / c-cascade 源码（一律 `ctx.get` 加结构类型）；
 * 装配期异常只告警，不掀翻宿主启动。契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1、5.2。
 */

import { registerMemoryCommand } from "./command.ts";
import { attachRetainContext } from "./context.ts";
import {
  createWarnOnce,
  describeError,
  readService,
  type WarnOnce,
} from "./faces.ts";
import { normalizeInjectMaxChars, renderRetainSnapshot } from "./inject.ts";
import type { CPathLike } from "./layout.ts";
import { RetainTable } from "./retain.ts";
import { StoreSet } from "./store.ts";
import { registerMemoryTools } from "./tools.ts";
import type {
  CMemory,
  CMemoryConfig,
  MemoryDeleteInput,
  MemoryEntry,
  MemoryLevel,
  MemorySearchOptions,
  MemoryWriteInput,
  ResolvedCMemoryConfig,
  RetainedMemory,
  SearchHit,
} from "./types.ts";

export type {
  CMemory,
  CMemoryConfig,
  MemoryDeleteInput,
  MemoryEntry,
  MemoryLevel,
  MemorySearchOptions,
  MemoryWriteInput,
  ResolvedCMemoryConfig,
  RetainedMemory,
  SearchHit,
} from "./types.ts";
export { MEMORY_LEVELS } from "./types.ts";
export {
  globalDbPath,
  projectDbPath,
  resolveMemoryHome,
  sessionDbPath,
} from "./layout.ts";
export type { CPathLike, MemoryPaths } from "./layout.ts";
export { RETAIN_CONTEXT_NAME, RETAIN_CONTEXT_ORDER } from "./inject.ts";
export type { RetainAttachment, RetainChannelMode } from "./context.ts";
export { DEFAULT_INJECT_MAX_CHARS } from "./inject.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-memory";

/** 服务面挂载声明：其他包经 `ctx.get("cMemory")` 取用。 */
export const provide = ["cMemory"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 两个模型工具经 `cTool` 登记,
 * `memory` 命令经 `cCommand` 登记, 路径面取自 `cPath`（会话库目录）。`cMemory` 本服务不反向
 * 进入 `c-tool` 的 `inject`（c-tool 只在调用期取保持位）, 故不成环。
 */
export const inject = ["cTool", "cCommand", "cPath"];

/** 检索条数的配置缺省值。 */
export const DEFAULT_SEARCH_LIMIT = 20;

/** 归一配置：非法值回退缺省，不抛错（`root` 空串与缺省同义）。 */
export function resolveConfig(config?: CMemoryConfig): ResolvedCMemoryConfig {
  const root =
    typeof config?.root === "string" && config.root.length > 0
      ? config.root
      : undefined;
  const limit =
    typeof config?.limit === "number" &&
    Number.isFinite(config.limit) &&
    config.limit > 0
      ? Math.floor(config.limit)
      : DEFAULT_SEARCH_LIMIT;
  return {
    root,
    limit,
    injectMaxChars: normalizeInjectMaxChars(config?.injectMaxChars),
    enabled: config?.enabled !== false,
  };
}

/** 服务面实现：三级库 + 保持位。 */
export class CMemoryService implements CMemory {
  readonly #config: ResolvedCMemoryConfig;
  readonly #retain = new RetainTable();
  readonly #store: StoreSet;

  constructor(ctx: unknown, config?: CMemoryConfig) {
    this.#config = resolveConfig(config);
    const warn = createWarnOnce();
    this.#store = new StoreSet({
      limit: this.#config.limit,
      getCPath: () => readService<CPathLike>(ctx, "cPath"),
      warn,
      ...(this.#config.root === undefined ? {} : { root: this.#config.root }),
    });
  }

  /** 归一后的配置（只读）。 */
  get config(): ResolvedCMemoryConfig {
    return this.#config;
  }

  /** 读 G / P / S 三级内容。 */
  async read(
    levels: readonly MemoryLevel[],
    category?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]> {
    return this.#store.read(levels, category, sessionId);
  }

  /** 关键词检索。 */
  async search(
    keyword: string,
    options?: MemorySearchOptions,
  ): Promise<readonly SearchHit[]> {
    return this.#store.search(keyword, options);
  }

  /** 取 C 级保持项快照。 */
  async recall(): Promise<readonly RetainedMemory[]> {
    return this.#retain.recall();
  }

  /** 写入或覆盖条目。 */
  async write(input: MemoryWriteInput): Promise<MemoryEntry> {
    return this.#store.write(input);
  }

  /** 删除条目或整个分类。 */
  async delete(input: MemoryDeleteInput): Promise<number> {
    return this.#store.delete(input);
  }

  /** 写 C 级保持位；正文写空即撤销。 */
  async memorize(owner: string, text: string): Promise<void> {
    this.#retain.hold(owner, text);
  }

  /** 渲染当前保持位快照正文（注入段与 `recall` 展示共用）。 */
  renderRetain(): string {
    return renderRetainSnapshot(
      this.#retain.recall(),
      this.#config.injectMaxChars,
    );
  }

  /** 当前打开的库连接数（观测面，用例与日志用）。 */
  get openCount(): number {
    return this.#store.openCount;
  }

  /** 释放：关闭库句柄、清保持位（幂等）。 */
  close(): void {
    this.#store.closeAll();
    this.#retain.clear();
  }
}

/** 装配上下文里能用的能力面（`ctx` 的结构化视图）。 */
interface PluginContextLike {
  provide?: (name: string, value: unknown) => unknown;
  effect?: (execute: () => () => void) => unknown;
}

/** 挂载：服务面 + 注入通道 + 工具 + 命令；返回幂等卸载函数。 */
export function apply(ctx: unknown, config?: CMemoryConfig): () => void {
  const warn: WarnOnce = createWarnOnce();
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-memory] warn: ctx 无 provide，服务面 cMemory 未注册\n",
    );
    return () => {};
  }
  const core = ctx as PluginContextLike;
  const record = ctx as Record<string, unknown>;
  const service = new CMemoryService(ctx, config);

  // 1) 服务面挂载：cordis `provide` 优先，极简 ctx 退回直接属性挂载。
  if (typeof core.provide === "function") {
    try {
      core.provide.call(ctx, "cMemory", service);
    } catch (error) {
      warn("provide", `服务面注册失败：${describeError(error)}`);
    }
  } else {
    try {
      record["cMemory"] = service;
    } catch (error) {
      warn("provide", `服务面注册失败：${describeError(error)}`);
    }
  }

  // 2) C 级注入通道：快照优先，缺面降级为 cCascade 订阅（告警在通道内部按原因只报一次）。
  const attachment = attachRetainContext({
    ctx,
    render: () => service.renderRetain(),
    enabled: service.config.enabled,
    warn,
  });

  // 3) 两个模型工具与 `memory` 命令（缺面只告警一次）。
  const disposers: Array<() => void> = [
    () => attachment.dispose(),
    registerMemoryTools({ ctx, memory: service, warn }),
    registerMemoryCommand({ ctx, memory: service, warn }),
  ];

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const stop of disposers) {
      try {
        stop();
      } catch {
        /* 单项摘除失败不影响其它清理 */
      }
    }
    service.close();
  };

  // 4) 卸载钩子：随插件卸载摘订阅、清保持位并关闭库句柄。
  if (typeof core.effect === "function") {
    try {
      core.effect.call(ctx, () => () => dispose());
    } catch (error) {
      warn(
        "effect",
        `卸载钩子登记失败，库句柄不会随插件卸载关闭：${describeError(error)}`,
      );
    }
  } else {
    warn("effect", "ctx.effect 不可用，库句柄不会随插件卸载关闭");
  }
  return dispose;
}
