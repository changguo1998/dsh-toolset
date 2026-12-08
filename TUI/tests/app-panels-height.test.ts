// TUI/tests/app-panels-height.test.ts — 面板打开不改顶部几何与「输入区 + 提示行」总高
//
// 面板按设计占回合区（渲染层已保证），顶部区域（内容高 / 两 pane 高）与
// 「输入区 + 提示行」总高不随面板开关变化：提示行允许按文案折成 2 行，footer 相应少 1 行
// （见 `layout/geometry.ts` 的 metricsFor 口径），两者之和恒定。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import { frameGeometry } from "../src/app/layout/geometry.ts";
import type { AppState } from "../src/app/state.ts";

const SIZE = { cols: 80, rows: 24 };

/** 取与面板无关的稳定几何字段；footer 与提示行按「两者之和」口径比较。 */
function metrics(state: AppState): Record<string, number> {
  const geom = frameGeometry(state, SIZE);
  return {
    contentTopH: geom.contentTopH,
    footerPlusHint: geom.footerHeight + geom.hintHeight,
    statusHeight: geom.statusHeight,
    activityH: geom.activityH,
    dialogueH: geom.dialogueH,
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

const REQUEST = {
  questions: [{ id: "q1", question: "选一个", options: [{ label: "A" }] }],
};

test("问答面板：打开/关闭时输入区与提示行高度不变", () => {
  const { app } = createTestApp();
  const before = metrics(app.state);
  const pending = app.questionAnswerer(REQUEST, () =>
    Promise.resolve({ answers: [] }),
  );
  assert.notEqual(app.state.question, null);
  assert.deepEqual(metrics(app.state), before);
  app.handleKey({ name: "escape", ctrl: false, meta: false, shift: false });
  void pending.catch(() => {});
  assert.equal(app.state.question, null);
  assert.deepEqual(metrics(app.state), before);
  app.dispose({ exit: false });
});

test("模型选择面板：打开/关闭时输入区与提示行高度不变", async () => {
  const llm = () => ({
    listProviders: () => [{ id: "deepseek", name: "DeepSeek" }],
    listModels: () =>
      Promise.resolve([{ id: "deepseek-flash", name: "Flash" }]),
  });
  const { app, press, flush } = createTestApp({ llm });
  const before = metrics(app.state);
  typeLine(press, "/model");
  press("enter");
  await flush();
  await settle();
  assert.notEqual(app.state.picker, null);
  assert.deepEqual(metrics(app.state), before);
  press("escape");
  press("escape");
  await settle();
  assert.equal(app.state.picker, null);
  assert.deepEqual(metrics(app.state), before);
  app.dispose({ exit: false });
});

test("状态选项面板：打开/关闭时输入区与提示行高度不变", async () => {
  const approval = () => ({ setPolicy: () => {} });
  const { app, press, flush } = createTestApp({ approval });
  const before = metrics(app.state);
  typeLine(press, "/policy");
  press("enter");
  await flush();
  await settle();
  assert.notEqual(app.state.statusPanel, null);
  assert.deepEqual(metrics(app.state), before);
  press("escape");
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(metrics(app.state), before);
  app.dispose({ exit: false });
});
