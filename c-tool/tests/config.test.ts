import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_INITIAL_TOOLS,
  DEFAULT_PLAIN_WHEN_TOOLS,
  resolveConfig,
  expandInitialTools,
} from "../src/config.ts";

test("缺省名单: 14 个宿主初始工具全名 + 6 个条件豁免", () => {
  const config = resolveConfig();
  assert.deepEqual(
    [...config.initialTools],
    [
      "read",
      "glob",
      "grep",
      "ask_user_question",
      "skill",
      "write",
      "edit",
      "apply_patch",
      "read_image",
      "job_output",
      "job_list",
      "job_kill",
      "web_search",
      "web_fetch",
    ],
  );
  assert.equal(
    config.initialTools.every((name) => !/[*?]/u.test(name)),
    true,
    "缺省名单是完整名字, 不含通配符",
  );
  assert.equal(
    config.initialTools.includes("bash"),
    false,
    "bash 不在初始名单",
  );
  assert.equal(config.initialTools.includes("ask_user_question"), true);
  assert.equal(config.initialTools.includes("web_search"), true);
  assert.equal(config.initialTools.includes("web_fetch"), true);
  assert.equal(config.initialTools.includes("apply_patch"), true);
  assert.deepEqual(
    [...config.plainWhenTools],
    [
      "web_search",
      "web_fetch",
      "team_task_create",
      "team_task_list",
      "team_task_get",
      "team_task_update",
    ],
  );
  assert.deepEqual([...config.allowedWhenTools], []);
  assert.equal(DEFAULT_INITIAL_TOOLS.length, 14);
  assert.equal(DEFAULT_PLAIN_WHEN_TOOLS.includes("web_search"), true);
});

test("显式给名单即整体替换缺省（不做并集）", () => {
  const config = resolveConfig({ initialTools: ["read"], plainWhenTools: [] });
  assert.deepEqual([...config.initialTools], ["read"]);
  assert.deepEqual([...config.plainWhenTools], []);
});

test("缺省初始名单按当前工具面展开: 未挂载的名字只告警不报错", () => {
  const config = resolveConfig();
  const expanded = expandInitialTools(config.initialTools, [
    "bash",
    "read",
    "glob",
  ]);
  assert.deepEqual([...expanded.names], ["glob", "read"]);
  assert.equal(expanded.unknown.length, 12);
});

test("条件工具显式名单: 缺省覆盖 rc.4 已知条件工具, 显式给名单整体替换", () => {
  const config = resolveConfig();
  assert.deepEqual(
    [...config.conditionalTools],
    [
      "web_search",
      "web_fetch",
      "team_task_create",
      "team_task_list",
      "team_task_get",
      "team_task_update",
      "exit_plan_mode",
      "document_render",
      "document_convert",
      "document_recalculate",
    ],
  );
  assert.equal(
    config.conditionalTools.includes("exit_plan_mode"),
    true,
    "完全不使用宿主 plan-mode 工具: 其工具在缺省条件名单内, 且不在 plain/allowed 名单",
  );
  assert.equal(config.plainWhenTools.includes("exit_plan_mode"), false);
  assert.equal(config.allowedWhenTools.includes("exit_plan_mode"), false);

  const custom = resolveConfig({
    conditionalTools: ["exit_plan_mode", "doc_*"],
  });
  assert.deepEqual([...custom.conditionalTools], ["exit_plan_mode", "doc_*"]);
});

test("条件工具名单非法: 非法数组项剔掉并告警, 非数组回退缺省", () => {
  const config = resolveConfig({ conditionalTools: [1, "exit_plan_mode"] });
  assert.deepEqual([...config.conditionalTools], ["exit_plan_mode"]);
  assert.match(config.notices.join(" | "), /conditionalTools 含非法项/);
  const notArray = resolveConfig({ conditionalTools: "exit_plan_mode" });
  assert.equal(notArray.conditionalTools.length, 10);
  assert.match(notArray.notices.join(" | "), /conditionalTools 不是数组/);
});
