// TUI/src/app/controller/command-actions.ts — 命令动作组（自 App 控制器搬出, 行为不变）
//
// 职责: 本地命令背后的动作——复制最后一条回复、发送 `/init`、宽度重测、带参直切模型、
//   重命名会话、权限预设面板、审批策略直写、宿主命令转发与派发、切主题、清屏、
//   补全接受与候选移动; 另持有列表面板保鲜定时句柄。
// 边界: 只经 `CommandDeps` 结构面工作, 不 import App; 不碰键位表与渲染规格;
//   状态一律现读 (`getState`) 或经 `dispatch` 变更, 不缓存状态。

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Size } from "../../renderer/index.ts";
import type { ThemeId } from "../../renderer/theme.ts";
import {
  buildOsc52,
  INIT_PROMPT,
  matchEffort,
  modelRouteError,
  parseModelSpecArg,
  resolveModelSpec,
} from "../commands.ts";
import {
  asHostCommands,
  executeHostCommand,
  type HostCommandResult,
} from "../adapter/host-command.ts";
import {
  readModelCatalog,
  readModelReasoning,
  selectAgentModel,
  thinkingSuffix,
} from "../adapter/host-model.ts";
import type { ModelSelection } from "../adapter/types/model.ts";
import type { StartupModelApplyArgs } from "../runtime/startup-model.ts";
import {
  readPermissionCatalog,
  setApprovalPolicy as writeApprovalPolicy,
} from "../adapter/host-policy.ts";
import { renameSessionTitle } from "../adapter/host-title.ts";
import { modelLabel } from "../layout/status-line.ts";
import { joinedLastTextBySource } from "../layout/pipeline/sections.ts";
import type { SectionsState } from "../layout/pipeline/sections.ts";
import { createSections } from "../layout/pipeline/sections.ts";
import {
  resetWidthProbeTries,
  setWidthOverrides,
  widthOverrideCodePoints,
} from "../layout/markdown.ts";
import {
  acceptCompletion,
  moveCompletionFocus,
} from "../runtime/completion.ts";
import {
  CONFIG_USAGE,
  ConfigValueError,
  configsEqual,
  deleteConfigPath,
  formatConfigDetail,
  formatConfigEntries,
  formatConfigValue,
  parseConfigCommand,
  setConfigPath,
  validateConfigSetValue,
} from "../config-edit.ts";
import {
  configEntries,
  editConfigEntry,
  readSettings,
} from "../adapter/host-config.ts";
import { permissionStatusPanel } from "../runtime/status-panel.ts";
import { resolveShellCwd } from "../runtime/local-shell.ts";
import type { SubmitChannel } from "../adapter/host-session.ts";
import type { NoticeTone } from "../adapter/types.ts";
import type { AppState, StateAction } from "../state.ts";

/** 命令动作用到的宿主服务面（一律惰读；`undefined` = 服务未挂载）。 */
export interface CommandServices {
  /** 当前 agent（值不是惰读；切换会话后由控制器换新）。 */
  readonly agent: () => unknown;
  /** `llm` 服务惰读（模型目录与推理元数据）。 */
  readonly llm?: (() => unknown) | undefined;
  /** `agentDefaultModel` 服务惰读（会话无模型记录时的回落选择）。 */
  readonly agentDefaultModel?: (() => unknown) | undefined;
  /** `approval` 服务惰读（`/policy` 两态写路径）。 */
  readonly approval?: (() => unknown) | undefined;
  /** `permissionPresets` 服务惰读（`/permission` 预设目录）。 */
  readonly permissionPresets?: (() => unknown) | undefined;
  /** `sessionTitle` 服务惰读（`/rename` 写宿主会话标题）。 */
  readonly sessionTitle?: (() => unknown) | undefined;
  /** 宿主命令表 `commands` 惰读（slash 行派发出口）。 */
  readonly commands?: (() => unknown) | undefined;
  /** 宿主 settings 服务惰读（/settings 只读展示）。 */
  readonly settings?: (() => unknown) | undefined;
  /** 宿主 config-editor 服务惰读（/config 条目配置编辑）。 */
  readonly configEditor?: (() => unknown) | undefined;
}

