// TUI/tests/symbol-normalizer.test.ts — 符号规范（旧代 symbol-normalizer 并入 TUI）纯逻辑与装配接线
//
// 覆盖：符号表与 `dev/standard/rules.mjs` 同源、展示层归一、配置归一与合并、服务面运行体、
// 指南段、回合审查（代码段豁免 / 逐符号冷却 / 合并反馈 / warnModel）、host-agents followup
// 结构面、assemble 的指南段注册 / 卸载注销、turn/end 审查 → onReview 提示与延后一拍注入。

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  mergeTuiConfig,
  normalizeConfig,
  normalizeSymbolNormalizerConfig,
} from "../src/app/config.ts";
import {
  buildSymbolGuide,
  createSymbolNormalizerRuntime,
  DEFAULT_ALIASES,
  DEFAULT_RECOMMENDED,
  DEFAULT_SYMBOL_COOLDOWN_MS,
  DEFAULT_SYMBOL_COOLDOWN_RUNS,
  isSymbolNormalizerService,
  maskCodeSpans,
  normalizeSymbols,
  resolveSymbolRules,
  SYMBOL_GUIDE_SECTION_NAME,
  SYMBOL_GUIDE_SECTION_ORDER,
  SymbolReviewer,
} from "../src/app/symbol-normalizer.ts";
import {
  agentFollowupOf,
  asAgentFollowup,
  asAgentsFace,
  buildInjectedUserMessage,
  followupAfterIdle,
  SYMBOL_FEEDBACK_SOURCE_KIND,
  waitForAgentIdle,
} from "../src/app/adapter/host-agents.ts";
import { assemble } from "../src/main.ts";
import { createFakeRenderer } from "./helpers/fakeRenderer.ts";
import { createFakeAgent, sectionsText } from "./helpers/appHarness.ts";

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(PKG_DIR, "..");

/** 一拍宏任务（等 `setImmediate` 兜底路径落地） */
function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** 造一个审查器（默认冷却关闭，便于文案断言；冷却用例单独配置） */
function reviewer(
  overrides: Record<string, unknown> = {},
  now: () => number = Date.now,
): SymbolReviewer {
  return new SymbolReviewer({
    rules: resolveSymbolRules({ cooldownMs: 0, cooldownRuns: 0, ...overrides }),
    now,
  });
}

// ---------------- 符号表与归一 ----------------

test("符号表：推荐表与 dev/standard 的 SYMBOLS 一致，变体映射全部落入内置别名", async () => {
  assert.equal(DEFAULT_RECOMMENDED.length, 39);
  assert.equal(new Set(DEFAULT_RECOMMENDED).size, 39, "推荐表无重复");
  const rulesPath = join(REPO_ROOT, "dev/standard/rules.mjs");
  if (!existsSync(rulesPath)) return; // 单包独立运行时跳过同源核对
  const rules = (await import(pathToFileURL(rulesPath).href)) as {
    SYMBOLS: string[];
    VARIANTS: Record<string, string>;
  };
  assert.deepEqual(DEFAULT_RECOMMENDED, rules.SYMBOLS, "推荐表与 SYMBOLS 同源");
  for (const [from, to] of Object.entries(rules.VARIANTS)) {
    assert.equal(
      DEFAULT_ALIASES[from],
      to,
      `AGENTS.md 固定映射 ${from}→${to} 必须在内置别名中`,
    );
  }
});

test("normalizeSymbols：别名替换、无替代记号入 unrecommended、展示层保留原文", () => {
  const rules = resolveSymbolRules();
  const result = normalizeSymbols("✔ 完成 ❌ ⚠ ★ 🟥 ➡ ℹ", rules);
  assert.equal(result.text, "✓ 完成 ✗ △ ★ ■ → ⓘ");
  assert.equal(result.replacedCount, 6);
  assert.deepEqual(
    result.unrecommended,
    ["★"],
    "白名单外符号保留原文并记入提醒集合",
  );
  assert.deepEqual(
    result.remaps.map((m) => `${m.from}→${m.to}`),
    ["✔→✓", "❌→✗", "⚠→△", "🟥→■", "➡→→", "ℹ→ⓘ"],
  );
  assert.ok(
    result.emojiRemaps.some((m) => m.from === "❌" && m.to === "✗"),
    "emoji 起源替换单列（反馈要求更换）",
  );
  assert.ok(
    !result.emojiRemaps.some((m) => m.from === "✔"),
    "细线变体不算 emoji 起源",
  );
  // 展示层归一作用于全文（代码段豁免只影响审查，不影响展示替换）
  assert.equal(normalizeSymbols("`❌`", rules).text, "`✗`");
  // 正文内容性字符（框线 / 方块元素 / 数学括号）放行
  assert.deepEqual(normalizeSymbols("│ ├─ ─ ✓", rules).unrecommended, []);
  // 配置追加推荐符 / 覆盖别名
  const custom = resolveSymbolRules({
    recommended: ["★"],
    aliases: { "✔": "√" },
  });
  const customized = normalizeSymbols("★ ✔", custom);
  assert.equal(customized.text, "★ √");
  assert.deepEqual(customized.unrecommended, []);
});

