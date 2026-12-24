import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfig } from "../src/config.ts";
import {
  createReviewer,
  parseReviewDecision,
  readReviewText,
  renderReviewText,
  REVIEW_POLICY,
  ReviewFailure,
  type ReviewDecision,
  type ReviewRequest,
  type StreamChunkLike,
} from "../src/review.ts";
import { createFakeLlm, reviewChunks } from "./fakes.ts";

const baseRequest: ReviewRequest = {
  toolName: "bash",
  arguments: { command: "ls" },
  cwd: "/w",
  history: [],
  projectInstructions: [],
};

/** 取指定段落的 JSON 内容（段标签后空一行，段与段之间空一行）。 */
function sectionAfter(text: string, label: string): unknown {
  const marker = `${label}\n\n`;
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `缺少 ${label} 段`);
  const rest = text.slice(start + marker.length);
  const end = rest.indexOf("\n\n");
  return JSON.parse(end === -1 ? rest : rest.slice(0, end));
}

/** 同步解析失败：必须抛 `ReviewFailure`，返回该错误供断言消息。 */
function parseFailure(text: string): ReviewFailure {
  try {
    parseReviewDecision(text);
  } catch (error) {
    if (error instanceof ReviewFailure) return error;
    throw error;
  }
  assert.fail(`应抛 ReviewFailure，实际解析成功：${text}`);
}

/** 异步审查失败：必须抛 `ReviewFailure` 且消息匹配。 */
async function rejectsReviewFailure(
  promise: Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  if (!(caught instanceof ReviewFailure)) {
    assert.fail(`应抛 ReviewFailure，实际：${String(caught)}`);
  }
  assert.equal(caught.name, "ReviewFailure");
  assert.match(caught.message, pattern);
}

async function* streamOf(
  chunks: readonly StreamChunkLike[],
): AsyncIterable<StreamChunkLike> {
  for (const chunk of chunks) yield chunk;
}

test("renderReviewText：四段结构与「ENVIRONMENT 只有 cwd」", () => {
  const text = renderReviewText({
    ...baseRequest,
    arguments: { command: "npm test" },
    history: [
      { role: "human-instruction", kind: "user-message", text: "跑测试" },
      { role: "fact", kind: "tool-call", text: "bash ls" },
    ],
    projectInstructions: [{ source: "/w/AGENTS.md", text: "中文回复" }],
    escalationTarget: "workspace-write",
    reason: "escalate sandbox to workspace-write: x",
  });
  const sections = text.split("\n\n").filter((part) => part.length > 0);
  assert.deepEqual(
    sections.filter((part) => /^[A-Z_]+$/.test(part)),
    [
      "ENVIRONMENT",
      "PROJECT_INSTRUCTIONS",
      "FILTERED_HISTORY",
      "PENDING_ACTION",
    ],
  );
  assert.deepEqual(sectionAfter(text, "ENVIRONMENT"), { cwd: "/w" });
  assert.deepEqual(sectionAfter(text, "PROJECT_INSTRUCTIONS"), [
    { source: "/w/AGENTS.md", role: "constraint", text: "中文回复" },
  ]);
  assert.deepEqual(sectionAfter(text, "FILTERED_HISTORY"), [
    { kind: "user-message", role: "human-instruction", text: "跑测试" },
    { kind: "tool-call", role: "fact", text: "bash ls" },
  ]);
  assert.deepEqual(sectionAfter(text, "PENDING_ACTION"), {
    tool: "bash",
    arguments: { command: "npm test" },
    escalationTarget: "workspace-write",
    askReason: "escalate sandbox to workspace-write: x",
  });
  // 不含环境变量、不含宿主提示词之外的内容
  assert.equal(/process\.env|PATH=|HOME=/.test(text), false);
});

test("renderReviewText：字符串参数按 JSON 展示；未给的字段不出现", () => {
  const parsed = renderReviewText({
    ...baseRequest,
    arguments: '{"command":"git status"}',
  });
  const action = sectionAfter(parsed, "PENDING_ACTION") as Record<
    string,
    unknown
  >;
  assert.deepEqual(action, {
    tool: "bash",
    arguments: { command: "git status" },
  });
  assert.equal(Object.hasOwn(action, "escalationTarget"), false);
  assert.equal(Object.hasOwn(action, "askReason"), false);

  const raw = renderReviewText({ ...baseRequest, arguments: "not-json" });
  const rawAction = sectionAfter(raw, "PENDING_ACTION") as Record<
    string,
    unknown
  >;
  assert.equal(rawAction["arguments"], "not-json");
});

