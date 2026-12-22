// TUI/src/app/controller/lifecycle.ts — 运行期节拍、命令目录同步、空会话清理与退出链（自 App 控制器搬出, 行为不变）
//
// 职责: 运行中闪烁一拍、宿主命令目录同步、启动/退出阶段的空会话清理、审批面板答复、
//   以及 Ctrl+C 双击 / Ctrl+D → 退出确认面板 → 完成退出 / 重启的动作链。
// 边界: 启动装配（`#start`）与收尾释放（`#stop`）留在控制器 —— 它们直接接 renderer / frameLoop /
//   各探针与定时器, 属装配面; 本文件只经 `LifecycleDeps` 的结构面做事。

import {
  EXIT_CONFIRM_CANCEL_LABEL,
  EXIT_CONFIRM_CLEAN_LABEL,
  EXIT_CONFIRM_EXIT_LABEL,
  EXIT_CONFIRM_PANEL_ID,
  EXIT_CONFIRM_RESTART_LABEL,
  CTRL_C_DOUBLE_MS,
  EXIT_CLEAN_TIMEOUT_MS,
  restartHandoffPath,
  writeRestartHandoff,
} from "../adapter/exit-guards.ts";
import {
  asSessionQuery,
  asSessionStore,
  readHistoryMessages,
} from "../adapter/host-history.ts";
import {
  deleteSessionDir,
  listSessionRecords,
} from "../adapter/session-records.ts";
import type { SessionInfo } from "../adapter/types.ts";
import { startupCleanableIds } from "../state.ts";
import type { AppState, StateAction } from "../state.ts";
import type { NoticeTone } from "../adapter/types.ts";
import type { QuestionAnswer } from "../adapter/types/session-events.ts";
import type { CommandCandidate } from "../commands.ts";

/** 控制器交给生命周期层的结构面。 */
export interface LifecycleDeps {
  getState(): AppState;
  dispatch(action: StateAction): void;
  notice(text: string, tone?: NoticeTone): void;
  /** 立即出一帧（退场进度要上屏）。 */
  paint(): void;
  now(): number;
  warnOnce(key: string, message: string): void;
  /** `sessionQuery` 服务惰读（空会话清理的会话列表来源）。 */
  readonly sessionQuery: (() => unknown) | undefined;
  /** `sessions` 服务惰读（live 会话判定）。 */
  readonly sessions: (() => unknown) | undefined;
  /** `cCommand` 服务惰读（本仓插件登记的命令目录）。 */
  readonly cCommand: (() => unknown) | undefined;
  /** 宿主命令表 `commands` 惰读（宿主原生命令目录；slash 行派发也用同一个）。 */
  readonly commands: (() => unknown) | undefined;
  readonly approval: {
    approve(id: string, allow: boolean): void;
    cancel(id: string): void;
  };
  /** `session.autoCleanEmpty`：启动、会话切换与优雅退出时清理空会话。 */
  readonly autoCleanEmpty: boolean;
  /** 已进入收尾（退出链中途不再继续）。 */
  disposed(): boolean;
  /** 释放渲染器与句柄（控制器实现；`exit: false` 只恢复终端；`beforeClose` 在句柄释放后、渲染器关闭前）。 */
  dispose(options?: { exit?: boolean; beforeClose?: () => void }): void;
  exit(code: number): void;
  /** 退出空会话清理超时上限（ms，缺省 `EXIT_CLEAN_TIMEOUT_MS`）。 */
  readonly cleanTimeoutMs?: number | undefined;
  /** 最近一次 Ctrl+C 的时刻（ms）。 */
  interruptAt(): number;
  setInterruptAt(value: number): void;
}

