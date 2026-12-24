/**
 * 学习观测器用例（`learn-observe.ts`：事件状态机 / A、B 层 / 审阅合并窗口 / 回填 / 自记集合）。
 *
 * 全部用假件与手控定时器（合并窗口不依赖真实时间），不连真实模型、不启动 dsh；
 * 接线层（`createBundle` / 命令面 / 判定阶梯）的端到端用例见 `learn.test.ts`。
 */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { CallTable } from "../src/calls.ts";
import { resolveConfig, type Config } from "../src/config.ts";
import { FingerprintStore } from "../src/fingerprint.ts";
import { FormStore, formOfCommand } from "../src/learn-rules.ts";
import {
  createLearner,
  readAuditCallIds,
  type Learner,
  type LearnerOptions,
} from "../src/learn-observe.ts";
import type { LearnCandidate, LearnReviewer } from "../src/review.ts";
import { SessionObserver, type SessionEventLike } from "../src/sessions.ts";
import type { FormView } from "../src/types.ts";
import { tempDir } from "./fakes.ts";

/** 手控定时器：窗口回调攒起来，由用例显式触发。 */
interface ManualScheduler {
  schedule: (fn: () => void, ms: number) => () => void;
  /** 已排期但还没触发的回调数。 */
  pending(): number;
  /** 触发全部已排期的回调。 */
  run(): void;
  /** 触发的窗口时长（断言 2 s 口径）。 */
  windows: number[];
}

function manualScheduler(): ManualScheduler {
  let queue: (() => void)[] = [];
  const windows: number[] = [];
  return {
    windows,
    schedule(fn, ms) {
      windows.push(ms);
      queue.push(fn);
      return () => {
        queue = queue.filter((item) => item !== fn);
      };
    },
    pending: () => queue.length,
    run() {
      const batch = queue;
      queue = [];
      for (const fn of batch) fn();
    },
  };
}

interface Harness {
  learner: Learner;
  forms: FormStore;
  fingerprints: FingerprintStore;
  calls: CallTable;
  sessions: SessionObserver;
  scheduler: ManualScheduler;
  reviews: { sessionId?: string; candidates: readonly LearnCandidate[] }[];
  logs: string[];
  warnings: string[];
  /** 记一次调用的参数（等价于 `tools/pre-execute` 侧）。 */
  record(callId: string, command: string, sessionId?: string): void;
  ask(sessionId: string, id: string, callId?: string, reason?: string): void;
  decide(
    sessionId: string,
    id: string,
    outcome: "allowed-once" | "rejected" | "cancelled" | "unavailable",
  ): void;
  result(sessionId: string, callId: string, isError: boolean): void;
  /** 人工放行一次命令（asked + decided）。 */
  manual(sessionId: string, id: string, callId: string, command: string): void;
  /** 成功执行一次（tool/result）。 */
  success(sessionId: string, callId: string): void;
  dispose(): void;
}