/** 控制器交给命令动作层的结构面（只暴露动作实际用到的成员）。 */
export interface CommandDeps {
  readonly services: CommandServices;
  getState(): AppState;
  /** 会话区节缓存（`/copy` 取最后一条模型回复的来源）。 */
  getSections(): SectionsState;
  /** 换一份节缓存（`/clear` 与状态里的 `pipeline` 同源清空）。 */
  setSections(next: SectionsState): void;
  dispatch(action: StateAction): void;
  notice(text: string, tone?: NoticeTone): void;
  warnOnce(key: string, message: string): void;
  /** 立即重出一帧（主题与宽度覆盖变化后）。 */
  refresh(): void;
  /** 提交当前输入（`/init` 把初始化指令当一轮消息发出）。 */
  submit(): SubmitChannel;
  /** 直接发送用户文本（不污染输入历史；`echoText` 用于 `/init` 回显命令名）。 */
  sendUserText?(text: string, echoText?: string): void;
  /** 会话/命令工作目录（缺省 `process.cwd()`；`/init` 判 AGENTS.md 用）。 */
  cwd?(): string | undefined;
  /** 渲染器当前尺寸（补全可视范围按它算）。 */
  size(): Size;
  /** 渲染器换调色板（其内部使 delta 帧缓存失效）。 */
  setTheme(id: ThemeId): void;
  /** 渲染器宽度实测探针（缺失 = 终端不支持 CPR）。 */
  probeSymbolWidths?:
    ((chars: readonly string[]) => Promise<Map<string, number>>) | undefined;
  /** 在途的 slash 行派发（宿主命令收尾时取消）。 */
  readonly inflight: Set<AbortController>;
}

/** 命令动作面（控制器只做装配与派发）。 */
export interface CommandActions {
  copyLastReply(): void;
  sendInitPrompt(): void;
  reprobeCharWidth(): void;
  selectModelSpec(spec: string): void;
  /** `/provider <name>`：只改 provider，保留当前 model / effort；组合或等级不存在 → 告警不操作 */
  selectProvider(provider: string): void;
  /** `/effort <level>`（含 `/thinking`）：只改思考等级；未命中 → 告警不操作 */
  selectEffort(level: string): void;
  /** 启动参数模型落地（`--provider` / `--model` / `--effort` 的目录校验与归一）。 */
  applyStartupModel(args: StartupModelApplyArgs): Promise<void>;
  renameSession(title: string): Promise<void>;
  openPermissionPanel(): void;
  applyPolicy(policy: "ask" | "never"): Promise<void>;
  forwardHostCommand(line: string): void;
  /** 宿主命令表派发：服务缺失 / 形状不符同步回 `undefined`（调用方 fail-close）。 */
  runHostCommand(
    line: string,
  ): Promise<HostCommandResult | undefined> | undefined;
  /** `/settings`：只读展示全部设置（secret 脱敏）；服务缺失/读取失败只告警。 */
  runSettings(): void;
  /** `/config`：条目配置 list/show/set/unset（写经 configEditor.edit）。 */
  runConfig(line: string): void;
  applyTheme(id: ThemeId): void;
  clearTranscript(): void;
  acceptCompletion(): void;
  moveCompletion(delta: number): void;
  /** 停面板保鲜定时（开新面板 / 收尾时；幂等）。 */
  stopPanelKeepalive(): void;
  /** 记下面板保鲜定时句柄（开面板时；返回同一句柄，便于面板层留用）。 */
  trackPanelKeepalive(dispose: () => void): () => void;
}