/** 运行中闪烁一拍：相位或旋转相位变化才出帧（画面无变化不重绘） */
export function virtTick(deps: LifecycleDeps): void {
  const state = deps.getState();
  const sessionId = state.activeSessionId ?? "";
  const agentsRunning =
    state.agentsBySession[sessionId]?.some((a) => a.status === "running") ===
    true;
  if (state.inputStatus !== "running" && !agentsRunning) return;
  const beforeTokens = state.runVirt.tokens;
  const beforeSend = state.runVirt.sendPhase;
  deps.dispatch({ type: "virt-tick", time: deps.now() });
  const after = deps.getState();
  if (
    after.runVirt.tokens !== beforeTokens ||
    after.runVirt.sendPhase !== beforeSend
  ) {
    deps.paint();
  }
}

/**
 * 命令目录 → `state.registryCommands`（补全候选与 `/help` 的共同来源）。
 *
 * 按序合并两个来源：①本仓插件登记的 `cCommand.completions()` 顶层投影；②宿主命令表的
 * `commands.list(undefined)` 全局视图——宿主原生命令（`/compact` / `/feedback` / `/goal`）
 * 不经 `cCommand` 登记，只能从这里取。同名只留先到者；本地界面命令在 `LOCAL_COMMANDS`，
 * 由 `/help` 与补全侧再并入并优先。单个来源缺失 / 形状不符只告警，另一来源照常生效。
 */
export function syncCommandCatalog(deps: LifecycleDeps): void {
  const commands: CommandCandidate[] = [];
  const seen = new Set<string>();
  collectPluginCommands(deps, commands, seen);
  collectHostCommands(deps, commands, seen);
  if (commands.length === 0) return;
  deps.dispatch({ type: "command-catalog", commands });
}

/**
 * 把一个 `cCommand.completions()` 节点（含子命令与参数）投影成补全候选。
 *
 * 子命令递归保留（二级起补全用）；参数摊成 `--name` 形态的候选，说明取 `hint` / 类型。
 * 名字缺失或形状不符的节点跳过。
 */
function candidateOf(node: unknown): CommandCandidate | undefined {
  if (node === null || typeof node !== "object") return undefined;
  const record = node as Record<string, unknown>;
  const name = record["name"];
  if (typeof name !== "string" || name === "") return undefined;
  const description = record["description"];
  const candidate: CommandCandidate = {
    name,
    desc: typeof description === "string" ? description : "",
  };
  const subcommands = record["subcommands"];
  if (Array.isArray(subcommands)) {
    const children = subcommands
      .map((child) => candidateOf(child))
      .filter((child): child is CommandCandidate => child !== undefined);
    if (children.length > 0) candidate.subcommands = children;
  }
  const params = record["params"];
  if (Array.isArray(params)) {
    const hints: CommandCandidate[] = [];
    for (const raw of params) {
      if (raw === null || typeof raw !== "object") continue;
      const param = raw as Record<string, unknown>;
      const paramName = param["name"];
      if (typeof paramName !== "string" || paramName === "") continue;
      const hint = param["hint"];
      const type = param["type"];
      const flag = param["flag"] === true;
      hints.push({
        name: flag ? `--${paramName}` : paramName,
        desc:
          typeof hint === "string"
            ? hint
            : typeof type === "string"
              ? `<${type}>`
              : "",
      });
    }
    if (hints.length > 0) candidate.params = hints;
  }
  return candidate;
}

/** 追加一条候选（同名只留先到者；名字为空或形状不符跳过）。 */
function pushCandidate(
  out: CommandCandidate[],
  seen: Set<string>,
  node: unknown,
): void {
  const candidate = candidateOf(node);
  if (candidate === undefined || seen.has(candidate.name)) return;
  seen.add(candidate.name);
  out.push(candidate);
}