function createHarness(
  options: {
    config?: Config;
    outcome?:
      | { allow: boolean; risk: "low" | "medium" | "high"; reason?: string }
      | "throw";
    isActive?: () => boolean;
    now?: () => number;
    withReviewer?: boolean;
    history?: LearnerOptions["history"];
  } = {},
): Harness {
  const config = resolveConfig(options.config);
  const forms = new FormStore(config.formCapacity);
  const fingerprints = new FingerprintStore(config.fingerprintCapacity);
  const calls = new CallTable(config.callTableCapacity);
  const sessions = new SessionObserver();
  const scheduler = manualScheduler();
  const reviews: {
    sessionId?: string;
    candidates: readonly LearnCandidate[];
  }[] = [];
  const logs: string[] = [];
  const warnings: string[] = [];
  const reviewer: LearnReviewer | undefined =
    options.withReviewer === false
      ? undefined
      : async (request) => {
          reviews.push(request);
          if (options.outcome === "throw") throw new Error("审阅失败");
          const outcome = options.outcome ?? {
            allow: true,
            risk: "low" as const,
          };
          return request.candidates.map(() => outcome);
        };
  const learner = createLearner({
    config,
    calls,
    sessions,
    forms,
    fingerprints,
    isActive: options.isActive ?? (() => true),
    ...(reviewer === undefined ? {} : { reviewer }),
    warn: (message) => warnings.push(message),
    log: (message) => logs.push(message),
    schedule: scheduler.schedule,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.history === undefined ? {} : { history: options.history }),
  });
  const harness: Harness = {
    learner,
    forms,
    fingerprints,
    calls,
    sessions,
    scheduler,
    reviews,
    logs,
    warnings,
    record(callId, command, sessionId = "s1") {
      calls.record({
        callId,
        name: "bash",
        arguments: { command },
        sessionId,
        cwd: "/w",
      });
      sessions.observe(sessionId, {
        type: "tool/call",
        data: { callId, name: "bash", arguments: JSON.stringify({ command }) },
      });
    },
    ask(sessionId, id, callId, reason) {
      learner.observe(sessionId, {
        type: "approval/asked",
        data: {
          id,
          toolName: "bash",
          ...(callId === undefined ? {} : { callId }),
          ...(reason === undefined ? {} : { reason }),
        },
      });
    },
    decide(sessionId, id, outcome) {
      learner.observe(sessionId, {
        type: "approval/decided",
        data: { id, outcome },
      });
    },
    result(sessionId, callId, isError) {
      learner.observe(sessionId, {
        type: "tool/result",
        data: { message: { toolCallId: callId, isError } },
      });
    },
    manual(sessionId, id, callId, command) {
      harness.record(callId, command, sessionId);
      harness.ask(sessionId, id, callId);
      harness.decide(sessionId, id, "allowed-once");
    },
    success(sessionId, callId) {
      harness.result(sessionId, callId, false);
    },
    dispose() {
      learner.dispose();
    },
  };
  return harness;
}

/** 触发窗口并等批次落地。 */
async function settle(harness: Harness): Promise<void> {
  harness.scheduler.run();
  await harness.learner.flush();
}

function viewForms(harness: Harness, sessionId = "s1"): FormView[] {
  return harness.forms.list(sessionId);
}

test("02 本插件自己裁定的 allowed-once 不入学习（自记集合命中即跳过）", async () => {
  const harness = createHarness();
  harness.record("c1", "git push origin main");
  harness.learner.noteSelfDecision("c1");
  harness.ask("s1", "a1", "c1");
  harness.decide("s1", "a1", "allowed-once");
  await settle(harness);
  assert.equal(harness.forms.size(), 0);
  assert.equal(harness.fingerprints.size(), 0, "自记裁定的调用不记人工指纹");
  assert.equal(harness.reviews.length, 0, "不产生审阅请求");
  harness.dispose();
});

test("03 拒绝 / cancelled / unavailable 不入表", async () => {
  for (const outcome of ["rejected", "cancelled", "unavailable"] as const) {
    const harness = createHarness();
    harness.record("c1", "git push origin main");
    harness.ask("s1", "a1", "c1");
    harness.decide("s1", "a1", outcome);
    await settle(harness);
    assert.equal(harness.forms.size(), 0, outcome);
    assert.equal(harness.fingerprints.size(), 0, outcome);
    harness.dispose();
  }
});

test("09 取不到 callId / 参数原文：不学习也不报错", async () => {
  const harness = createHarness();
  harness.ask("s1", "a1");
  harness.decide("s1", "a1", "allowed-once");
  await settle(harness);
  assert.equal(harness.forms.size(), 0);
  assert.equal(harness.warnings.length, 0);

  harness.ask("s1", "a2", "missing");
  harness.decide("s1", "a2", "allowed-once");
  await settle(harness);
  assert.equal(harness.forms.size(), 0);
  assert.equal(harness.warnings.length, 0);
  harness.dispose();
});

test("14 关闭态：enabled false / mode off / learnFromManual false 都不学习、不审阅、不回填", async () => {
  for (const isActive of [() => false]) {
    const harness = createHarness({ isActive });
    harness.manual("s1", "a1", "c1", "git push origin main");
    await settle(harness);
    assert.equal(harness.forms.size(), 0);
    assert.equal(harness.reviews.length, 0);

    const free = createHarness({ config: { learnFromManual: false } });
    free.manual("s1", "a1", "c1", "git push origin main");
    await settle(free);
    assert.equal(free.forms.size(), 0);
    assert.equal(free.reviews.length, 0);
    assert.equal(
      await free.learner.rehydrate("s1"),
      0,
      "learnFromManual false 不回填",
    );
    harness.dispose();
    free.dispose();
  }
});

/* ── A / B 两层 ─────────────────────────────────────────────────────────── */