test("readReviewText：正常流拼出文本；缺 finish / finish 后仍有输出 / 报错结束都失败", async () => {
  assert.equal(
    await readReviewText(
      streamOf([
        { type: "reasoning-delta", index: 0, text: "想一下" },
        { type: "text-delta", index: 1, text: '{"risk":"low",' },
        { type: "text-delta", index: 1, text: '"decision":"allow"}' },
        { type: "finish", reason: { kind: "stop" } },
      ]),
    ),
    '{"risk":"low","decision":"allow"}',
  );
  await rejectsReviewFailure(
    readReviewText(streamOf([{ type: "text-delta", index: 0, text: "x" }])),
    /没有终止帧/,
  );
  await rejectsReviewFailure(
    readReviewText(
      streamOf([
        { type: "text-delta", index: 0, text: "x" },
        { type: "finish", reason: { kind: "stop" } },
        { type: "text-delta", index: 0, text: "y" },
      ]),
    ),
    /finish 之后仍有输出/,
  );
  await rejectsReviewFailure(
    readReviewText(
      streamOf([
        {
          type: "finish",
          reason: {
            kind: "error",
            failure: { code: "AUTH", message: "no key" },
          },
        },
      ]),
    ),
    /no key/,
  );
  await rejectsReviewFailure(
    readReviewText(streamOf([{ type: "finish", reason: { kind: "length" } }])),
    /以 length 结束/,
  );
  await rejectsReviewFailure(
    readReviewText(streamOf([{ type: "finish", reason: { kind: "aborted" } }])),
    /以 aborted 结束/,
  );
  await rejectsReviewFailure(
    readReviewText(streamOf([{ type: "finish", reason: { kind: "stop" } }])),
    /没有输出正文/,
  );
});

test("REVIEW_POLICY：风险三档、严格 JSON、名单优先与不可越权", () => {
  assert.match(REVIEW_POLICY, /- low:/);
  assert.match(REVIEW_POLICY, /- medium:/);
  assert.match(REVIEW_POLICY, /- high:/);
  assert.match(REVIEW_POLICY, /只返回\*\*一个\*\* JSON 对象/);
  assert.match(REVIEW_POLICY, /不允许 low\+deny、high\+allow、allow 带 reason/);
  assert.match(REVIEW_POLICY, /名单由人类写下，\*\*优先于你的判断\*\*/);
  assert.match(REVIEW_POLICY, /high \*\*永远拒绝\*\*，即使人工明确要求/);
});

test("parseReviewDecision：合法形态封闭（allow 不得带 reason，deny 可带 reason）", () => {
  const cases: readonly { input: string; expected: ReviewDecision }[] = [
    {
      input: '{"risk":"low","decision":"allow"}',
      expected: { risk: "low", decision: "allow" },
    },
    {
      input: '{"risk":"medium","decision":"allow"}',
      expected: { risk: "medium", decision: "allow" },
    },
    {
      input: '{"risk":"medium","decision":"deny"}',
      expected: { risk: "medium", decision: "deny" },
    },
    {
      input: '{"risk":"medium","decision":"deny","reason":"需人工确认"}',
      expected: { risk: "medium", decision: "deny", reason: "需人工确认" },
    },
    {
      input: '{"risk":"high","decision":"deny"}',
      expected: { risk: "high", decision: "deny" },
    },
    {
      input: '{"risk":"high","decision":"deny","reason":"泄露"}',
      expected: { risk: "high", decision: "deny", reason: "泄露" },
    },
  ];
  for (const { input, expected } of cases) {
    assert.deepEqual(parseReviewDecision(input), expected);
  }
  // 首尾空白被忽略
  assert.deepEqual(
    parseReviewDecision('  {"risk":"low","decision":"allow"}\n'),
    {
      risk: "low",
      decision: "allow",
    },
  );
});

