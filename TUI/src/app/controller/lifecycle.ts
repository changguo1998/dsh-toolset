// TUI/src/app/controller/lifecycle.ts — 运行期节拍、命令目录同步、空会话清理与退出链（自 App 控制器搬出, 行为不变）
//
// 职责: 运行中闪烁一拍、宿主命令目录同步、启动/退出阶段的空会话清理、审批面板答复、
//   以及 Ctrl+C 双击 → 退出确认面板 → 完成退出 / 重启的动作链。
// 边界: 启动装配（`#start`）与收尾释放（`#stop`）留在控制器 —— 它们直接接 renderer / frameLoop /
//   各探针与定时器, 属装配面; 本文件只经 `LifecycleDeps` 的结构面做事。

import {
  EXIT_CONFIRM_CANCEL_LABEL,
  EXIT_CONFIRM_CLEAN_LABEL,
  EXIT_CONFIRM_EXIT_LABEL,
  EXIT_CONFIRM_PANEL_ID,
  EXIT_CONFIRM_RESTART_LABEL,
  CTRL_C_DOUBLE_MS,
  restartHandoffPath,
  writeRestartHandoff,
} from "../adapter/exit-guards.ts";
import { deleteSessionDir } from "../adapter/session-records.ts";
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
  /** `cCommand` 服务惰读（命令目录）。 */
  readonly cCommand: (() => unknown) | undefined;
  readonly approval: {
    approve(id: string, allow: boolean): void;
    cancel(id: string): void;
  };
  /** `session.autoCleanEmpty`：启动与优雅退出时清理空会话。 */
  readonly autoCleanEmpty: boolean;
  /** 已进入收尾（退出链中途不再继续）。 */
  disposed(): boolean;
  /** 释放渲染器与句柄（控制器实现；`exit: true` 时不打印收尾提示）。 */
  dispose(options?: { exit?: boolean }): void;
  exit(code: number): void;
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
 * 宿主命令目录 → `state.registryCommands`（补全候选的宿主侧来源，`/help` 也用）。
 *
 * 取 `cCommand.completions()` 的顶层投影（`name` + `description`）：本代不再自己维护全量命令清单，
 * 各插件登记什么就补什么。服务缺失 / 形状不符时告警一次并留空（本地命令仍可补全）。
 */
export function syncCommandCatalog(deps: LifecycleDeps): void {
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
      `命令目录读取失败（补全只留本地命令）：${String(error instanceof Error ? error.message : error)}`,
    );
    return;
  }
  if (!Array.isArray(nodes)) {
    deps.warnOnce("catalog-shape", "cCommand.completions() 回执不是数组，忽略");
    return;
  }
  const commands: CommandCandidate[] = [];
  for (const node of nodes) {
    if (node === null || typeof node !== "object") continue;
    const record = node as Record<string, unknown>;
    const name = record["name"];
    const description = record["description"];
    if (typeof name !== "string" || name === "") continue;
    commands.push({
      name,
      desc: typeof description === "string" ? description : "",
    });
  }
  deps.dispatch({ type: "command-catalog", commands });
}

/**
 * 空会话清理（旧代同口径）：判据 `startupCleanableIds`（已持久化 + 非 live + 非当前 +
 * 无用户消息），删除用 `deleteSessionDir`（单段 id + realpath 包含性校验）。
 * 启动阶段结果走 notice；退出阶段先渲染提示再等清理完成。
 */
export async function cleanEmptySessions(
  deps: LifecycleDeps,
  phase: "startup" | "exit",
): Promise<void> {
  const query = deps.sessionQuery?.() as
    { listSessions?: () => Promise<readonly unknown[]> } | undefined;
  if (query === undefined || typeof query.listSessions !== "function") return;
  let records: readonly { id?: string }[];
  try {
    records = (await query.listSessions()) as readonly { id?: string }[];
  } catch {
    return;
  }
  const live = new Set<string>();
  const sessions = deps.sessions?.() as
    { list?: () => readonly { sessionId?: string }[] } | undefined;
  for (const entry of sessions?.list?.() ?? []) {
    if (typeof entry.sessionId === "string") live.add(entry.sessionId);
  }
  const activeSessionId = deps.getState().activeSessionId;
  const ids = startupCleanableIds(
    records as Parameters<typeof startupCleanableIds>[0],
  ).filter((id: string) => id !== activeSessionId && !live.has(id));
  if (ids.length === 0) return;
  if (phase === "exit") {
    // 退出阶段：进度上屏（回合区 notice + 立即一帧），绝不裸写 stderr 到输入区
    deps.notice(`正在清理 ${ids.length} 个空会话…`, "info");
    deps.paint();
  }
  let removed = 0;
  for (const id of ids) {
    if (deleteSessionDir(id).ok) removed += 1;
  }
  if (removed === 0) return;
  if (phase === "exit") {
    deps.notice(`已清理 ${removed} 个空会话`, "success");
    deps.paint();
    return;
  }
  deps.notice(`已自动清理 ${removed} 个空会话`, "success");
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

/** 退出确认面板（合成问答面板）：取消 / 退出 / 清理并退出 / [重启]（旧代同序同文案） */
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
 * 退出流程（旧代同口径）：先跑退出阶段空会话清理并**把进度渲染到回合区**（不是裸写
 * stderr），清理完成后再释放句柄与渲染器；`cleanCurrent` 时随后删本会话目录。
 */
export async function finishExit(
  deps: LifecycleDeps,
  options: { cleanCurrent: boolean },
): Promise<void> {
  if (deps.disposed()) return;
  if (deps.autoCleanEmpty) await cleanEmptySessions(deps, "exit");
  if (deps.disposed()) return;
  const sessionId = deps.getState().activeSessionId ?? "";
  deps.dispose({ exit: true });
  if (options.cleanCurrent && sessionId !== "") {
    const outcome = deleteSessionDir(sessionId);
    if (!outcome.ok) {
      process.stderr.write(`[tui] warn: 清理会话失败：${outcome.reason}\n`);
    }
  }
  deps.exit(0);
}

/** 「重启 dsh」：写交接文件（启动器据此恢复会话）→ 退出码 75 → 跳过清理 */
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
  deps.dispose({ exit: true });
  deps.exit(75);
}
