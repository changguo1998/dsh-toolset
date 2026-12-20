// TUI/src/app/adapter/types/session.ts — 历史会话记录、查询与标题面

/** 单条历史会话记录（宿主 @deepseek-ai/dsh-session-query SessionRecord 的归一化面） */
export interface SessionInfo {
  id: string;
  /** 创建时间（Unix 毫秒） */
  createdAt: number;
  /** 编辑时间（Unix 毫秒；TUI#1）：会话日志末条事件 `time`（listEvents），
   *  缺失/读取失败回退 `createdAt`。列表与「最近退出」选择一律按它从晚到早。 */
  updatedAt?: number | undefined;
  /** 会话启动时工作目录（列表展示用） */
  cwd?: string | undefined;
  /** 是否 live 会话（内存 store 中）：当前活跃标 [当前]、其余 live 标 [不可续] 不可选中 */
  live: boolean;
  /** 是否当前活跃 live 会话（adapter 视角权威：初始 opts.sessionId、resume 后切换）；
   *  列表行标记 [当前] */
  current?: boolean | undefined;
  /** 是否已持久化到磁盘 */
  persisted: boolean;
  /** 空会话（persisted 且从未有用户消息）：供列表标注与“清理空会话”的计数与范围判定；
   *  读取面不可用或未判定时省略（不臆断为空） */
  isEmpty?: boolean | undefined;
  /** surface 探针确认「已有用户消息」（TUI#23）：`false` = 读取面可读且确无用户消息
   *  （刚起的新会话）；`true` / 省略 = 有内容或未判定（保守视为已使用）。
   *  `/continue` 用它区分「用过的当前会话」与「刚起的新会话」。 */
  hasPrompt?: boolean | undefined;
  /** 会话标题：官方 session/title 事件标题，缺失时本地兜底（首条用户消息前 30 字符）；
   *  两者皆无 → 省略（列表渲染占位（新会话）） */
  title?: string | undefined;
}

/** 删除会话结果：ok=false 时 reason 为可见失败原因（不可删 / 未找到 / 越界 / IO 失败） */
export type SessionDeleteResult = { ok: true } | { ok: false; reason: string };

/** 历史会话只读表面的归一化消息。
 *  - `user` / `assistant`：正文消息；
 *  - `step`（P9）：按 step 折叠的**工具概要行**，text 形如
 *    `22:31:05 #3`（旧版折叠成 `read ×2, bash ×1` 概要行的做法已下线）；
 *    无工具调用的 step 不产出行，参数摘要/结果详情/thinking 均不还原；
 *  - `notice`（TUI#17）：插件注入消息 `source.form:'notice'` 的**一行摘要**（summary，
 *    缺失时取正文首行）——渲染为单行提示，不展开、不占用户消息块。 */
export interface HistoryMessage {
  role: "user" | "assistant" | "step" | "notice" | "tool";
  text: string;
  /** 宿主回合号（转录事件自带）：恢复路径保留宿主索引用，缺省 = 该事件无回合标记 */
  turn?: number;
  /**
   * 用户块终态（BACKLOG「恢复的会话记录也保留用户块终态符号」）：按该回合 `turn/end` 的
   * reason 读回（`normalizeHistoryMessages` 建 (turn → status) 映射后落到**该回合最后一个**
   * 用户消息上），与实时路径 `sections.ts` 的 `userStatusOfReason` 同口径（completed →
   * `success` / aborted → `aborted` / error → `failure`，其余原因不落终态）。
   */
  status?: "success" | "failure" | "aborted";
  /**
   * 被 steer 续接过的用户块（BACKLOG #23②）：宿主在 step 边界认领 steer 时摘除排队项
   * （`agent/inbox/spliced` 的 `removedCount > 0 && target === "next-step"`）→ 恢复时给
   * **上一条用户消息**打此标；渲染为永久 `←`（不随终态覆盖，与实时路径同口径）。
   */
  steerContinued?: boolean;
}

/** 单个历史会话的只读表面视图（归一化后的消息列表） */
export interface SessionSurfaceView {
  sessionId: string;
  messages: HistoryMessage[];
}

/** 宿主会话标题服务结构面（ctx.get('sessionTitle')，@deepseek-ai/dsh-session-title）；
 *  rename 首参为 **live Session 对象**（非 id 字符串），返回快照；服务缺失时 /rename 提示不可用。 */
/** 宿主会话标题快照结构面（`sessionTitle.rename` 返回；TUI 不解释内部结构，只看调用是否抛错） */
export interface SessionTitleSnapshotLike {
  title?: string;
}

/** live Session 句柄：对 TUI 不透明（不读任何字段），仅原样透传给宿主服务。 */
export type LiveSessionHandle = Record<string, unknown>;

/** 标题路由（宿主 `SessionTitleModelIdentity` 的结构面，只取两项） */
export interface SessionTitleRouteLike {
  provider: string;
  model: string;
}

/** 标题 provider 的入模人消息（宿主 `SessionTitleUserMessage` 的结构面） */
export interface SessionTitleUserMessageLike {
  /** 源 `user/message` 事件 seq */
  seq: number;
  /** 该消息的正文文本 */
  text: string;
}

/** 宿主标题 provider 请求（`SessionTitleProviderRequest` 的结构面，只取本包用到的字段） */
export interface SessionTitleProviderRequestLike {
  /** live Session（只读 id 与 requestHeader；其余原样透传） */
  session?:
    | {
        id?: unknown;
        requestHeader?(): unknown;
      }
    | undefined;
  /** 本次修订可见的全部人消息（升序 seq） */
  messages?: readonly SessionTitleUserMessageLike[] | undefined;
  /** 已记录的会话主请求路由；缺失时按 `session.requestHeader().config` 回退 */
  route?: SessionTitleRouteLike | undefined;
  /** 调用时的当前标题快照（据它做「标题未变」去重） */
  currentTitle?: { title?: string | undefined } | undefined;
  /** 宿主取消信号（透传给 helper） */
  signal?: AbortSignal | undefined;
}