/** 本仓插件登记的命令（`cCommand.completions()` 顶层投影）。 */
function collectPluginCommands(
  deps: LifecycleDeps,
  out: CommandCandidate[],
  seen: Set<string>,
): void {
  const service = deps.cCommand?.() as
    { completions?: (prefix?: string) => unknown } | undefined;
  if (service === undefined || typeof service.completions !== "function") {
    return;
  }
  let nodes: unknown;
  try {
    nodes = service.completions("");
  } catch (error) {
    deps.warnOnce(
      "catalog-failed",
      `插件命令目录读取失败（补全只留宿主与本地命令）：${String(error instanceof Error ? error.message : error)}`,
    );
    return;
  }
  if (!Array.isArray(nodes)) {
    deps.warnOnce("catalog-shape", "cCommand.completions() 回执不是数组，忽略");
    return;
  }
  for (const node of nodes) pushCandidate(out, seen, node);
}

/** 宿主命令表的全局视图（`commands.list(undefined)` → `CommandDescriptor[]`）。 */
function collectHostCommands(
  deps: LifecycleDeps,
  out: CommandCandidate[],
  seen: Set<string>,
): void {
  const service = deps.commands?.() as
    { list?: (agent?: unknown) => unknown } | undefined;
  if (service === undefined || typeof service.list !== "function") return;
  let listed: unknown;
  try {
    listed = service.list(undefined);
  } catch (error) {
    deps.warnOnce(
      "catalog-host-failed",
      `宿主命令目录读取失败（补全只留插件与本地命令）：${String(error instanceof Error ? error.message : error)}`,
    );
    return;
  }
  if (!Array.isArray(listed)) {
    deps.warnOnce("catalog-host-shape", "commands.list() 回执不是数组，忽略");
    return;
  }
  for (const item of listed) pushCandidate(out, seen, item);
}

/** 空会话清理结果：total = 判据命中的可清理项，removed/failed 为删除结果。 */
export interface CleanEmptyOutcome {
  total: number;
  removed: number;
  failed: number;
}

/**
 * 从 `sessions.list()` 的会话条目取 id：rc.4 `Session` 暴露 `id` / `header.id`，
 * 旧替身的 `sessionId` 作兜底（新字段优先）；形状不符 → undefined。
 */
function liveSessionId(entry: unknown): string | undefined {
  if (entry === null || typeof entry !== "object") return undefined;
  const record = entry as Record<string, unknown>;
  const id = record["id"];
  if (typeof id === "string" && id !== "") return id;
  const header = record["header"];
  if (header !== null && typeof header === "object") {
    const headerId = (header as Record<string, unknown>)["id"];
    if (typeof headerId === "string" && headerId !== "") return headerId;
  }
  const legacy = record["sessionId"];
  return typeof legacy === "string" && legacy !== "" ? legacy : undefined;
}

/**
 * 空会话清理（旧代同口径）：判据 `startupCleanableIds`（已持久化 + 非 live + 非当前 +
 * 无用户消息），删除用 `deleteSessionDir`（单段 id + realpath 包含性校验）。
 * 三个时机都用同一套判据：启动、会话切换、优雅退出。启动与切换结果走 notice；
 * 退出阶段先渲染提示再等清理完成（清完还要退出，不能等到收尾才上屏）。
 */
