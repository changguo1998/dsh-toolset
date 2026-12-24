// TUI/src/app/runtime/local-commands.ts — TUI 自有界面命令（本地分派，不登记进宿主命令表）
//
// `runLocalCommand`：提交路径的本地分派（纯路由 + 副作用全部经 `LocalCommandHost` 注入），
// 命中返回回执，未命中返回 `undefined`（调用方交给宿主命令表）。
//
// 口径（与旧代一致，2026-12-12 用户裁定）：TUI 自用命令**不**登记进 `cCommand`——宿主命令表
// 只做读取（补全与 `/help` 的宿主候选）；真需要宿主处理的形式（如 `/permission <预设>`）
// 按行转交 `host.forwardHostCommand`，其余只在 TUI 内执行。这样既不会与宿主同名命令撞车，
// 也不会把 TUI 界面的面板类命令暴露给其他前端。

import type { NoticeTone } from "../adapter/types.ts";
import {
  ACTIVITY_CATEGORIES,
  activitySwitchDecision,
  formatActivitySwitches,
  routeSlashCommand,
  renameCommandDecision,
  slashCommandArg,
  themeCommandDecision,
  verboseLevelSwitch,
  verboseTarget,
} from "../commands.ts";
import type { AppState, NoticeLine, StateAction } from "../state.ts";
import type { ThemeId } from "../../renderer/theme.ts";
import { buildHelpLines } from "./help.ts";
import type { ListPanelCommand } from "./list-panels.ts";

/** 本地命令回执（与宿主 `CommandResult` 同形）。 */
export type LocalReceipt =
  { kind: "success"; text?: string } | { kind: "error"; text: string };

/** 本地命令的副作用出口（App 注入；本模块不直接摸 renderer / sections）。 */
export interface LocalCommandHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 一条提示：状态层（输入区上方）+ 会话区 notice 双写 */
  notice(text: string, tone?: NoticeTone): void;
  /** 多行提示（/help 双列表格：逐行悬挂缩进、紧凑模式豁免） */
  noticeLines(lines: readonly NoticeLine[], tone?: NoticeTone): void;
  /** 切主题：状态 + 渲染器调色板 + 整帧重绘（提示文案由命令自己写） */
  setTheme(id: ThemeId): void;
  /** 清空会话区（缓冲 + 节缓存；不动模型上下文） */
  clearTranscript(): void;
  /** 打开模型选择面板（phase 0=provider / 1=model / 2=effort；目录不可用只告警） */
  openModelPicker(phase: 0 | 1 | 2): void;
  /** 打开审批策略面板（当前值取自 `approval-policy` 状态字段） */
  openPolicyPanel(): void;
  /** 打开权限预设面板（目录不可用只告警） */
  openPermissionPanel(): void;
  /** 直写审批策略（/policy 带参路径；结果提示由 App 写） */
  setApprovalPolicy(policy: "ask" | "never"): void;
  /** 转发一条宿主命令（/permission <预设名> 的写路径） */
  forwardHostCommand(line: string): void;
  /** 打开历史会话面板（/session；`clean` = 直接进入空会话清理确认） */
  openHistoryPanel(options?: { clean?: boolean } | undefined): void;
  /** 新建会话（/new） */
  createNewSession(): void;
  /** 切到当前目录最新会话（/continue） */
  continueLatestSession(): void;
  /** 重命名当前会话标题（/rename；写宿主 sessionTitle，成功由事件刷新标题栏） */
  renameSession(title: string): void;
  /** 分叉当前会话为新会话（/fork；rc.4 路线 A：live 只读数据 → sessionData.fork → agents.createFromData，成功/失败由 App 写提示） */
  forkSession(): void;
  /** 只读展示全部宿主设置（/settings；secret 脱敏） */
  runSettings(): void;
  /** 插件条目配置编辑（/config [list|show|set|unset]；经 configEditor.edit 写 profile patch） */
  runConfig(line: string): void;
  /** 打开共享列表面板（/task /guard /agents /memory /files） */
  openListPanel(command: ListPanelCommand, query: string): void;
  /** 复制最后一条模型回复到剪贴板（/copy；OSC52，无正文时提示） */
  copyLastReply(): void;
  /** 注入 AGENTS.md 初始化指令（/init；已有 AGENTS.md 时提示跳过） */
  sendInitPrompt(): void;
  /** 当前是否挂载 symbol-normalizer 服务（/symbol-unify 的可用性说明用） */
  symbolNormalizerAvailable(): boolean;
  /** 重新实测终端字符宽度并落盘（/detect-char-width） */
  reprobeCharWidth(): void;
  /** 带参直切模型（/model、/provider、/effort 的带参形态） */
  selectModelSpec(spec: string): void;
  /** /provider <name>：只改 provider（保留 model / effort） */
  selectProvider(provider: string): void;
  /** /effort <level>：只改思考等级 */
  selectEffort(level: string): void;
  /** 直接重启（/restart：写交接文件 + 退出码 75） */
  requestRestart(): void;
  /** 收尾后退出进程；`cleanCurrent` 为真时同时删本会话记录（/cleanquit） */
  quit(options?: { cleanCurrent?: boolean }): void;
}