/** 宿主标题 provider 结果（`SessionTitleProviderResult` 的结构面） */
export interface SessionTitleProviderResultLike {
  /** 标题正文（宿主会按 maxTitleBytes 再裁剪） */
  title: string;
  /** 本次结果实际使用的人消息 seq（必须是请求 messages 的有序非空子集） */
  messageSeqs: readonly number[];
  /** 实际使用的辅助模型路由 */
  model?: SessionTitleRouteLike | undefined;
}

/** 宿主标题 provider（注册进 `sessionTitle.register` 的形态） */
export interface SessionTitleProviderLike {
  /** 稳定 provider id */
  id: string;
  /** 自动生成节奏（`all-prompts`：每条真实用户消息后调度一次） */
  automatic: "first-prompt" | "all-prompts";
  /** 产出一次标题修订 */
  generate(
    request: SessionTitleProviderRequestLike,
  ): Promise<SessionTitleProviderResultLike>;
}

export interface SessionTitleLike {
  /** 首参为 live Session 对象（见 LiveSessionHandle） */
  rename?(session: LiveSessionHandle, title: string): SessionTitleSnapshotLike;
  /** 注册唯一标题 provider（宿主只允许一个；已有注册时抛 `already registered`） */
  register?(provider: unknown): unknown;
}

/** 宿主会话只读数据（rc.4 `ReadonlySessionData` 的结构面；只取 `/fork` 用到的字段）。
 *  `seq` 为下一个事件序号（= 事件数；空日志 0），故最后事件 seq = `seq - 1`；
 *  `fork` 的 `at` 必填且含端点 `[0..at]`，返回可写子数据交 `agents.createFromData`。 */
export interface ReadonlySessionDataLike {
  readonly seq: number;
  fork(
    childId: string,
    options: { readonly at: number; readonly meta?: Record<string, unknown> },
  ): Promise<ForkSessionDataLike>;
}

/** `/fork` 产出的可写子会话数据（rc.4 `SessionData` 的最小子集；失败兜底关闭用）。 */
export interface ForkSessionDataLike {
  close?(): Promise<void> | void;
}

/** live 会话句柄（`sessions.get` 的返回值）：rc.4 `Session` 没有 `events` 属性，
 *  历史 / notice 读取经 `readEvents()` 取异步不可变快照，分叉源数据经 `readonlyView()` 取得。 */
export interface LiveSessionLike {
  id: string;
  /** rc.4 事件读面：异步不可变快照（含内存中尚未落盘的事件）；缺失或读取失败时回落持久读取面 */
  readEvents?(): Promise<readonly Record<string, unknown>[]>;
  /** rc.4 只读数据视图（`ReadonlySessionData`） */
  readonlyView?(): ReadonlySessionDataLike;
}

/** 宿主会话存储服务结构面（ctx.get('sessions')，dsh-session-store SessionStore）。
 *  rc.4 已删除 `SessionStore.fork`；分叉改为读取 live 会话 `readonlyView()` 后经
 *  `ReadonlySessionData.fork` + `agents.createFromData` 完成（见 `panels.ts`）。 */
export interface SessionStoreLike {
  get(sessionId: string): LiveSessionLike | undefined;
}

/** 宿主会话查询服务结构面（ctx.get('sessionQuery')，@deepseek-ai/dsh-session-query；契约见 docs/host/DSH-CTX-API.md） */
export interface SessionQueryLike {
  listSessions(): Promise<
    readonly {
      /** 会话头：`origin` 为宿主 `SessionOrigin`（`side` 在历史列表过滤；`rewind` 保留） */
      header: {
        id: string;
        createdAt: number;
        cwd?: string;
        origin?: unknown;
      };
      live: boolean;
      persisted: boolean;
    }[]
  >;
  /** 完整原始事件日志；内部经 Session.create 全量校验，混合日志（agent/inbox/spliced + 未 identified user/message）会抛校验错，仅作最后兜底 */
  readSession?(sessionId: string): Promise<{
    session: { id: string };
    events: readonly Record<string, unknown>[];
  }>;
  /** 当前模型表面事件（live 与 persisted 均可读：宿主取 live 快照后折当前模型面，会滤掉被 compaction 折叠的原文） */
  readSurface?(sessionId: string): Promise<{
    session: { id: string };
    events: readonly Record<string, unknown>[];
  }>;
  /** 轻量原始事件记录（升序 seq；TUI#1 仅消费末条 `time` 作「编辑时间」） */
  listEvents?(sessionId: string): Promise<readonly { time?: number }[]>;
  /** 折叠最新 session/title 事件标题（官方 @deepseek-ai/dsh-session-title 落盘日志；
   *  live 优先→persisted；无标题事件返回 undefined） */
  readTitle?(sessionId: string): Promise<{ title: string } | undefined>;
  /**
   * 批量折叠标题（单次 corpus 观察，比逐条 readTitle 高效；缺失服务时省略）。
   * 官方契约为 settlement 形态：每条为 fulfilled（value: {session, title?}）或
   * rejected（reason）——仅消费 fulfilled 的 value.title。
   */
  readTitleSnapshots?(ids: string[]): Promise<
    readonly (
      | {
          sessionId: string;
          status: "fulfilled";
          value: { title?: { title: string } | undefined };
        }
      | { sessionId: string; status: "rejected"; reason?: unknown }
    )[]
  >;
}