export async function cleanEmptySessions(
  deps: LifecycleDeps,
  phase: "startup" | "switch" | "exit",
): Promise<CleanEmptyOutcome> {
  const empty: CleanEmptyOutcome = { total: 0, removed: 0, failed: 0 };
  const query = asSessionQuery(deps.sessionQuery?.());
  if (query === undefined) return empty;
  // 空会话判定要靠适配层探针（`isEmpty` 只有 `listSessionRecords` 会算）：
  // 直接用宿主原始 `listSessions` 会拿不到该字段，清理清单恒为空。
  const store = asSessionStore(deps.sessions?.());
  let records: readonly SessionInfo[];
  try {
    records = await listSessionRecords({
      sessionQuery: query,
      readMessages: (id) =>
        readHistoryMessages({
          sessionQuery: query,
          ...(store === undefined ? {} : { sessionStore: store }),
          sessionId: id,
        }),
    });
  } catch {
    return empty;
  }
  const live = new Set<string>();
  const sessions = deps.sessions?.() as
    { list?: () => readonly unknown[] } | undefined;
  for (const entry of sessions?.list?.() ?? []) {
    const id = liveSessionId(entry);
    if (id !== undefined) live.add(id);
  }
  const activeSessionId = deps.getState().activeSessionId;
  const ids = startupCleanableIds(
    records as Parameters<typeof startupCleanableIds>[0],
  ).filter((id: string) => id !== activeSessionId && !live.has(id));
  if (ids.length === 0) return empty;
  if (phase === "exit") {
    // 退出阶段：进度上屏（回合区 notice + 立即一帧），绝不裸写 stderr 到输入区
    deps.notice(`正在清理 ${ids.length} 个空会话…`, "info");
    deps.paint();
  }
  const t0 = deps.now();
  let removed = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      if (deleteSessionDir(id).ok) removed += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  const elapsed = Math.max(0, deps.now() - t0);
  if (phase === "exit") {
    if (removed === 0) {
      deps.notice(`清理空会话失败：${failed} 个删除未生效`, "error");
    } else {
      deps.notice(
        `已自动清理 ${removed} 个空会话` +
          (failed > 0 ? `（${failed} 个失败）` : "") +
          `（${elapsed}ms）`,
        failed > 0 ? "warn" : "success",
      );
    }
    deps.paint();
    return { total: ids.length, removed, failed };
  }
  if (removed === 0) {
    if (failed > 0) {
      deps.notice(`自动清理空会话失败：${failed} 个删除未生效`, "warn");
    }
    return { total: ids.length, removed, failed };
  }
  deps.notice(
    failed > 0
      ? `已自动清理 ${removed} 个空会话（${failed} 个失败）`
      : `已自动清理 ${removed} 个空会话`,
    failed > 0 ? "warn" : "success",
  );
  return { total: ids.length, removed, failed };
}

/** 审批面板答复：放行 / 拒绝。 */
export function answerApproval(deps: LifecycleDeps, allow: boolean): void {
  const id = deps.getState().approval?.id;
  if (id === undefined) return;
  deps.approval.approve(id, allow);
  deps.dispatch({ type: "approval", approval: null });
}

/** 审批面板取消（Esc / 换帧）。 */
export function closeApproval(deps: LifecycleDeps): void {
  const id = deps.getState().approval?.id;
  if (id === undefined) return;
  deps.approval.cancel(id);
  deps.dispatch({ type: "approval", approval: null });
}

/** Ctrl+C 连按两次 → 退出确认面板（旧代口径）。 */
export function requestExit(deps: LifecycleDeps): void {
  const now = deps.now();
  if (now - deps.interruptAt() > CTRL_C_DOUBLE_MS) {
    deps.setInterruptAt(now);
    // 旧代口径：首按先清空输入区（有内容时），并计入双击窗口；再按才请求退出
    if (deps.getState().inputText !== "") {
      deps.dispatch({ type: "input", text: "", cursor: 0 });
    }
    deps.dispatch({
      type: "notice",
      text: "再按一次 Ctrl+C 退出",
      tone: "warn",
    });
    return;
  }
  requestExitConfirm(deps);
}

/** 退出确认面板（Ctrl+C 双击 / Ctrl+D 触发；合成问答面板）：取消 / 退出 / 清理并退出 / [重启]（旧代同序同文案） */
export function requestExitConfirm(deps: LifecycleDeps): void {
  if (deps.getState().question !== null) return;
  const options = [
    {
      label: EXIT_CONFIRM_CANCEL_LABEL,
      description: "留在 TUI（默认）",
    },
    {
      label: EXIT_CONFIRM_EXIT_LABEL,
      description: "关闭会话并退出",
    },
    {
      label: EXIT_CONFIRM_CLEAN_LABEL,
      description: "删除本会话的记录与历史后退出（不可恢复）",
    },
    ...(restartHandoffPath() === undefined
      ? []
      : [
          {
            label: EXIT_CONFIRM_RESTART_LABEL,
            description: "保留会话，由启动器重启 dsh",
          },
        ]),
  ];
  deps.dispatch({
    type: "question-open",
    id: EXIT_CONFIRM_PANEL_ID,
    questions: [
      {
        id: EXIT_CONFIRM_PANEL_ID,
        question: "确认退出 dsh？",
        header: "退出",
        options,
      },
    ],
  });
}

