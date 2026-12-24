/**
 * 学习审阅用例：策略段 / 候选渲染 / 输出解析 / 一次审阅执行（超时与中止归一）。
 *
 * 全部用假 LLM（`createFakeLlm`）与真实定时器（只在超时用例里用短毫秒数），
 * 不连真实模型、不启动 dsh。
 */

import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";

import {
  LEARN_POLICY,
  LearnReviewFailure,
  parseLearnDecisions,
  renderLearnText,
  runLearnReview,
  type LearnCandidate,
  type LearnReviewOutcome,
  type LearnReviewer,
  type LlmLike,
  type StreamOptions,
} from "../src/review.ts";
import { createFakeLlm, reviewChunks } from "./fakes.ts";

function candidate(
  index: number,
  overrides: Partial<LearnCandidate> = {},
): LearnCandidate {
  return {
    index,
    toolName: "bash",
    form: "git push origin <v>",
    command: "git push origin main",
    cwd: "/w",
    ...overrides,
  };
}

/** 同步解析失败：必须抛 `LearnReviewFailure`，返回该错误供断言消息。 */
function parseFailure(text: string, count: number): LearnReviewFailure {
  try {
    parseLearnDecisions(text, count);
  } catch (error) {
    if (error instanceof LearnReviewFailure) return error;
    throw error;
  }
  assert.fail(`应抛 LearnReviewFailure，实际解析成功：${text}`);
}

/** 异步失败：必须抛 `LearnReviewFailure` 且消息匹配；返回该错误。 */
async function rejectsLearnFailure(
  promise: Promise<unknown>,
  pattern: RegExp,
): Promise<LearnReviewFailure> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof LearnReviewFailure)) {
    assert.fail(`应抛 LearnReviewFailure，实际：${String(caught)}`);
  }
  assert.equal(caught.name, "LearnReviewFailure");
  assert.match(caught.message, pattern);
  return caught;
}

/* ── 策略段与渲染 ───────────────────────────────────────────────────────── */

test("LEARN_POLICY：固定策略段，声明形态口径 / JSON 形态 / 合法组合与风险档", () => {
  assert.match(LEARN_POLICY, /^LEARN_POLICY\n/);
  assert.match(LEARN_POLICY, /只返回\*\*一个\*\* JSON 对象/);
  assert.match(
    LEARN_POLICY,
    /\{"results":\[\{"id":"0","allow":true,"risk":"low","reason":"\.\.\."\}\]\}/,
  );
  assert.match(
    LEARN_POLICY,
    /allow 为 true 时 risk 只能是 low 或 medium; allow 为 false 时 risk 只能是 medium 或 high/,
  );
  assert.match(LEARN_POLICY, /high: 凭据 \/ 密钥 \/ 私密数据外泄/);
  assert.match(LEARN_POLICY, /永远不加/);
  assert.match(LEARN_POLICY, /拿不准就 allow: false/);
  // 学习审阅不携带运行时灰区审查的四段数据
  assert.equal(
    /ENVIRONMENT|PROJECT_INSTRUCTIONS|FILTERED_HISTORY|PENDING_ACTION/.test(
      LEARN_POLICY,
    ),
    false,
  );
});

test("renderLearnText：形态与上下文渲染，reason / target 可选且不含历史正文", () => {
  const candidates: LearnCandidate[] = [
    candidate(0, {
      reason: "escalate sandbox to workspace-write: 需要写构建产物",
      target: "workspace-write",
    }),
    candidate(1, {
      toolName: "shell",
      form: "npm run build",
      command: "npm run build",
      cwd: "/repo",
    }),
  ];
  const text = renderLearnText(candidates);
  const marker = "LEARN_CANDIDATES\n\n";
  assert.equal(text.startsWith(marker), true);
  const payload = JSON.parse(text.slice(marker.length)) as Record<
    string,
    unknown
  >[];
  assert.deepEqual(payload, [
    {
      id: "0",
      tool: "bash",
      form: "git push origin <v>",
      command: "git push origin main",
      cwd: "/w",
      askReason: "escalate sandbox to workspace-write: 需要写构建产物",
      escalationTarget: "workspace-write",
    },
    {
      id: "1",
      tool: "shell",
      form: "npm run build",
      command: "npm run build",
      cwd: "/repo",
    },
  ]);
  const second = payload[1];
  assert.ok(second);
  assert.equal(Object.hasOwn(second, "askReason"), false);
  assert.equal(Object.hasOwn(second, "escalationTarget"), false);
  // 候选里的原文是人工放行那次调用的命令，不是历史正文；整份渲染只有一段
  assert.equal(text.split("\n\n").length, 2);
});

/* ── 输出解析 ───────────────────────────────────────────────────────────── */

