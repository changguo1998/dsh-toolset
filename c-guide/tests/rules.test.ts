import assert from "node:assert/strict";
import test from "node:test";

import { createWarnOnce } from "../src/faces.ts";
import { GuideRuleError, RuleTable } from "../src/rules.ts";
import { resolveConfig } from "../src/types.ts";
import type { GuideRuleInput, GuideRuleView } from "../src/types.ts";
import { captureStderr } from "./helpers.ts";

/** 造一张规则表(可传配置覆盖)。 */
function makeTable(
  config: Parameters<typeof resolveConfig>[0] = {},
): RuleTable {
  return new RuleTable({
    config: resolveConfig(config),
    warn: createWarnOnce(),
  });
}

/** 基础合法规则。 */
function baseRule(overrides: Partial<GuideRuleInput> = {}): GuideRuleInput {
  return {
    id: "r1",
    match: "hello",
    nodes: ["user-message"],
    text: "提醒内容",
    ...overrides,
  };
}

/** 在捕获 stderr 的前提下跑一段(断言告警文案, 保持用例输出干净)。 */
function withStderr(run: () => void): string {
  const capture = captureStderr();
  try {
    run();
  } finally {
    capture.restore();
  }
  return capture.text();
}

test("登记合法规则: 归一字段与服务面缺省值", () => {
  const table = makeTable();
  const rule = table.register(baseRule({ match: "Hello World" }), "service");
  assert.equal(rule.id, "r1");
  const views = table.list();
  assert.equal(views.length, 1);
  const view = views[0];
  assert.ok(view !== undefined);
  assert.deepEqual(view.match, ["hello world"]);
  assert.equal(view.delivery, "steer");
  assert.equal(view.source, "service");
  assert.equal("timesPerTurn" in view, false);
  assert.equal("turnsPerTime" in view, false);
});

test("配置段规则来源固定写 config", () => {
  const table = makeTable();
  table.register(baseRule(), "config");
  const view = table.list()[0];
  assert.ok(view !== undefined);
  assert.equal(view.source, "config");
});

test("匹配文本多条转小写并去重, 节点去重保序", () => {
  const table = makeTable();
  const rule = table.register(
    baseRule({
      match: ["Foo", "foo", "bar"],
      nodes: ["tool-call", "user-message", "tool-call"],
    }),
    "service",
  );
  assert.deepEqual(rule.match, ["foo", "bar"]);
  assert.deepEqual(rule.nodes, ["tool-call", "user-message"]);
});

test("频控参数二选一: timesPerTurn 单独给即入表", () => {
  const table = makeTable();
  const rule = table.register(baseRule({ timesPerTurn: 2 }), "service");
  assert.equal(rule.timesPerTurn, 2);
  assert.equal(rule.turnsPerTime, undefined);
  const view = table.list()[0];
  assert.ok(view !== undefined);
  assert.equal(view.timesPerTurn, 2);
});

test("频控参数二选一: turnsPerTime 单独给即入表", () => {
  const table = makeTable();
  const rule = table.register(baseRule({ turnsPerTime: 3 }), "service");
  assert.equal(rule.turnsPerTime, 3);
  assert.equal(rule.timesPerTurn, undefined);
});

test("非法规则一律抛 GuideRuleError 且不落表", () => {
  const table = makeTable();
  const cases: Array<GuideRuleInput> = [
    baseRule({ id: "" }),
    baseRule({ id: "a b" }),
    baseRule({ match: [] }),
    baseRule({ match: "" }),
    baseRule({ match: ["  "] }),
    baseRule({ nodes: [] }),
    baseRule({ nodes: ["bogus" as never] }),
    baseRule({ text: "   " }),
    baseRule({ delivery: "inject" as never }),
    baseRule({ timesPerTurn: 0 }),
    baseRule({ turnsPerTime: 1.5 }),
    baseRule({ timesPerTurn: 1, turnsPerTime: 2 }),
  ];
  const warnings = withStderr(() => {
    for (const rule of cases) {
      assert.throws(() => table.register(rule, "service"), GuideRuleError);
    }
  });
  assert.equal(table.size, 0);
  assert.ok(warnings.includes("[c-guide] warn:"), "应至少告警一次");
});

test("同一 id 重复登记被拒; 注销后可重新登记", () => {
  const table = makeTable();
  table.register(baseRule(), "service");
  withStderr(() => {
    assert.throws(() => table.register(baseRule(), "service"), GuideRuleError);
  });
  assert.equal(table.remove("r1"), true);
  assert.equal(table.remove("r1"), false);
  assert.equal(table.size, 0);
  table.register(baseRule(), "service");
  assert.equal(table.size, 1);
});

test("规则条数与匹配文本条数按配置上限拒绝", () => {
  const table = makeTable({ maxRules: 1, maxMatches: 2 });
  table.register(baseRule(), "service");
  withStderr(() => {
    assert.throws(
      () => table.register(baseRule({ id: "r2" }), "service"),
      GuideRuleError,
    );
  });
  const wide = makeTable({ maxMatches: 2 });
  withStderr(() => {
    assert.throws(
      () => wide.register(baseRule({ match: ["a", "b", "c"] }), "service"),
      GuideRuleError,
    );
  });
});

test("注入正文超上限被截断并告警一次", () => {
  const table = makeTable({ textMaxChars: 4 });
  let warnings = "";
  const rule = {
    ...baseRule({ text: "一二三四五六" }),
  };
  warnings = withStderr(() => {
    table.register(rule, "service");
  });
  const view = table.list()[0];
  assert.ok(view !== undefined);
  assert.equal(view.text, "一二三四");
  assert.ok(warnings.includes("已截断"));
});

test("list 返回冻结快照: 调用方改不动表", () => {
  const table = makeTable();
  table.register(baseRule(), "service");
  const first = table.list();
  assert.ok(Object.isFrozen(first));
  assert.throws(() => {
    (first as GuideRuleView[]).push({
      id: "x",
      match: [],
      nodes: [],
      text: "",
      delivery: "steer",
      source: "service",
    });
  });
  const second = table.list();
  assert.equal(second.length, 1);
  assert.equal(second[0]?.id, "r1");
});

test("按节点取规则与用到的节点集合", () => {
  const table = makeTable();
  table.register(baseRule({ id: "a", nodes: ["user-message"] }), "service");
  table.register(baseRule({ id: "b", nodes: ["boundary"] }), "service");
  assert.deepEqual(
    table.rulesFor("user-message").map((rule) => rule.id),
    ["a"],
  );
  assert.deepEqual(
    table.rulesFor("boundary").map((rule) => rule.id),
    ["b"],
  );
  assert.deepEqual(table.rulesFor("tool-call"), []);
  assert.deepEqual(table.usedNodes(), ["user-message", "boundary"]);
});