test("maskCodeSpans：围栏（闭合 / 未闭合）与内联代码等长掩码", () => {
  const inline = "见 `❌→✗` 与 ✔";
  const maskedInline = maskCodeSpans(inline);
  assert.equal(maskedInline.length, inline.length, "按码点等长 → 字符数不变");
  assert.ok(!maskedInline.includes("❌"));
  assert.ok(maskedInline.includes("✔"), "代码外的 ✔ 保留");
  const fenced = "前\n```\n❌ ✔\n```\n后 ✔";
  const maskedFenced = maskCodeSpans(fenced);
  assert.ok(!maskedFenced.includes("❌"));
  assert.equal((maskedFenced.match(/✔/g) ?? []).length, 1, "只留围栏外的 ✔");
  const unclosed = "前\n```\n❌ ⭐";
  const maskedUnclosed = maskCodeSpans(unclosed);
  assert.ok(!maskedUnclosed.includes("❌"), "未闭合围栏掩到文末");
});

// ---------------- 配置归一 ----------------

test("normalizeSymbolNormalizerConfig：合法六键合并内置默认", () => {
  const rules = normalizeSymbolNormalizerConfig({
    recommended: ["★"],
    aliases: { "😀": "☺", "✔": "√" },
    warnModel: false,
    injectGuide: false,
    cooldownMs: 0,
    cooldownRuns: 2,
  });
  assert.equal(rules.recommendedSet.size, 40, "内置 39 + 追加 1");
  assert.ok(rules.recommendedSet.has("★"));
  assert.equal(Object.keys(rules.aliases).length, 98, "内置 97 + 追加 1");
  assert.equal(rules.aliases["😀"], "☺");
  assert.equal(rules.aliases["✔"], "√", "覆盖同键内置");
  assert.equal(rules.warnModel, false);
  assert.equal(rules.injectGuide, false);
  assert.equal(rules.cooldownMs, 0);
  assert.equal(rules.cooldownRuns, 2);
  // 空对象 / 缺省 → 旧代默认值
  const defaults = normalizeSymbolNormalizerConfig({});
  assert.equal(defaults.recommendedSet.size, 39);
  assert.equal(Object.keys(defaults.aliases).length, 97);
  assert.equal(defaults.warnModel, true);
  assert.equal(defaults.injectGuide, true);
  assert.equal(defaults.cooldownMs, DEFAULT_SYMBOL_COOLDOWN_MS);
  assert.equal(defaults.cooldownRuns, DEFAULT_SYMBOL_COOLDOWN_RUNS);
});

test("normalizeSymbolNormalizerConfig：非法值回退缺省并逐项告警", () => {
  const warnings: string[] = [];
  const rules = normalizeSymbolNormalizerConfig(
    {
      recommended: "x",
      aliases: { a: 1, b: "✗", "": "✓" },
      warnModel: "no",
      injectGuide: 3,
      cooldownMs: -1,
      cooldownRuns: Number.NaN,
    },
    (message) => warnings.push(message),
  );
  assert.equal(rules.recommendedSet.size, 39, "非数组整键回退默认");
  assert.equal(Object.keys(rules.aliases).length, 98, "非法项忽略，合法项保留");
  assert.equal(rules.aliases["b"], "✗");
  assert.equal(rules.warnModel, true);
  assert.equal(rules.injectGuide, true);
  assert.equal(rules.cooldownMs, DEFAULT_SYMBOL_COOLDOWN_MS);
  assert.equal(rules.cooldownRuns, DEFAULT_SYMBOL_COOLDOWN_RUNS);
  assert.equal(warnings.length, 7, "非法键与非空键 / 空键各告警一次");
  assert.ok(warnings.some((w) => w.includes("recommended")));
  assert.ok(warnings.some((w) => w.includes("aliases.a=1")));
  assert.ok(warnings.some((w) => w.includes("aliases.(空键)")));
  assert.ok(warnings.some((w) => w.includes("warnModel=no")));
  assert.ok(warnings.some((w) => w.includes("injectGuide=3")));
  assert.ok(warnings.some((w) => w.includes("cooldownMs=-1")));
  assert.ok(warnings.some((w) => w.includes("cooldownRuns=NaN")));
  // 非对象整段回退
  const badWarnings: string[] = [];
  const fallback = normalizeSymbolNormalizerConfig("oops", (m) =>
    badWarnings.push(m),
  );
  assert.equal(fallback.warnModel, true);
  assert.equal(badWarnings.length, 1);
  assert.match(badWarnings[0] ?? "", /symbolNormalizer=oops 非法/);
  // recommended 逐项忽略非法项、保留合法项
  const itemWarnings: string[] = [];
  const partial = normalizeSymbolNormalizerConfig(
    { recommended: ["★", "", 3] },
    (m) => itemWarnings.push(m),
  );
  assert.equal(partial.recommendedSet.size, 40);
  assert.equal(itemWarnings.length, 2);
  // 非负小数向下取整；aliases 空串值合法（删除该符号）
  const floored = normalizeSymbolNormalizerConfig({
    cooldownMs: 12.9,
    cooldownRuns: 2.9,
    aliases: { "✅": "" },
  });
  assert.equal(floored.cooldownMs, 12);
  assert.equal(floored.cooldownRuns, 2);
  assert.equal(floored.aliases["✅"], "");
});