test("05 A 层：学一次后同形不同值命中；不同命令 / 子命令不命中", async () => {
  const harness = createHarness();
  harness.manual("s1", "a1", "c1", 'git commit -m "a"');
  await settle(harness);
  assert.equal(harness.forms.covers("s1", ["git commit -m <msg>"]), true);
  assert.equal(
    harness.forms.covers("s1", formOfCommand('git commit -m"b"') ?? []),
    true,
    "粘连写法与带空格写法等价",
  );
  assert.equal(
    harness.forms.covers("s1", formOfCommand('git push -m "b"') ?? []),
    false,
    "不同子命令不命中",
  );
  assert.equal(
    harness.forms.covers("s1", formOfCommand("git commit --amend") ?? []),
    false,
    "不同命令不命中",
  );
  harness.dispose();
});

test("06 B 层：第二次成功观测才泛化；只观测一次不泛化", async () => {
  const harness = createHarness();
  // 第一次人工放行 + 成功执行 → 只有一次成功观测
  harness.manual("s1", "a1", "c1", "git push origin main");
  await settle(harness);
  harness.success("s1", "c1");
  assert.equal(
    harness.forms.covers("s1", ["git push origin main"]),
    true,
    "精确形态在表里",
  );
  assert.equal(
    harness.forms.covers("s1", ["git push origin dev"]),
    false,
    "只观测一次不泛化（值位不同不命中）",
  );
  // 第二次：同段不同值的人工放行 + 成功执行 → 泛化
  harness.manual("s1", "a2", "c2", "git push origin dev");
  await settle(harness);
  harness.success("s1", "c2");
  await settle(harness);
  assert.equal(harness.forms.covers("s1", ["git push origin feature"]), true);
  assert.deepEqual(
    viewForms(harness).map((row) => row.form),
    ["git push origin <v>"],
    "被新形态覆盖的旧条目清掉",
  );
  harness.dispose();
});

test("17 / 18 失败只挡泛化：先失败后成功不泛化；两次成功（值位不同）才泛化", async () => {
  const failedThenOk = createHarness();
  failedThenOk.manual("s1", "a1", "c1", "git push origin main");
  await settle(failedThenOk);
  failedThenOk.result("s1", "c1", true); // 执行失败：不计成功观测
  failedThenOk.manual("s1", "a2", "c2", "git push origin dev");
  await settle(failedThenOk);
  failedThenOk.success("s1", "c2");
  await settle(failedThenOk);
  assert.equal(
    failedThenOk.forms.covers("s1", ["git push origin feature"]),
    false,
    "同一段只凑到一次成功观测 → 不泛化",
  );
  assert.equal(
    failedThenOk.forms.covers("s1", ["git push origin main"]),
    true,
    "首次学习不看结果，A 层照常入表",
  );
  failedThenOk.dispose();

  // 两次都成功 → 泛化（tool/result 缺失的那次不推进 B）
  const bothOk = createHarness();
  bothOk.manual("s1", "a1", "c1", "git push origin main");
  await settle(bothOk);
  bothOk.success("s1", "c1");
  bothOk.manual("s1", "a2", "c2", "git push origin dev");
  await settle(bothOk);
  assert.equal(
    bothOk.forms.covers("s1", ["git push origin feature"]),
    false,
    "第二次成功观测之前不泛化",
  );
  bothOk.success("s1", "c2");
  await settle(bothOk);
  assert.equal(bothOk.forms.covers("s1", ["git push origin feature"]), true);
  bothOk.dispose();
});

test("04 跨会话不生效：一个会话学到，另一个会话仍不命中", async () => {
  const harness = createHarness();
  harness.manual("s1", "a1", "c1", 'git commit -m "a"');
  await settle(harness);
  assert.equal(harness.forms.covers("s1", ["git commit -m <msg>"]), true);
  assert.equal(harness.forms.covers("s2", ["git commit -m <msg>"]), false);
  harness.dispose();
});

/* ── LLM 审阅 ───────────────────────────────────────────────────────────── */

