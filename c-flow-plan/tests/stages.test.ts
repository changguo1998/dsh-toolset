/**
 * 阶段表用例(`c-flow-plan/src/index.ts` 的 `MODE_NAME` / `MODE_DESCRIPTION` / `STAGES`)。
 *
 * 判据(`PLAN.md` 第 5 节第 1 条): 模式名 `plan`; 三段按规划-执行-验收排列;
 * 只读分布为「规划」一段只读; 每段都有非空 `accept` 判据文本, 且与契约逐字一致。
 *
 * 边界: 只读本包常量, 不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MODE_DESCRIPTION, MODE_NAME, name, STAGES } from "../src/index.ts";

test("bundle 条目名与包名一致", () => {
  assert.equal(name, "c-flow-plan");
});

test("模式名与说明", () => {
  assert.equal(MODE_NAME, "plan");
  assert.match(MODE_DESCRIPTION, /规划/u);
  assert.match(MODE_DESCRIPTION, /执行/u);
  assert.match(MODE_DESCRIPTION, /验收/u);
  assert.match(MODE_DESCRIPTION, /三段/u);
});

test("阶段表: 三段按规划-执行-验收排列, 顺序 1 至 3", () => {
  assert.equal(STAGES.length, 3);
  assert.deepEqual(
    STAGES.map((stage) => stage.name),
    ["规划", "执行", "验收"],
  );
  assert.deepEqual(
    STAGES.map((stage) => stage.order),
    [1, 2, 3],
  );
});

test("只读分布: 仅「规划」一段只读", () => {
  assert.deepEqual(
    STAGES.map((stage) => stage.readonly),
    [true, false, false],
  );
  assert.deepEqual(
    STAGES.filter((stage) => stage.readonly === true).map(
      (stage) => stage.name,
    ),
    ["规划"],
  );
  assert.equal(STAGES.filter((stage) => stage.readonly === true).length, 1);
  assert.equal(STAGES.filter((stage) => stage.readonly === false).length, 2);
});

test("accept 验收口径逐项与契约一致", () => {
  assert.deepEqual(
    STAGES.map((stage) => stage.accept),
    ["产出可执行的规划清单", "规划清单逐项实施完成", "改动通过验收检查"],
  );
  for (const stage of STAGES) {
    assert.equal(typeof stage.accept, "string");
    assert.notEqual(stage.accept?.trim(), "");
  }
});