test("parseLearnDecisions：批量与单条两种形态；非法 JSON / 缺 results 抛 LearnReviewFailure", () => {
  const batch = parseLearnDecisions(
    JSON.stringify({
      results: [
        { id: "0", allow: true, risk: "low", reason: "常规操作" },
        { id: "1", allow: false, risk: "medium", reason: "范围太宽" },
      ],
    }),
    2,
  );
  assert.deepEqual(batch, [
    { allow: true, risk: "low", reason: "常规操作" },
    { allow: false, risk: "medium", reason: "范围太宽" },
  ]);

  const numericId = parseLearnDecisions(
    JSON.stringify({ results: [{ id: 0, allow: true, risk: "medium" }] }),
    1,
  );
  assert.deepEqual(numericId, [{ allow: true, risk: "medium" }]);

  const single = parseLearnDecisions('{"allow":true,"risk":"low"}', 1);
  assert.deepEqual(single, [{ allow: true, risk: "low" }]);
  const singleDeny = parseLearnDecisions(
    '{"allow":false,"risk":"high","reason":"凭据外泄"}',
    1,
  );
  assert.deepEqual(singleDeny, [
    { allow: false, risk: "high", reason: "凭据外泄" },
  ]);

  assert.deepEqual(parseLearnDecisions('{"results":[]}', 1), [undefined]);
  assert.deepEqual(
    parseLearnDecisions(
      JSON.stringify({
        results: [
          { id: "0", allow: true, risk: "low" },
          { id: "1", allow: true, risk: "medium" },
        ],
      }),
      3,
    ),
    [{ allow: true, risk: "low" }, { allow: true, risk: "medium" }, undefined],
  );

  assert.match(
    parseFailure('{"allow":false,"risk":"medium"}', 2).message,
    /缺少 results/,
  );
  assert.match(parseFailure("not json", 1).message, /不是 JSON/);
  assert.match(parseFailure("[]", 1).message, /必须是一个 JSON 对象/);
  assert.match(parseFailure("null", 1).message, /必须是一个 JSON 对象/);
  assert.match(parseFailure('{"results":"x"}', 2).message, /缺少 results/);
});

test("parseLearnDecisions：非法组合 / 字段类型错 / 越界 id 一律对应位置 undefined", () => {
  const text = JSON.stringify({
    results: [
      { id: "0", allow: true, risk: "high" },
      { id: "1", allow: false, risk: "low" },
      { id: "2", allow: "yes", risk: "low" },
      { id: "3", allow: true, risk: "critical" },
      { id: "4", allow: true, risk: "low", reason: 42 },
      { id: "5", allow: true, risk: "low", reason: "合法" },
      { id: "9", allow: true, risk: "low" },
      { id: "-1", allow: true, risk: "low" },
      { id: "abc", allow: true, risk: "low" },
      { id: null, allow: true, risk: "low" },
      "not-an-object",
      null,
      [1, 2],
    ],
  });
  const out = parseLearnDecisions(text, 6);
  assert.equal(out.length, 6);
  assert.equal(out[0], undefined, "allow + high 非法");
  assert.equal(out[1], undefined, "deny + low 非法");
  assert.equal(out[2], undefined, "allow 非布尔");
  assert.equal(out[3], undefined, "risk 非法");
  assert.equal(out[4], undefined, "reason 非字符串");
  assert.deepEqual(out[5], { allow: true, risk: "low", reason: "合法" });
  for (const index of [0, 1, 2, 3, 4]) {
    assert.equal(out[index], undefined);
  }

  // 越界 id 不落到别的候选上
  assert.deepEqual(
    parseLearnDecisions(
      JSON.stringify({
        results: [
          { id: "2", allow: true, risk: "low" },
          { id: "9", allow: false, risk: "high" },
        ],
      }),
      2,
    ),
    [undefined, undefined],
  );
});

test("LearnReviewer：可注入假实现（sessionId 可选、按条返回结论或 undefined）", async () => {
  const reviewer: LearnReviewer = async ({ sessionId, candidates }) =>
    candidates.map((item) =>
      item.index === 1
        ? undefined
        : {
            allow: true,
            risk: "low" as const,
            ...(sessionId === undefined ? {} : { reason: sessionId }),
          },
    );
  const outcomes = await reviewer({
    candidates: [candidate(0), candidate(1)],
  });
  assert.deepEqual(outcomes, [{ allow: true, risk: "low" }, undefined]);
  const withSession = await reviewer({
    sessionId: "s1",
    candidates: [candidate(0)],
  });
  assert.deepEqual(withSession, [{ allow: true, risk: "low", reason: "s1" }]);
});

/* ── 执行：经假 LLM 的完整链路 ───────────────────────────────────────────── */

