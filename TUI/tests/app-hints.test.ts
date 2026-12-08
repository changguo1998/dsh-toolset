// TUI/tests/app-hints.test.ts — 提示行：状态 → 文案切换，行数恒在 1 至 2 行
//
// 覆盖（驱动字段全部来自 7a 已接事件 / 状态层）：
//  - 输入态两态：空输入 → HINT_LINE，有输入 → HINT_LINE_WITH_INPUT（含输入模式图例）；
//  - 审批态：`approval` 事件落面板后切审批键位文案，Esc 裁定后回输入态；
//  - 补全态：命令候选（输入 `/` 触发，7a 可达）/ 文件提及候选（面板接线在后续批次，
//    这里按状态层口径直接构造 completion 断言文案）；
//  - 行数预算：每种状态在 80 / 60 / 40 列下 `hintRowsFor` ∈ {1, 2}（提示行契约）；
//  - 帧内落地：真出帧时提示行确实带当前文案。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  COMPLETION_HINT_LINE,
  FILE_MENTION_HINT_LINE,
  HINT_LINE,
  HINT_LINE_WITH_INPUT,
  MODE_HINTS,
  approvalHintLine,
  hintLine,
} from "../src/app/layout/hints.ts";
import { hintRowsFor } from "../src/app/layout/frame-rows.ts";
import { initialState, reduceState } from "../src/app/state.ts";
import type { AppState } from "../src/app/state.ts";
import { createTestApp } from "./helpers/appHarness.ts";

/** 提示行状态样本（每种状态一个 AppState）。 */
function stateSamples(): { name: string; state: AppState }[] {
  const base = initialState();
  return [
    { name: "空输入", state: base },
    {
      name: "有输入",
      state: reduceState(base, { type: "input", text: "写个测试", cursor: 4 }),
    },
    {
      name: "审批态",
      state: reduceState(base, {
        type: "approval",
        approval: { id: "approval-1", prompt: "允许执行 rm -rf build ?" },
      }),
    },
    {
      name: "命令补全",
      state: {
        ...base,
        completion: {
          kind: "command",
          items: [{ name: "theme", desc: "主题切换" }],
          index: 0,
        },
      },
    },
    {
      name: "文件提及补全",
      state: {
        ...base,
        completion: {
          kind: "file",
          items: [],
          index: 0,
          token: { prefix: "@sr", query: "sr", quoted: false },
        },
      },
    },
  ];
}

test("提示文案随状态切换：输入态两态 / 审批态 / 两种补全态", () => {
  const samples = stateSamples();
  const byName = (name: string): AppState => {
    const found = samples.find((sample) => sample.name === name);
    assert.ok(found !== undefined, `缺少样本：${name}`);
    return found.state;
  };

  const empty = byName("空输入");
  assert.equal(hintLine(empty), HINT_LINE);
  assert.ok(HINT_LINE.startsWith(MODE_HINTS), "普通输入态带输入模式图例");

  assert.equal(hintLine(byName("有输入")), HINT_LINE_WITH_INPUT);

  const approval = byName("审批态");
  assert.equal(hintLine(approval), approvalHintLine(approval));
  assert.ok(hintLine(approval).includes("[y/n/1/2]直答"), "审批态有直答键位");

  assert.equal(hintLine(byName("命令补全")), COMPLETION_HINT_LINE);
  assert.equal(hintLine(byName("文件提及补全")), FILE_MENTION_HINT_LINE);
});

test("提示行行数：上述每种状态在 80 / 60 / 40 列下都落在 1 至 2 行", () => {
  for (const sample of stateSamples()) {
    for (const cols of [80, 60, 40]) {
      const rows = hintRowsFor(sample.state, cols);
      assert.ok(
        rows >= 1 && rows <= 2,
        `${sample.name} @ ${cols} 列应为 1 至 2 行，实际 ${rows}`,
      );
    }
  }
});

test("帧内落地：输入态提示行随键入切换（空输入 ↔ 有输入）", async () => {
  const { app, renderer, press, flush } = createTestApp();
  await flush();
  const emptyFrame = renderer.frameTexts().join("\n");
  assert.ok(emptyFrame.includes("[C-d]退出"), "空输入态提示键位");
  press("a");
  await flush();
  const typedFrame = renderer.frameTexts().join("\n");
  assert.ok(typedFrame.includes("[C-c]清空"), "有输入态提示键位");
  assert.ok(!typedFrame.includes("[C-d]退出"), "同一时刻只显示最高优先级一条");
  app.dispose({ exit: false });
});

test("帧内落地：输入 `/` → 补全态提示键位", async () => {
  const { app, renderer, press, flush } = createTestApp();
  press("/");
  await flush();
  assert.equal(app.state.completion?.kind, "command");
  const frame = renderer.frameTexts().join("\n");
  assert.ok(frame.includes("[Tab]补全"), "补全态提示键位");
  assert.ok(!frame.includes("[C-d]退出"), "补全态不显示普通输入提示");
  app.dispose({ exit: false });
});

test("帧内落地：approval 事件 → 提示行切审批键位；Esc 取消后回输入态", async () => {
  const { app, renderer, press, flush } = createTestApp();
  app.applyEvent({ type: "approval", id: "approval-1", prompt: "允许?" });
  await flush();
  const approvalFrame = renderer.frameTexts().join("\n");
  assert.ok(approvalFrame.includes("[y/n/1/2]直答"), "审批态提示键位");
  assert.ok(!approvalFrame.includes("[C-d]退出"), "审批态不显示普通输入提示");
  press("escape");
  await flush();
  const backFrame = renderer.frameTexts().join("\n");
  assert.ok(backFrame.includes("[C-d]退出"), "取消后回输入态提示");
  app.dispose({ exit: false });
});