/** 把「某几类设为 on / 某几类设为 off」拆成两次 `activity-show`（action 只收一个布尔）。 */
function applyShow(
  dispatch: (action: StateAction) => void,
  show: Partial<Record<string, boolean>>,
): void {
  const on = ACTIVITY_CATEGORIES.filter((c) => show[c] === true);
  const off = ACTIVITY_CATEGORIES.filter((c) => show[c] === false);
  if (on.length > 0)
    dispatch({ type: "activity-show", categories: on, on: true });
  if (off.length > 0)
    dispatch({ type: "activity-show", categories: off, on: false });
}

/** `/help`：按键表 + 本地命令表 + 宿主命令候选（落会话区 notice）。 */
function runHelp(host: LocalCommandHost): LocalReceipt {
  const lines = buildHelpLines(host.getState().registryCommands);
  host.noticeLines(lines, "info");
  return { kind: "success" };
}

/** `/theme [dark|light|toggle]`：无参两主题互切；非法参数只给用法。 */
function runTheme(line: string, host: LocalCommandHost): LocalReceipt {
  const decision = themeCommandDecision(line, host.getState().themeId);
  if (decision.kind === "usage") {
    const usage = "主题用法：/theme [dark|light|toggle]（无参两主题互切）";
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  host.setTheme(decision.theme);
  const text = `主题已切换：${decision.theme}`;
  host.notice(text, "info");
  return { kind: "success", text };
}

/** `/clear`：清会话区缓冲 + 节缓存（上下文不动）。 */
function runClear(host: LocalCommandHost): LocalReceipt {
  host.clearTranscript();
  const text = "会话区已清空（上下文未动）";
  host.notice(text, "info");
  return { kind: "success", text };
}

/**
 * `/collapse`：回合区详略两态。无参 = 三类整体切换（任一压缩中 → 全关，否则全开）；
 * 带参按 `[think|tool|reply|all] on|off` 逐类设置（/help 与补全描述同口径）。
 */
function runCollapse(line: string, host: LocalCommandHost): LocalReceipt {
  const state = host.getState();
  if (line.slice("/collapse".length).trim() === "") {
    const anyOn = ACTIVITY_CATEGORIES.some((c) => state.activityCompact[c]);
    host.dispatch({
      type: "activity-compact",
      categories: [...ACTIVITY_CATEGORIES],
      on: !anyOn,
    });
    const text = `回合区压缩：all → ${anyOn ? "off（完整折行）" : "on（压 1 行）"}`;
    host.notice(text, "info");
    return { kind: "success", text };
  }
  const decision = activitySwitchDecision(line, "/collapse");
  if (decision.categories === undefined || decision.on === undefined) {
    const usage = `用法：/collapse [on|off] 或 [think|tool|reply|all] on|off（当前：${formatActivitySwitches(state.activityCompact)}）`;
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  host.dispatch({
    type: "activity-compact",
    categories: decision.categories,
    on: decision.on,
  });
  const label = decision.categories.join(",");
  const text = `回合区压缩：${label} → ${decision.on ? "on（压 1 行）" : "off（完整折行）"}`;
  host.notice(text, "info");
  return { kind: "success", text };
}

/**
 * `/verbose`：回合区输出档位。`think|tool|step` 三档按 `verboseLevelSwitch` 落显示 / 压缩开关；
 * `[think|tool|reply|all] on|off` 形态逐类设置显示开关；无参只报当前值与用法。
 */
function runVerbose(line: string, host: LocalCommandHost): LocalReceipt {
  const state = host.getState();
  const target = verboseTarget(line);
  const usage = `用法：/verbose think|tool|step 或 [think|tool|reply|all] on|off（当前显示：${formatActivitySwitches(state.activityShow)}）`;
  if (target === "") {
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  const level = verboseLevelSwitch(target);
  if (level !== undefined) {
    applyShow((action) => host.dispatch(action), level.show);
    host.dispatch({
      type: "activity-compact",
      categories: [...ACTIVITY_CATEGORIES],
      on: false,
    });
    if (level.compact !== undefined) {
      for (const category of ACTIVITY_CATEGORIES) {
        if (level.compact[category] !== true) continue;
        host.dispatch({
          type: "activity-compact",
          categories: [category],
          on: true,
        });
      }
    }
    const text = `回合区输出档位：${target}`;
    host.notice(text, "info");
    return { kind: "success", text };
  }
  const decision = activitySwitchDecision(line, "/verbose");
  if (decision.categories === undefined || decision.on === undefined) {
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  host.dispatch({
    type: "activity-show",
    categories: decision.categories,
    on: decision.on,
  });
  const text = `回合区显示：${decision.categories.join(",")} → ${decision.on ? "on（显示）" : "off（不显示）"}`;
  host.notice(text, "info");
  return { kind: "success", text };
}

/**
 * `/model` `/provider` `/effort`：打开三列选择面板，焦点列由命令名决定（参数忽略）。
 * 目录不可用（llm 未挂载 / 无模型）时 App 侧告警一次且不开空面板。
 */
function runModelPicker(
  phase: 0 | 1 | 2,
  host: LocalCommandHost,
): LocalReceipt {
  host.openModelPicker(phase);
  return { kind: "success" };
}

/**
 * /model、/provider、/effort 带参与无参两种形态（旧代同形）：
 * 带参 → 解析 `<provider>/<model>[:effort]` 直切；无参 → 打开面板并定位到对应列。
 */
function runModelCommand(
  line: string,
  phase: 0 | 1 | 2,
  host: LocalCommandHost,
): LocalReceipt {
  const arg = slashCommandArg(line);
  if (arg === "") return runModelPicker(phase, host);
  // 各命令带参语义不同（旧代分离实现）：/provider 只换 provider、/effort 只换等级、
  // /model 解析完整 spec（含可选 provider 段与 effort 后缀）。
  if (phase === 0) host.selectProvider(arg);
  else if (phase === 2) host.selectEffort(arg);
  else host.selectModelSpec(arg);
  return { kind: "success" };
}

/** `/policy [ask|never]`：无参开两态面板；带参直写（非 ask/never 只给用法）。 */
function runPolicy(line: string, host: LocalCommandHost): LocalReceipt {
  const arg = slashCommandArg(line).toLowerCase();
  if (arg === "") {
    host.openPolicyPanel();
    return { kind: "success" };
  }
  if (arg !== "ask" && arg !== "never") {
    const usage = "用法：/policy [ask|never]（无参打开两态面板）";
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  host.setApprovalPolicy(arg);
  return { kind: "success", text: arg };
}

/** `/permission [预设名]`：无参开预设面板；带参转发宿主写路径（宿主校验预设名）。 */
function runPermission(line: string, host: LocalCommandHost): LocalReceipt {
  const arg = slashCommandArg(line);
  if (arg === "") {
    host.openPermissionPanel();
    return { kind: "success" };
  }
  host.forwardHostCommand(`/permission ${arg}`);
  return { kind: "success", text: arg };
}

/** `/session [clean]`：无参开历史会话面板；`clean` 打开后直接进入空会话清理确认。 */
function runSession(line: string, host: LocalCommandHost): LocalReceipt {
  const arg = slashCommandArg(line).toLowerCase();
  if (arg === "") {
    host.openHistoryPanel();
    return { kind: "success" };
  }
  if (arg !== "clean") {
    const usage =
      "用法：/session（历史会话面板）或 /session clean（清理空会话）";
    host.notice(usage, "warn");
    return { kind: "error", text: usage };
  }
  host.openHistoryPanel({ clean: true });
  return { kind: "success" };
}

/** `/new`：新建会话（旧会话保留在磁盘上，可经 /session 切回）。 */
function runNew(host: LocalCommandHost): LocalReceipt {
  host.createNewSession();
  return { kind: "success" };
}

/** `/continue`：切到当前目录最新会话（已是最新则不切换）。 */
function runContinue(host: LocalCommandHost): LocalReceipt {
  host.continueLatestSession();
  return { kind: "success" };
}

/** `/task` `/guard` `/agents` `/memory` `/files`：打开共享列表面板（参数作查询词）。 */
function runListPanel(
  command: ListPanelCommand,
  line: string,
  host: LocalCommandHost,
): LocalReceipt {
  host.openListPanel(command, slashCommandArg(line));
  return { kind: "success" };
}

/**
 * `/stats`（别名 `/usage`、`/context`）：token 用量**双口径**——「最近一次调用」
 * （`state.usage`，状态行 ctx / cache 段同源）与本会话累计（`state.usageTotals`）。
 * 上下文窗口未知时只显绝对量；缓存分母（input + cacheRead）为 0 时命中率给 `n/a`。
 */
function runStats(host: LocalCommandHost): LocalReceipt {
  const state = host.getState();
  const usage = state.usage;
  const totals = state.usageTotals;
  const totalsLine = `本会话累计：输入 ${totals.input} · 输出 ${totals.output} · 缓存读 ${totals.cacheRead}`;
  const lines =
    usage === undefined
      ? ["最近一次调用：—", totalsLine, "上下文：—", "缓存命中率：n/a"]
      : [
          `最近一次调用：输入 ${usage.input} · 输出 ${usage.output} · 缓存读 ${usage.cacheRead}`,
          totalsLine,
          // 上下文口径与状态行 ctx 段一致：input + cacheRead（均为最近一次调用）
          usage.contextWindow !== undefined && usage.contextWindow > 0
            ? `上下文：${usage.input + usage.cacheRead} / ${usage.contextWindow}（${Math.min(100, Math.round(((usage.input + usage.cacheRead) / usage.contextWindow) * 100))}%）`
            : `上下文：${usage.input + usage.cacheRead}`,
          `缓存命中率：${
            usage.input + usage.cacheRead > 0
              ? `${Math.round((usage.cacheRead / (usage.input + usage.cacheRead)) * 100)}%`
              : "n/a"
          }（最近一次）`,
        ];
  const text = lines.join("\n");
  host.notice(text, "info");
  return { kind: "success" };
}

/**
 * `/rename <标题>`：参数决策在 `commands.ts`（无参 → 用法、空/含换行 → 本地拒绝），
 * 合法标题交宿主 `sessionTitle.rename`；标题栏由既有 `session/title` 事件链路刷新。
 */
function runRename(line: string, host: LocalCommandHost): LocalReceipt {
  const decision = renameCommandDecision(line);
  if (decision.kind === "usage") {
    const usage = "用法：/rename <标题>";
    host.notice(usage, "info");
    return { kind: "error", text: usage };
  }
  if (decision.kind === "invalid") {
    host.notice(decision.reason, "error");
    return { kind: "error", text: decision.reason };
  }
  host.renameSession(decision.title);
  return { kind: "success", text: `已重命名为「${decision.title}」` };
}

/**
 * 本地界面命令分派：命中返回回执，未命中（非本地命令 / 非法行）返回 `undefined`。
 * `/quit` 走收尾 + 退出，调用后进程不再返回。
 */
export function runLocalCommand(
  line: string,
  host: LocalCommandHost,
): LocalReceipt | undefined {
  const name = /^\/([a-z][a-z0-9_-]*)/i.exec(line)?.[1]?.toLowerCase();
  if (name === undefined) return undefined;
  switch (routeSlashCommand(name)) {
    case "registry":
      return undefined;
    case "help":
      return runHelp(host);
    case "quit":
      host.quit();
      return { kind: "success", text: "已退出" };
    case "theme":
      return runTheme(line, host);
    case "clear":
      return runClear(host);
    case "collapse":
      return runCollapse(line, host);
    case "verbose":
      return runVerbose(line, host);
    case "model":
      return runModelCommand(line, 1, host);
    case "provider":
      return runModelCommand(line, 0, host);
    case "effort":
      return runModelCommand(line, 2, host);
    case "policy":
      return runPolicy(line, host);
    case "permission":
      return runPermission(line, host);
    case "session":
      return runSession(line, host);
    case "new":
      return runNew(host);
    case "continue":
      return runContinue(host);
    case "stats":
      return runStats(host);
    case "rename":
      return runRename(line, host);
    case "fork":
      host.forkSession();
      return { kind: "success" };
    case "settings":
      host.runSettings();
      return { kind: "success" };
    case "config":
      host.runConfig(line);
      return { kind: "success" };
    case "task":
      return runListPanel("task", line, host);
    case "guard":
      return runListPanel("guard", line, host);
    case "agents":
      return runListPanel("agents", line, host);
    case "memory": {
      // 带参（search/show/delete 等）交宿主 c-memory 命令；无参才开本地列表面板
      if (slashCommandArg(line) !== "") {
        host.forwardHostCommand(line);
        return { kind: "success" };
      }
      return runListPanel("memory", line, host);
    }
    case "files":
      return runListPanel("files", line, host);
    case "jobs":
      return runListPanel("jobs", line, host);
    case "skills":
      return runListPanel("skills", line, host);
    case "tools":
      return runListPanel("tools", line, host);
    case "search":
      return runListPanel("search", line, host);
    case "copy":
      return runCopy(host);
    case "init":
      return runInit(host);
    case "symbol-unify":
      return runSymbolUnify(line, host);
    case "detect-char-width":
      return runDetectCharWidth(host);
    case "quit-clean":
      // /cleanquit：直接走清理并退出流程，不再弹退出确认面板
      host.quit({ cleanCurrent: true });
      return { kind: "success" };
    case "quit-restart":
      host.requestRestart();
      return { kind: "success" };
  }
}

/** /copy：最后一条模型回复经 OSC52 写入剪贴板（无正文只提示） */
function runCopy(host: LocalCommandHost): LocalReceipt {
  host.copyLastReply();
  return { kind: "success" };
}

/** /init：当前目录已有 AGENTS.md → 提示跳过；否则把初始化指令作为一轮消息发出 */
function runInit(host: LocalCommandHost): LocalReceipt {
  host.sendInitPrompt();
  return { kind: "success" };
}

/** /symbol-unify [on|off]：无参切换。
 *  开关同时决定展示层归一（变体替换为推荐符号）与审查提醒：on 且服务可用时替换并提醒；
 *  off 或服务缺失时原文透传、不提示。提示文案与实际生效一致（旧代口径）。 */
function runSymbolUnify(line: string, host: LocalCommandHost): LocalReceipt {
  const arg = slashCommandArg(line).toLowerCase();
  const current = host.getState().symbolUnify;
  const available = host.symbolNormalizerAvailable();
  const noticeOf = (on: boolean): string => {
    if (!on) return "模型输出符号统一：off（原样，不替换不提醒）";
    return available
      ? "模型输出符号统一：on（变体替换为推荐符号并提醒）"
      : "模型输出符号统一：on（未挂载 symbol-normalizer 服务，输出原文透传）";
  };
  const toneOf = (on: boolean): "warn" | "success" =>
    on && !available ? "warn" : "success";
  if (arg === "") {
    const on = !current;
    host.dispatch({ type: "symbol-unify", on });
    const text = noticeOf(on);
    host.notice(text, toneOf(on));
    return { kind: "success", text };
  }
  if (arg !== "on" && arg !== "off") {
    return { kind: "error", text: "用法：/symbol-unify [on|off]" };
  }
  const on = arg === "on";
  if (on !== current) host.dispatch({ type: "symbol-unify", on });
  const text = noticeOf(on);
  host.notice(text, toneOf(on));
  return { kind: "success", text };
}

/** /detect-char-width：重测已知宽度覆盖码点并整帧重绘，结果由 App 提示 */
function runDetectCharWidth(host: LocalCommandHost): LocalReceipt {
  host.reprobeCharWidth();
  return { kind: "success" };
}
