// TUI/src/app/index.ts — App 控制器（7a 最小闭环）
//
// 持显示状态（`AppState` + 节缓存）与 renderer，并把四块运行时拼起来：
//   runtime/events.ts   事件桥：宿主事件 → 状态 action + 块交付
//   runtime/frame.ts    绘制节律：标脏 + 一 tick 一帧、滚动定位
//   runtime/keys.ts     按键分派：编辑、提交、滚动、审批应答、退出
//   runtime/lifecycle.ts 启动、状态行节拍、幂等 dispose
//
// 插件入口（`TUI/src/main.ts`）只做「取宿主服务 → 建 App → 接事件 → 挂卸载」。

import type { KeyEvent, Renderer } from "../renderer/index.ts";
import type { DshEvent } from "./adapter/types/events.ts";
import {
  createApprovalBridge,
  createApprovalHistoryCache,
  registerApprovalObserver,
  type ApprovalBridge,
} from "./adapter/host-approval.ts";
import { HostEventNormalizer } from "./adapter/host-events.ts";
import { createSubmitter, type SubmitChannel } from "./adapter/host-session.ts";
import type { ApprovalOutcome } from "./adapter/types/session-events.ts";
import { frameGeometry } from "./layout/geometry.ts";
import { applyDelivery, createSections } from "./layout/pipeline/sections.ts";
import type { SectionsState } from "./layout/pipeline/sections.ts";
import type { BlockDelivery } from "./layout/pipeline/types.ts";
import { createEventBridge, type EventBridge } from "./runtime/events.ts";
import { createFrameLoop, type FrameLoop } from "./runtime/frame.ts";
import { handleKey } from "./runtime/keys.ts";
import {
  createLifecycle,
  createStatusTicker,
  formatClock,
  type Lifecycle,
  type StatusTicker,
} from "./runtime/lifecycle.ts";
import { initialState, reduceState } from "./state.ts";
import type { AppState, StateAction } from "./state.ts";

/** 连按两次 Ctrl+C 的判定窗口（ms）。 */
export const EXIT_CONFIRM_WINDOW_MS = 1500;

/** App 依赖：宿主侧只给「agent 句柄 + 服务惰读函数 + 渲染器」。 */
export interface AppDependencies {
  renderer: Renderer;
  /** 宿主 agent 句柄（结构面；缺失时提交返回 none 并提示） */
  agent?: unknown;
  /** 会话 id（装配完成后不会再变，7a 单会话） */
  sessionId?: string | undefined;
  /** `cBoundary` 服务惰读（缺失时审批面板照常，只是无历史上下文缓存） */
  boundary?: (() => unknown) | undefined;
  /** 审批超时时长（ms，缺省 60s） */
  approvalTimeoutMs?: number | undefined;
  /** 跨帧帧率上限（ms）；0/缺省 = 立即出帧 */
  frameIntervalMs?: number | undefined;
  now?: (() => number) | undefined;
  /** 状态行节拍间隔（ms，缺省 1000） */
  tickerIntervalMs?: number | undefined;
  /** 进程退出出口（测试注入；缺省 `process.exit`） */
  exit?: ((code: number) => void) | undefined;
  /** 初始状态覆盖（测试用，缺省 `initialState()`） */
  initialState?: AppState | undefined;
}

/** App 控制器。 */
export class App {
  readonly #renderer: Renderer;
  readonly #now: () => number;
  readonly #normalizer: HostEventNormalizer;
  readonly #bridge: EventBridge;
  readonly #submitter: ReturnType<typeof createSubmitter>;
  readonly #approval: ApprovalBridge;
  readonly #frameLoop: FrameLoop;
  readonly #lifecycle: Lifecycle;
  readonly #ticker: StatusTicker;
  readonly #exit: (code: number) => void;
  #state: AppState;
  #sections: SectionsState;
  #lastInterruptAt = Number.NEGATIVE_INFINITY;
  #unsubscribe: (() => void)[] = [];

