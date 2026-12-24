/**
 * 术语检查用例：判据与豁免、反馈文案、配置归一、整回合正文累积、每会话去重与回调隔离。
 *
 * 测试数据里的旧称按字面写（旧称本身就是要命中的对象），行尾标注「旧称」以免文档检查误报。
 * 只测进程内纯函数与 `TermChecker`，不起宿主进程。
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { apply } from "../src/index.ts";
import type { CGuide, GuideConfig } from "../src/index.ts";
import { setDeliveryDefer } from "../src/deliver.ts";
import {
  checkTerms,
  EXEMPT_MARKERS,
  FALSE_POSITIVES,
  FALLBACK_SUGGESTION,
  GLOSSARY_SECTION_NAME,
  GLOSSARY_SECTION_ORDER,
  recommendedTerms,
  renderGlossarySection,
  renderFeedback,
  TERM_CHECK_RULE_ID,
  TERM_FEEDBACK_SUMMARY,
  TermChecker,
  type TermFeedback,
} from "../src/term-check.ts";
import {
  DEFAULT_TERM_DEDUPE_IN_RECORD,
  DEFAULT_TERM_MAX_HITS,
  resolveConfig,
  resolveTermCheckConfig,
} from "../src/types.ts";
import type { TermCheckConfig } from "../src/types.ts";
import {
  captureStderr,
  FakeAgents,
  FakeCascade,
  FakeCommand,
  FakeCtx,
  FakeMemory,
  sourceOfMessage,
  textOfMessage,
} from "./helpers.ts";

// 测试数据里的旧称按字面写（旧称本身就是要命中的对象）；行尾标注「旧称」以豁免文档检查
const AREA = "活动区"; // 旧称
const DECISION = "决策点"; // 旧称
const RECORD = "过程记录"; // 旧称
const RESPONSE = "返回体"; // 旧称
const REVIEW = "评审"; // 旧称
const LANDING = "落点"; // 旧称
const INPUT_BOX = "输入框"; // 旧称
const STATUS_BAR = "状态栏"; // 旧称
const HINT_AREA = "提示区"; // 旧称
const SHADOW = "影子覆盖事件"; // 旧称
const REGRESSION = "回归"; // 旧称

/** 造一条 `assistant/message` 的级联实参：`(session, event)`。 */
function assistantArgs(
  sessionId: string,
  text: string,
  turn = 1,
  step = 1,
): unknown[] {
  return [
    { id: sessionId },
    {
      type: "assistant/message",
      seq: 1,
      time: 0,
      data: {
        turn,
        step,
        message: { content: [{ type: "text", text }] },
      },
    },
  ];
}

/** 造一条 `turn/end` 的级联实参。 */
function turnEndArgs(sessionId: string, turn = 1): unknown[] {
  return [
    { id: sessionId },
    { type: "turn/end", seq: 2, time: 0, data: { turn, reason: "completed" } },
  ];
}

/** 测试用告警记录器（与 `createWarnOnce` 同口径：同一键只记一次）。 */
function recordingWarn(): {
  warns: string[];
  warn: (key: string, message: string) => void;
} {
  const warns: string[] = [];
  const seen = new Set<string>();
  return {
    warns,
    warn: (key: string, message: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      warns.push(`${key}:${message}`);
    },
  };
}

/** 起一个记录了回调与告警的 `TermChecker`。 */
function makeChecker(overrides: TermCheckConfig = {}): {
  checker: TermChecker;
  feedbacks: TermFeedback[];
  warns: string[];
} {
  const config = resolveConfig({ termCheck: overrides }).termCheck;
  const { warns, warn } = recordingWarn();
  const feedbacks: TermFeedback[] = [];
  const checker = new TermChecker({
    config,
    warn,
    onFeedback: (feedback) => feedbacks.push(feedback),
  });
  return { checker, feedbacks, warns };
}

test("命中界面旧称：给出应当使用、行号与界面名称标记", () => {
  const text = ["开头一句。", `第二行提到${AREA}里的内容。`].join("\n");
  const result = checkTerms(text);
  assert.equal(result.total, 1);
  assert.equal(result.hits.length, 1);
  const hit = result.hits[0]!;
  assert.equal(hit.from, AREA);
  assert.equal(hit.to, "回合区");
  assert.equal(hit.line, 2);
  assert.equal(hit.isInterface, true);
});

