import assert from "node:assert/strict";
import test from "node:test";

import { admitLearnOutcome, type LearnHooks } from "../src/learn-decide.ts";
import type { RiskLevel } from "../src/types.ts";

test("admitLearnOutcome：allow 且风险不高于 maxRiskAllow 才达标", () => {
  assert.equal(
    admitLearnOutcome({ allow: true, risk: "low" }, "medium"),
    true,
    "allow + low 在 medium 上限下达标",
  );
  assert.equal(
    admitLearnOutcome({ allow: true, risk: "medium" }, "medium"),
    true,
    "allow + medium 在 medium 上限下达标",
  );
  assert.equal(admitLearnOutcome({ allow: true, risk: "low" }, "low"), true);
  assert.equal(
    admitLearnOutcome({ allow: true, risk: "medium" }, "low"),
    false,
    "风险高于 maxRiskAllow 不达标",
  );
  assert.equal(
    admitLearnOutcome({ allow: true, risk: "high" }, "medium"),
    false,
    "allow + high 在缺省上限下不达标",
  );
  assert.equal(
    admitLearnOutcome({ allow: false, risk: "low" }, "medium"),
    false,
    "deny 不达标（即使风险低）",
  );
  assert.equal(
    admitLearnOutcome({ allow: false, risk: "medium" }, "high"),
    false,
  );
  assert.equal(
    admitLearnOutcome({ allow: false, risk: "high" }, "high"),
    false,
  );
});

test("admitLearnOutcome：风险档与上限的完整矩阵（纯比较，不替代解析层的 allow+high 禁令）", () => {
  const risks: readonly RiskLevel[] = ["low", "medium", "high"];
  const limits: readonly RiskLevel[] = ["low", "medium", "high"];
  const expected: Record<RiskLevel, Record<RiskLevel, boolean>> = {
    low: { low: true, medium: true, high: true },
    medium: { low: false, medium: true, high: true },
    high: { low: false, medium: false, high: true },
  };
  for (const risk of risks) {
    for (const limit of limits) {
      assert.equal(
        admitLearnOutcome({ allow: true, risk }, limit),
        expected[risk][limit],
        `allow + ${risk} / max=${limit}`,
      );
    }
  }
});

test("LearnHooks：契约面可注入（noteSelfDecision 可省略 callId；ensureRehydrated 收会话 id）", () => {
  const calls: string[] = [];
  const hooks: LearnHooks = {
    noteSelfDecision(callId?: string) {
      calls.push(`self:${callId ?? "-"}`);
    },
    ensureRehydrated(sessionId: string) {
      calls.push(`rehydrate:${sessionId}`);
    },
  };
  hooks.noteSelfDecision("call-1");
  hooks.noteSelfDecision();
  hooks.ensureRehydrated("s1");
  assert.deepEqual(calls, ["self:call-1", "self:-", "rehydrate:s1"]);
});
