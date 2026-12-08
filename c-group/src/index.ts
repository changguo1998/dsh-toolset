/**
 * c-group 插件入口（DSH bundle 接入面）。
 *
 * 职责: 接线 `name` / `inject` / `apply` 与公共类型 —— 归配置、装组服务面（八个动作）、取
 *   三个依赖面（cSync / cChannel / cSpawn, 全部可选）、登记模型面 `c_group`、把撤销动作
 *   挂到 `ctx.effect`, 返回幂等卸载函数; 装配期缺面只告警一次, 异常不掀翻宿主启动。
 * 边界: 不 import 其它包的源码, 一律 `ctx.get("<服务名>")` 加结构类型; 无服务面可提供
 *   （`provide` 缺省）, 组与连接状态只存进程内内存。
 * 口径: 缺面不阻断装配（缺 cTool 只告警一次）, 执行期缺面回明示例外; 卸载幂等且清空组状态。
 *   契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.2 第 12 条与 5.18（c-group）。
 */

import { resolveConfig } from "./config.ts";
import {
  attachEffect,
  CGroupService,
  createWarnOnce,
  pickWarn,
  readService,
} from "./service.ts";
import { readToolRegistrar, registerGroupTool } from "./tool.ts";
import type {
  CGroupConfig,
  ChannelLike,
  ResolvedCGroupConfig,
  SpawnLike,
  SyncLike,
  WarnSink,
} from "./types.ts";

export type {
  BroadcastInput,
  BroadcastResult,
  CGroupConfig,
  ChannelLike,
  ChannelMessageLike,
  ChannelSendInput,
  ChannelTargetLike,
  CloseInput,
  ConnectInput,
  ConnectionKind,
  ConnectionView,
  CreateInput,
  Group,
  GroupConnection,
  GroupErrorCode,
  GroupMember,
  GroupReply,
  GroupView,
  InstructInput,
  InstructResult,
  InstructionKind,
  InstructionRecord,
  MemberInput,
  MemberSettleView,
  MemberView,
  ResolvedCGroupConfig,
  ResolvedMember,
  SettleInput,
  SettleView,
  SpawnLike,
  SyncAliasLike,
  SyncLike,
  WarnSink,
} from "./types.ts";
export { GroupError } from "./types.ts";
export { DEFAULT_INSTRUCT_TIMEOUT_MS, resolveConfig } from "./config.ts";
export type { ConnectSpec, MemberRef } from "./group.ts";
export { GroupStore, viewOf } from "./group.ts";
export type { CGroupServiceDeps, WarnOnce } from "./service.ts";
export {
  attachEffect,
  CGroupService,
  createWarnOnce,
  errorText,
  pickWarn,
  POLL_INTERVAL_MS,
  readService,
} from "./service.ts";
export type {
  CloseReceipt,
  ConnectReceipt,
  GroupAction,
  GroupTool,
  GroupToolDeps,
  MemberReceipt,
  RegisterOutcome,
  ToolExecutionContextLike,
  ToolRegistrar,
} from "./tool.ts";
export {
  buildGroupTool,
  GROUP_ACTIONS,
  GROUP_DESCRIPTION,
  GROUP_PARAMETERS,
  GROUP_SHORT_DESCRIPTION,
  GROUP_TOOL,
  readToolRegistrar,
  registerGroupTool,
  renderBroadcast,
  renderGroup,
  renderInstruct,
  renderSettle,
  toDisposer,
} from "./tool.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-group";

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 广播与收件取 `cSync` /
 * `cChannel`、拉起成员取 `cSpawn`、`c_group` 工具登记进 `cTool`（无服务面提供）。
 */
export const inject = ["cSync", "cChannel", "cSpawn", "cTool"];

/**
 * 挂载: 归配置、装组服务面、登记 `c_group`, 撤销动作挂 `ctx.effect`, 返回幂等卸载函数。
 *
 * 缺 `cTool` 时只告警一次、不登记工具, 卸载函数照常可用; 缺 `cSync` / `cChannel` 时工具
 * 照常登记, 执行期回明示例外回执。极简 ctx 无 `effect` 时把卸载函数挂到 `ctx.cGroupDispose`。
 */
export function apply(ctx: unknown, config?: CGroupConfig): () => void {
  const noop = (): void => {};
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[c-group] warn: ctx 不可用, c_group 未挂载\n");
    return noop;
  }
  const record = ctx as Record<string, unknown>;
  const warn: WarnSink = pickWarn(ctx);
  const warnOnce = createWarnOnce(warn);

  let resolved: ResolvedCGroupConfig;
  try {
    resolved = resolveConfig(config, warn);
  } catch (error) {
    warn(`[c-group] warn: 配置归一失败, 插件未挂载: ${String(error)}`);
    return noop;
  }

  const service = new CGroupService({
    config: resolved,
    warn,
    warnOnce,
    getSync: () => readService<SyncLike>(ctx, "cSync"),
    getChannel: () => readService<ChannelLike>(ctx, "cChannel"),
    getSpawn: () => readService<SpawnLike>(ctx, "cSpawn"),
  });

  const disposers: Array<() => void> = [];
  const outcome = registerGroupTool(
    readToolRegistrar(ctx),
    service,
    (message: string) => warnOnce("cTool", message),
  );
  if (outcome.registered) disposers.push(outcome.dispose);
  disposers.push(() => service.dispose());

  let disposed = false;
  const disposeAll = (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers.splice(0)) {
      try {
        dispose();
      } catch (error) {
        warn(`[c-group] warn: 卸载异常: ${String(error)}`);
      }
    }
  };

  if (!attachEffect(ctx, disposeAll)) {
    try {
      record["cGroupDispose"] = disposeAll;
    } catch {
      // 只读 ctx: 忽略。
    }
  }
  return disposeAll;
}
