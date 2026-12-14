/**
 * 阶段表用例(`c-flow-pipeline8/src/index.ts` 的 `MODE_NAME` / `MODE_DESCRIPTION` / `STAGES`)。
 *
 * 判据(`PLAN.md` 第 5 节第 1 条): 模式名 `pipeline8`; 八段按目标到收尾排列;
 * 只读分布为前四段(目标 / 调研 / 决策 / 规划)只读; 每段都有非空 `accept` 判据文本,
 * 且与契约逐字一致。
 *
 * 边界: 只读本包常量, 不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MODE_DESCRIPTION, MODE_NAME, name, STAGES } from "../src/index.ts";

test("bundle 条目名与包名一致", () => {
  assert.equal(name, "c-flow-pipeline8");
});

test("模式名与说明", () => {
  assert.equal(MODE_NAME, "pipeline8");
  assert.match(MODE_DESCRIPTION, /目标/u);
  assert.match(MODE_DESCRIPTION, /收尾/u);
  assert.match(MODE_DESCRIPTION, /八段/u);
});

test("阶段表: 八段按目标到收尾排列, 顺序 1 至 8", () => {
  assert.equal(STAGES.length, 8);
  assert.deepEqual(
    STAGES.map((stage) => stage.name),
    ["目标", "调研", "决策", "规划", "任务", "执行", "验收", "收尾"],
  );
  assert.deepEqual(
    STAGES.map((stage) => stage.order),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
});

test("只读分布: 前四段只读, 后四段可写", () => {
  assert.deepEqual(
    STAGES.map((stage) => stage.readonly),
    [true, true, true, true, false, false, false, false],
  );
  assert.deepEqual(
    STAGES.filter((stage) => stage.readonly === true).map(
      (stage) => stage.name,
    ),
    ["目标", "调研", "决策", "规划"],
  );
  assert.equal(STAGES.filter((stage) => stage.readonly === true).length, 4);
  assert.equal(STAGES.filter((stage) => stage.readonly === false).length, 4);
});

test("accept 验收口径逐项与契约一致", () => {
  assert.deepEqual(
    STAGES.map((stage) => stage.accept),
    [
      "目标与完成判据写清",
      "现状与可行方向汇总完成",
      "待定决策项已裁定",
      "阶段与任务划分完成",
      "任务清单拆到可机械验收",
      "任务按清单逐个完成",
      "各任务验收命令通过",
      "文档同步与提交完成",
    ],
  );
  for (const stage of STAGES) {
    assert.equal(typeof stage.accept, "string");
    assert.notEqual(stage.accept?.trim(), "");
  }
});

test("阶段文案: 每段都有, 且不写「本阶段做…」式开场", () => {
  assert.deepEqual(
    STAGES.map((stage) => stage.note),
    [
      "确定目标与完成判据：写清要达成什么、怎么判定完成。",
      "读现状与文档，汇总可行方向与约束。",
      "列出待定项与备选，交用户裁定并写清结论。",
      "把已定决策补成整体方案与阶段顺序。",
      "把规划拆成可单独完成与机械验收的任务，各给验收命令。",
      "按任务清单逐项执行：改动、自检、跑验收命令。",
      "逐项跑验收命令并复检判据，不过就回执行修。",
      "清理临时物、同步文档、按用户明确要求提交。",
    ],
  );
  for (const stage of STAGES) {
    assert.equal(typeof stage.note, "string");
    assert.ok((stage.note ?? "").trim().length > 0);
    assert.ok(!(stage.note ?? "").startsWith("本阶段"), "直接布置任务");
  }
});