test("命中「决策点」：应当使用「决策项」", () => {
  const result = checkTerms(`下面有两个${DECISION}。`);
  assert.deepEqual(
    result.hits.map((hit) => [hit.from, hit.to]),
    [[DECISION, "决策项"]],
  );
});

test("条件型术语（模块 / 工具集 / 收口）不自动判定", () => {
  const text = ["这个模块要改。", "工具集描述要准。", "最后做收口。"].join(
    "\n",
  );
  assert.equal(renderFeedback(text), null);
});

test("已知误配：同句含「夺回归属」时「回归」不报", () => {
  assert.equal(renderFeedback(`${REGRESSION}风险靠夺回归属判断。`), null);
});

test("单说「回归」：要求按语境选「退化 / 守成测试」", () => {
  const feedback = renderFeedback(`这是一个${REGRESSION}。`);
  assert.ok(feedback);
  assert.match(feedback.text, /退化 \/ 守成测试/);
});

test("含「原名」或「旧称」的历史对照句豁免", () => {
  assert.equal(renderFeedback(`${AREA}（原名）现在叫回合区。`), null);
  assert.equal(renderFeedback("这里的旧称只有对照价值。"), null);
  assert.equal(renderFeedback("历史对照里才写这个说法。"), null);
  assert.equal(renderFeedback("该说法不再使用。"), null);
});

test("代码块与行内代码里的旧称照判（不加掩码）", () => {
  const block = ["```text", AREA, "```"].join("\n");
  const blockResult = checkTerms(block);
  assert.equal(blockResult.total, 1);
  assert.equal(blockResult.hits[0]!.line, 2);
  const inlineResult = checkTerms(`示例 \`${DECISION}\` 照判。`);
  assert.equal(inlineResult.total, 1);
});

test("同一旧称多处出现每回合只报首次", () => {
  const text = [`${AREA}在这。`, `${AREA}又在这。`].join("\n");
  const result = checkTerms(text);
  assert.equal(result.total, 1);
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]!.line, 1);
});

test("无命中返回 null（含空串）", () => {
  assert.equal(renderFeedback("这条回复没有旧称。"), null);
  assert.equal(renderFeedback(""), null);
});

test("命中数超过上限：只列前 N 条并说明剩余", () => {
  const text = [
    AREA,
    DECISION,
    RECORD,
    RESPONSE,
    REVIEW,
    LANDING,
    INPUT_BOX,
    STATUS_BAR,
    HINT_AREA,
    SHADOW,
  ].join("\n");
  const result = checkTerms(text, { maxHits: 3 });
  assert.equal(result.hits.length, 3);
  assert.equal(result.total, 10);
  const feedback = renderFeedback(text, { maxHits: 3 });
  assert.ok(feedback);
  assert.match(feedback.text, /另有 7 处未列出。/);
});

test("缺省上限是 8", () => {
  const text = [
    AREA,
    DECISION,
    RECORD,
    RESPONSE,
    REVIEW,
    LANDING,
    INPUT_BOX,
    STATUS_BAR,
    HINT_AREA,
  ].join("\n");
  const result = checkTerms(text);
  assert.equal(result.hits.length, DEFAULT_TERM_MAX_HITS);
  assert.equal(result.total, 9);
});

test("maxHits = 0 表示不限", () => {
  const text = [AREA, DECISION, RECORD].join("\n");
  assert.equal(checkTerms(text, { maxHits: 0 }).hits.length, 3);
  assert.equal(checkTerms(text, { maxHits: -1 }).hits.length, 3);
});

test("「落点」行改用具体说法，不直接抄「见推荐术语」", () => {
  const feedback = renderFeedback(`这是${LANDING}。`);
  assert.ok(feedback);
  assert.match(feedback.text, /存储 \/ 审计 \/ 实现 \/ 投递 \/ 文档 \/ 条目/);
  assert.ok(!feedback.text.includes("见「推荐术语」"));
  assert.ok(FALLBACK_SUGGESTION.includes("存储"));
});

test("注入文案：带 summary、要求更正后完整重发、不改仓库文件", () => {
  const feedback = renderFeedback(`${AREA}在这。`);
  assert.ok(feedback);
  assert.equal(feedback.summary, TERM_FEEDBACK_SUMMARY);
  assert.match(feedback.text, /^\[term-check\] /);
  assert.match(feedback.text, /完整重发/);
  assert.match(feedback.text, /不要修改仓库里的任何文件或文档/);
  assert.match(feedback.text, /引用示例或历史对照，可忽略本条/);
  assert.match(feedback.text, /界面名称/);
});

