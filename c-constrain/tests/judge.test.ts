/**
 * 判定回调用例: 拦与放行（TASKS 第 5 项 / PLAN 3.4）。
 *
 * 判据: 名单内回 `{ verdict: "deny", reason }` 且提示逐字符相等; 名单外、非字符串工具名与
 *   缺工具名一律回 `undefined` 弃权; 只读 `toolName`, 不读阶段 / 参数 / 会话 id / 回合。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildJudge,
  JUDGE_ID,
  JUDGE_STAGE,
  JUDGE_USE,
  toolNameOf,
} from "../src/judge.ts";
import { RuleTable } from "../src/rules.ts";
import type { JudgeContextLike, JudgeVerdict } from "../src/types.ts";

/** 造一份带规则表的判别回调（登记 read 一条）。 */
function judgeOf(): (context: JudgeContextLike) => JudgeVerdict | undefined {
  const table = new RuleTable();
  table.add(["read"], "禁止 read: 请改用 edit");
  return buildJudge((tool) => table.lookup(tool));
}

/** 把任意形态当上下文喂给判别回调（用例造无效上下文用）。 */
function asContext(value: unknown): JudgeContextLike {
  return value as JudgeContextLike;
}

test("判别接线常量与位次口径一致", () => {
  assert.equal(JUDGE_ID, "c-constrain:tool-list");
  assert.equal(JUDGE_STAGE, "pre-execute");
  assert.equal(JUDGE_USE, "judge");
  assert.equal(
    JUDGE_ID.split(":")[0],
    "c-constrain",
    "注册者由 id 冒号前部分取得, 与位次表一致",
  );
});

test("名单内工具被拦且提示逐字符相等", () => {
  assert.deepEqual(judgeOf()({ toolName: "read" }), {
    verdict: "deny",
    reason: "禁止 read: 请改用 edit",
  });
});

test("名单外工具不受影响（弃权）", () => {
  assert.equal(judgeOf()({ toolName: "edit" }), undefined);
});

test("无效上下文一律弃权: 非字符串 / 空串 / 缺工具名", () => {
  const judge = judgeOf();
  for (const context of [
    { toolName: "" },
    { toolName: 1 },
    { toolName: null },
    { toolName: {} },
    {},
    undefined,
    null,
  ]) {
    assert.equal(judge(asContext(context)), undefined);
  }
});

test("只读工具名, 不读阶段 / 参数 / 会话 id / 回合", () => {
  const judge = judgeOf();
  // 其余字段与判定无关: 同一工具名无论附带什么上下文都拦
  assert.deepEqual(
    judge(
      asContext({
        toolName: "read",
        stage: "pre-execute",
        arguments: { path: "/tmp/x" },
        sessionId: "s-1",
        turn: 3,
        step: 7,
        summary: "任意摘要",
        time: 0,
      }),
    ),
    { verdict: "deny", reason: "禁止 read: 请改用 edit" },
  );
  assert.equal(
    judge(asContext({ toolName: "edit", stage: "approval", turn: 9 })),
    undefined,
    "其余字段不参与筛选",
  );
});

test("判定按工具名精确匹配, 不折叠大小写、不做前缀或别名", () => {
  const table = new RuleTable();
  table.add(["read"], "禁止 read");
  const judge = buildJudge((tool) => table.lookup(tool));
  assert.equal(judge({ toolName: "READ" }), undefined);
  assert.equal(judge({ toolName: "read_file" }), undefined);
  assert.equal(judge({ toolName: "read " }), undefined, "上下文侧不去空白");
});

test("toolNameOf 的取值口径", () => {
  assert.equal(toolNameOf({ toolName: "read" }), "read");
  assert.equal(toolNameOf({ toolName: "" }), undefined);
  assert.equal(toolNameOf({ toolName: 0 }), undefined);
  assert.equal(toolNameOf({}), undefined);
  assert.equal(toolNameOf(undefined), undefined);
});
