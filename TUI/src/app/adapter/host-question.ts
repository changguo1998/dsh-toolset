// TUI/src/app/adapter/host-question.ts — 问答应答链（`user-questions/request` waterfall 应答者）
//
// 宿主 `ctx.userQuestions.ask()` 经 waterfall 事件征求应答：监听者返回 `QuestionAnswer` 即占用该请求，
// 调 `next()` 放行给后续监听者（最终 NO_PROVIDER）。本文件把请求归一化为既有 `question` 事件
// （面板数据），并持有「用户答完 / 取消」两个出口的 Promise：答完 resolve 整批答案，取消 reject
// 让宿主的 `ask_user_question` 工具拿到失败结果。
//
// 单面板约束：同一时刻只保留一个活动请求（不覆盖旧 Promise），后到的请求直接 reject。
// 宿主接口形状见 `docs/host/DSH-CTX-API.md` 与 `packages/interaction/user-questions/src/types.ts`。

import type { DshEvent } from "./types/events.ts";
import type {
  QuestionAnswer,
  QuestionItem,
  QuestionOption,
  UserQuestionRequestLike,
} from "./types/session-events.ts";

/** 应答链选项（只给事件出口）。 */
export interface QuestionBridgeOptions {
  /** 归一化事件出口（打开问答面板）。 */
  emit: (event: DshEvent) => void;
}

/** 问答应答链：waterfall 应答者 + 面板两个出口。 */
export interface QuestionBridge {
  /** 宿主 `user-questions/request` 应答者（cordis waterfall 两参签名）。 */
  answerer(
    request: unknown,
    next: () => Promise<QuestionAnswer>,
  ): Promise<QuestionAnswer>;
  /** 面板提交：整批答案交回宿主。 */
  answer(id: string, answer: QuestionAnswer): void;
  /** 面板 Esc：拒绝该请求（宿主侧按失败结果返回）。 */
  cancel(id: string): void;
  /** 在册请求 id（测试与收尾用）。 */
  pendingIds(): string[];
  /** 收尾：未答的请求一律按取消拒绝（绝不让宿主一直等）。 */
  dispose(): void;
}

/** 单条问题的字段守卫：id 与 question 都必需，其余字段宽松读取。 */
function normalizeQuestion(raw: unknown): QuestionItem | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const id = record["id"];
  const question = record["question"];
  if (typeof id !== "string" || id === "") return undefined;
  if (typeof question !== "string" || question === "") return undefined;
  const options: QuestionOption[] = [];
  if (Array.isArray(record["options"])) {
    for (const entry of record["options"] as unknown[]) {
      if (entry === null || typeof entry !== "object") continue;
      const option = entry as Record<string, unknown>;
      const label = option["label"];
      if (typeof label !== "string" || label === "") continue;
      options.push({
        label,
        ...(typeof option["description"] === "string" &&
        option["description"] !== ""
          ? { description: option["description"] }
          : {}),
      });
    }
  }
  const intent = record["intent"] as Record<string, unknown> | undefined;
  const detail = record["detail"];
  const header = record["header"];
  return {
    id,
    question,
    ...(typeof detail === "string" && detail !== "" ? { detail } : {}),
    ...(typeof header === "string" && header !== "" ? { header } : {}),
    ...(options.length === 0 ? {} : { options }),
    multiSelect: record["multiSelect"] === true,
    // 只认 plan-review：不认识的 intent 标签按通用选项列表呈现（宿主契约允许）
    ...(intent?.kind === "plan-review" && typeof intent["approve"] === "string"
      ? { intent: { kind: "plan-review" as const, approve: intent["approve"] } }
      : {}),
  };
}

/** 请求 → 问题列表（一条都不成型 = 不占用该请求）。 */
function normalizeQuestions(raw: unknown): QuestionItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QuestionItem[] = [];
  for (const entry of raw as unknown[]) {
    const question = normalizeQuestion(entry);
    if (question !== undefined) out.push(question);
  }
  return out;
}

/** 在册请求。 */
interface PendingQuestion {
  resolve: (answer: QuestionAnswer) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

export function createQuestionBridge(
  options: QuestionBridgeOptions,
): QuestionBridge {
  const pending = new Map<string, PendingQuestion>();
  let seq = 0;
  let disposed = false;

  const cancel = (id: string): void => {
    const entry = pending.get(id);
    if (entry === undefined) return;
    entry.cleanup();
    entry.reject(new Error("用户取消了提问"));
  };

  return {
    answerer(request, next): Promise<QuestionAnswer> {
      if (disposed) return next();
      const req = request as UserQuestionRequestLike | undefined;
      const questions = normalizeQuestions(req?.questions);
      // 形状不符（无题 / 全部不成型）：放行给后续监听者
      if (questions.length === 0) return next();
      // 单面板约束：不覆盖旧 Promise，让后到的调用拿明确失败
      if (pending.size > 0) {
        return Promise.reject(
          new Error("已有待回答的提问，请先完成当前问答面板"),
        );
      }
      const id = `question-${seq++}`;
      return new Promise<QuestionAnswer>((resolve, reject) => {
        const entry: PendingQuestion = { resolve, reject, cleanup: () => {} };
        const signal = req?.signal;
        const onAbort = (): void => {
          entry.cleanup();
          reject(
            new Error("ask_user_question was aborted before the user answered"),
          );
        };
        entry.cleanup = (): void => {
          if (pending.get(id) !== entry) return;
          pending.delete(id);
          signal?.removeEventListener("abort", onAbort);
        };
        pending.set(id, entry);
        if (signal?.aborted === true) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        options.emit({ type: "question", id, questions });
      });
    },
    answer(id, answer): void {
      const entry = pending.get(id);
      if (entry === undefined) return;
      entry.cleanup();
      entry.resolve(answer);
    },
    cancel,
    pendingIds(): string[] {
      return [...pending.keys()];
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const id of [...pending.keys()]) cancel(id);
    },
  };
}