test("豁免标记与已知误配常量与 dev/standard 同口径", () => {
  assert.deepEqual(EXEMPT_MARKERS, ["原名", "旧称", "历史对照", "不再使用"]);
  assert.deepEqual(FALSE_POSITIVES, { 回归: ["夺回归属"] });
});

test("配置缺省：启用、每会话一次、maxHits 8", () => {
  assert.deepEqual(resolveTermCheckConfig(), {
    enabled: true,
    dedupeInRecord: DEFAULT_TERM_DEDUPE_IN_RECORD,
    maxHits: DEFAULT_TERM_MAX_HITS,
  });
  assert.deepEqual(resolveConfig().termCheck, {
    enabled: true,
    dedupeInRecord: 1,
    maxHits: 8,
  });
  assert.deepEqual(resolveTermCheckConfig({}), {
    enabled: true,
    dedupeInRecord: 1,
    maxHits: 8,
  });
});

test("配置透传：显式开关与 0 = 不限保留", () => {
  assert.deepEqual(
    resolveTermCheckConfig({ enabled: false, dedupeInRecord: 0, maxHits: 0 }),
    { enabled: false, dedupeInRecord: 0, maxHits: 0 },
  );
  assert.deepEqual(resolveTermCheckConfig({ dedupeInRecord: 2, maxHits: 3 }), {
    enabled: true,
    dedupeInRecord: 2,
    maxHits: 3,
  });
});

test("配置非法值回退缺省并逐项告警", () => {
  const warns: string[] = [];
  const resolved = resolveTermCheckConfig(
    {
      enabled: "yes" as unknown as boolean,
      dedupeInRecord: -1,
      maxHits: Number.POSITIVE_INFINITY,
    },
    (message) => warns.push(message),
  );
  assert.deepEqual(resolved, {
    enabled: true,
    dedupeInRecord: 1,
    maxHits: 8,
  });
  assert.equal(warns.length, 3);
  assert.ok(warns.some((line) => line.includes("termCheck.enabled")));
  assert.ok(warns.some((line) => line.includes("termCheck.dedupeInRecord")));
  assert.ok(warns.some((line) => line.includes("termCheck.maxHits")));
});

test("整回合正文累积：多步 assistant/message 拼起来在 turn/end 统一扫描", () => {
  const { checker, feedbacks } = makeChecker();
  checker.observeAssistant(assistantArgs("s1", `先写${AREA}。`, 1, 1));
  assert.equal(feedbacks.length, 0, "未到回合末不注入");
  checker.observeAssistant(assistantArgs("s1", `再写${DECISION}。`, 1, 2));
  checker.settleTurn(turnEndArgs("s1", 1));
  assert.equal(feedbacks.length, 1);
  const feedback = feedbacks[0]!;
  assert.equal(feedback.sessionId, "s1");
  assert.equal(feedback.summary, TERM_FEEDBACK_SUMMARY);
  assert.ok(feedback.text.includes(`第 1 行：「${AREA}」`));
  assert.match(feedback.text, /第 2 行：「决策点」/);
});

test("无命中或空正文时不回调", () => {
  const { checker, feedbacks } = makeChecker();
  checker.observeAssistant(assistantArgs("s1", "这条没有旧称。"));
  checker.settleTurn(turnEndArgs("s1"));
  assert.equal(feedbacks.length, 0);
  // 未累积正文直接回合末，不回调也不抛错
  checker.settleTurn(turnEndArgs("s2"));
  // 空文本步骤忽略
  checker.observeAssistant(assistantArgs("s3", ""));
  checker.settleTurn(turnEndArgs("s3"));
  assert.equal(feedbacks.length, 0);
});

