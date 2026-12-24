// TUI/tests/app-status-panel.test.ts — 状态选项面板（/policy /permission）
//
// 覆盖：/policy 打开两态面板且当前值取自 `approval-policy` 状态字段、↑/↓ 移项、空格预选、
// Enter 写回宿主审批服务并提示；/policy ask|never 直写；/permission 预设目录开面板并把
// Enter 转发成宿主 /permission <名>；服务不可用时不打开空面板。

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./helpers/appHarness.ts";
import type { AppState } from "../src/app/state.ts";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function typeLine(press: (key: string) => void, line: string): void {
  for (const ch of line) press(ch);
}

function panel(app: { state: AppState }): NonNullable<AppState["statusPanel"]> {
  const value = app.state.statusPanel;
  assert.ok(value !== null, "状态选项面板应已打开");
  return value;
}

/** 假审批服务：记录 setPolicy 调用（可设成抛错）。 */
function fakeApproval(fail = false): {
  read: () => unknown;
  calls: { agent: unknown; policy: string }[];
} {
  const calls: { agent: unknown; policy: string }[] = [];
  return {
    calls,
    read: () => ({
      setPolicy: (agent: unknown, policy: string) => {
        if (fail) throw new Error("宿主拒绝");
        calls.push({ agent, policy });
      },
    }),
  };
}

/** 假权限预设目录：三个预设 + 当前值。 */
function fakePermissionPresets(): { read: () => unknown } {
  return {
    read: () => ({
      catalog: () => ({
        options: [
          { value: "readonly", name: "只读", description: "不许写文件" },
          { value: "workspace", name: "工作区" },
          { value: "full", name: "全权" },
        ],
      }),
      current: () => "workspace",
    }),
  };
}

test("/policy：两态面板打开，当前值取自 approval-policy 状态字段", async () => {
  const approval = fakeApproval();
  const { app, press, flush } = createTestApp({ approval: approval.read });
  app.dispatch({
    type: "approval-policy",
    sessionId: "session-1",
    policy: "never",
  });
  typeLine(press, "/policy");
  press("enter");
  await flush();
  await settle();
  const state = panel(app);
  assert.equal(state.kind, "policy");
  assert.deepEqual(
    state.options.map((option) => option.id),
    ["ask", "never"],
  );
  const never = state.options.find((option) => option.id === "never");
  assert.equal(never?.label, "never");
  assert.equal(never?.desc, "（不弹审批面板；需审批的调用直接拒绝）");
  assert.equal(state.selected, "never", "当前策略作预选");
  app.dispose({ exit: false });
});

test("/policy：↑/↓ 移项 + 空格预选 + Enter 写回审批服务并提示", async () => {
  const approval = fakeApproval();
  const { app, agent, press, flush } = createTestApp({
    approval: approval.read,
  });
  typeLine(press, "/policy");
  press("enter");
  await flush();
  await settle();
  assert.equal(panel(app).index, 0);
  press("down");
  assert.equal(panel(app).index, 1);
  press(" ");
  assert.equal(panel(app).selected, "never");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null, "提交后关面板");
  assert.deepEqual(approval.calls, [{ agent, policy: "never" }]);
  assert.ok(
    app.state.local.some((line) =>
      line.text.includes(
        "审批策略：never（不弹审批面板；需审批的调用直接拒绝）",
      ),
    ),
  );
  app.dispose({ exit: false });
});

test("/policy：Esc 取消不写回；写失败给 warn 提示", async () => {
  const approval = fakeApproval(true);
  const { app, press, flush } = createTestApp({ approval: approval.read });
  typeLine(press, "/policy");
  press("enter");
  await flush();
  await settle();
  press("escape");
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(approval.calls, []);

  typeLine(press, "/policy");
  press("enter");
  await flush();
  await settle();
  press("enter");
  await flush();
  await settle();
  assert.ok(
    app.state.local.some((line) => line.text.includes("审批策略服务不可用")),
  );
  app.dispose({ exit: false });
});

test("/policy ask|never 直写：不发面板，直接写宿主", async () => {
  const approval = fakeApproval();
  const { app, press, flush } = createTestApp({ approval: approval.read });
  typeLine(press, "/policy ask");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(
    approval.calls.map((call) => call.policy),
    ["ask"],
  );
  assert.equal(app.state.inputStatus, "success");
  assert.ok(
    app.state.local.some((line) =>
      line.text.includes("审批策略：ask（每次工具调用询问）"),
    ),
  );

  typeLine(press, "/policy never");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(
    approval.calls.map((call) => call.policy),
    ["ask", "never"],
  );
  assert.equal(app.state.inputStatus, "success");
  assert.ok(
    app.state.local.some((line) =>
      line.text.includes(
        "审批策略：never（不弹审批面板；需审批的调用直接拒绝）",
      ),
    ),
  );
  app.dispose({ exit: false });
});

test("/permission：预设目录开面板，Enter 转发宿主 /permission <名>", async () => {
  const presets = fakePermissionPresets();
  const lines: string[] = [];
  const commands = () => ({
    execute: (_agent: unknown, line: string) => {
      lines.push(line);
      return Promise.resolve({
        commandId: "c1",
        result: { kind: "success", text: `已切换 ${line}` },
      });
    },
  });
  const { app, press, flush } = createTestApp({
    permissionPresets: presets.read,
    commands,
  });
  typeLine(press, "/permission");
  press("enter");
  await flush();
  await settle();
  const state = panel(app);
  assert.equal(state.kind, "permission");
  assert.deepEqual(
    state.options.map((option) => option.id),
    ["readonly", "workspace", "full"],
  );
  assert.equal(state.selected, "workspace", "当前预设作预选");
  press("down");
  press("down");
  press(" ");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(lines, ["/permission full"]);
  assert.ok(app.state.local.some((line) => line.text.includes("已切换")));
  app.dispose({ exit: false });
});

test("/permission 带参：直接转发宿主写路径，不开面板", async () => {
  const lines: string[] = [];
  const commands = () => ({
    execute: (_agent: unknown, line: string) => {
      lines.push(line);
      return Promise.resolve({ commandId: "c2", result: { kind: "success" } });
    },
  });
  const { app, press, flush } = createTestApp({ commands });
  typeLine(press, "/permission readonly");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.deepEqual(lines, ["/permission readonly"]);
  app.dispose({ exit: false });
});

test("permissionPresets 未挂载：只告警，不开空面板", async () => {
  const { app, press, flush } = createTestApp();
  typeLine(press, "/permission");
  press("enter");
  await flush();
  await settle();
  assert.equal(app.state.statusPanel, null);
  assert.ok(
    app.state.local.some((line) => line.text.includes("权限预设服务不可用")),
  );
  app.dispose({ exit: false });
});