test("10 审阅：allow 达标入表；deny / 高风险 / 抛错 / JSON 非法一律不入且不抛", async () => {
  const allow = createHarness({
    config: { review: { maxRiskAllow: "medium" } },
  });
  allow.manual("s1", "a1", "c1", "git push origin main");
  await settle(allow);
  assert.equal(allow.forms.size(), 1, "allow + low 入表");
  allow.dispose();

  const deny = createHarness({ outcome: { allow: false, risk: "medium" } });
  deny.manual("s1", "a1", "c1", "git push origin main");
  await settle(deny);
  assert.equal(deny.forms.size(), 0, "deny 不入表");
  deny.dispose();

  const risky = createHarness({ outcome: { allow: true, risk: "high" } });
  risky.manual("s1", "a1", "c1", "git push origin main");
  await settle(risky);
  assert.equal(risky.forms.size(), 0, "高风险不入表");
  risky.dispose();

  const strict = createHarness({
    config: { review: { maxRiskAllow: "low" } },
    outcome: { allow: true, risk: "medium" },
  });
  strict.manual("s1", "a1", "c1", "git push origin main");
  await settle(strict);
  assert.equal(strict.forms.size(), 0, "风险高于 maxRiskAllow 不入表");
  strict.dispose();

  const broken = createHarness({ outcome: "throw" });
  broken.manual("s1", "a1", "c1", "git push origin main");
  await settle(broken);
  assert.equal(broken.forms.size(), 0, "审阅抛错不入表");
  assert.match(broken.warnings.join("\n"), /学习审阅不可用/);
  broken.dispose();

  const noReviewer = createHarness({ withReviewer: false });
  noReviewer.manual("s1", "a1", "c1", "git push origin main");
  await settle(noReviewer);
  assert.equal(noReviewer.forms.size(), 0, "审阅器不可用按失败处理");
  noReviewer.dispose();
});

test("11 审阅关闭：跳过审阅直接按 A / B 入表；learnFromManual false 整条路径不启用", async () => {
  const off = createHarness({
    config: { learnReview: { enabled: false } },
    withReviewer: false,
  });
  off.manual("s1", "a1", "c1", "git push origin main");
  await settle(off);
  assert.equal(off.forms.size(), 1, "审阅关闭时直接入表");
  assert.equal(off.reviews.length, 0);
  off.dispose();

  const disabled = createHarness({ config: { learnFromManual: false } });
  disabled.manual("s1", "a1", "c1", "git push origin main");
  await settle(disabled);
  assert.equal(disabled.forms.size(), 0);
  disabled.dispose();
});

test("15 合并审阅：2 s 窗口内 3 条候选只发一次请求，结果按条落地", async () => {
  const harness = createHarness();
  harness.manual("s1", "a1", "c1", "git push origin main");
  harness.manual("s1", "a2", "c2", "echo hello");
  harness.manual("s1", "a3", "c3", "npm run build");
  assert.equal(harness.reviews.length, 0, "窗口内不发请求");
  assert.equal(harness.scheduler.pending(), 1);
  await settle(harness);
  assert.deepEqual(harness.scheduler.windows, [2000], "合并窗口 2 s");
  assert.equal(harness.reviews.length, 1, "三条候选合成一次请求");
  assert.equal(harness.reviews[0]?.candidates.length, 3);
  assert.equal(harness.forms.size(), 3, "结果按条落地");

  // 窗口外另起一次
  harness.manual("s1", "a4", "c4", "ls -la");
  await settle(harness);
  assert.equal(harness.reviews.length, 2);
  assert.equal(harness.forms.size(), 4);
  harness.dispose();
});

/* ── 回填 ───────────────────────────────────────────────────────────────── */