test("配置段：normalizeConfig 透传对象、mergeTuiConfig 段内浅合并", () => {
  const file = normalizeConfig({
    symbolNormalizer: { warnModel: false, aliases: { "✔": "√" } },
  });
  assert.deepEqual(file.symbolNormalizer, {
    warnModel: false,
    aliases: { "✔": "√" },
  });
  assert.equal(
    normalizeConfig({ symbolNormalizer: "oops" }).symbolNormalizer,
    undefined,
    "非对象整段忽略（交 main 归一处告警）",
  );
  const merged = mergeTuiConfig(file, {
    symbolNormalizer: { warnModel: true, cooldownMs: 1000 },
  });
  assert.equal(merged.symbolNormalizer?.warnModel, true, "patch 覆盖同名键");
  assert.deepEqual(
    merged.symbolNormalizer?.aliases,
    { "✔": "√" },
    "patch 未重述的键保留文件值",
  );
  assert.equal(merged.symbolNormalizer?.cooldownMs, 1000);
});

// ---------------- 服务面运行体 ----------------

test("服务面：normalize / onReview / status，监听器注销与抛错隔离", () => {
  let sessions = 0;
  const warns: string[] = [];
  const runtime = createSymbolNormalizerRuntime(resolveSymbolRules(), {
    sessions: () => sessions,
    warn: (message) => warns.push(message),
  });
  assert.ok(isSymbolNormalizerService(runtime.service));
  assert.equal(isSymbolNormalizerService({ normalize: 1 }), false);
  assert.equal(isSymbolNormalizerService(undefined), false);
  assert.equal(runtime.service.normalize("✔").text, "✓");
  sessions = 2;
  assert.deepEqual(runtime.service.status(), {
    recommended: 39,
    aliases: 97,
    warnModel: true,
    cooldownMs: DEFAULT_SYMBOL_COOLDOWN_MS,
    cooldownRuns: DEFAULT_SYMBOL_COOLDOWN_RUNS,
    sessions: 2,
  });
  const seen: string[] = [];
  const off = runtime.service.onReview((event) => seen.push(event.notice));
  const offThrowing = runtime.service.onReview(() => {
    throw new Error("listener boom");
  });
  runtime.emitReview({
    sessionId: "s1",
    notice: "n1",
    feedback: "[符号规范] f",
  });
  assert.deepEqual(seen, ["n1"]);
  assert.equal(warns.length, 1, "抛错监听器隔离并告警");
  assert.match(warns[0] ?? "", /onReview 监听器抛错/);
  off();
  offThrowing();
  runtime.emitReview({ sessionId: "s1", notice: "n2", feedback: null });
  assert.deepEqual(seen, ["n1"], "注销后不再收到事件");
});

// ---------------- 指南段 ----------------