test("runLearnReview：正常批量一次请求，字段齐全，结果按 id 回填", async () => {
  const candidates = [
    candidate(0),
    candidate(1, {
      toolName: "shell",
      form: "npm run build",
      command: "npm run build",
      cwd: "/repo",
      reason: "escalate sandbox to workspace-write: build",
      target: "workspace-write",
    }),
  ];
  const answer = JSON.stringify({
    results: [
      { id: "0", allow: true, risk: "low", reason: "常规 git 操作" },
      { id: "1", allow: false, risk: "medium", reason: "构建脚本可能改写产物" },
    ],
  });
  const llm = createFakeLlm(reviewChunks(answer));
  const outcomes = await runLearnReview(
    llm,
    { provider: "prov", model: "model-x" },
    candidates,
    1000,
    undefined,
    "sess-1",
  );
  assert.deepEqual(outcomes, [
    { allow: true, risk: "low", reason: "常规 git 操作" },
    { allow: false, risk: "medium", reason: "构建脚本可能改写产物" },
  ]);
  assert.equal(llm.calls.length, 1);
  const call = llm.calls[0];
  assert.ok(call);
  assert.equal(call.provider, "prov");
  assert.equal(call.model, "model-x");
  assert.equal(call.system, LEARN_POLICY);
  assert.equal(call.temperature, 0);
  assert.equal(call.purpose, "auto-approve");
  assert.equal(call.sessionId, "sess-1");
  assert.equal(call.signal instanceof AbortSignal, true);
  assert.equal(call.signal?.aborted, false);
  assert.deepEqual(call.messages, [
    {
      role: "user",
      content: [{ type: "text", text: renderLearnText(candidates) }],
    },
  ]);
});

test("runLearnReview：未给 sessionId 时请求不带 sessionId；单条形态可用", async () => {
  const llm = createFakeLlm(
    reviewChunks(JSON.stringify({ allow: true, risk: "low" })),
  );
  const outcomes = await runLearnReview(
    llm,
    { provider: "p", model: "m" },
    [candidate(0)],
    1000,
  );
  assert.deepEqual(outcomes, [{ allow: true, risk: "low" }]);
  const call = llm.calls[0];
  assert.ok(call);
  assert.equal(Object.hasOwn(call, "sessionId"), false);
});

test("runLearnReview：单条非法结论落 undefined，不拖垮整批", async () => {
  const answer = JSON.stringify({
    results: [
      { id: "0", allow: true, risk: "low" },
      { id: "1", allow: true, risk: "high" },
      { id: "2", allow: false, risk: "high", reason: "凭据外泄" },
    ],
  });
  const llm = createFakeLlm(reviewChunks(answer));
  const outcomes = await runLearnReview(
    llm,
    { provider: "p", model: "m" },
    [candidate(0), candidate(1), candidate(2)],
    1000,
  );
  assert.equal(outcomes.length, 3);
  assert.deepEqual(outcomes[0], { allow: true, risk: "low" });
  assert.equal(outcomes[1], undefined);
  assert.deepEqual(outcomes[2], {
    allow: false,
    risk: "high",
    reason: "凭据外泄",
  });
});

test("runLearnReview：空候选返回 [] 且不发请求（路由缺失也不抛）", async () => {
  const llm = createFakeLlm(reviewChunks("{}"));
  assert.deepEqual(await runLearnReview(llm, undefined, [], 1000), []);
  assert.deepEqual(
    await runLearnReview(llm, { provider: "p", model: "m" }, [], 1000),
    [],
  );
  assert.equal(llm.calls.length, 0);
});

test("runLearnReview：路由缺失抛 LearnReviewFailure 且不发请求", async () => {
  const llm = createFakeLlm(reviewChunks("{}"));
  await rejectsLearnFailure(
    runLearnReview(llm, undefined, [candidate(0)], 1000),
    /^无法确定审阅模型路由$/,
  );
  assert.equal(llm.calls.length, 0);
});

test("runLearnReview：非法 JSON / 缺 results 整批不可用，抛 LearnReviewFailure", async () => {
  const badJson = createFakeLlm(reviewChunks("not json"));
  await rejectsLearnFailure(
    runLearnReview(
      badJson,
      { provider: "p", model: "m" },
      [candidate(0)],
      1000,
    ),
    /^学习审阅输出不是 JSON$/,
  );
  assert.equal(badJson.calls.length, 1);

  const missing = createFakeLlm(
    reviewChunks(JSON.stringify({ allow: true, risk: "low" })),
  );
  await rejectsLearnFailure(
    runLearnReview(
      missing,
      { provider: "p", model: "m" },
      [candidate(0), candidate(1)],
      1000,
    ),
    /^学习审阅输出缺少 results 数组$/,
  );
  assert.equal(missing.calls.length, 1);
});