/** 造一份会话历史：`pairs` 条人工放行 + `self` 条本插件裁定。 */
function historyOf(options: {
  pairs: number;
  self?: number;
  failed?: readonly number[];
  /** 本插件裁定的 callId（审计文件里出现）。 */
  auditSelf?: readonly string[];
}): LearnerOptions["history"] {
  const events: SessionEventLike[] = [];
  const auditCallIds: string[] = [...(options.auditSelf ?? [])];
  let seq = 0;
  const failed = new Set(options.failed ?? []);
  for (let index = 0; index < options.pairs; index += 1) {
    const callId = `c${index}`;
    const command = `git push origin branch${index}`;
    seq += 1;
    events.push({
      seq,
      type: "approval/asked",
      data: { id: `a${index}`, toolName: "bash", callId },
    });
    events.push({
      seq: seq + 1,
      type: "tool/call",
      data: { callId, name: "bash", arguments: JSON.stringify({ command }) },
    });
    if (!failed.has(index)) {
      events.push({
        seq: seq + 2,
        type: "tool/result",
        data: { message: { toolCallId: callId, isError: false } },
      });
    }
    events.push({
      seq: seq + 3,
      type: "approval/decided",
      data: { id: `a${index}`, outcome: "allowed-once" },
    });
    seq += 3;
  }
  for (let index = 0; index < (options.self ?? 0); index += 1) {
    const callId = `p${index}`;
    seq += 1;
    events.push({
      seq,
      type: "approval/asked",
      data: { id: `p${index}`, toolName: "bash", callId },
    });
    events.push({
      seq: seq + 1,
      type: "tool/call",
      data: {
        callId,
        name: "bash",
        arguments: JSON.stringify({ command: `echo plugin${index}` }),
      },
    });
    events.push({
      seq: seq + 2,
      type: "tool/result",
      data: { message: { toolCallId: callId, isError: false } },
    });
    events.push({
      seq: seq + 3,
      type: "approval/decided",
      data: { id: `p${index}`, outcome: "allowed-once" },
    });
    auditCallIds.push(callId);
    seq += 3;
  }
  return {
    async readEvents() {
      return events;
    },
    readAuditCallIds() {
      return auditCallIds;
    },
  };
}

test("12 回填：3 对（2 人工 + 1 本插件）只重建 2 条；只计成功执行；一次性", async () => {
  const harness = createHarness({ history: historyOf({ pairs: 2, self: 1 }) });
  assert.equal(await harness.learner.rehydrate("s1"), 2);
  assert.equal(harness.forms.size("s1"), 2);
  assert.equal(
    harness.forms.covers("s1", ["git push origin branch0"]),
    true,
    "本插件裁定的那条不进形态表",
  );
  assert.equal(await harness.learner.rehydrate("s1"), 0, "回填只做一次");
  harness.dispose();

  const partial = createHarness({
    history: historyOf({ pairs: 3, failed: [1] }),
  });
  assert.equal(await partial.learner.rehydrate("s1"), 2, "失败执行的不回填");
  partial.dispose();
});

test("12 回填：超过 20 条截断并记一条日志；数据源缺失 → 空集不抛", async () => {
  const many = createHarness({ history: historyOf({ pairs: 25 }) });
  assert.equal(await many.learner.rehydrate("s1"), 20);
  assert.match(many.logs.join("\n"), /单次只处理最近 20 条/);
  many.dispose();

  const none = createHarness();
  assert.equal(await none.learner.rehydrate("s1"), 0);
  none.dispose();

  const failing = createHarness({
    history: {
      async readEvents() {
        throw new Error("会话读不到");
      },
      readAuditCallIds() {
        return [];
      },
    },
  });
  assert.equal(await failing.learner.rehydrate("s1"), 0);
  assert.match(failing.warnings.join("\n"), /学习回填失败/);
  failing.dispose();

  // 审计文件缺失 / 路径缺失 → 空集
  const root = tempDir();
  assert.deepEqual(readAuditCallIds(undefined), []);
  assert.deepEqual(readAuditCallIds(join(root, "missing.jsonl")), []);
});

test("readAuditCallIds：收集 callId，跳过 truncated marker 与坏行", () => {
  const root = tempDir();
  const file = join(root, "auto-approve-audit.jsonl");
  writeFileSync(
    file,
    [
      JSON.stringify({ callId: "c1", outcome: "allowed-once" }),
      JSON.stringify({ truncated: true, keptLines: 2 }),
      "not-json",
      JSON.stringify({ outcome: "rejected" }),
      JSON.stringify({ callId: "c2", outcome: "allowed-once" }),
    ].join("\n"),
    "utf8",
  );
  assert.deepEqual(readAuditCallIds(file), ["c1", "c2"]);
});

/* ── 自记集合 ───────────────────────────────────────────────────────────── */

