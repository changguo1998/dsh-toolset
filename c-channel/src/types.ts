/**
 * c-channel 公共类型面（服务面入参、回执、消息视图与统一错误）。
 *
 * 职责: 定义 `cChannel.send` / `receive` / `lookup` 的入参与回执, 由 `index.ts` 转发导出,
 *   消费方只 `import type`; 统一错误 `ChannelError` 带 `code`, 调用方据此选降级路径。
 * 边界: 不含实现与默认值; 字段级校验在 `message.ts` / `service.ts`。
 * 口径: 只和根会话交流 —— `send` / `receive` 不带会话 id 参数, 本会话固定取宿主进程的
 *   根会话（见 `session.ts`）; `receive` 不分页、无游标、不设条数上限（`IMPLEMENTATION.md`
 *   5.0.1 的 c-channel 段、批次 3 参数增补第 1 条）。
 */

/** 一条消息的只读视图（模型面与消费方共用; 正文按数据对待, 本包不解释）。 */
export interface CChannelMessage {
  /** 消息 id（`<到达毫秒 base36>-<序号 base36>-<随机 6 位>`）。 */
  readonly id: string;
  /** 发送方会话 id（发送方进程的根会话）。 */
  readonly from: string;
  /** 接收方会话 id。 */
  readonly to: string;
  /** 正文。 */
  readonly text: string;
  /** 到达时刻（Unix 毫秒）。 */
  readonly at: number;
  /** 回复目标（被回复的消息 id）; 未回复时省略。 */
  readonly replyTo?: string;
}

/** `send` 的入参。 */
export interface CChannelSendInput {
  /** 目标：对方会话 id 或别名（须在线, 不在线直接报错）。 */
  readonly target: string;
  /** 正文（非空, 长度上限见配置 `maxMessageChars`）。 */
  readonly text: string;
  /** 回复目标（可选, 被回复的消息 id）。 */
  readonly replyTo?: string;
}

/** `lookup` 的返回：在线目标会话; 解析不到时为 `undefined`。 */
export interface CChannelTarget {
  /** 目标会话 id。 */
  readonly sessionId: string;
  /** 该会话登记的别名; 没有别名时省略。 */
  readonly alias?: string;
  /** 是否在线（跨进程登记键仍在, 或本进程 `sessions` 里取得到）。 */
  readonly online: boolean;
}

/** 服务面：消费方经 `ctx.get("cChannel")` 取用。 */
export interface CChannel {
  /** 投递一条消息给在线目标, 落盘后立即回消息 id（不等接收方、不唤醒对端）。 */
  send(input: CChannelSendInput): Promise<string>;
  /** 一次全取本会话收件箱（不分页、无游标、不设条数上限; 读取不删消息）。 */
  receive(): Promise<readonly CChannelMessage[]>;
  /** 把会话 id / 别名解析为在线目标; 解析不到回 `undefined`。 */
  lookup(target: string): Promise<CChannelTarget | undefined>;
}

/** 失败类别：入参非法 / 目标不在线 / 底座不可用 / 服务面已卸载。 */
export type ChannelErrorCode = "invalid" | "offline" | "unavailable" | "closed";

/** 服务面统一错误：`code` 区分失败类别, 消息一律以 `c-channel:` 起头。 */
export class ChannelError extends Error {
  readonly code: ChannelErrorCode;

  constructor(code: ChannelErrorCode, message: string) {
    super(message.startsWith("c-channel:") ? message : `c-channel: ${message}`);
    this.name = "ChannelError";
    this.code = code;
  }
}

/** 告警出口（缺省写 stderr; 宿主可转成 `ctx.logger`）。 */
export type WarnSink = (message: string) => void;
