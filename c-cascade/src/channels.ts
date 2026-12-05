/**
 * 18 个事件名到宿主通道的映射表、六族集合与注册期查表校验。
 *
 * 边界：只做查表与校验；分派在 dispatch.ts，订阅表在 registry.ts，装配在 index.ts。
 * 宿主通道口径：`docs/host/DSH-CTX-API.md` 第 1、3、4 节；事件表：`c-cascade/PLAN.md` 第 1 节第 3 条。
 */
import type { CascadeEventName, CascadeKind } from "./types.ts";

/** 事件来源：宿主 context 事件 / `session/event` 分派 / waterfall 通道。 */
export type CascadeSource = "context" | "session-event" | "waterfall";

/** 六族（用例组织口径，见 `c-cascade/PLAN.md` 第 1 节第 5 条）。 */
export type CascadeFamily =
  "session" | "turn" | "step" | "tool" | "approval" | "compaction";

/** 单个事件的通道规格。 */
export interface ChannelSpec {
  readonly event: CascadeEventName;
  readonly kind: CascadeKind;
  /** 交给宿主 `ctx.on` 的通道名。 */
  readonly channel: string;
  readonly source: CascadeSource;
  /** `session/event` 分派依据：与该事件的 `event.type` 精确相等。 */
  readonly matchType?: string;
  /** 宿主实参个数（hook 不计末位的 `next`）。 */
  readonly argCount: number;
  readonly family: CascadeFamily;
}

/**
 * 注册期拒绝：表外事件名，或类别与该事件在表内的类别不符。
 * 本包不按名前缀猜通道，故一律拒绝而不是静默不回调。
 */
export class CascadeChannelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CascadeChannelError";
  }
}

/** 18 个事件的通道规格；顺序按 5.5 表编号。 */
export const CHANNEL_SPECS: readonly ChannelSpec[] = [
  {
    event: "session/created",
    kind: "notify",
    channel: "session/created",
    source: "context",
    argCount: 1,
    family: "session",
  },
  {
    event: "session/disposed",
    kind: "notify",
    channel: "session/disposed",
    source: "context",
    argCount: 1,
    family: "session",
  },
  {
    event: "turn/start",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "turn/start",
    argCount: 2,
    family: "turn",
  },
  {
    event: "turn/end",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "turn/end",
    argCount: 2,
    family: "turn",
  },
  {
    event: "step/start",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "step/start",
    argCount: 2,
    family: "step",
  },
  {
    event: "step/end",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "step/end",
    argCount: 2,
    family: "step",
  },
  {
    event: "user/message",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "user/message",
    argCount: 2,
    family: "session",
  },
  {
    event: "assistant/message",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "assistant/message",
    argCount: 2,
    family: "session",
  },
  {
    event: "developer/message",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "developer/message",
    argCount: 2,
    family: "session",
  },
  {
    event: "tool/call",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "tool/call",
    argCount: 2,
    family: "tool",
  },
  {
    event: "tool/result",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "tool/result",
    argCount: 2,
    family: "tool",
  },
  {
    event: "compaction/end",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "compaction/end",
    argCount: 2,
    family: "compaction",
  },
  {
    event: "approval/asked",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "approval/asked",
    argCount: 2,
    family: "approval",
  },
  {
    event: "approval/decided",
    kind: "notify",
    channel: "session/event",
    source: "session-event",
    matchType: "approval/decided",
    argCount: 2,
    family: "approval",
  },
  {
    event: "agent/pre-step",
    kind: "hook",
    channel: "agent/pre-step",
    source: "waterfall",
    argCount: 1,
    family: "step",
  },
  {
    event: "approval/request",
    kind: "hook",
    channel: "approval/request",
    source: "waterfall",
    argCount: 1,
    family: "approval",
  },
  {
    event: "tools/pre-execute",
    kind: "hook",
    channel: "tools/pre-execute",
    source: "waterfall",
    argCount: 1,
    family: "tool",
  },
  {
    event: "tools/post-execute",
    kind: "hook",
    channel: "tools/post-execute",
    source: "waterfall",
    argCount: 2,
    family: "tool",
  },
];

/** 18 个事件名（按表内顺序）。 */
export const EVENT_NAMES: readonly CascadeEventName[] = CHANNEL_SPECS.map(
  (spec) => spec.event,
);

/** 六族到事件名的集合。 */
export const FAMILY_EVENTS: Readonly<
  Record<CascadeFamily, readonly CascadeEventName[]>
> = {
  session: [
    "session/created",
    "session/disposed",
    "user/message",
    "assistant/message",
    "developer/message",
  ],
  turn: ["turn/start", "turn/end"],
  step: ["step/start", "step/end", "agent/pre-step"],
  tool: ["tool/call", "tool/result", "tools/pre-execute", "tools/post-execute"],
  approval: ["approval/asked", "approval/decided", "approval/request"],
  compaction: ["compaction/end"],
};

/** 事件名 → 规格；注册期查表用。 */
const SPECS_BY_EVENT: ReadonlyMap<string, ChannelSpec> = new Map(
  CHANNEL_SPECS.map((spec) => [spec.event, spec]),
);

/** 是否为表内事件名。 */
export function isCascadeEventName(event: string): boolean {
  return SPECS_BY_EVENT.has(event);
}

/**
 * 事件名加类别 → 通道规格。
 *
 * 表外名字与类别不符一律抛 `CascadeChannelError`（注册期拒绝）；调用方负责告警一次。
 */
export function lookupChannel(event: string, kind: CascadeKind): ChannelSpec {
  const spec = SPECS_BY_EVENT.get(event);
  if (spec === undefined) {
    throw new CascadeChannelError(
      `事件名 ${event} 不在订阅面内（18 个表内事件见 PLAN.md 第 1 节）`,
    );
  }
  if (spec.kind !== kind) {
    throw new CascadeChannelError(
      `事件 ${event} 的类别是 ${spec.kind}，不能按 ${kind} 订阅`,
    );
  }
  return spec;
}
