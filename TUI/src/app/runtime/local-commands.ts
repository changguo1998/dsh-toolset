// TUI/src/app/runtime/local-commands.ts — TUI 自有界面命令（执行 + 登记进 `cCommand`）
//
// 两件事分开：
//   1. `runLocalCommand`：提交路径的本地分派（纯路由 + 副作用全部经 `LocalCommandHost` 注入），
//      命中返回回执，未命中返回 `undefined`（调用方交给宿主命令表）。
//   2. `registerLocalCommands`：把同一批命令登记进 `cCommand`（缺面时告警一次、只留本地路由），
//      使 `/help`、补全面板与其他客户端都能看到这些命令；命令清单只有 `commands.ts` 一处。

import type { NoticeTone } from "../adapter/types.ts";
import {
  ACTIVITY_CATEGORIES,
  activitySwitchDecision,
  formatActivitySwitches,
  LOCAL_ALIASES,
  LOCAL_COMMANDS,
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
  /** 打开共享列表面板（/task /guard /agents /memory /files） */
  openListPanel(command: ListPanelCommand, query: string): void;
  /** 复制最后一条模型回复到剪贴板（/copy；OSC52，无正文时提示） */
  copyLastReply(): void;
  /** 注入 AGENTS.md 初始化指令（/init；已有 AGENTS.md 时提示跳过） */
  sendInitPrompt(): void;
  /** 重新实测终端字符宽度并落盘（/detect-char-width） */
  reprobeCharWidth(): void;
  /** 带参直切模型（/model、/provider、/effort 的带参形态） */
  selectModelSpec(spec: string): void;
  /** 打开退出确认面板（/cleanquit 与退出键共用） */
  requestExitConfirm(): void;
  /** 直接重启（/restart：写交接文件 + 退出码 75） */
  requestRestart(): void;
  /** 收尾后退出进程 */
  quit(): void;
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
  host.selectModelSpec(arg);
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
    case "task":
      return runListPanel("task", line, host);
    case "guard":
      return runListPanel("guard", line, host);
    case "agents":
      return runListPanel("agents", line, host);
    case "memory":
      return runListPanel("memory", line, host);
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
      // 旧代 /cleanquit：先弹退出确认面板（默认高亮取消），由面板驱动删除与退出
      host.requestExitConfirm();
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

/** /symbol-unify [on|off]：无参切换 */
function runSymbolUnify(line: string, host: LocalCommandHost): LocalReceipt {
  const arg = slashCommandArg(line).toLowerCase();
  const current = host.getState().symbolUnify;
  if (arg === "") {
    host.dispatch({ type: "symbol-unify", on: !current });
    return { kind: "success", text: `符号统一：${current ? "off" : "on"}` };
  }
  if (arg !== "on" && arg !== "off") {
    return { kind: "error", text: "用法：/symbol-unify [on|off]" };
  }
  const on = arg === "on";
  if (on !== current) host.dispatch({ type: "symbol-unify", on });
  return { kind: "success", text: `符号统一：${arg}` };
}

/** /detect-char-width：重测宽度符号表并落盘，结果由 App 提示 */
function runDetectCharWidth(host: LocalCommandHost): LocalReceipt {
  host.reprobeCharWidth();
  return { kind: "success" };
}

// ── 登记进 cCommand ───────────────────────────────────────────

/** `c-command` 的参数声明（本地结构面；只写本包用到的字段）。 */
interface ParamSpecLike {
  name: string;
  type: "string" | "number" | "boolean";
  required?: boolean;
  enum?: readonly string[];
  hint?: string;
}

/** `c-command` 的命令声明（本地结构面）。 */
interface CommandSpecLike {
  name: string;
  description: string;
  params?: readonly ParamSpecLike[];
  execute?: (input: { rawInput: string }) => LocalReceipt;
}

/** `ctx.get("cCommand")` 的最小面（`c-command/src/spec.ts` 的 `CCommand`）。 */
interface CCommandLike {
  register(spec: CommandSpecLike): unknown;
  completions(prefix?: string): readonly unknown[];
}

/**
 * 每条本地命令的参数表（供其他客户端按结构调用；TUI 自己按原文解析，不依赖归约结果）。
 */
const LOCAL_PARAMS: Record<string, readonly ParamSpecLike[]> = {
  policy: [
    {
      name: "value",
      type: "string",
      enum: ["ask", "never"],
      hint: "ask|never",
    },
  ],
  permission: [{ name: "preset", type: "string", hint: "预设名" }],
  session: [
    {
      name: "action",
      type: "string",
      enum: ["clean"],
      hint: "clean=清理空会话",
    },
  ],
  files: [{ name: "query", type: "string", hint: "路径关键词" }],
  rename: [{ name: "title", type: "string", hint: "新标题" }],
  theme: [
    {
      name: "id",
      type: "string",
      enum: ["dark", "light", "toggle"],
      hint: "dark|light|toggle",
    },
  ],
  collapse: [
    {
      name: "category",
      type: "string",
      enum: ["think", "tool", "reply", "all"],
      hint: "category",
    },
    { name: "state", type: "string", enum: ["on", "off"], hint: "on|off" },
  ],
  verbose: [
    {
      name: "target",
      type: "string",
      enum: ["think", "tool", "step", "reply", "all"],
      hint: "think|tool|step",
    },
    { name: "state", type: "string", enum: ["on", "off"], hint: "on|off" },
  ],
};

/** 形状守卫：`register` 可调用即当作 `cCommand` 服务面。 */
function asCCommand(value: unknown): CCommandLike | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const face = value as Record<string, unknown>;
  if (typeof face["register"] !== "function") return undefined;
  return value as CCommandLike;
}

/**
 * 把 TUI 自有界面命令登记进 `cCommand`（返回幂等注销）。
 *
 * 缺服务面时告警一次并返回空注销：本地路由不受影响，只是 `/help` 与补全少一段宿主命令候选。
 * 单条登记失败（重名 / 声明非法）同样告警后跳过，不掀翻整批。
 */
export function registerLocalCommands(options: {
  /** `ctx.get("cCommand")` 惰读结果 */
  cCommand: unknown;
  host: LocalCommandHost;
  /** 同一 key 只告警一次 */
  warn: (key: string, message: string) => void;
}): () => void {
  const service = asCCommand(options.cCommand);
  if (service === undefined) {
    options.warn(
      "cCommand-unavailable",
      "cCommand 服务不可用：界面命令只留本地路由（补全与 /help 少了宿主命令候选）",
    );
    return () => {};
  }
  const offs: (() => void)[] = [];
  for (const command of LOCAL_COMMANDS) {
    // 别名不登记（宿主侧只认主体命令名；别名仍可在本 TUI 内使用）
    if (LOCAL_ALIASES.has(command.name)) continue;
    const params = LOCAL_PARAMS[command.name] ?? [];
    const spec: CommandSpecLike = {
      name: command.name,
      description: command.desc,
      ...(params.length === 0 ? {} : { params }),
      // 宿主侧（其他客户端）派发到本命令时走同一份执行逻辑：拼接原文与命令名后本地分派
      execute: (input) =>
        runLocalCommand(`/${command.name}${input.rawInput}`, options.host) ?? {
          kind: "success",
        },
    };
    try {
      const off = service.register(spec);
      if (typeof off === "function") offs.push(off as () => void);
    } catch (error) {
      options.warn(
        `register-${command.name}`,
        `登记 /${command.name} 失败（跳过）：${String(error instanceof Error ? error.message : error)}`,
      );
    }
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        // 注销失败不影响收尾
      }
    }
  };
}
