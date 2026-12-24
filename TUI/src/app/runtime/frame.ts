// TUI/src/app/runtime/frame.ts — 绘制节律与滚动（标脏 + 一 tick 一帧）
//
// `paint()` 只标脏并排一次微任务冲刷；同一 tick 内多次标脏合并成一帧，
// `frameIntervalMs > 0` 时再按窗口末定时器压到目标帧率（事件洪峰不逐事件重绘）。
//
// 滚动按「段键 + 段内行」定位（与布局层的 `state.dialogueTop` / `activityTop` 同口径）：
// 位置用内容段身份表达，内容增删不会让画面跳行。

import type { Renderer, Size } from "../../renderer/index.ts";
import {
  buildFrame,
  type FrameBuildOutput,
  type FrameScrollReport,
  userRowJump,
  WINDOW_GROW_STEP,
} from "../layout.ts";
import { createLineTable, positionAt } from "../layout/pipeline/rows.ts";
import { MARKER_KEY } from "../layout/pipeline/rows.ts";
import { sectionGroupCount, sectionsOf } from "../layout/pipeline/frame.ts";
import type { AppState, StateAction } from "../state.ts";

/** 回合区一页滚动的行数（会话区用帧回填的可视高的一半）。 */
export const ACTIVITY_PAGE_LINES = 10;

/** 绘制循环依赖。 */
export interface FrameLoopOptions {
  renderer: Renderer;
  getState: () => AppState;
  dispatch: (action: StateAction) => void;
  /** 展示层符号归一（`/symbol-unify` on 且服务可用时返回函数；缺省原文透传） */
  normalize?: (() => ((text: string) => string) | undefined) | undefined;
  /** 跨帧帧率上限（ms）；0 = 立即出帧（测试与默认） */
  frameIntervalMs?: number | undefined;
  now?: (() => number) | undefined;
}

/** 绘制循环。 */
export interface FrameLoop {
  /** 标脏并排一次冲刷（同一 tick 合并） */
  paint(): void;
  /** 同步出帧（首帧 / 测试） */
  paintNow(): void;
  /** 强制整帧重绘（Ctrl+L；绕过变化行优化） */
  refresh(): void;
  /** 会话区滚动：正 = 上滚看更早 */
  scrollDialogue(delta: number): void;
  /** 回合区滚动：正 = 上滚看更早 */
  scrollActivity(delta: number): void;
  /** 会话区翻页（PgUp / PgDn）：按用户块跳上/下一条输入；无目标时退回半屏 */
  pageDialogue(dir: 1 | -1): void;
  /** 会话区翻到最旧（Home）：按本帧视口顶行号一次滚到 0 */
  scrollDialogueToOldest(): void;
  /** 回合区翻页（PgUp / PgDn）：按 Step 跳（会话区整 Turn、回合区整 Step 的等级错开）。 */
  pageActivity(dir: 1 | -1): void;
  /** 会话区半屏滚动（Ctrl+↑/↓；旧代 dialogueHalfPage 同口径） */
  scrollDialogueHalfPage(dir: 1 | -1): void;
  /** 回合区 Home：一次到顶，已到顶则无操作 */
  scrollActivityHome(): void;
  dispose(): void;
}

