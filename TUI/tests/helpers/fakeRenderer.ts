// TUI/tests/helpers/fakeRenderer.ts — 测试用注入型 renderer（不连真终端）
//
// 只实现 App 用到的公共 API：render / refresh / onKey / emitKey / onResize /
// getSize / setTheme / close；记录帧、按键回调与 close 参数，供断言。

import type {
  FrameFocus,
  FrameRow,
  FrameSection,
  KeyEvent,
  Renderer,
  Size,
} from "../../src/renderer/index.ts";
import type { ThemeId } from "../../src/renderer/theme.ts";

/** 记录一帧的内容与段表。 */
export interface FrameRecord {
  rows: FrameRow[];
  sections?: FrameSection[] | undefined;
  focus?: FrameFocus | undefined;
  refresh: boolean;
}

/** close 调用参数记录（`undefined` = 默认退出语义）。 */
export interface CloseRecord {
  exit?: boolean | undefined;
}

export interface FakeRenderer extends Renderer {
  readonly frames: FrameRecord[];
  readonly closeCalls: CloseRecord[];
  /** setTheme 收到过的主题 id（按调用序；启动同步与 /theme 切换都记在这里） */
  readonly themeIds: ThemeId[];
  /** 已注册的按键回调数（App 启动后应为 1） */
  keyHandlers(): number;
  /** 尺寸注入（滚动测试用） */
  resize(cols: number, rows: number): void;
  /** 帧文本（逐行去样式，便于断言） */
  frameTexts(): string[];
}

export function createFakeRenderer(
  size: Size = { cols: 80, rows: 24 },
): FakeRenderer {
  let current: Size = { ...size };
  const frames: FrameRecord[] = [];
  const closeCalls: CloseRecord[] = [];
  const themeIds: ThemeId[] = [];
  const keyCbs = new Set<(key: KeyEvent) => void>();
  const resizeCbs = new Set<(cols: number, rows: number) => void>();
  return {
    frames,
    closeCalls,
    themeIds,
    render(rows, sections, focus): void {
      frames.push({ rows, sections, focus, refresh: false });
    },
    refresh(rows, sections, focus): void {
      frames.push({ rows, sections, focus, refresh: true });
    },
    onKey(cb): void {
      keyCbs.add(cb);
    },
    emitKey(key): void {
      for (const cb of keyCbs) cb(key);
    },
    onResize(cb): void {
      resizeCbs.add(cb);
    },
    getSize(): Size {
      return current;
    },
    setTheme(id: ThemeId): void {
      themeIds.push(id);
    },
    close(options): void {
      closeCalls.push(options === undefined ? {} : { exit: options.exit });
    },
    keyHandlers(): number {
      return keyCbs.size;
    },
    resize(cols, rows): void {
      current = { cols, rows };
      for (const cb of resizeCbs) cb(cols, rows);
    },
    frameTexts(): string[] {
      const last = frames[frames.length - 1];
      if (last === undefined) return [];
      return last.rows.map((row) =>
        row.segments.map((seg) => seg.text).join(""),
      );
    },
  };
}