/** 退出确认面板的答案 → 动作（取消 / 退出 / 清理并退出 / 重启） */
export function answerExitConfirm(
  deps: LifecycleDeps,
  answer: QuestionAnswer,
): void {
  const label = answer.answers[0]?.selected?.[0];
  if (label === EXIT_CONFIRM_EXIT_LABEL) {
    void finishExit(deps, { cleanCurrent: false });
    return;
  }
  if (label === EXIT_CONFIRM_CLEAN_LABEL) {
    void finishExit(deps, { cleanCurrent: true });
    return;
  }
  if (label === EXIT_CONFIRM_RESTART_LABEL) {
    quitRestart(deps);
    return;
  }
  // 取消 / 未选：留在 TUI
}

/**
 * 退出流程（/quit、/cleanquit 与退出确认面板选项共用；旧代同口径）：先跑退出阶段空会话清理并**把进度渲染到回合区**（不是裸写
 * stderr），清理完成后再释放句柄与渲染器；`cleanCurrent` 时在句柄释放后、渲染器关闭前
 * 删本会话目录，最后退出。
 *
 * 顺序关键：`dispose({exit:true})` 会让 renderer.close 直接 process.exit，删会话与退出码
 * 都不可达；故这里传 `exit:false`，由 `beforeClose` 完成删除，再显式 `exit(0)`。
 */
export async function finishExit(
  deps: LifecycleDeps,
  options: { cleanCurrent: boolean },
): Promise<void> {
  if (deps.disposed()) return;
  if (deps.autoCleanEmpty) {
    const timeoutMs = deps.cleanTimeoutMs ?? EXIT_CLEAN_TIMEOUT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = await Promise.race([
      cleanEmptySessions(deps, "exit").then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), timeoutMs);
        timer.unref?.();
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
    if (timedOut) {
      deps.notice("清理空会话超时，放弃等待", "warn");
      deps.paint();
    }
  }
  if (deps.disposed()) return;
  const sessionId = deps.getState().activeSessionId ?? "";
  deps.dispose({
    exit: false,
    beforeClose: () => {
      if (!options.cleanCurrent || sessionId === "") return;
      const outcome = deleteSessionDir(sessionId);
      if (!outcome.ok) {
        deps.notice(`清理并退出：删除本会话失败：${outcome.reason}`, "error");
        process.stderr.write(
          `[tui] warn: 清理并退出删除本会话失败：${outcome.reason}\n`,
        );
      } else {
        deps.notice("已删除本会话的记录与历史", "success");
      }
      deps.paint();
    },
  });
  deps.exit(0);
}

/** 「重启 dsh」：写交接文件（启动器据此恢复会话）→ 释放句柄/恢复终端 → 以退出码 75 退出
 *  （跳过空会话清理）。`dispose` 必须 `exit:false`，否则 renderer.close 先按 0 退出。 */
export function quitRestart(deps: LifecycleDeps): void {
  const path = restartHandoffPath();
  const sessionId = deps.getState().activeSessionId ?? "";
  if (path !== undefined) {
    const outcome = writeRestartHandoff(path, sessionId);
    if (!outcome.ok) {
      process.stderr.write(
        `[tui] warn: 重启交接文件写入失败：${outcome.reason}\n`,
      );
    }
  }
  deps.dispose({ exit: false });
  deps.exit(75);
}