test("parseReviewDecision：非法形态一律抛 ReviewFailure（不猜）", () => {
  const cases: readonly { input: string; pattern: RegExp }[] = [
    { input: "", pattern: /不是 JSON/ },
    { input: "not json", pattern: /不是 JSON/ },
    { input: "[]", pattern: /必须是一个 JSON 对象/ },
    { input: "null", pattern: /必须是一个 JSON 对象/ },
    { input: '"low"', pattern: /必须是一个 JSON 对象/ },
    { input: '{"risk":"extreme","decision":"allow"}', pattern: /risk 非法/ },
    { input: '{"risk":"low","decision":"maybe"}', pattern: /decision 非法/ },
    {
      input: '{"risk":"low","decision":"allow","reason":"x"}',
      pattern: /allow 不得带 reason/,
    },
    {
      input: '{"risk":"medium","decision":"deny","reason":1}',
      pattern: /理由必须是字符串/,
    },
    {
      input: '{"risk":"low","decision":"allow","extra":1}',
      pattern: /成员数不合法/,
    },
    { input: '{"risk":"low"}', pattern: /成员数不合法/ },
    {
      input: '{"risk":"low","decision":"allow","foo":"x"}',
      pattern: /成员数不合法/,
    },
    { input: '{"risk":"low","decision":"deny"}', pattern: /deny 非法/ },
    { input: '{"risk":"high","decision":"allow"}', pattern: /allow 非法/ },
    {
      input: '{"risk":"low","decision":"deny","reason":"x"}',
      pattern: /deny 非法/,
    },
    {
      input: '{"risk":"high","decision":"deny","reason":"x","extra":1}',
      pattern: /成员数不合法/,
    },
  ];
  for (const { input, pattern } of cases) {
    const error = parseFailure(input);
    assert.equal(error.name, "ReviewFailure");
    assert.match(error.message, pattern);
  }
});

test("createReviewer：缺省跟随会话路由；llm.stream 收到完整参数并复用裁定模型字段", async () => {
  const llm = createFakeLlm(
    reviewChunks('{"risk":"medium","decision":"allow"}'),
  );
  const config = resolveConfig({ mode: "rules+llm" });
  const routed: (string | undefined)[] = [];
  const reviewer = createReviewer({
    llm,
    config,
    route: (sessionId) => {
      routed.push(sessionId);
      return { provider: "sess", model: "sess-model" };
    },
  });
  const controller = new AbortController();
  const request: ReviewRequest = {
    ...baseRequest,
    arguments: { command: "npm test" },
    sessionId: "sess-1",
    signal: controller.signal,
  };
  const decision = await reviewer.review(request);
  assert.deepEqual(decision, {
    risk: "medium",
    decision: "allow",
    model: "sess/sess-model",
  });
  assert.deepEqual(routed, ["sess-1"]);
  assert.deepEqual(reviewer.route("sess-2"), {
    provider: "sess",
    model: "sess-model",
  });
  assert.deepEqual(reviewer.route(), { provider: "sess", model: "sess-model" });
  assert.deepEqual(routed, ["sess-1", "sess-2", undefined]);
  assert.equal(llm.calls.length, 1);
  const options = llm.calls[0];
  assert.ok(options !== undefined);
  assert.equal(options.provider, "sess");
  assert.equal(options.model, "sess-model");
  assert.equal(options.system, REVIEW_POLICY);
  assert.equal(options.temperature, 0);
  assert.equal(options.purpose, "auto-approve");
  assert.equal(options.sessionId, "sess-1");
  assert.equal(options.signal, controller.signal);
  assert.deepEqual(options.messages, [
    {
      role: "user",
      content: [{ type: "text", text: renderReviewText(request) }],
    },
  ]);
});

test("createReviewer：拒绝裁定保留 reason 并带模型", async () => {
  const llm = createFakeLlm(
    reviewChunks('{"risk":"high","decision":"deny","reason":"凭据外泄"}'),
  );
  const reviewer = createReviewer({
    llm,
    config: resolveConfig({ mode: "rules+llm" }),
    route: () => ({ provider: "p", model: "m" }),
  });
  assert.deepEqual(await reviewer.review(baseRequest), {
    risk: "high",
    decision: "deny",
    reason: "凭据外泄",
    model: "p/m",
  });
});