test("termCheck.enabled=false：整回合清空但不扫描不回调", () => {
  const { checker, feedbacks } = makeChecker({ enabled: false });
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`));
  checker.settleTurn(turnEndArgs("s1"));
  assert.equal(feedbacks.length, 0);
  // 关闭期间累积已清空：重新开启后（新实例）不受影响，见后续用例
});

test("每会话一次去重（缺省 dedupeInRecord=1）：同会话第二轮不再注入，换会话可再注入", () => {
  const { checker, feedbacks } = makeChecker();
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`, 1));
  checker.settleTurn(turnEndArgs("s1", 1));
  assert.equal(feedbacks.length, 1);
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`, 2));
  checker.settleTurn(turnEndArgs("s1", 2));
  assert.equal(feedbacks.length, 1, "同会话第二次命中被去重");
  checker.observeAssistant(assistantArgs("s2", `${AREA}。`, 1));
  checker.settleTurn(turnEndArgs("s2", 1));
  assert.equal(feedbacks.length, 2, "另一会话单独计数");
  assert.equal(feedbacks[1]!.sessionId, "s2");
});

test("dedupeInRecord=2：同会话前两次注入，第三次不再注入", () => {
  const { checker, feedbacks } = makeChecker({ dedupeInRecord: 2 });
  for (let turn = 1; turn <= 3; turn += 1) {
    checker.observeAssistant(assistantArgs("s1", `${DECISION}。`, turn));
    checker.settleTurn(turnEndArgs("s1", turn));
  }
  assert.equal(feedbacks.length, 2);
});

test("dedupeInRecord=0：不限次，每回合命中都注入", () => {
  const { checker, feedbacks } = makeChecker({ dedupeInRecord: 0 });
  for (let turn = 1; turn <= 3; turn += 1) {
    checker.observeAssistant(assistantArgs("s1", `${DECISION}。`, turn));
    checker.settleTurn(turnEndArgs("s1", turn));
  }
  assert.equal(feedbacks.length, 3);
});

test("maxHits 配置透传到反馈：maxHits=1 只列一条并说明剩余", () => {
  const { checker, feedbacks } = makeChecker({ maxHits: 1 });
  checker.observeAssistant(
    assistantArgs("s1", [AREA, DECISION, RECORD].join("\n")),
  );
  checker.settleTurn(turnEndArgs("s1"));
  assert.equal(feedbacks.length, 1);
  assert.ok(feedbacks[0]!.text.includes(`第 1 行：「${AREA}」`));
  assert.match(feedbacks[0]!.text, /另有 2 处未列出。/);
});

test("缺会话 id 时告警一次并跳过，不抛错", () => {
  const { checker, feedbacks, warns } = makeChecker();
  checker.observeAssistant([
    { type: "assistant/message", data: { message: { content: [] } } },
  ]);
  checker.settleTurn([{ type: "turn/end", data: {} }]);
  assert.equal(feedbacks.length, 0);
  assert.equal(warns.length, 1, "同一告警键只记一次");
  assert.match(warns[0]!, /term:no-session/);
});

test("反馈回调异常被隔离并告警，不抛回事件回调", () => {
  const config = resolveConfig().termCheck;
  const { warns, warn } = recordingWarn();
  const checker = new TermChecker({
    config,
    warn,
    onFeedback: () => {
      throw new Error("boom");
    },
  });
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`));
  assert.doesNotThrow(() => checker.settleTurn(turnEndArgs("s1")));
  assert.ok(warns.some((line) => line.includes("term:feedback")));
});

test("dispose 清空累积与去重计数：卸载后不回调，重新创建实例重新计数", () => {
  const { checker, feedbacks } = makeChecker();
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`));
  checker.dispose();
  checker.settleTurn(turnEndArgs("s1"));
  assert.equal(feedbacks.length, 0, "未结算的累积已清空");
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`, 2));
  checker.settleTurn(turnEndArgs("s1", 2));
  assert.equal(feedbacks.length, 1, "dispose 同时清了每会话去重计数");
});

test("不同会话的回合累积互不串扰", () => {
  const { checker, feedbacks } = makeChecker();
  checker.observeAssistant(assistantArgs("s1", `${AREA}。`, 1));
  checker.observeAssistant(assistantArgs("s2", "没有旧称。", 1));
  checker.settleTurn(turnEndArgs("s1", 1));
  assert.equal(feedbacks.length, 1);
  assert.equal(feedbacks[0]!.sessionId, "s1");
  checker.settleTurn(turnEndArgs("s2", 1));
  assert.equal(feedbacks.length, 1);
});

/** 假 systemPrompt 面：记静态段注册与注销（可选注册抛错）。 */
class FakeSystemPrompt {
  readonly sections: Array<{
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
    disposed: boolean;
  }> = [];
  throwOnSection = false;

