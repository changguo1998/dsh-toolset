// TUI/src/app/runtime/startup-model.ts — 启动模型参数（--provider / --model / --effort）的
// 路由规划与句柄预置
//
// 旧代 `TUI/src/main.ts` 的 `planStartupRoute` / `planStartupSelection` /
// `setAgentModelSelection` 同口径迁回（提交 8efc96b0、df6b33a6）：
//   1. 解析在 `runtime/lifecycle.ts` 的 `parseStartupArgs`（含三种 flag 的两种写法）；
//   2. 本模块把显式参数并进初始路由（命令行 > 基线路由），并在会话句柄就绪后算出预置选择；
//   3. 启动后的目录校验、effort 回退与状态回显在 `controller/command-actions.ts` 的
//      `applyStartupModel`。

import { parseModelSpecArg } from "../commands.ts";
import { selectAgentModel } from "../adapter/host-model.ts";
import type { ModelSelection } from "../adapter/types/model.ts";

/** 启动参数里的模型覆盖字段（`--provider` / `--model` / `--effort`；均可缺）。 */
export interface StartupModelFlags {
  /** `--provider <name>`：只改 provider（保留基线 model / effort） */
  provider?: string | undefined;
  /** `--model <provider>/<model>[:<effort>]` 或 `<model>[:<effort>]` */
  model?: string | undefined;
  /** `--effort <level>`：设置思考等级（未命中回退最低等级） */
  effort?: string | undefined;
}

/** 初始模型路由：provider / model / effort 都可缺（缺字段由宿主回落）。 */
export type StartupModelRoute = {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
};

/** 启动参数显式给出的字段（未给的字段不覆盖）。 */
export interface StartupModelOverride {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
}

/** `App.applyStartupModel` 入参：启动参数原文 + 句柄就绪时已预置的最终选择。 */
export interface StartupModelApplyArgs extends StartupModelFlags {
  /** 已由 `main.ts` 预置到宿主的最终选择（缺字段已按宿主当前选择补齐） */
  pinned?: ModelSelection | undefined;
}

/**
 * 把启动参数并进初始路由（纯函数）：命令行 > 基线路由（宿主默认）。
 * - `--model` 带 provider 段时同时改 provider；裸 model 用基线的 provider；
 * - `--provider` 单给保留基线 model / effort；
 * - `--model` 拆分失败（如 `p:`）→ 不覆盖，交给启动后的目录校验告警；
 * - provider / model 未同时具备时路由保持基线，但显式字段仍作为 override 返回
 *   （恢复会话可拿记录选择补齐）。
 */
export function planStartupRoute(
  base: StartupModelRoute,
  startup: StartupModelFlags,
): { route: StartupModelRoute; override?: StartupModelOverride } {
  const parsed =
    startup.model === undefined ? undefined : parseModelSpecArg(startup.model);
  if (startup.model !== undefined && parsed === undefined) {
    return { route: { ...base } };
  }
  const provider = parsed?.provider ?? startup.provider;
  const model = parsed?.model;
  const effort = parsed?.effort ?? startup.effort;
  if (provider === undefined && model === undefined && effort === undefined) {
    return { route: { ...base } };
  }
  const override: StartupModelOverride = {
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
  };
  const mergedProvider = provider ?? base.provider;
  const mergedModel = model ?? base.model;
  const mergedEffort = effort ?? base.reasoningEffort;
  const route: StartupModelRoute =
    mergedProvider !== undefined && mergedModel !== undefined
      ? {
          provider: mergedProvider,
          model: mergedModel,
          ...(mergedEffort === undefined
            ? {}
            : { reasoningEffort: mergedEffort }),
        }
      : { ...base };
  return { route, override };
}

/**
 * 句柄就绪后的最终选择（纯函数）：显式字段优先，缺的按宿主当前选择补齐。
 * provider / model 补不齐（如基线路由为空且只给了 `--effort`）→ undefined（不猜）。
 */
export function planStartupSelection(
  current: ModelSelection | undefined,
  override: StartupModelOverride | undefined,
): ModelSelection | undefined {
  if (override === undefined) return undefined;
  const provider = override.provider ?? current?.provider;
  const model = override.model ?? current?.model;
  if (provider === undefined || model === undefined) return undefined;
  const effort = override.reasoningEffort ?? current?.reasoningEffort;
  return {
    provider,
    model,
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
  };
}

/**
 * 同步把选择写进宿主（`Agent.model.select()` 对下一步生效）：失败只告警不阻断。
 * 新建会话还有 `agentOptions` 兜底；恢复会话由启动后的 `applyStartupModel` 再试一次。
 */
export function presetAgentModel(
  agent: unknown,
  selection: ModelSelection | undefined,
  warnOnce: (key: string, message: string) => void,
): boolean {
  if (selection === undefined) return false;
  try {
    selectAgentModel(agent, selection);
    return true;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warnOnce("startup-model-preset", `启动模型预置跳过：${reason}`);
    return false;
  }
}