test("13 自记集合：容量有界、TTL 过期后不再排除本插件裁定", async () => {
  let clock = 1_000;
  const ttl = createHarness({
    config: { selfDecidedTtlMs: 300_000 },
    now: () => clock,
  });
  ttl.record("c1", "git push origin main");
  ttl.learner.noteSelfDecision("c1");
  ttl.ask("s1", "a1", "c1");
  ttl.decide("s1", "a1", "allowed-once");
  await settle(ttl);
  assert.equal(ttl.forms.size(), 0, "TTL 内按本插件裁定排除");

  // 过期后（> 5 min）不再排除：这条 decided 会被当作人工放行
  clock += 300_001;
  ttl.record("c2", "git push origin dev");
  ttl.ask("s1", "a2", "c2");
  ttl.decide("s1", "a2", "allowed-once");
  await settle(ttl);
  assert.equal(ttl.forms.size(), 1, "过期后不再排除");
  ttl.dispose();

  // 容量 1：记两条后最早那条被挤出（不再被排除 → 按人工放行学习）
  const capacity = createHarness({ config: { selfDecidedCapacity: 1 } });
  capacity.learner.noteSelfDecision("c3");
  capacity.learner.noteSelfDecision("c4");
  capacity.record("c3", "echo kept");
  capacity.ask("s1", "a3", "c3");
  capacity.decide("s1", "a3", "allowed-once");
  await settle(capacity);
  capacity.record("c4", "echo evicted");
  capacity.ask("s1", "a4", "c4");
  capacity.decide("s1", "a4", "allowed-once");
  await settle(capacity);
  assert.equal(capacity.forms.size(), 1, "只有一条进表");
  assert.equal(
    capacity.forms.covers("s1", ["echo kept"]),
    true,
    "被容量挤出的那条按人工放行学习",
  );
  assert.equal(
    capacity.forms.covers("s1", ["echo evicted"]),
    false,
    "最新自记仍生效",
  );
  capacity.dispose();
});

test("学习日志：每会话首次一条（不刷屏）", async () => {
  const harness = createHarness();
  harness.manual("s1", "a1", "c1", 'git commit -m "a"');
  await settle(harness);
  harness.manual("s1", "a2", "c2", "echo hello");
  await settle(harness);
  assert.equal(
    harness.logs.filter((line) => line.includes("新增")).length,
    1,
    "同一会话只记一条学习日志",
  );
  harness.dispose();
});

test("learnGeneralize: off：A 层照常入表，第二次成功观测不泛化", async () => {
  const harness = createHarness({ config: { learnGeneralize: "off" } });
  harness.manual("s1", "a1", "c1", "git push origin main");
  await settle(harness);
  harness.success("s1", "c1");
  harness.manual("s1", "a2", "c2", "git push origin dev");
  await settle(harness);
  harness.success("s1", "c2");
  await settle(harness);
  assert.equal(harness.forms.covers("s1", ["git push origin main"]), true);
  assert.equal(harness.forms.covers("s1", ["git push origin dev"]), true);
  assert.equal(
    harness.forms.covers("s1", ["git push origin feature"]),
    false,
    "关闭泛化后不出现 <v> 通配",
  );
  assert.equal(harness.forms.list("s1").length, 2);
  harness.dispose();
});

test("c_run 不纳入形态学习：仅记精确指纹，不产生形态候选", async () => {
  const harness = createHarness();
  harness.calls.record({
    callId: "r1",
    name: "c_run",
    arguments: { language: "bash", script: "git push origin main" },
    sessionId: "s1",
    cwd: "/w",
  });
  harness.learner.observe("s1", {
    type: "approval/asked",
    data: { id: "a1", toolName: "c_run", callId: "r1" },
  });
  harness.learner.observe("s1", {
    type: "approval/decided",
    data: { id: "a1", outcome: "allowed-once" },
  });
  await settle(harness);
  assert.equal(harness.forms.size(), 0);
  assert.equal(harness.reviews.length, 0);
  assert.equal(harness.fingerprints.size(), 1, "精确指纹仍记");
  harness.dispose();
});

test("升级目标模式：形态绑定当次目标，只覆盖同目标后续升级请求", async () => {
  const harness = createHarness();
  harness.record("c1", "git push origin main");
  harness.ask(
    "s1",
    "a1",
    "c1",
    "escalate sandbox to workspace-write: need network",
  );
  harness.decide("s1", "a1", "allowed-once");
  await settle(harness);
  const forms = harness.forms.list("s1");
  assert.equal(forms.length, 1);
  assert.equal(forms[0]?.target, "workspace-write");
  assert.equal(
    harness.forms.covers("s1", ["git push origin main"], "workspace-write"),
    true,
  );
  assert.equal(
    harness.forms.covers("s1", ["git push origin main"]),
    false,
    "普通（无升级目标的）调用不命中",
  );
  assert.equal(
    harness.forms.covers("s1", ["git push origin main"], "danger-full-access"),
    false,
    "不同升级目标不命中",
  );
  harness.dispose();
});