  section(spec: {
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
  }): () => void {
    if (this.throwOnSection) throw new Error("section failed");
    const entry = {
      name: spec.name,
      order: spec.order,
      text: spec.text,
      ...(spec.interpolate === undefined
        ? {}
        : { interpolate: spec.interpolate }),
      disposed: false,
    };
    this.sections.push(entry);
    return () => {
      entry.disposed = true;
    };
  }

  /** 当前生效的段数。 */
  get active(): number {
    return this.sections.filter((entry) => !entry.disposed).length;
  }
}

/** 一套装好本包的假世界（含可选 systemPrompt 面）。 */
function setupWorld(
  config?: GuideConfig,
  options: { readonly noSystemPrompt?: boolean } = {},
): {
  readonly ctx: FakeCtx;
  readonly cascade: FakeCascade;
  readonly agents: FakeAgents;
  readonly systemPrompt: FakeSystemPrompt | undefined;
  readonly guide: CGuide;
  readonly dispose: () => void;
} {
  const cascade = new FakeCascade();
  const agents = new FakeAgents();
  const memory = new FakeMemory();
  const command = new FakeCommand();
  const systemPrompt =
    options.noSystemPrompt === true ? undefined : new FakeSystemPrompt();
  const services: Record<string, unknown> = {
    cCascade: cascade,
    agents,
    cMemory: memory,
    cCommand: command,
  };
  if (systemPrompt !== undefined) services["systemPrompt"] = systemPrompt;
  const ctx = new FakeCtx(services);
  const dispose = apply(ctx, config);
  const guide = ctx.get<CGuide>("cGuide");
  assert.ok(guide !== undefined, "服务面 cGuide 未挂载");
  return { ctx, cascade, agents, systemPrompt, guide, dispose };
}

/** 发一条 assistant/message 加 turn/end，模拟一回合结束。 */
function emitTurn(
  cascade: FakeCascade,
  sessionId: string,
  text: string,
  turn = 1,
): void {
  cascade.emitSession(sessionId, "assistant/message", {
    turn,
    step: 1,
    message: { content: [{ type: "text", text }] },
  });
  cascade.emitSession(sessionId, "turn/end", { turn, reason: "completed" });
}

test("命中后经 followup 注入：正文含旧称与应当使用，source.kind 为 c-guide:term-check", () => {
  const world = setupWorld();
  const agent = world.agents.attach("s1");
  emitTurn(world.cascade, "s1", `先写一句。\n第二行提到${AREA}。`);
  assert.equal(agent.count, 1);
  const call = agent.calls[0]!;
  assert.equal(call.method, "followup");
  assert.equal(sourceOfMessage(call.message), "c-guide:term-check");
  assert.equal(sourceOfMessage(call.message), `c-guide:${TERM_CHECK_RULE_ID}`);
  const text = textOfMessage(call.message);
  assert.match(text, /^\[term-check\] /);
  assert.ok(text.includes(`第 2 行：「${AREA}」→ 用「回合区」`));
  assert.match(text, /完整重发/);
  world.dispose();
});

test("注入时机：assistant/message 只累积，turn/end 才投递；其他会话不受影响", () => {
  const world = setupWorld();
  const s1 = world.agents.attach("s1");
  const s2 = world.agents.attach("s2");
  world.cascade.emitSession("s1", "assistant/message", {
    turn: 1,
    step: 1,
    message: { content: [{ type: "text", text: `${AREA}。` }] },
  });
  assert.equal(s1.count, 0, "回合未结束不注入");
  world.cascade.emitSession("s2", "turn/end", { turn: 1, reason: "completed" });
  assert.equal(s2.count, 0, "另一会话的回合末不触发 s1 的反馈");
  world.cascade.emitSession("s1", "turn/end", { turn: 1, reason: "completed" });
  assert.equal(s1.count, 1);
  world.dispose();
});

test("注入按 dedupeInRecord：缺省每会话一次；0 = 不限次", () => {
  const onceWorld = setupWorld();
  const onceAgent = onceWorld.agents.attach("s1");
  emitTurn(onceWorld.cascade, "s1", `${AREA}。`, 1);
  emitTurn(onceWorld.cascade, "s1", `${AREA}。`, 2);
  assert.equal(onceAgent.count, 1, "缺省同会话第二次不再注入");
  onceWorld.dispose();

  const unlimited = setupWorld({ termCheck: { dedupeInRecord: 0 } });
  const unlimitedAgent = unlimited.agents.attach("s1");
  emitTurn(unlimited.cascade, "s1", `${DECISION}。`, 1);
  emitTurn(unlimited.cascade, "s1", `${DECISION}。`, 2);
  assert.equal(unlimitedAgent.count, 2, "0 = 每回合都注入");
  unlimited.dispose();
});