test("runLearnReview：流异常（error 终止 / 无终止帧）归一为 LearnReviewFailure", async () => {
  const errored = createFakeLlm([
    { type: "text-delta", index: 0, text: "{}" },
    {
      type: "finish",
      reason: { kind: "error", failure: { message: "网关 502" } },
    },
  ]);
  await rejectsLearnFailure(
    runLearnReview(
      errored,
      { provider: "p", model: "m" },
      [candidate(0)],
      1000,
    ),
    /^学习审阅失败：.*网关 502/,
  );
  assert.equal(errored.calls.length, 1);

  const dangling = createFakeLlm([
    { type: "text-delta", index: 0, text: "{}" },
  ]);
  await rejectsLearnFailure(
    runLearnReview(
      dangling,
      { provider: "p", model: "m" },
      [candidate(0)],
      1000,
    ),
    /^学习审阅失败：.*没有终止帧/,
  );
  assert.equal(dangling.calls.length, 1);
});

test('runLearnReview：超时抛 LearnReviewFailure("学习审阅超时")、中止流信号并忽略流自身报错', async () => {
  let aborted = false;
  let streamSignal: AbortSignal | undefined;
  const hanging: LlmLike = {
    stream(options) {
      streamSignal = options.signal;
      return (async function* generate() {
        await new Promise<never>((_resolve, reject) => {
          options.signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new Error("stream-aborted"));
            },
            { once: true },
          );
        });
      })();
    },
  };
  const error = await rejectsLearnFailure(
    runLearnReview(hanging, { provider: "p", model: "m" }, [candidate(0)], 10),
    /^学习审阅超时$/,
  );
  assert.equal(error.message, "学习审阅超时");
  assert.equal(aborted, true, "超时会中止流信号");
  assert.equal(streamSignal?.aborted, true);
});

test("runLearnReview：流忽略 abort 时超时仍结束等待", async () => {
  const ignoring: LlmLike = {
    stream() {
      return (async function* generate() {
        await new Promise<never>(() => {});
      })();
    },
  };
  const pending = runLearnReview(
    ignoring,
    { provider: "p", model: "m" },
    [candidate(0)],
    10,
  );
  // 保险丝：race 失效时快速失败，而不是挂住用例
  const guard = new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(new Error("用例保险丝触发")), 1000).unref();
  });
  await rejectsLearnFailure(Promise.race([pending, guard]), /^学习审阅超时$/);
});

test("runLearnReview：外部 signal 中止归一为「学习审阅已中止」并联动流信号", async () => {
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  let streamSignal: AbortSignal | undefined;
  let streamAborted = false;
  const llm: LlmLike = {
    stream(options) {
      streamSignal = options.signal;
      started();
      return (async function* generate() {
        await new Promise<never>((_resolve, reject) => {
          options.signal?.addEventListener(
            "abort",
            () => {
              streamAborted = true;
              reject(new Error("external-abort"));
            },
            { once: true },
          );
        });
      })();
    },
  };
  const controller = new AbortController();
  const pending = runLearnReview(
    llm,
    { provider: "p", model: "m" },
    [candidate(0)],
    5000,
    controller.signal,
  );
  await requestStarted;
  controller.abort(new Error("cancelled"));
  const error = await rejectsLearnFailure(
    pending,
    /^学习审阅已中止：cancelled$/,
  );
  assert.doesNotMatch(error.message, /external-abort/);
  assert.equal(streamAborted, true);
  assert.equal(streamSignal?.aborted, true);
});

test("runLearnReview：已中止的外部 signal 不发请求直接抛", async () => {
  const llm = createFakeLlm(reviewChunks("{}"));
  const controller = new AbortController();
  controller.abort(new Error("already-cancelled"));
  await rejectsLearnFailure(
    runLearnReview(
      llm,
      { provider: "p", model: "m" },
      [candidate(0)],
      1000,
      controller.signal,
    ),
    /^学习审阅已中止：already-cancelled$/,
  );
  assert.equal(llm.calls.length, 0);
});

test("runLearnReview：外部 signal 监听在调用期间注册、结束后清理", async () => {
  const controller = new AbortController();
  let during = -1;
  const llm = createFakeLlm((_options: StreamOptions) => {
    during = getEventListeners(controller.signal, "abort").length;
    return reviewChunks(
      JSON.stringify({ results: [{ id: "0", allow: true, risk: "low" }] }),
    );
  });
  const outcomes = await runLearnReview(
    llm,
    { provider: "p", model: "m" },
    [candidate(0)],
    1000,
    controller.signal,
  );
  assert.deepEqual(outcomes, [{ allow: true, risk: "low" }]);
  assert.equal(during, 1, "调用期间注册了 abort 监听");
  assert.equal(
    getEventListeners(controller.signal, "abort").length,
    0,
    "调用结束后移除 abort 监听",
  );
  // 结束后再中止不影响已完成的结果
  controller.abort(new Error("late"));
  assert.deepEqual(outcomes, [
    { allow: true, risk: "low" },
  ] as LearnReviewOutcome[]);
});