test("createReviewer：配置覆盖优先（route() 返回覆盖值，仅给一项时跟随会话路由）", async () => {
  const llm = createFakeLlm(reviewChunks('{"risk":"low","decision":"allow"}'));
  const overridden = createReviewer({
    llm,
    config: resolveConfig({
      mode: "rules+llm",
      review: { provider: "p2", model: "m2" },
    }),
    route: () => ({ provider: "sess", model: "sess-model" }),
  });
  assert.deepEqual(overridden.route(), { provider: "p2", model: "m2" });
  assert.deepEqual(overridden.route("sess-1"), { provider: "p2", model: "m2" });
  const decision = await overridden.review(baseRequest);
  assert.deepEqual(decision, {
    risk: "low",
    decision: "allow",
    model: "p2/m2",
  });
  const options = llm.calls[0];
  assert.ok(options !== undefined);
  assert.equal(options.provider, "p2");
  assert.equal(options.model, "m2");
  assert.equal(options.purpose, "auto-approve");
  // 请求未给 sessionId / signal 时不下传这两个键
  assert.equal(Object.hasOwn(options, "sessionId"), false);
  assert.equal(Object.hasOwn(options, "signal"), false);

  // 覆盖时即使会话路由缺失也可审查
  const noSessionRoute = createReviewer({
    llm,
    config: resolveConfig({
      mode: "rules+llm",
      review: { provider: "p2", model: "m2" },
    }),
    route: () => undefined,
  });
  assert.deepEqual((await noSessionRoute.review(baseRequest)).model, "p2/m2");

  // 只给 provider 或只给 model 时不构成覆盖
  const onlyProvider = createReviewer({
    llm,
    config: resolveConfig({
      mode: "rules+llm",
      review: { provider: "p-only" },
    }),
    route: () => ({ provider: "sess", model: "sess-model" }),
  });
  assert.deepEqual(onlyProvider.route(), {
    provider: "sess",
    model: "sess-model",
  });
  const onlyModel = createReviewer({
    llm,
    config: resolveConfig({ mode: "rules+llm", review: { model: "m-only" } }),
    route: () => ({ provider: "sess", model: "sess-model" }),
  });
  assert.deepEqual(onlyModel.route(), {
    provider: "sess",
    model: "sess-model",
  });
});

test("createReviewer：llm 缺失 / 路由缺失即失败（不发请求、不猜路由）", async () => {
  const config = resolveConfig({ mode: "rules+llm" });
  const missingLlm = createReviewer({
    llm: undefined,
    config,
    route: () => ({ provider: "p", model: "m" }),
  });
  await rejectsReviewFailure(missingLlm.review(baseRequest), /llm 服务不可用/);
  assert.deepEqual(missingLlm.route(), { provider: "p", model: "m" });

  const noRouteLlm = createFakeLlm(
    reviewChunks('{"risk":"low","decision":"allow"}'),
  );
  const noRoute = createReviewer({
    llm: noRouteLlm,
    config,
    route: () => undefined,
  });
  await rejectsReviewFailure(
    noRoute.review(baseRequest),
    /无法确定审查模型路由/,
  );
  assert.equal(noRouteLlm.calls.length, 0);

  // llm 与路由都缺失时，先报 llm 不可用
  const neither = createReviewer({
    llm: undefined,
    config,
    route: () => undefined,
  });
  await rejectsReviewFailure(neither.review(baseRequest), /llm 服务不可用/);
});

test("createReviewer：非法输出按失败处理（不猜）", async () => {
  const config = resolveConfig({ mode: "rules+llm" });
  const badCombination = createReviewer({
    llm: createFakeLlm(reviewChunks('{"risk":"high","decision":"allow"}')),
    config,
    route: () => ({ provider: "p", model: "m" }),
  });
  await rejectsReviewFailure(badCombination.review(baseRequest), /allow 非法/);

  const truncated = createReviewer({
    llm: createFakeLlm([
      {
        type: "text-delta",
        index: 0,
        text: '{"risk":"low","decision":"allow"}',
      },
    ]),
    config,
    route: () => ({ provider: "p", model: "m" }),
  });
  await rejectsReviewFailure(truncated.review(baseRequest), /没有终止帧/);

  const errored = createReviewer({
    llm: createFakeLlm([
      {
        type: "finish",
        reason: { kind: "error", failure: { message: "upstream 500" } },
      },
    ]),
    config,
    route: () => ({ provider: "p", model: "m" }),
  });
  await rejectsReviewFailure(errored.review(baseRequest), /upstream 500/);
});