test("termCheck.enabled=false：不注入，但仍注册静态段与订阅", () => {
  const world = setupWorld({ termCheck: { enabled: false } });
  const agent = world.agents.attach("s1");
  emitTurn(world.cascade, "s1", `${AREA}。`);
  assert.equal(agent.count, 0);
  assert.equal(world.systemPrompt?.active, 1);
  assert.equal(world.cascade.activeCount, 2);
  world.dispose();
});

test("注入延后一拍：turn/end 回调返回时尚未 followup，延后执行后才投递", () => {
  const world = setupWorld();
  const agent = world.agents.attach("s1");
  const queue: Array<() => void> = [];
  setDeliveryDefer((task) => queue.push(task));
  try {
    emitTurn(world.cascade, "s1", `${AREA}。`);
    assert.equal(agent.count, 0, "回调返回时尚未投递");
    assert.equal(queue.length, 1);
    queue.shift()?.();
    assert.equal(agent.count, 1);
  } finally {
    setDeliveryDefer((task) => task());
    world.dispose();
  }
});

test("注入正文遵守 termCheck.maxHits 截断", () => {
  const world = setupWorld({ termCheck: { maxHits: 1 } });
  const agent = world.agents.attach("s1");
  emitTurn(world.cascade, "s1", [AREA, DECISION, RECORD].join("\n"));
  assert.equal(agent.count, 1);
  const text = textOfMessage(agent.calls[0]!.message);
  assert.ok(text.includes(`「${AREA}」`));
  assert.match(text, /另有 2 处未列出。/);
  world.dispose();
});

test("会话无可用 agent：投递跳过并告警，不抛错", () => {
  const world = setupWorld();
  const capture = captureStderr();
  try {
    assert.doesNotThrow(() =>
      emitTurn(world.cascade, "s-missing", `${AREA}。`),
    );
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("没有可用 agent"));
  world.dispose();
});

test("apply 注册静态术语表段：name / order / interpolate / 稳定文本", () => {
  const world = setupWorld();
  const sections = world.systemPrompt?.sections ?? [];
  assert.equal(sections.length, 1);
  const section = sections[0]!;
  assert.equal(section.name, GLOSSARY_SECTION_NAME);
  assert.equal(section.name, "term-check/glossary");
  assert.equal(section.order, GLOSSARY_SECTION_ORDER);
  assert.equal(section.order, 4200);
  assert.equal(section.interpolate, false);
  assert.equal(section.text, renderGlossarySection());
  assert.match(section.text, /^\[术语表\] /);
  assert.ok(section.text.includes("推荐术语: "));
  assert.ok(section.text.includes("禁止术语（旧称 → 应当使用）:"));
  assert.ok(section.text.includes("- 模块 → 包"));
  assert.equal(
    renderGlossarySection(),
    renderGlossarySection(),
    "同快照同字节",
  );
  world.dispose();
});

test("静态术语表文本：推荐术语保序去重、跳过占位与 '-'，零行也保留标题", () => {
  const rows = [
    {
      from: ["甲"],
      to: "乙",
      note: "",
      isInterface: false,
      conditional: false,
    },
    {
      from: ["丙"],
      to: "乙",
      note: "",
      isInterface: false,
      conditional: false,
    },
    {
      from: ["丁"],
      to: "见「推荐术语」",
      note: "",
      isInterface: false,
      conditional: false,
    },
    {
      from: ["戊"],
      to: "-",
      note: "",
      isInterface: false,
      conditional: false,
    },
  ];
  assert.deepEqual(recommendedTerms(rows), ["乙"]);
  const text = renderGlossarySection(rows);
  assert.ok(text.includes("推荐术语: 乙\n"));
  assert.ok(text.includes("- 甲 → 乙"));
  assert.ok(text.includes("- 丁 → 见「推荐术语」"));
  const empty = renderGlossarySection([]);
  assert.match(empty, /^\[术语表\] /);
  assert.ok(empty.includes("禁止术语（旧称 → 应当使用）:"));
  const recommended = recommendedTerms();
  assert.ok(recommended.includes("回合区"));
  assert.ok(recommended.includes("追踪文档"));
  assert.ok(!recommended.includes("见「推荐术语」"));
  assert.ok(!recommended.includes("-"));
});