  constructor(deps: AppDependencies) {
    this.#renderer = deps.renderer;
    this.#now = deps.now ?? ((): number => Date.now());
    this.#exit = deps.exit ?? ((code: number): void => void process.exit(code));
    let state = deps.initialState ?? initialState();
    const sessionId = deps.sessionId;
    if (sessionId !== undefined && sessionId !== "") {
      state = reduceState(state, {
        type: "session-identify",
        id: sessionId,
        title: "",
      });
    }
    this.#sections = createSections();
    state = reduceState(state, {
      type: "pipeline-state",
      pipeline: this.#sections,
    });
    this.#state = state;

    this.#submitter = createSubmitter(deps.agent);
    this.#normalizer = new HostEventNormalizer({
      activeSessionId: () => this.#state.activeSessionId,
    });
    const history = createApprovalHistoryCache();
    const boundary = deps.boundary;
    if (boundary !== undefined) {
      const off = registerApprovalObserver(boundary(), history);
      this.#unsubscribe.push(off);
    }
    this.#approval = createApprovalBridge({
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { timeoutMs: deps.approvalTimeoutMs }),
      history,
      now: this.#now,
      emit: (event) => this.applyEvent(event),
    });
    this.#bridge = createEventBridge({
      dispatch: (action) => this.dispatch(action),
      applyDelivery: (delivery) => this.#applyDelivery(delivery),
      now: this.#now,
      ...(deps.approvalTimeoutMs === undefined
        ? {}
        : { approvalTimeoutMs: deps.approvalTimeoutMs }),
    });
    this.#frameLoop = createFrameLoop({
      renderer: deps.renderer,
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      ...(deps.frameIntervalMs === undefined
        ? {}
        : { frameIntervalMs: deps.frameIntervalMs }),
      now: this.#now,
    });
    this.#ticker = createStatusTicker({
      tick: (now) =>
        this.dispatch({ type: "status", status: { time: formatClock(now) } }),
      ...(deps.tickerIntervalMs === undefined
        ? {}
        : { intervalMs: deps.tickerIntervalMs }),
      now: this.#now,
    });
    this.#lifecycle = createLifecycle({
      renderer: deps.renderer,
      onStart: () => this.#start(),
      onStop: () => this.#stop(),
    });
  }

  /** 当前显示状态（测试与调试只读）。 */
  get state(): AppState {
    return this.#state;
  }

  /** 当前节缓存（内容真源；测试只读）。 */
  get sections(): SectionsState {
    return this.#sections;
  }

  start(): void {
    this.#lifecycle.start();
  }

  /** 幂等收尾：`exit: false` = 只恢复终端（宿主卸载 / 插件重载） */
  dispose(options?: { exit?: boolean }): void {
    this.#lifecycle.dispose(options);
  }

  /** 立即出帧（首帧 / 测试）。 */
  paintNow(): void {
    this.#frameLoop.paintNow();
  }

  /** 全帧重绘（Ctrl+L）。 */
  refresh(): void {
    this.#frameLoop.refresh();
  }

  /** 状态写入的唯一漏斗：reducer + 标脏。 */
  dispatch(action: StateAction): void {
    this.#state = reduceState(this.#state, action);
    this.#frameLoop.paint();
  }

  /** 归一化事件入口（宿主 `session/event` 展开后逐条进）。 */
  applyEvent(event: DshEvent): void {
    this.#bridge.onEvent(event);
  }

  /** 宿主 `session/event`（`(session, event)` 两参）。 */
  onSessionEvent(session: unknown, event: unknown): void {
    for (const normalized of this.#normalizer.onSessionEvent(session, event)) {
      this.applyEvent(normalized);
    }
  }

  /** 宿主 `agent/assistant-stream`（流式增量）。 */
  onAssistantFrame(payload: unknown): void {
    for (const normalized of this.#normalizer.onAssistantFrame(payload)) {
      this.applyEvent(normalized);
    }
  }

  /** 宿主 `agent/status`。 */
  onAgentStatus(payload: unknown): void {
    const event = this.#normalizer.onAgentStatus(payload);
    if (event !== undefined) this.applyEvent(event);
  }

  /** 提交当前输入（agent 空闲 → 一轮消息；繁忙排队留 7b）。 */
  submit(): SubmitChannel {
    const text = this.#state.inputText;
    if (text.trim() === "") return "none";
    this.dispatch({ type: "input-history", action: "push" });
    this.dispatch({ type: "input", text: "", cursor: 0 });
    this.#bridge.onUserSubmit(text);
    const channel = this.#submitter.submit(text);
    if (channel === "none") {
      this.dispatch({
        type: "notice",
        text: "消息未发出：宿主 agent 不可用",
        tone: "warn",
      });
    }
    return channel;
  }

  /** 按键入口（renderer 与测试共用）。 */
  handleKey(key: KeyEvent): void {
    handleKey(key, {
      getState: () => this.#state,
      dispatch: (action) => this.dispatch(action),
      submit: () => void this.submit(),
      refresh: () => this.refresh(),
      scrollDialogue: (delta) => this.#frameLoop.scrollDialogue(delta),
      scrollActivity: (delta) => this.#frameLoop.scrollActivity(delta),
      pageDialogue: (dir) => this.#frameLoop.pageDialogue(dir),
      pageActivity: (dir) => this.#frameLoop.pageActivity(dir),
      answerApproval: (allow) => this.#answerApproval(allow),
      closeApproval: () => this.#closeApproval(),
      requestExit: () => this.#requestExit(),
    });
    // 按键后立即出帧：同 tick 的微任务合并仍然生效，视觉上无延迟
    this.#frameLoop.paint();
  }

  /** 审批面板文案（调试与测试只读；面板数据来自 `approval/request` 事件） */
  approvalPrompt(): string | undefined {
    return this.#state.approval?.prompt;
  }

  /** 宿主 `approval/request` waterfall 应答者（插件入口注册用）。 */
  approvalAnswerer(
    request: unknown,
    next: () => Promise<ApprovalOutcome>,
  ): Promise<ApprovalOutcome> {
    return this.#approval.answerer(request, next);
  }

  #applyDelivery(delivery: BlockDelivery): void {
    this.#sections = applyDelivery(this.#sections, delivery);
    this.#state = reduceState(this.#state, {
      type: "pipeline-state",
      pipeline: this.#sections,
    });
  }

  #start(): void {
    this.#renderer.onKey((key: KeyEvent) => this.handleKey(key));
    this.#renderer.onResize(() => this.#frameLoop.paint());
    const cwd = process.cwd();
    if (cwd !== "") {
      this.#state = reduceState(this.#state, {
        type: "status",
        status: { cwd: shortenHome(cwd) },
      });
    }
    this.#ticker.start();
    this.#frameLoop.paintNow();
  }

  #stop(): void {
    this.#ticker.stop();
    this.#frameLoop.dispose();
    this.#approval.dispose();
    this.#normalizer.setActiveSession();
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
  }

  #answerApproval(allow: boolean): void {
    const id = this.#state.approval?.id;
    if (id === undefined) return;
    this.#approval.approve(id, allow);
    this.dispatch({ type: "approval", approval: null });
  }

  #closeApproval(): void {
    const id = this.#state.approval?.id;
    if (id === undefined) return;
    this.#approval.cancel(id);
    this.dispatch({ type: "approval", approval: null });
  }

  /** Ctrl+C 连按两次退出（本段不弹确认面板）。 */
  #requestExit(): void {
    const now = this.#now();
    if (now - this.#lastInterruptAt > EXIT_CONFIRM_WINDOW_MS) {
      this.#lastInterruptAt = now;
      this.dispatch({
        type: "notice",
        text: "再按一次 Ctrl+C 退出",
        tone: "warn",
      });
      return;
    }
    this.dispose({ exit: true });
    this.#exit(0);
  }
}

/** 当前目录的展示值：家目录前缀缩成 `~`（状态行宽度有限）。 */
export function shortenHome(cwd: string, home = process.env["HOME"]): string {
  if (home === undefined || home === "" || !cwd.startsWith(home)) return cwd;
  return "~" + cwd.slice(home.length);
}

/** 帧几何只读快照（调试 / 测试；与布局层同源，不重复算术） */
export function frameMetricsOf(
  state: AppState,
  size: { cols: number; rows: number },
): {
  contentTopH: number;
  footerHeight: number;
  statusHeight: number;
} {
  const geom = frameGeometry(state, size);
  return {
    contentTopH: geom.contentTopH,
    footerHeight: geom.footerHeight,
    statusHeight: geom.statusHeight,
  };
}
