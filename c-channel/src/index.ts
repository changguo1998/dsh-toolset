/**
 * c-channel 插件入口（DSH bundle 接入面）。
 *
 * 职责: 接线 `name` / `provide` / `inject` / `apply` 与公共类型 —— 归配置、装服务面
 *   （`send` / `receive` / `lookup`）、起后台拉取（5 秒一轮）、登记模型面 `c_channel`,
 *   并把撤销动作挂到 `ctx.effect`; 装配期缺面只告警一次, 异常不掀翻宿主启动。
 * 实现分文件: 类型 `types.ts`、配置 `config.ts`、面读取 `faces.ts`、记录 `message.ts`、
 *   存取 `store.ts`、根会话 `session.ts`、寻址 `lookup.ts`、装配 `service.ts`、
 *   拉取 `poller.ts`、工具 `tool.ts`。
 * 边界: 依赖包一律 `import type` 加 `ctx.get` 读取（不 import 其实现）; 消息存 cSync 的
 *   Redis（按会话与序号拼键, 复用队列资源）, 不写 cMemory、不设保留期限。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-channel 段、5.0.2 第 5 条、
 *   5.10 与「批次 3 参数增补与口径收窄」第 1 条; 功能边界见 `PACKAGES.md` 第 10 节。
 */

import type { CSync } from "@dsh-toolset/c-sync";

import { resolveConfig, type CChannelConfig } from "./config.ts";
import {
  attachEffect,
  createWarnOnce,
  pickWarn,
  readService,
  readSessions,
  type HostSessionsLike,
} from "./faces.ts";
import { CChannelService } from "./service.ts";
import { registerChannelTool, toolDepsOf } from "./tool.ts";

export type {
  CChannel,
  CChannelMessage,
  CChannelSendInput,
  CChannelTarget,
  ChannelErrorCode,
  WarnSink,
} from "./types.ts";
export { ChannelError } from "./types.ts";

export type { CChannelConfig, ResolvedCChannelConfig } from "./config.ts";
export { DEFAULT_KEY_PREFIX, resolveConfig } from "./config.ts";
export type { ChannelMessageRecord } from "./message.ts";
export {
  SEQ_WIDTH,
  buildMessageId,
  checkText,
  decodeRecord,
  formatSeq,
  toView,
} from "./message.ts";
export type { InboxPull } from "./store.ts";
export { ChannelStore } from "./store.ts";
export type { CChannelServiceDeps } from "./service.ts";
export { CACHE_LIMIT, CChannelService, SEQ_LOCK } from "./service.ts";
export { ChannelPoller } from "./poller.ts";
export { lookupTarget } from "./lookup.ts";
export { isTopLevel, pickRootSession, sessionIdOf } from "./session.ts";
export {
  CHANNEL_ACTIONS,
  CHANNEL_DESCRIPTION,
  CHANNEL_PARAMETERS,
  CHANNEL_SHORT_DESCRIPTION,
  CHANNEL_TOOL,
  buildChannelTool,
  registerChannelTool,
  renderInbox,
} from "./tool.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-channel";

/** 服务面挂载声明：其他包经 `ctx.get("cChannel")` 取用。 */
export const provide = ["cChannel"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: `cSync` 必需（消息存它的 Redis）,
 * `cTool` 必需（`c_channel` 模型面登记）。
 */
export const inject = ["cSync", "cTool"];

/**
 * 挂载: 归配置、装服务面、起后台拉取、登记 `c_channel`, 撤销动作挂 `ctx.effect`。
 *
 * 极简 ctx 无 `provide` 时退回直接属性挂载; 无 `effect` 时暴露 `ctx.cChannelDispose`,
 * 供宿主手工撤销。宿主面晚于本包就绪不报错: 根会话与工具面都按需再解析。
 */
export function apply(ctx: unknown, config?: CChannelConfig): void {
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write(
      "[c-channel] warn: ctx 不可用, 服务面 cChannel 未注册\n",
    );
    return;
  }
  const record = ctx as Record<string, unknown>;
  const warn = pickWarn(ctx);
  const warnOnce = createWarnOnce(warn);

  let resolved;
  try {
    resolved = resolveConfig(config, warn);
  } catch (error) {
    warn(`[c-channel] warn: 配置归一失败, 插件未挂载: ${String(error)}`);
    return;
  }

  const service = new CChannelService({
    config: resolved,
    warn,
    warnOnce,
    getSync: () => readService<CSync>(ctx, "cSync"),
    getSessions: () => readSessions(ctx),
  });

  const disposable: Array<() => void> = [];
  const track = (dispose: () => void): void => {
    if (attachEffect(ctx, dispose)) disposable.push(dispose);
  };

  const provideFn = record["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cChannel",
        service,
      );
    } catch (error) {
      warn(`[c-channel] warn: 服务面注册失败: ${String(error)}`);
    }
  } else {
    try {
      record["cChannel"] = service;
    } catch (error) {
      warn(`[c-channel] warn: 服务面注册失败: ${String(error)}`);
    }
  }

  const deps = toolDepsOf(service);
  // 工具面告警按同一键去重: 缺面 + 就绪后重试仍缺, 全程只告警一次。
  const toolWarn = (message: string): void => warnOnce("cTool", message);
  const outcome = registerChannelTool(
    readService(ctx, "cTool"),
    deps,
    toolWarn,
  );
  if (outcome.registered) track(outcome.dispose);
  else if (outcome.reason === "missing") {
    // 工具面可能晚于本包就位: 宿主就绪信号来了再试一次。
    const on = record["on"];
    if (typeof on === "function") {
      try {
        (on as (event: string, handler: () => void) => void).call(
          ctx,
          "ready",
          () => {
            const retry = registerChannelTool(
              readService(ctx, "cTool"),
              deps,
              toolWarn,
            );
            if (retry.registered) track(retry.dispose);
          },
        );
      } catch {
        // 无就绪钩子: 上面的告警就是全部降级路径。
      }
    }
  }

  try {
    service.start();
  } catch (error) {
    warn(
      `[c-channel] warn: 启动失败（服务面仍可按下需调用工作）: ${String(error)}`,
    );
  }

  track(() => {
    void service.dispose();
  });
  if (disposable.length === 0) {
    try {
      record["cChannelDispose"] = () => {
        void service.dispose();
      };
    } catch {
      // 只读 ctx: 忽略。
    }
  }
}

/** 宿主会话登记表的结构面（消费方与用例可直接引用）。 */
export type { HostSessionLike, HostSessionsLike } from "./faces.ts";

/** 显式引用一次, 保证可注入的宿主面类型不被 `noUnusedLocals` 误删。 */
export type CChannelHostSessions = HostSessionsLike;
