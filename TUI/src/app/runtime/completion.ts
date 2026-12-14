// TUI/src/app/runtime/completion.ts — 输入补全的按键语义与 `@` 提及的异步调度
//
// 候选判定与排序在 `commands.ts`（命令 token）与 `file-mention.ts`（活动 `@` token）的纯函数里，
// 渲染在 `components/CommandCompletion.ts`（`buildFrame` 已调起）；本文件只管两件有副作用的事：
//   1. Tab / ↑↓ 的「接受 / 移动」落地（写回输入区或候选焦点）；
//   2. `@` 提及候选的请求调度：60ms 去抖 + 在途取消 + token 变化才重发（迟到的回执由
//      `state/panels.ts` 的 `fillFileCompletion` 按 token 丢弃）。

import type { Size } from "../../renderer/index.ts";
import type { ActiveAtToken } from "../file-mention.ts";
import { mentionInsertText, replaceActiveToken } from "../file-mention.ts";
import { listFileCandidates } from "../adapter/host-files.ts";
import { frameGeometry } from "../layout/geometry.ts";
import type { AppState, CompletionState, StateAction } from "../state.ts";

/** `@` 提及候选的去抖窗口（ms）：连续输入合并成一次查询。 */
export const MENTION_DEBOUNCE_MS = 60;

/** 补全面板可显示的候选行数（回合区可视行 - 标题行；与 `CommandCompletion` 渲染同口径）。 */
export function completionVisibleRows(state: AppState, size: Size): number {
  return Math.max(1, frameGeometry(state, size).activityH - 1);
}

/** 补全接受的副作用出口（App 注入）。 */
export interface CompletionHost {
  dispatch(action: StateAction): void;
}

/** 文件候选分支的窄化类型。 */
type FileCompletion = Extract<CompletionState, { kind: "file" }>;

/**
 * 接受文件提及候选（Tab）：按活动 token 的 prefix **就地**替换，`@` 前后正文原样保留。
 * 文件补尾随空格收尾该提及；目录不加空格、引号保持打开，面板由输入重算自动续开到下一级。
 * 路径无法安全表示（控制字符 / 内嵌引号）时不插入、不改输入。
 */
function acceptFileMention(
  state: AppState,
  size: Size,
  completion: FileCompletion,
  host: CompletionHost,
): void {
  const visible = Math.min(
    completion.items.length,
    completionVisibleRows(state, size),
  );
  const item =
    completion.items[Math.min(completion.index, Math.max(0, visible - 1))];
  if (item === undefined) return;
  const insert = mentionInsertText(item, completion.token.quoted);
  if (insert === undefined) return;
  const { text, cursor } = replaceActiveToken(
    state.inputText,
    state.inputCursor,
    completion.token.prefix,
    insert,
  );
  host.dispatch({ type: "input", text, cursor });
}

/**
 * 接受当前候选（Tab）：候选面板不提交、不关闭——命令候选写入后输入已是 `/name `，
 * 候选按输入重算自动收起；文件候选同理（写入后 token 变化）。
 */
export function acceptCompletion(
  state: AppState,
  size: Size,
  host: CompletionHost,
): void {
  const completion = state.completion;
  if (completion === null) return;
  if (completion.kind === "file") {
    acceptFileMention(state, size, completion, host);
    return;
  }
  // 可视行之外的候选已被渲染丢弃，焦点导航也限制在可视范围内（同口径取焦点项）
  const visible = Math.min(
    completion.items.length,
    completionVisibleRows(state, size),
  );
  const item =
    completion.items[Math.min(completion.index, Math.max(0, visible - 1))];
  if (item === undefined) return;
  // 只替换末段 token，前面的命令名与子命令原样保留：一级补全得 `/name `，
  // 二级起得 `/flow list `（`cCommand.completions()` 的子命令投影）。
  const head = state.inputText.replace(/\S*$/, "");
  const prefix = head === "" ? (state.inputMode === "slash" ? "" : "/") : head;
  const text = prefix + item.name + " ";
  host.dispatch({ type: "input", text, cursor: text.length });
}

/** 候选焦点移动（正 = 下移 / 负 = 上移）：不循环，夹在回合区可视候选范围内。 */
export function moveCompletionFocus(
  state: AppState,
  size: Size,
  delta: number,
  host: CompletionHost,
): void {
  host.dispatch({
    type: "completion-move",
    delta,
    max: completionVisibleRows(state, size),
  });
}

/** 两个活动 token 是否等价（等价 = 同一 token 的重绘，不重发查询）。 */
function sameToken(
  left: ActiveAtToken | undefined,
  right: ActiveAtToken | undefined,
): boolean {
  if (left === undefined || right === undefined) return false;
  return (
    left.prefix === right.prefix &&
    left.query === right.query &&
    left.quoted === right.quoted
  );
}

/** `@` 提及请求调度依赖。 */
export interface MentionSchedulerOptions {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** `ctx.get("fileReferences")` 惰读（缺失 = 服务未挂载 → 提议面板不产生候选） */
  read: () => unknown;
  /** 目标 agent（宿主 `Agent`；服务侧据此限定工作区） */
  agent: () => unknown;
  /** 去抖窗口（测试注入；缺省 60ms） */
  debounceMs?: number | undefined;
}

/** `@` 提及请求调度句柄。 */
export interface MentionScheduler {
  /** 每次状态变更后调用：file 类候选的 token 变了才排一次查询 */
  sync(prev: AppState | null): void;
  /** 取消排队与在途请求（面板收起 / 切类 / 收尾） */
  cancel(): void;
  dispose(): void;
}

/**
 * 建 `@` 提及请求调度器。
 *
 * 单飞：新 token 到来先取消上一轮（清定时器 + abort 在途请求），再排 60ms 去抖查询；
 * 回执经 `completion-data` 回填，token 已变则由状态层丢弃。服务未挂载时整条链路静默降级
 * （`fileMentionAvailable=false` 时状态层根本不产生 file 类候选）。
 */
export function createMentionScheduler(
  options: MentionSchedulerOptions,
): MentionScheduler {
  const debounceMs = options.debounceMs ?? MENTION_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: AbortController | null = null;
  let disposed = false;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (inflight !== null) {
      inflight.abort();
      inflight = null;
    }
  };

  return {
    sync(prev: AppState | null): void {
      if (disposed) return;
      const completion = options.getState().completion;
      if (completion === null || completion.kind !== "file") {
        cancel();
        return;
      }
      const previous = prev?.completion;
      const before =
        previous !== null && previous !== undefined && previous.kind === "file"
          ? previous.token
          : undefined;
      if (sameToken(before, completion.token)) return;
      const token = completion.token;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        if (disposed) return;
        const controller = new AbortController();
        inflight = controller;
        void listFileCandidates({
          service: options.read(),
          agent: options.agent(),
          query: token.query,
          signal: controller.signal,
        })
          .then((items) => {
            if (inflight === controller) inflight = null;
            if (disposed) return;
            options.dispatch({ type: "completion-data", token, items });
          })
          .catch(() => {
            if (inflight === controller) inflight = null;
          });
      }, debounceMs);
      // 不阻止进程退出（测试与真实终端一致）
      (timer as { unref?: () => void }).unref?.();
    },
    cancel,
    dispose(): void {
      disposed = true;
      cancel();
    },
  };
}

/** 候选为空（首帧未回填）时也显示面板——面板承载在回合区，不占输入区。 */