export function createFrameLoop(options: FrameLoopOptions): FrameLoop {
  const now = options.now ?? ((): number => Date.now());
  const interval = options.frameIntervalMs ?? 0;
  const report: FrameScrollReport = emptyReport();
  let reportState: AppState | null = null;
  let dirty = false;
  let scheduled = false;
  let frameTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFrameAt = 0;
  let disposed = false;

  const clearFrameTimer = (): void => {
    if (frameTimer !== null) {
      clearTimeout(frameTimer);
      frameTimer = null;
    }
  };

  /** 出帧并回填滚动报表（零额外排版：与帧同一次 layout） */
  const renderFrame = (): void => {
    const size: Size = options.renderer.getSize();
    const state = options.getState();
    const out: FrameBuildOutput = {};
    const rows = buildFrame(state, size, report, out, options.normalize?.());
    reportState = state;
    options.renderer.render(rows, out.sections, out.focus);
  };

  const flush = (): void => {
    scheduled = false;
    if (disposed || !dirty) return;
    if (interval > 0) {
      const wait = lastFrameAt + interval - now();
      if (wait > 0) {
        if (frameTimer === null) {
          frameTimer = setTimeout(() => {
            frameTimer = null;
            flush();
          }, wait);
        }
        return;
      }
    }
    // 贴底跟随时先按视口容量补窗：扩窗的 dispatch 会标脏，随后统一清脏只出一帧
    growDialogueToFill();
    dirty = false;
    renderFrame();
    lastFrameAt = now();
    if (dirty && !scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  };

  /** 当前 state 的滚动报表：状态变了就地补算一次（与出帧同口径） */
  const paneReport = (): FrameScrollReport => {
    const state = options.getState();
    if (reportState !== state) {
      buildFrame(state, options.renderer.getSize(), report);
      reportState = state;
    }
    return report;
  };

  /**
   * 贴底跟随时按视口容量自适应扩窗（旧代 `frame.ts:227-247` 口径：**还有空位就不折叠**）。
   *
   * 条件同时成立才继续补：仍在贴底（`dialogueTop === null`）、还有未物化的更早回合组、
   * 且会话区还没被内容填满（`dialogueMaxScroll === 0`）。每次补 `WINDOW_GROW_STEP` 组，
   * 就地重算报表判断是否装得下，直到装不下或全量物化——每轮至少推进一组，单调收敛。
   * 返回是否发生过扩窗（供调用方决定帧序，不参与判定）。
   */
  const growDialogueToFill = (): boolean => {
    let grew = false;
    for (let guard = 0; guard < 512; guard += 1) {
      const state = options.getState();
      if (state.dialogueTop !== null) break;
      const groups = sectionGroupCount(sectionsOf(state));
      if (state.windowGroups >= groups) break;
      if (paneReport().dialogueMaxScroll > 0) break;
      options.dispatch({
        type: "window-grow",
        groups: Math.min(groups, state.windowGroups + WINDOW_GROW_STEP),
      });
      grew = true;
    }
    return grew;
  };

  const scrollDialogue = (delta: number): void => {
    if (delta === 0) return;
    // 先扩窗、再按扩窗后的段表施加位移（旧代口径）：位置按段键表达，扩窗只在视口上方插段，
    // 画面不动，故位移量恒等于 delta（撞窗口顶那次只是多物化，不多滚）
    let r = paneReport();
    for (let guard = 0; delta > 0 && guard < 4; guard += 1) {
      const state = options.getState();
      if (state.windowGroups >= sectionGroupCount(sectionsOf(state))) break;
      const margin = Math.max(1, Math.floor(r.dialogueViewportH / 2));
      const needMore = r.dialogueTopIdx - delta < 0;
      const nearTop = r.dialogueTopIdx <= margin;
      if (!needMore && !nearTop) break;
      const before = r.dialogueTotal;
      options.dispatch({
        type: "window-grow",
        groups: state.windowGroups + WINDOW_GROW_STEP,
      });
      r = paneReport();
      if (r.dialogueTotal <= before) break;
    }
    const max = Math.max(0, r.dialogueMaxScroll);
    // 内容不足一屏：没有可滚动的行，保持跟随最新（不出假位置）
    if (max <= 0) return;
    const target = Math.min(Math.max(0, r.dialogueTopIdx - delta), max);
    if (target >= max) {
      options.dispatch({ type: "scroll-to-bottom" });
      return;
    }
    options.dispatch({
      type: "dialogue-scroll",
      top: positionAt(
        createLineTable(r.dialogueCounts),
        r.dialogueKeys,
        target,
      ),
      offset: Math.max(0, max - target),
    });
  };

  /** 会话区定位到指定顶行号（与 `scrollDialogue` 同一套段键与距底偏移口径）。 */
  const scrollDialogueTo = (target: number): void => {
    const r = paneReport();
    const max = Math.max(0, r.dialogueMaxScroll);
    const at = Math.max(0, Math.min(target, max));
    if (at >= max) {
      options.dispatch({ type: "scroll-to-bottom" });
      return;
    }
    options.dispatch({
      type: "dialogue-scroll",
      top: positionAt(createLineTable(r.dialogueCounts), r.dialogueKeys, at),
      offset: Math.max(0, max - at),
    });
  };

  const scrollActivity = (delta: number): void => {
    if (delta === 0) return;
    const r = paneReport();
    const max = Math.max(0, r.activityMaxScroll);
    if (max <= 0) return;
    const top = Math.max(0, Math.min(r.activityTopIdx ?? 0, max));
    const target = Math.min(Math.max(0, top - delta), max);
    if (target >= max) {
      options.dispatch({
        type: "activity-scroll",
        delta: 0,
        top: null,
        offset: 0,
      });
      return;
    }
    options.dispatch({
      type: "activity-scroll",
      delta: 0,
      top: positionAt(
        createLineTable(r.activityCounts ?? []),
        r.activityKeys ?? [],
        target,
      ),
      offset: max - target,
    });
  };

  return {
    paint(): void {
      if (disposed) return;
      dirty = true;
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(flush);
    },
    paintNow(): void {
      if (disposed) return;
      growDialogueToFill();
      dirty = false;
      clearFrameTimer();
      renderFrame();
      lastFrameAt = now();
    },
    refresh(): void {
      if (disposed) return;
      growDialogueToFill();
      dirty = false;
      clearFrameTimer();
      const size = options.renderer.getSize();
      const out: FrameBuildOutput = {};
      const rows = buildFrame(
        options.getState(),
        size,
        report,
        out,
        options.normalize?.(),
      );
      reportState = options.getState();
      options.renderer.refresh(rows, out.sections, out.focus);
      lastFrameAt = now();
    },
    scrollDialogue,
    scrollActivity,
    /** 会话区翻页（PgUp / PgDn）：按用户块跳上/下一条输入；窗口内无目标先扩窗（旧代口径） */
    pageDialogue(dir: 1 | -1): void {
      let r = paneReport();
      const jump = (): number | undefined =>
        userRowJump(
          r.dialogueUserRows,
          r.dialogueTopIdx,
          r.dialogueViewportH,
          r.dialogueTotal,
          dir,
        );
      let target = jump();
      for (
        let guard = 0;
        target === undefined && dir === 1 && guard < 4;
        guard += 1
      ) {
        const state = options.getState();
        if (state.windowGroups >= sectionGroupCount(sectionsOf(state))) break;
        const before = r.dialogueTotal;
        options.dispatch({
          type: "window-grow",
          groups: state.windowGroups + WINDOW_GROW_STEP,
        });
        r = paneReport();
        if (r.dialogueTotal <= before) break;
        target = jump();
      }
      if (target === undefined) {
        // PgDn 无下一条 → 回到底部跟随最新
        if (dir === -1) options.dispatch({ type: "scroll-to-bottom" });
        return;
      }
      scrollDialogueTo(target);
    },
    /** 会话区翻到最旧已加载内容（Home）：已到最旧则再物化一批并把视口钉回原内容行（旧代口径） */
    scrollDialogueToOldest(): void {
      const r = paneReport();
      const firstContent = ((): number => {
        const at = r.dialogueKeys.findIndex(
          (k) =>
            k !== "" &&
            k !== MARKER_KEY &&
            !/^(sep|step|blank|summary)@/.test(k),
        );
        return at >= 0 ? at : 0;
      })();
      if (r.dialogueTopIdx > firstContent) {
        scrollDialogueTo(firstContent);
        return;
      }
      const state = options.getState();
      if (state.windowGroups >= sectionGroupCount(sectionsOf(state))) return;
      const beforeTop = r.dialogueTopIdx;
      const beforeTotal = r.dialogueTotal;
      options.dispatch({
        type: "window-grow",
        groups: state.windowGroups + WINDOW_GROW_STEP,
      });
      const after = paneReport();
      const target = Math.min(
        after.dialogueMaxScroll,
        beforeTop + Math.max(0, after.dialogueTotal - beforeTotal),
      );
      scrollDialogueTo(target);
    },
    /** 回合区翻页（PgUp / PgDn）：按 Step 跳，与文档「会话区整 Turn、回合区整 Step」的层级错开一致 */
    pageActivity(dir: 1 | -1): void {
      const r = paneReport();
      const keys = r.activityKeys ?? [];
      const counts = r.activityCounts ?? [];
      if (keys.length === 0) return;
      const max = Math.max(0, r.activityMaxScroll);
      const table = createLineTable(counts);
      const cur = Math.max(0, Math.min(r.activityTopIdx ?? 0, max));
      // 当前所在段（按行号落段）
      let seg = keys.length - 1;
      for (let i = 0; i < keys.length; i += 1) {
        if (cur < (table.prefix[i] ?? 0)) {
          seg = i - 1;
          break;
        }
      }
      seg = Math.max(0, seg);
      const prefixOf = (index: number): string =>
        (keys[index] ?? "").split(":").slice(0, 2).join(":");
      const curPrefix = prefixOf(seg);
      let target: number | undefined;
      if (dir === 1) {
        for (let i = seg - 1; i >= 0; i -= 1) {
          if (prefixOf(i) !== curPrefix) {
            target = table.prefix[i] ?? 0;
            break;
          }
        }
        // 已在最旧 Step → 顶部
        if (target === undefined) target = 0;
      } else {
        for (let i = seg + 1; i < keys.length; i += 1) {
          if (prefixOf(i) !== curPrefix) {
            target = table.prefix[i] ?? 0;
            break;
          }
        }
        // 无下一个 Step → 跟随最新
        if (target === undefined) {
          options.dispatch({
            type: "activity-scroll",
            delta: 0,
            top: null,
            offset: 0,
          });
          return;
        }
      }
      if (target >= max) {
        options.dispatch({
          type: "activity-scroll",
          delta: 0,
          top: null,
          offset: 0,
        });
        return;
      }
      options.dispatch({
        type: "activity-scroll",
        delta: 0,
        top: positionAt(table, keys, target),
        offset: max - target,
      });
    },
    /** 会话区半屏滚动（Ctrl+↑/↓）：位移 = 可视行数一半，至少 1 行 */
    scrollDialogueHalfPage(dir: 1 | -1): void {
      const r = paneReport();
      scrollDialogue(dir * Math.max(1, Math.floor(r.dialogueViewportH / 2)));
    },
    /** 回合区 Home：一次到顶；已到顶则无操作（回合区不加载更旧历史） */
    scrollActivityHome(): void {
      const r = paneReport();
      const max = Math.max(0, r.activityMaxScroll);
      const cur = r.activityTopIdx ?? 0;
      if (r.activityKeys === undefined || r.activityKeys.length === 0) return;
      if (cur <= 0) return;
      options.dispatch({
        type: "activity-scroll",
        delta: 0,
        top: positionAt(
          createLineTable(r.activityCounts ?? []),
          r.activityKeys,
          0,
        ),
        offset: max,
      });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      dirty = false;
      clearFrameTimer();
    },
  };
}

function emptyReport(): FrameScrollReport {
  return {
    dialogueMaxScroll: 0,
    activityMaxScroll: 0,
    dialogueTotal: 0,
    dialogueCounts: [],
    dialogueKeys: [],
    dialogueTopIdx: 0,
    dialogueViewportH: 0,
    dialogueUserRows: [],
  };
}