test("buildSymbolGuide：文本由配置生成、10 行、别名上限 20、自身不被审查命中", () => {
  const guide = buildSymbolGuide(resolveSymbolRules({ recommended: ["§"] }));
  for (const ch of DEFAULT_RECOMMENDED) {
    assert.ok(guide.includes(ch), `白名单应含：${ch}`);
  }
  assert.ok(guide.includes("§"), "配置追加的推荐字符应出现在白名单里");
  const lines = guide.split("\n");
  assert.equal(lines[0], "[符号规范]", "首行恰为标签");
  assert.equal(lines.length, 10, "标签 + 7 条要求 + 空行 + 尾行工作流指令");
  assert.match(lines[1] ?? "", /^1\. 禁止 emoji/);
  assert.match(lines[2] ?? "", /^2\. 状态 \/ 方向 \/ 几何类/);
  assert.match(lines[3] ?? "", /^3\. 中文标点/);
  assert.match(lines[4] ?? "", /^4\. 非 ASCII 符号/);
  assert.match(lines[5] ?? "", /^5\. 推荐符号白名单：/);
  assert.match(lines[6] ?? "", /^6\. 下列变体必须改用推荐符：/);
  assert.match(lines[7] ?? "", /^7\. 行内代码与围栏代码块内的符号不参与审查/);
  assert.equal(lines[8], "");
  assert.equal(
    lines[9],
    "若本会话有正在进行的工作, 了解后继续原任务; 否则停下等待指令, 不要自行去工作区找任务.",
  );
  assert.equal(SYMBOL_GUIDE_SECTION_NAME, "symbol-normalizer/guide");
  assert.equal(SYMBOL_GUIDE_SECTION_ORDER, 4000);
  // 别名映射取自配置且用行内代码包裹：覆盖后生效，掩码后自审无违规
  const rules = resolveSymbolRules({ aliases: { "❌": "×" } });
  const customized = buildSymbolGuide(rules);
  assert.ok(customized.includes("`❌→×`"), "配置覆盖后的映射应出现");
  assert.ok(!customized.includes("`❌→✗`"), "被覆盖的旧映射不应出现");
  const audit = normalizeSymbols(maskCodeSpans(customized), rules);
  assert.equal(audit.replacedCount, 0, "指南掩码后不应发生别名替换");
  assert.deepEqual(audit.unrecommended, [], "指南掩码后不应有白名单外符号");
  // 别名条数上限 20
  const aliases: Record<string, string> = {};
  for (let i = 0; i < 30; i += 1) {
    aliases[String.fromCharCode(0x2460 + i)] = "✗";
  }
  const aliasLine = buildSymbolGuide(resolveSymbolRules({ aliases }))
    .split("\n")
    .find((line) => line.startsWith("6. 下列变体必须改用推荐符"));
  assert.ok(aliasLine !== undefined);
  const pairs = (aliasLine.match(/`/g) ?? []).length / 2;
  assert.ok(pairs > 0 && pairs <= 20, `映射列出条数应受限（实际 ${pairs}）`);
});

// ---------------- 回合审查与冷却 ----------------

test("审查：替换与警示生成 notice 与合并反馈；无违规返回 null", () => {
  const r = reviewer();
  const result = r.review("s1", "完成 ✔，失败 ❌，星标 ⭐。");
  assert.ok(result !== null);
  assert.equal(
    result.notice,
    "符号已替换 2 处为推荐符号；未推荐符号：⭐（建议用推荐符号或文字）",
  );
  assert.ok(result.feedback !== null);
  assert.match(result.feedback, /^\[符号规范\] /);
  assert.match(result.feedback, /请将「❌」改为「✗」/);
  assert.match(result.feedback, /另有 1 处变体符号已按推荐替换/);
  assert.match(result.feedback, /「⭐」无推荐替代/);
  assert.equal(r.review("s1", "正常文本，无符号问题。"), null);
  // 仅警示时 notice 无替换计数与前导分隔符
  const onlyWarn = r.review("s1", "星标 ⭐ 无替代。");
  assert.equal(onlyWarn?.notice, "未推荐符号：⭐（建议用推荐符号或文字）");
  // ⇆（TUI 回合号标记）在推荐表内，不触发审查
  assert.equal(r.review("s1", "回合分隔线 ⇆3 与 ⇆12。"), null);
});

test("审查：代码段与内联代码里的引用示例不判违规（豁免代码段）", () => {
  const r = reviewer();
  assert.equal(
    r.review("s1", "别名替换（`✔→✓`、`❌→✗`）如下。"),
    null,
    "内联代码里的示例不算违规",
  );
  assert.equal(
    r.review("s1", "示例：\n```\n❌ ✔ ⭐\n```\n以上是替换表。"),
    null,
    "围栏块里的示例不算违规",
  );
  const real = r.review("s1", "失败 ❌。");
  assert.ok(real !== null, "散文里的真实使用仍提醒");
  assert.match(real.feedback ?? "", /请将「❌」改为「✗」/);
});

test("审查：warnModel=false 只给 notice、不给反馈；警示白名单取自规则面", () => {
  const silent = reviewer({ warnModel: false }).review("s1", "失败 ❌。");
  assert.ok(silent !== null);
  assert.match(silent.notice, /符号已替换 1 处为推荐符号/);
  assert.equal(silent.feedback, null);
  const feedback = reviewer().review("s1", "星标 ⭐ 无替代。")?.feedback ?? "";
  assert.ok(
    feedback.includes(DEFAULT_RECOMMENDED.join(" ")),
    "文案应含完整推荐白名单（取自 rules，不硬编码）",
  );
  const withConfig =
    reviewer({ recommended: ["§"] }).review("s2", "星标 ⭐ 无替代。")
      ?.feedback ?? "";
  assert.ok(withConfig.includes("§"), "配置追加的推荐字符应进文案");
});

test("审查：空串别名要求删除、同符号只列一次；emoji 冷却期内跳过", () => {
  const deleting = reviewer({ aliases: { "✅": "" } }).review(
    "s1",
    "完成 ✅，另一个 ✅。",
  );
  assert.ok(deleting !== null);
  assert.match(deleting.notice, /符号已替换 1 处为推荐符号/);
  assert.match(deleting.feedback ?? "", /请删除「✅」/);
  assert.doesNotMatch(deleting.feedback ?? "", /请将「✅」/);
  assert.equal(
    (deleting.feedback!.match(/请删除「✅」/g) ?? []).length,
    1,
    "同一 emoji 重复出现只列一次",
  );
  let now = 1_000;
  const r = reviewer({ cooldownMs: 5_000 }, () => now);
  assert.ok(r.review("s1", "完成 ✅。") !== null, "首次提醒");
  assert.equal(r.review("s1", "完成 ✅。"), null, "冷却期内全跳过");
  now = 7_000;
  const again = r.review("s1", "完成 ✅。");
  assert.ok(again !== null, "冷却过期后恢复");
  assert.match(again.feedback ?? "", /请将「✅」改为「✓」/);
});

test("审查：冷却时间窗 / run 计数 / 双维度任一未过期 / 会话隔离 / clearSession", () => {
  let now = 1_000;
  const timed = reviewer({ cooldownMs: 5_000 }, () => now);
  assert.ok(timed.review("s1", "失败 ❌。") !== null);
  now = 2_000;
  assert.equal(timed.review("s1", "失败 ❌。"), null, "冷却期内跳过");
  now = 7_000;
  assert.ok(timed.review("s1", "失败 ❌。") !== null, "冷却过期后恢复");

  const runs = reviewer({ cooldownRuns: 3 });
  assert.ok(runs.review("s1", "失败 ❌。") !== null, "第 1 次提醒");
  assert.equal(runs.review("s1", "失败 ❌。"), null, "run 冷却中跳过");
  assert.ok(runs.review("s2", "失败 ❌。") !== null, "另一个会话不受影响");
  assert.ok(runs.review("s3", "失败 ❌。") !== null, "第三个会话不受影响");
  assert.equal(runs.sessionCount(), 3);
  runs.clearSession("s1");
  assert.equal(runs.sessionCount(), 2);
  assert.ok(runs.review("s1", "失败 ❌。") !== null, "清空后重新可提醒");

  // 双维度：时间过期但 run 未过期仍冷却；run 过期但时间未过期仍冷却
  let dualNow = 10_000;
  const dual = reviewer({ cooldownMs: 1_000, cooldownRuns: 3 }, () => dualNow);
  assert.ok(dual.review("s1", "失败 ❌。") !== null);
  dualNow = 20_000; // 时间维度已过期
  assert.equal(dual.review("s1", "失败 ❌。"), null, "run 维度未过期 → 仍冷却");
  const timeOnly = reviewer({ cooldownMs: 60_000, cooldownRuns: 0 });
  assert.ok(timeOnly.review("s1", "失败 ❌。") !== null);
  assert.equal(
    timeOnly.review("s1", "失败 ❌。"),
    null,
    "cooldownRuns=0 关闭次数维度，时间维度仍生效",
  );
  const runsOnly = reviewer({ cooldownMs: 0, cooldownRuns: 2 });
  assert.ok(runsOnly.review("s1", "失败 ❌。") !== null);
  assert.equal(
    runsOnly.review("s1", "失败 ❌。"),
    null,
    "cooldownMs=0 关闭时间维度，次数维度仍生效",
  );
});

// ---------------- host-agents followup 结构面 ----------------

test("host-agents：agents.get 与 followup 结构面、receiver 绑定、结构化消息形状", async () => {
  assert.ok(
    asAgentsFace({ get: () => undefined }) !== undefined,
    "仅 get 也认 agents 面",
  );
  assert.equal(asAgentsFace({}), undefined);
  let idleCalls = 0;
  let followupCalls = 0;
  const received: unknown[] = [];
  const raw = {
    whenIdle(): Promise<void> {
      idleCalls += 1;
      return Promise.resolve();
    },
    followup(message: unknown): void {
      // 依赖 this 的类方法：receiver 绑定错误时 here 读不到 receiver 标记
      followupCalls += 1;
      received.push({ message, receiver: this });
    },
  };
  const face = asAgentFollowup(raw);
  assert.ok(face !== undefined);
  assert.ok(
    agentFollowupOf({ get: (id) => (id === "s1" ? raw : undefined) }, "s1") !==
      undefined,
  );
  assert.equal(agentFollowupOf({ get: () => undefined }, "s1"), undefined);
  assert.equal(agentFollowupOf(undefined, "s1"), undefined);
  assert.equal(
    agentFollowupOf({ get: () => ({}) }, "s1"),
    undefined,
    "无 followup 不算注入面",
  );
  const msg = buildInjectedUserMessage("反馈正文");
  assert.ok(msg.id.length > 0, "唯一消息 id（宿主持久化按 id 判 identified）");
  assert.equal(msg.role, "user");
  assert.deepEqual(msg.content, [{ type: "text", text: "反馈正文" }]);
  assert.equal(msg.source.kind, SYMBOL_FEEDBACK_SOURCE_KIND);
  assert.equal(SYMBOL_FEEDBACK_SOURCE_KIND, "symbol-normalizer");
  // followupAfterIdle：等 whenIdle → 以原对象为 receiver 调 followup
  assert.equal(
    await followupAfterIdle({
      agents: { get: () => raw },
      sessionId: "s1",
      message: msg,
      warn: () => {},
    }),
    true,
  );
  assert.equal(idleCalls, 1);
  assert.equal(followupCalls, 1);
  assert.equal((received[0] as { receiver: unknown }).receiver, raw);
});

test("followupAfterIdle：whenIdle 未完成前不注入；抛错退回宏任务；拒绝 / 失败只告警", async () => {
  let idleCalls = 0;
  let followupCalls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gated = {
    whenIdle(): Promise<void> {
      idleCalls += 1;
      return gate;
    },
    followup(): void {
      followupCalls += 1;
    },
  };
  const msg = buildInjectedUserMessage("反馈正文");
  const pending = followupAfterIdle({
    agents: { get: () => gated },
    sessionId: "s1",
    message: msg,
    warn: () => {},
  });
  await tick();
  assert.equal(idleCalls, 1);
  assert.equal(followupCalls, 0, "whenIdle 未完成前不 followup");
  release();
  assert.equal(await pending, true);
  assert.equal(followupCalls, 1);

  // whenIdle 抛错 → 告警一次并退回一拍宏任务仍注入
  const warns: string[] = [];
  let injected = 0;
  const bad = {
    whenIdle: () => Promise.reject(new Error("no idle")),
    followup: () => {
      injected += 1;
    },
  };
  assert.equal(
    await followupAfterIdle({
      agents: { get: () => bad },
      sessionId: "s2",
      message: msg,
      warn: (key) => warns.push(key),
    }),
    true,
  );
  assert.deepEqual(warns, ["when-idle"]);
  assert.equal(injected, 1);
  // waitForAgentIdle 缺 whenIdle 时也退回一拍宏任务
  let released = false;
  await waitForAgentIdle({ followup: () => {} }, () => {
    released = true;
  });
  assert.equal(released, false, "缺 whenIdle 时不应告警");

  // 缺 agent / shouldInject 拒绝 / followup 同步抛错 / 异步拒绝
  const noAgent: string[] = [];
  assert.equal(
    await followupAfterIdle({
      agents: { get: () => undefined },
      sessionId: "s3",
      message: msg,
      warn: (key) => noAgent.push(key),
    }),
    false,
  );
  assert.deepEqual(noAgent, ["agent:s3"]);
  let skipped = 0;
  assert.equal(
    await followupAfterIdle({
      agents: {
        get: () => ({
          followup: () => {
            skipped += 1;
          },
        }),
      },
      sessionId: "s4",
      message: msg,
      shouldInject: () => false,
      warn: () => {},
    }),
    false,
  );
  assert.equal(skipped, 0, "shouldInject=false 放弃注入");
  const throwWarns: string[] = [];
  assert.equal(
    await followupAfterIdle({
      agents: {
        get: () => ({
          followup: () => {
            throw new Error("boom");
          },
        }),
      },
      sessionId: "s5",
      message: msg,
      warn: (key) => throwWarns.push(key),
    }),
    false,
  );
  assert.deepEqual(throwWarns, ["followup:throw"]);
  const asyncWarns: string[] = [];
  await followupAfterIdle({
    agents: {
      get: () => ({
        followup: () => Promise.reject(new Error("late")),
      }),
    },
    sessionId: "s6",
    message: msg,
    warn: (key) => asyncWarns.push(key),
  });
  await tick();
  assert.deepEqual(asyncWarns, ["followup:async"]);
});

// ---------------- assemble 接线（指南段 / 审查 / 注入） ----------------

interface SectionRecord {
  name: string;
  order: number;
  text: string;
  interpolate?: boolean;
}

interface FakeHostOptions {
  systemPrompt?: boolean;
  getAgent?: boolean;
  noWhenIdle?: boolean;
}

/** 注入式假宿主：记录 section、provide、事件监听与 followup；供 assemble 集成用例 */
function fakeHost(options: FakeHostOptions = {}) {
  const agent = createFakeAgent("session-fake");
  const listeners = new Map<string, ((...args: unknown[]) => unknown)[]>();
  const sections: SectionRecord[] = [];
  let sectionStops = 0;
  const followups: unknown[] = [];
  const warnings: string[] = [];
  const provided: Record<string, unknown> = {};
  const injectionAgent = {
    followup: (message: unknown): void => {
      followups.push(message);
    },
    ...(options.noWhenIdle === true
      ? {}
      : { whenIdle: (): Promise<void> => Promise.resolve() }),
  };
  const services: Record<string, unknown> = {
    cmdlineArgs: { get: () => [] },
    cBoundary: { register: () => () => {} },
    agents: {
      create: () =>
        Promise.resolve({ agent, dispose: () => Promise.resolve() }),
      resume: () =>
        Promise.resolve({ agent, dispose: () => Promise.resolve() }),
      ...(options.getAgent === false
        ? {}
        : {
            get: (id: string) =>
              id === "session-fake" ? injectionAgent : undefined,
          }),
    },
  };
  if (options.systemPrompt !== false) {
    services["systemPrompt"] = {
      section: (section: SectionRecord) => {
        sections.push(section);
        return () => {
          sectionStops += 1;
        };
      },
    };
  }
  const ctx = {
    get: (name: string) => services[name],
    provide: (name: string, value: unknown) => {
      provided[name] = value;
      services[name] = value;
    },
    on: (name: string, listener: (...args: unknown[]) => unknown) => {
      const list = listeners.get(name) ?? [];
      list.push(listener);
      listeners.set(name, list);
      return () => {};
    },
    effect: (run: () => () => void) => {
      run();
    },
    logger: () => ({ warn: (message: string) => warnings.push(message) }),
  };
  const emit = (name: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(name) ?? []) listener(...args);
  };
  return {
    ctx,
    emit,
    sections,
    sectionStops: () => sectionStops,
    followups,
    warnings,
    provided,
  };
}

const SESSION = { id: "session-fake" };
const turnStart = (turn: number, seq: number) => ({
  type: "turn/start",
  seq,
  time: 1000 + seq,
  data: { turn },
});
const assistantEvent = (text: string, seq: number) => ({
  type: "assistant/message",
  seq,
  time: 1000 + seq,
  data: {
    turn: 1,
    step: 1,
    message: { role: "assistant", content: [{ type: "text", text }] },
  },
});
const turnEnd = (seq: number) => ({
  type: "turn/end",
  seq,
  time: 1000 + seq,
  data: { reason: "completed" },
});

test("assemble：指南段经 systemPrompt.section 注册（name / order / interpolate）并随卸载注销", async () => {
  const host = fakeHost();
  const assembly = await assemble({
    ctx: host.ctx,
    renderer: createFakeRenderer(),
  });
  assert.equal(host.sections.length, 1);
  const section = host.sections[0]!;
  assert.equal(section.name, "symbol-normalizer/guide");
  assert.equal(section.order, 4000);
  assert.equal(section.interpolate, false);
  assert.match(section.text, /推荐符号白名单/);
  assert.ok(section.text.startsWith("[符号规范]"));
  assembly.dispose({ exit: false });
  assert.equal(host.sectionStops(), 1, "卸载时注销指南段");

  // injectGuide=false 时不注册
  const offHost = fakeHost();
  const offAssembly = await assemble({
    ctx: offHost.ctx,
    renderer: createFakeRenderer(),
    config: { symbolNormalizer: { injectGuide: false } },
  });
  assert.equal(offHost.sections.length, 0);
  offAssembly.dispose({ exit: false });

  // systemPrompt 缺席：只告警一次，装配与审查仍可用
  const noSp = fakeHost({ systemPrompt: false });
  const noSpAssembly = await assemble({
    ctx: noSp.ctx,
    renderer: createFakeRenderer(),
  });
  assert.equal(noSp.sections.length, 0);
  assert.ok(
    noSp.warnings.some((w) => w.includes("systemPrompt 不可用")),
    "缺 systemPrompt 告警",
  );
  noSpAssembly.dispose({ exit: false });
});

test("assemble：turn/end 审查整回合正文 → onReview 提示 + 延后一拍 followup（结构化消息）", async () => {
  const host = fakeHost();
  const assembly = await assemble({
    ctx: host.ctx,
    renderer: createFakeRenderer(),
    config: { symbolNormalizer: { cooldownMs: 0, cooldownRuns: 0 } },
  });
  // 两步正文累积成整回合再审查；事件回调内不得同步 followup
  host.emit("session/event", SESSION, turnStart(1, 0));
  host.emit("session/event", SESSION, assistantEvent("第一步 ✔", 1));
  host.emit("session/event", SESSION, assistantEvent("第二步 ❌ 星标 ⭐", 2));
  host.emit("session/event", SESSION, turnEnd(3));
  assert.equal(host.followups.length, 0, "turn/end 回调内不同步注入");
  await tick();
  assert.equal(host.followups.length, 1, "延后一拍注入 1 条");
  const message = host.followups[0] as {
    id: string;
    role: string;
    content: { type: string; text: string }[];
    source: { kind: string };
  };
  assert.ok(message.id.length > 0);
  assert.equal(message.role, "user");
  assert.equal(message.content[0]!.type, "text");
  assert.match(message.content[0]!.text, /^\[符号规范\] /);
  assert.match(message.content[0]!.text, /请将「❌」改为「✗」/);
  assert.match(message.content[0]!.text, /另有 1 处变体符号已按推荐替换/);
  assert.match(message.content[0]!.text, /「⭐」无推荐替代/);
  assert.equal(message.source.kind, "symbol-normalizer");
  // App 收到 onReview，活跃会话写入本地提示（notice 带时间与来源前缀）
  const noticeText = sectionsText(assembly.app.sections);
  assert.match(noticeText, /符号已替换 2 处为推荐符号/);
  assert.match(noticeText, /未推荐符号：⭐/);
  // 服务面 status().sessions 反映冷却记账会话数
  const service = host.provided["symbolNormalizer"] as {
    status(): { sessions: number; recommended: number; aliases: number };
  };
  assert.equal(service.status().sessions, 1);
  assert.equal(service.status().recommended, 39);
  assert.equal(service.status().aliases, 97);
  assembly.dispose({ exit: false });
});

test("assemble：代码段豁免 / 逐符号冷却 / warnModel=false 只提示人 / /symbol-unify off 不审查不注入", async () => {
  // 默认冷却（10 分钟 / 3 run）：同会话第二次同一违规被冷却跳过
  const host = fakeHost();
  const assembly = await assemble({
    ctx: host.ctx,
    renderer: createFakeRenderer(),
  });
  host.emit("session/event", SESSION, turnStart(1, 0));
  host.emit("session/event", SESSION, assistantEvent("失败 ❌。", 1));
  host.emit("session/event", SESSION, turnEnd(2));
  await tick();
  assert.equal(host.followups.length, 1, "首次命中注入");
  host.emit("session/event", SESSION, turnStart(2, 3));
  host.emit("session/event", SESSION, assistantEvent("又失败 ❌。", 4));
  host.emit("session/event", SESSION, turnEnd(5));
  await tick();
  assert.equal(host.followups.length, 1, "冷却期内不重复注入");
  // 纯代码段示例：不审查不注入
  host.emit("session/event", SESSION, turnStart(3, 6));
  host.emit(
    "session/event",
    SESSION,
    assistantEvent("示例 `❌→✗` 与 ```\n⭐\n``` 都在代码里", 7),
  );
  host.emit("session/event", SESSION, turnEnd(8));
  await tick();
  assert.equal(host.followups.length, 1, "代码段豁免不注入");
  assembly.dispose({ exit: false });

  // warnModel=false：仍给人类 notice，但不注入模型反馈
  const noModel = fakeHost();
  const noModelAssembly = await assemble({
    ctx: noModel.ctx,
    renderer: createFakeRenderer(),
    config: {
      symbolNormalizer: { warnModel: false, cooldownMs: 0, cooldownRuns: 0 },
    },
  });
  noModel.emit("session/event", SESSION, turnStart(1, 0));
  noModel.emit("session/event", SESSION, assistantEvent("失败 ❌。", 1));
  noModel.emit("session/event", SESSION, turnEnd(2));
  await tick();
  assert.equal(noModel.followups.length, 0, "warnModel=false 不注入");
  assert.match(
    sectionsText(noModelAssembly.app.sections),
    /符号已替换 1 处为推荐符号/,
  );
  noModelAssembly.dispose({ exit: false });

  // /symbol-unify off：原样、不审查不注入不提示
  const offHost = fakeHost();
  const offAssembly = await assemble({
    ctx: offHost.ctx,
    renderer: createFakeRenderer(),
  });
  for (const ch of "/symbol-unify off") {
    offAssembly.app.handleKey({
      name: ch,
      ctrl: false,
      meta: false,
      shift: false,
    });
  }
  offAssembly.app.handleKey({
    name: "enter",
    ctrl: false,
    meta: false,
    shift: false,
  });
  await tick();
  assert.equal(offAssembly.app.state.symbolUnify, false);
  offHost.emit("session/event", SESSION, turnStart(1, 0));
  offHost.emit("session/event", SESSION, assistantEvent("失败 ❌。", 1));
  offHost.emit("session/event", SESSION, turnEnd(2));
  await tick();
  assert.equal(offHost.followups.length, 0, "off 不注入");
  assert.doesNotMatch(
    sectionsText(offAssembly.app.sections),
    /符号已替换 1 处为推荐符号/,
    "off 不审查不提示",
  );
  offAssembly.dispose({ exit: false });

  // agents.get 缺失：只告警一次，不抛
  const noGet = fakeHost({ getAgent: false });
  const noGetAssembly = await assemble({
    ctx: noGet.ctx,
    renderer: createFakeRenderer(),
    config: { symbolNormalizer: { cooldownMs: 0, cooldownRuns: 0 } },
  });
  noGet.emit("session/event", SESSION, turnStart(1, 0));
  noGet.emit("session/event", SESSION, assistantEvent("失败 ❌。", 1));
  noGet.emit("session/event", SESSION, turnEnd(2));
  await tick();
  assert.ok(
    noGet.warnings.some((w) => w.includes("无可用 agent")),
    "缺 agents.get 告警一次并跳过注入",
  );
  assert.equal(noGet.followups.length, 0);
  noGetAssembly.dispose({ exit: false });
});