test("卸载：静态段注销、订阅摘除、不再注入；重复卸载幂等", () => {
  const world = setupWorld();
  const agent = world.agents.attach("s1");
  assert.equal(world.systemPrompt?.active, 1);
  world.dispose();
  assert.equal(world.systemPrompt?.active, 0);
  assert.equal(world.cascade.activeCount, 0);
  emitTurn(world.cascade, "s1", `${AREA}。`);
  assert.equal(agent.count, 0);
  assert.doesNotThrow(() => world.dispose());
  assert.equal(world.systemPrompt?.sections.length, 1);
});

test("缺 systemPrompt：告警一次并降级，判定与注入照常", () => {
  const capture = captureStderr();
  let world: ReturnType<typeof setupWorld> | undefined;
  try {
    world = setupWorld(undefined, { noSystemPrompt: true });
  } finally {
    capture.restore();
  }
  assert.ok(world !== undefined);
  assert.ok(capture.text().includes("systemPrompt 不可用"));
  assert.equal(capture.text().split("systemPrompt 不可用").length - 1, 1);
  const agent = world.agents.attach("s1");
  emitTurn(world.cascade, "s1", `${AREA}。`);
  assert.equal(agent.count, 1);
  world.dispose();
});

test("静态段注册抛错：告警一次，判定与注入仍工作", () => {
  const cascade = new FakeCascade();
  const agents = new FakeAgents();
  const memory = new FakeMemory();
  const command = new FakeCommand();
  const systemPrompt = new FakeSystemPrompt();
  systemPrompt.throwOnSection = true;
  const ctx = new FakeCtx({
    cCascade: cascade,
    agents,
    cMemory: memory,
    cCommand: command,
    systemPrompt,
  });
  const capture = captureStderr();
  let dispose: () => void;
  try {
    dispose = apply(ctx);
  } finally {
    capture.restore();
  }
  assert.ok(capture.text().includes("术语表静态段注册失败"));
  const agent = agents.attach("s1");
  emitTurn(cascade, "s1", `${AREA}。`);
  assert.equal(agent.count, 1);
  dispose();
});

test("配置非法类型：termCheck 非对象回退缺省并告警", () => {
  for (const bad of ["bad", 42, null, []] as unknown[]) {
    const warns: string[] = [];
    const resolved = resolveTermCheckConfig(
      bad as unknown as TermCheckConfig,
      (message) => warns.push(message),
    );
    assert.deepEqual(resolved, {
      enabled: true,
      dedupeInRecord: 1,
      maxHits: 8,
    });
    assert.equal(warns.length, 1);
    assert.match(warns[0]!, /termCheck 非法（须为对象）/);
  }
});

test("配置小数向下取整；字符串数字按非法值回退告警", () => {
  assert.deepEqual(
    resolveTermCheckConfig({ dedupeInRecord: 2.9, maxHits: 3.7 }),
    { enabled: true, dedupeInRecord: 2, maxHits: 3 },
  );
  const warns: string[] = [];
  const resolved = resolveTermCheckConfig(
    {
      dedupeInRecord: "2" as unknown as number,
      maxHits: "3" as unknown as number,
    },
    (message) => warns.push(message),
  );
  assert.deepEqual(resolved, { enabled: true, dedupeInRecord: 1, maxHits: 8 });
  assert.equal(warns.length, 2);
  assert.ok(warns.every((line) => line.includes("非法")));
});

test("apply 收到非法 termCheck 配置：告警回退缺省，按缺省检查照常工作", () => {
  const capture = captureStderr();
  let world: ReturnType<typeof setupWorld> | undefined;
  try {
    world = setupWorld({
      termCheck: "bad" as unknown as TermCheckConfig,
    });
  } finally {
    capture.restore();
  }
  assert.ok(world !== undefined);
  assert.ok(capture.text().includes("termCheck 非法（须为对象）"));
  const agent = world.agents.attach("s1");
  emitTurn(world.cascade, "s1", `${AREA}。`, 1);
  emitTurn(world.cascade, "s1", `${AREA}。`, 2);
  assert.equal(agent.count, 1, "回退缺省后每会话一次去重仍生效");
  world.dispose();
});