/** 造出命令动作面；`deps` 里的状态与服务一律惰读。 */
export function createCommandActions(deps: CommandDeps): CommandActions {
  // 列表面板保鲜的停止函数（开新面板时覆盖, 收尾时清空）
  let keepalive: (() => void) | undefined;

  /** `/copy`：最后一条模型回复 → OSC 52；没有内容只提示不写剪贴板 */
  function copyLastReply(): void {
    const text = (
      joinedLastTextBySource(deps.getSections(), "assistant") ?? ""
    ).trim();
    if (text === "") {
      deps.notice("没有可复制的模型回复", "warn");
      return;
    }
    process.stdout.write(buildOsc52(text));
    deps.notice("已复制最后一条回复到剪贴板", "success");
  }

  /** `/init`：当前目录已有 AGENTS.md → 提示跳过；否则把初始化指令作为一轮消息直接发出，
   *  本地回显 `/init`（不写输入区、不污染输入历史；目录按状态行 cwd（`~` 展开）回落配置 cwd）。 */
  function sendInitPrompt(): void {
    const dir =
      resolveShellCwd(deps.getState().systemStatus.cwd) ??
      deps.cwd?.() ??
      process.cwd();
    if (existsSync(join(dir, "AGENTS.md"))) {
      deps.notice("AGENTS.md 已存在，跳过初始化", "info");
      return;
    }
    if (deps.sendUserText !== undefined) {
      deps.sendUserText(INIT_PROMPT, "/init");
      return;
    }
    // 兜底（测试替身未注入 sendUserText 时）：仍走提交路径，但直接提交发送文本
    deps.dispatch({ type: "input-mode", mode: "steer" });
    deps.dispatch({
      type: "input",
      text: INIT_PROMPT,
      cursor: INIT_PROMPT.length,
    });
    void deps.submit();
  }

  /** `/detect-char-width`：清尝试次数后重测已知覆盖码点的宽度，命中即整帧重绘 */
  function reprobeCharWidth(): void {
    resetWidthProbeTries();
    const chars = widthOverrideCodePoints().map((cp) =>
      String.fromCodePoint(cp),
    );
    if (chars.length === 0) {
      deps.notice("暂无可重测的符号（排版尚未遇到宽度不确定字符）", "info");
      return;
    }
    const probe = deps.probeSymbolWidths;
    if (probe === undefined) {
      deps.notice("当前渲染器不支持宽度实测（无 CPR 探针）", "warn");
      return;
    }
    void probe(chars).then(
      (widths) => {
        const changed = setWidthOverrides(widths);
        deps.notice(
          `已重测 ${widths.size} 个符号宽度${changed ? "（已生效）" : "（无变化）"}`,
          widths.size === 0 ? "warn" : "success",
        );
        if (changed) deps.refresh();
      },
      () => deps.notice("宽度重测失败：终端未回 CPR 应答", "warn"),
    );
  }

  /** 带参直切模型（`/model`、`/provider`、`/effort`）：目录 → 解析 → `Agent.model.select` */
  function selectModelSpec(spec: string): void {
    const agent = deps.services.agent();
    void readModelCatalog({
      llm: deps.services.llm?.(),
      defaultModel: deps.services.agentDefaultModel?.(),
      agent,
    }).then(
      (catalog) => {
        const result = resolveModelSpec(catalog, spec);
        if ("error" in result) {
          deps.notice(result.error, "warn");
          return;
        }
        if (result.same) {
          deps.notice("已在目标模型上", "info");
          return;
        }
        try {
          selectAgentModel(deps.services.agent(), result.selection);
          deps.notice(`已切换模型：${modelLabel(result.selection)}`, "success");
        } catch (error) {
          deps.notice(
            error instanceof Error ? error.message : String(error),
            "warn",
          );
        }
      },
      () => deps.notice("模型目录不可用，无法直切", "warn"),
    );
  }

  /** `/provider <name>`：只改 provider，保留当前 model 与 effort（旧代 handleProviderSwitch 同口径）；
   *  目标组合不存在 / 当前思考等级在目标 provider 不可用 → 告警并保持原选择。 */
  function selectProvider(provider: string): void {
    void readModelCatalog({
      llm: deps.services.llm?.(),
      defaultModel: deps.services.agentDefaultModel?.(),
      agent: deps.services.agent(),
    }).then(
      async (catalog) => {
        const cur = catalog.current;
        if (cur?.provider === undefined || cur.model === undefined) {
          deps.notice("no current model; use /model first", "warn");
          return;
        }
        const apply = (selection: {
          provider: string;
          model: string;
          reasoningEffort?: string;
        }): void => {
          try {
            selectAgentModel(deps.services.agent(), selection);
            deps.notice(`已切换模型：${modelLabel(selection)}`, "success");
          } catch (error) {
            deps.notice(
              error instanceof Error ? error.message : String(error),
              "warn",
            );
          }
        };
        if (provider === cur.provider) {
          apply({
            provider: cur.provider,
            model: cur.model,
            ...(cur.reasoningEffort === undefined
              ? {}
              : { reasoningEffort: cur.reasoningEffort }),
          });
          return;
        }
        const error = modelRouteError(catalog, provider, cur.model);
        if (error !== undefined) {
          deps.notice(error, "warn");
          return;
        }
        if (cur.reasoningEffort !== undefined) {
          const reasoning = await readModelReasoning(
            deps.services.llm?.(),
            provider,
            cur.model,
          );
          const hit = matchEffort(reasoning?.efforts, cur.reasoningEffort);
          if (hit === undefined) {
            deps.notice(
              `effort "${cur.reasoningEffort}" not available for ${provider}/${cur.model}`,
              "warn",
            );
            return;
          }
          apply({ provider, model: cur.model, reasoningEffort: hit });
          return;
        }
        apply({ provider, model: cur.model });
      },
      () => deps.notice("模型目录不可用，无法切换 provider", "warn"),
    );
  }

  /** `/effort <level>`（含 `/thinking`）：只改思考等级（旧代 handleEffortSwitch 同口径）；
   *  未命中当前模型可选等级（含当前等级）→ 告警并保持原选择。 */
  function selectEffort(level: string): void {
    void readModelCatalog({
      llm: deps.services.llm?.(),
      defaultModel: deps.services.agentDefaultModel?.(),
      agent: deps.services.agent(),
    }).then(
      async (catalog) => {
        const cur = catalog.current;
        if (cur?.provider === undefined || cur.model === undefined) {
          deps.notice("no current model; use /model first", "warn");
          return;
        }
        const reasoning = await readModelReasoning(
          deps.services.llm?.(),
          cur.provider,
          cur.model,
        );
        let hit = matchEffort(reasoning?.efforts, level);
        if (
          hit === undefined &&
          cur.reasoningEffort !== undefined &&
          cur.reasoningEffort.toLowerCase() === level.toLowerCase()
        ) {
          hit = cur.reasoningEffort;
        }
        if (hit === undefined) {
          deps.notice(
            `effort "${level}" not available for ${cur.provider}/${cur.model}`,
            "warn",
          );
          return;
        }
        const selection = {
          provider: cur.provider,
          model: cur.model,
          reasoningEffort: hit,
        };
        try {
          selectAgentModel(deps.services.agent(), selection);
          deps.notice(`已切换思考等级：${modelLabel(selection)}`, "success");
        } catch (error) {
          deps.notice(
            error instanceof Error ? error.message : String(error),
            "warn",
          );
        }
      },
      () => deps.notice("模型目录不可用，无法切换思考等级", "warn"),
    );
  }

  /**
   * 启动参数模型落地（`--provider` / `--model` / `--effort`）：按宿主模型目录校验并归一
   * （旧代 `applyStartupModel` 同口径）。首个请求已由 `main.ts` 的同步预置赶在 steer 注入
   * 触发的回合之前落地，这里是校验与回显：
   *  - 组合不存在 → 告警并保留命令行路由（不回退默认路由）；
   *  - `--model` 拆分失败 → 告警 `invalid --model`；
   *  - effort 未命中 → 回退该模型最低等级（用户 2026-10-27 裁定）；
   *  - 成功 → 写宿主 `Agent.model.select`，回显状态行与 `model-selection`。
   * 只改指定字段：`--provider` 保留 model / effort；`--model` 带 provider 段同时改 provider；
   * 裸 model 用当前 route 的 provider。`pinned` 是预置时的最终选择，优先作为缺字段来源——
   * 不能用会随会话恢复回填的 `catalog.current`，否则恢复会话的记录选择会被默认值盖掉。
   */
  async function applyStartupModel(args: StartupModelApplyArgs): Promise<void> {
    try {
      const catalog = await readModelCatalog({
        llm: deps.services.llm?.(),
        defaultModel: deps.services.agentDefaultModel?.(),
        agent: deps.services.agent(),
      });
      const current = args.pinned ?? catalog.current;
      if (!current?.provider || !current?.model) {
        deps.notice("startup model: no current model route", "warn");
        return;
      }
      const parsed =
        args.model === undefined ? undefined : parseModelSpecArg(args.model);
      if (args.model !== undefined && parsed === undefined) {
        deps.notice(`startup model: invalid --model "${args.model}"`, "warn");
        return;
      }
      const provider = parsed?.provider ?? args.provider ?? current.provider;
      const model = parsed?.model ?? current.model;
      const error = modelRouteError(catalog, provider, model);
      if (error !== undefined) {
        deps.notice(
          `startup model: ${error}; keeping ${provider}/${model} from the command line`,
          "warn",
        );
        return;
      }
      const reasoning = await readModelReasoning(
        deps.services.llm?.(),
        provider,
        model,
      );
      const efforts = reasoning?.efforts;
      const requested =
        parsed?.effort ?? args.effort ?? current.reasoningEffort;
      let effort: string | undefined;
      if (requested !== undefined) {
        const hit = matchEffort(efforts, requested);
        if (hit !== undefined) {
          effort = hit;
        } else {
          effort = efforts?.[0]?.id;
          deps.notice(
            `startup effort "${requested}" not available for ${provider}/${model}; using ${effort ?? "default"}`,
            "warn",
          );
        }
      }
      const selection: ModelSelection = {
        provider,
        model,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      };
      selectAgentModel(deps.services.agent(), selection);
      deps.dispatch({
        type: "status",
        status: {
          model: modelLabel(selection),
          modelThinking: thinkingSuffix(reasoning, effort),
        },
      });
      deps.dispatch({
        type: "model-selection",
        sessionId: deps.getState().activeSessionId ?? "",
        provider,
        model,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      });
      deps.notice(`current model -> ${modelLabel(selection)}`, "success");
    } catch (error) {
      deps.notice(`startup model failed: ${String(error)}`, "error");
    }
  }

  /**
   * `/rename <标题>`：写宿主 `sessionTitle.rename(live Session, title)`。
   * 成功后续由宿主 `session/title` 事件刷新标题栏与面板标题，**不手工改 state**；
   * 服务缺失 / 标题非法 / 会话非 live 都落一条 warn 提示（不静默）。
   */
  async function renameSession(title: string): Promise<void> {
    try {
      renameSessionTitle({
        sessionTitle: deps.services.sessionTitle?.(),
        agent: deps.services.agent(),
        title,
      });
      deps.notice(`已重命名为「${title}」`, "success");
    } catch (error) {
      deps.notice(
        `重命名失败：${error instanceof Error ? error.message : String(error)}`,
        "warn",
      );
    }
  }

  /** `/permission` 无参：读宿主预设目录后开面板；目录不可用只告警不开空面板。 */
  function openPermissionPanel(): void {
    const agent = deps.services.agent() as { session?: unknown } | undefined;
    const catalog = readPermissionCatalog(
      deps.services.permissionPresets?.(),
      agent?.session,
    );
    if (catalog === undefined) {
      deps.warnOnce(
        "permission-presets-unavailable",
        "/permission：宿主 permissionPresets 不可用（预设目录读不到）",
      );
      deps.notice("权限预设服务不可用", "warn");
      return;
    }
    deps.dispatch({
      type: "status-panel-open",
      panel: permissionStatusPanel(catalog),
    });
  }

  /** `/policy <ask|never>` 直写：成功/失败都落一条提示（状态行取值由事件回读）。 */
  async function applyPolicy(policy: "ask" | "never"): Promise<void> {
    try {
      await writeApprovalPolicy(
        deps.services.approval?.(),
        deps.services.agent(),
        policy,
      );
      deps.notice(
        policy === "ask"
          ? "审批策略：ask（每次工具调用询问）"
          : "审批策略：never（工具调用自动放行）",
        "success",
      );
    } catch (error) {
      deps.notice(
        `审批策略服务不可用：${String(error instanceof Error ? error.message : error)}`,
        "warn",
      );
    }
  }

  /**
   * 宿主命令表派发（slash 未命中本地目录时）。
   *
   * 服务未挂载 / 形状不符 → 同步回 `undefined`（调用方 fail-close）；每次派发一个 AbortController，
   * 收尾时统一 abort（在途命令不再落界面）。
   */
  function runHostCommand(
    line: string,
  ): Promise<HostCommandResult | undefined> | undefined {
    const read = deps.services.commands;
    if (read === undefined) return undefined;
    const service = read();
    if (asHostCommands(service) === undefined) {
      deps.warnOnce(
        "commands-unavailable",
        "宿主命令表 commands 不可用：slash 行只走本地目录，其余按未知命令提示",
      );
      return undefined;
    }
    const controller = new AbortController();
    deps.inflight.add(controller);
    return executeHostCommand({
      service,
      agent: deps.services.agent(),
      line,
      signal: controller.signal,
    }).finally(() => {
      deps.inflight.delete(controller);
    });
  }

  /**
   * 转发一条宿主命令（`/permission <名>` 的写路径）：宿主回执直接进会话区 notice。
   * 命令表不可用 / 未解析 / 抛错都落提示（不静默）。
   */
  function forwardHostCommand(line: string): void {
    const inflight = runHostCommand(line);
    if (inflight === undefined) {
      deps.notice(`宿主命令表不可用：${line} 未执行`, "warn");
      return;
    }
    void inflight
      .then((result) => {
        if (result === undefined) {
          deps.notice(`未知命令：${line}（宿主侧未解析）`, "error");
          return;
        }
        const text = result.text ?? "";
        if (result.kind === "error") {
          if (text !== "") deps.notice(text, "error");
          return;
        }
        if (text !== "") deps.notice(text, "info");
      })
      .catch((error: unknown) => {
        deps.notice(`命令执行失败：${String(error)}`, "error");
      });
  }

  /** 切主题：状态落库 → 渲染器换调色板（其内部使 delta 帧缓存失效）→ 强制全帧重绘。 */
  function applyTheme(id: ThemeId): void {
    deps.dispatch({ type: "set-theme", themeId: id });
    deps.setTheme(id);
    deps.refresh();
  }

  /**
   * 清空会话区：缓冲与节缓存同源清空。
   * 只换节缓存不同步 `state.pipeline` 会让下一次交付把旧内容原样带回来，故两处一起清。
   */
  function clearTranscript(): void {
    deps.dispatch({ type: "clear-buffer" });
    const pipeline = createSections();
    deps.setSections(pipeline);
    deps.dispatch({ type: "pipeline-state", pipeline });
  }

  /** 接受补全候选（Tab）：命令名整串替换 / `@` 提及就地替换。 */
  function accept(): void {
    acceptCompletion(deps.getState(), deps.size(), {
      dispatch: (action) => deps.dispatch(action),
    });
  }

  /** 候选焦点移动（↑/↓）：夹在回合区可视候选数内。 */
  function moveCompletion(delta: number): void {
    moveCompletionFocus(deps.getState(), deps.size(), delta, {
      dispatch: (action) => deps.dispatch(action),
    });
  }

  /** 停列表面板保鲜定时（幂等）。 */
  function stopPanelKeepalive(): void {
    keepalive?.();
    keepalive = undefined;
  }

  /** `/settings`：只读展示全部设置（`settings.describe()` → `ns：value` 多行）；服务缺失/
   *  读取失败 → warn；本命令不做写回（真实配置 + 乐观锁另立规格）。 */
  function runSettings(): void {
    const service = deps.services.settings?.();
    if (service === undefined) {
      deps.notice("settings 服务不可用", "warn");
      return;
    }
    void readSettings(service).then(
      (text) => {
        if (text === undefined) {
          deps.notice("settings 服务不可用", "warn");
          return;
        }
        deps.notice(text.trim() !== "" ? text : "（无设置项）", "info");
      },
      () => deps.notice("settings 服务不可用", "warn"),
    );
  }

  /** `/config`：插件条目配置编辑面（config-editor）。全部写入经 `configEditor.edit()`：
   *  宿主负责完整候选值校验、原子写 profile patch、与 HMR 串行、更高层覆盖拒绝；宿主校验
   *  只对有运行时 schema 的插件生效，故 set 在 `change` 回调里先过 TUI 侧值校验。 */
  function runConfig(line: string): void {
    const decision = parseConfigCommand(line);
    if (decision.kind === "usage") {
      deps.notice(`${decision.reason}\n${CONFIG_USAGE}`, "warn");
      return;
    }
    const service = deps.services.configEditor?.();
    if (service === undefined) {
      deps.notice(
        "config-editor 服务不可用（profile 未挂载该插件），条目配置不可编辑",
        "warn",
      );
      return;
    }
    if (decision.kind === "list" || decision.kind === "show") {
      void configEntries(service).then(
        (entries) => {
          if (entries === undefined) {
            deps.notice(
              "config-editor 服务不可用（profile 未挂载该插件），条目配置不可编辑",
              "warn",
            );
            return;
          }
          if (decision.kind === "list") {
            deps.notice(formatConfigEntries(entries), "info");
            return;
          }
          const hit = entries.find((entry) => entry.id === decision.id);
          if (hit === undefined) {
            deps.notice(
              `条目 ${decision.id} 不在可编辑集合内（不存在或不是 profile 直属行）`,
              "warn",
            );
            return;
          }
          deps.notice(formatConfigDetail(hit), "info");
        },
        () => deps.notice("读取条目配置失败（config-editor 抛错）", "warn"),
      );
      return;
    }
    let changed = true;
    let collapsesRow = false;
    void editConfigEntry(service, decision.id, (current, inherited) => {
      if (decision.kind === "set") {
        const verdict = validateConfigSetValue(
          decision.id,
          decision.path,
          decision.value,
          [current, inherited],
        );
        if (!verdict.ok) throw new ConfigValueError(verdict.reason);
        const out = setConfigPath(current, decision.path, decision.value);
        if (!out.ok) throw new Error(out.reason);
        collapsesRow = configsEqual(out.config, inherited);
        return out.config;
      }
      const out = deleteConfigPath(current, decision.path);
      changed = out.changed;
      collapsesRow = configsEqual(out.config, inherited);
      return out.config;
    }).then(
      () => {
        const key = decision.path.join(".");
        if (decision.kind === "set") {
          const base = `已写入 ${decision.id}: ${key} = ${formatConfigValue(decision.value)}`;
          deps.notice(
            collapsesRow
              ? `${base}（等于 inherited；宿主归一化删掉了本行 override 与其注释，条目仍在）`
              : base,
            collapsesRow ? "warn" : "success",
          );
          return;
        }
        if (!changed) {
          deps.notice(
            `键 ${key} 在 ${decision.id} 的本层 override 里不存在，未改动`,
            "info",
          );
          return;
        }
        const base = `已删除 ${decision.id}: ${key}（该键回到继承值）`;
        deps.notice(
          collapsesRow
            ? `${base}；本行已无 override，宿主归一化连同注释删掉了该 profile 行（条目仍由 bundle 的 insert 提供，生效值即 inherited）`
            : base,
          collapsesRow ? "warn" : "success",
        );
      },
      (err: unknown) => {
        if (err instanceof ConfigValueError) {
          deps.notice(
            `值校验失败：${err.message}；未写入 profile patch`,
            "error",
          );
          return;
        }
        deps.notice(
          `编辑失败：${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      },
    );
  }

  return {
    copyLastReply,
    sendInitPrompt,
    reprobeCharWidth,
    selectModelSpec,
    selectProvider,
    selectEffort,
    applyStartupModel,
    renameSession,
    openPermissionPanel,
    applyPolicy,
    forwardHostCommand,
    runHostCommand,
    runSettings,
    runConfig,
    applyTheme,
    clearTranscript,
    acceptCompletion: accept,
    moveCompletion,
    stopPanelKeepalive,
    trackPanelKeepalive: (dispose) => {
      keepalive = dispose;
      return dispose;
    },
  };
}
