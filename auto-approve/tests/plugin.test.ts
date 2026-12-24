/**
 * 插件集成用例（`auto-approve/tests/assemble.ts` 驱动，按新代装配器与二期口径适配）。
 *
 * 覆盖（b4/c4/e2）：
 * - `apply` 装配契约：`name` / `inject` / `provide`、三个监听器与 `/autoapprove` 命令声明、
 *   启动日志（默认 rules、readonly=9、内置 `git-worktree-commit`、学习记 on、无旧 clock 告警）。
 * - 服务面：`get` / `provide` 同一份、自定义配置下的 status 计数、`recent` / `forms` 初值、
 *   `learnEnabled` 二期语义、`setMode` 运行态切换。
 * - `approval/request`：只读放行、拒绝名单直拒、灰区落面板、信号中断与面板抛错归一。
 * - `tools/pre-execute`：拒绝名单直接 deny 不交下一位、其余原样 next、`enabled: false` 不拦。
 * - 两处裁定共用参数表；事件消费者（`tool/call` 反查参数、`readEvents()` 异步历史、
 *   观测到的请求头路由优先于会话默认路由）。
 * - 审计双写（会话 JSONL 与 cMemory P 级同形、`recent` 一致、不记参数原文）。
 * - LLM 灰区提示注入（四段数据与 `AGENTS.md`）与审查请求 / 审计字段。
 * - 命令面（status / mode / log / clear-fingerprints / learn / off / on / 非法入参与未知子命令）。
 * - 生命周期（dispose 摘除监听器与命令 disposer、请求落面板、二次 dispose 幂等）与
 *   `cCommand` 缺席时的降级告警。
 *
 * 边界：不起真宿主、不调真实模型；会话目录与项目目录均为临时目录。
 */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { COMMAND_NAME } from "../src/command.ts";
import { inject, name, provide } from "../src/index.ts";
import { REVIEW_POLICY } from "../src/review.ts";
import type { AuditLine } from "../src/types.ts";
import {
  approvalRequest,
  assemble,
  flushAudit,
  preExecuteExecution,
  requestHeaderEvent,
  sessionOf,
  toolCallEvent,
  userMessageEvent,
  type Assembled,
} from "./assemble.ts";

/** 会话审计文件名（`<root>/<sessionId>/auto-approve-audit.jsonl`）。 */
const AUDIT_FILE = "auto-approve-audit.jsonl";

/** 告警行（宿主 logger 出口的告警前缀）。 */
function warningsOf(assembled: Assembled): string[] {
  return assembled.host.logs.filter((line) =>
    line.startsWith("[auto-approve] warn: "),
  );
}

/** 读会话审计 JSONL 行（按写入顺序）。 */
function auditRowsOf(assembled: Assembled): AuditLine[] {
  const raw = readFileSync(
    join(assembled.root, "s1", AUDIT_FILE),
    "utf8",
  ).trim();
  if (raw === "") return [];
  return raw.split("\n").map((line) => JSON.parse(line) as AuditLine);
}

/** 项目那份（cMemory）写入记录。 */
interface ProjectWrite {
  level: string;
  category: string;
  key: string;
  text: string;
  tags?: readonly string[];
  sessionId?: string;
}

function projectWritesOf(assembled: Assembled): ProjectWrite[] {
  return assembled.cMemory.writes.map((entry) => entry as ProjectWrite);
}

/** 第 `index` 次审查请求正文（第一条 user 消息的第一段文本）。 */
function reviewTextOf(assembled: Assembled, index = 0): string {
  const call = assembled.llm.calls[index];
  assert.ok(call !== undefined, `缺少第 ${index} 次 LLM 调用`);
  const message = call.messages[0];
  assert.ok(message !== undefined, "审查请求缺少消息");
  const block = message.content[0];
  assert.ok(block !== undefined, "审查请求缺少文本块");
  return block.text;
}

// ---------------------------------------------------------------------------
// 装配与服务面
// ---------------------------------------------------------------------------

test("装配：契约、监听器与命令声明各一次、启动日志与新代口径", async () => {
  const a = assemble();
  assert.equal(name, "auto-approve");
  assert.deepEqual(inject, ["approval", "tools"]);
  assert.deepEqual(provide, ["autoApprove"]);

  // 本插件 + 模拟面板 = 2；执行前与会话事件各 1
  assert.equal(a.host.count("approval/request"), 2);
  assert.equal(a.host.count("tools/pre-execute"), 1);
  assert.equal(a.host.count("session/event"), 1);
  // 本插件监听器先于模拟面板注册：只读类命中即裁定，不碰面板
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0, "approval/request 本插件排在模拟面板之前");

  assert.equal(a.commands.specs.length, 1);
  const spec = a.commands.specs[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.name, COMMAND_NAME);
  assert.equal(spec.definitionId, "auto-approve:autoapprove");
  assert.deepEqual(
    (spec.subcommands ?? []).map((sub) => sub.name),
    ["status", "mode", "on", "off", "log", "clear-fingerprints", "learn"],
  );

  const startup = a.host.logs.find((line) =>
    line.startsWith("auto-approve mounted:"),
  );
  assert.ok(startup !== undefined, "缺少启动日志");
  assert.match(startup, /auto-approve mounted: mode=rules readonly=9/);
  assert.match(startup, /upgrade=1/, "内置 git-worktree-commit 计入升级规则");
  assert.match(startup, /learn=on forms=0/, "默认配置下学习层启用");
  assert.equal(
    a.host.logs.some((line) => /clock/i.test(line)),
    false,
    "新代不再有旧 clock 告警",
  );
  assert.deepEqual(warningsOf(a), []);
  a.dispose();
});

test("服务面：get 与 provide 同一份；自定义配置 status 计数；recent / forms 初值；setMode 生效", () => {
  const a = assemble({
    config: {
      allow: {
        commands: { bash: ["^ls$"] },
        paths: { read: ["^/var/log/"] },
      },
      deny: { tools: ["mcp__*"], escalation: { to: ["danger-full-access"] } },
      escalation: { allow: [{ match: "^git", to: ["workspace-write"] }] },
      review: { provider: "p", model: "m" },
    },
  });
  assert.equal(a.host.services.get("autoApprove"), a.service);
  assert.equal(a.host.provided.get("autoApprove"), a.service);

  const status = a.service.status();
  assert.equal(status.enabled, true);
  assert.equal(status.mode, "rules");
  assert.equal(status.configuredMode, "rules");
  assert.equal(status.llmEnabled, false);
  assert.equal(status.llmRoute, "p/m");
  assert.equal(status.readonlyTools, 9);
  assert.equal(status.allowRules, 2);
  assert.equal(status.denyRules, 2);
  assert.equal(status.upgradeRules, 1);
  assert.equal(status.fingerprints, 0);
  assert.equal(status.forms, 0, "初始无学来的形态");
  assert.equal(status.learnEnabled, true, "默认配置下学习层启用");
  assert.equal(status.audit.sessionWritable, true);

  assert.deepEqual(a.service.recent(5), []);
  assert.deepEqual(a.service.forms(), []);

  a.service.setMode("rules+llm");
  assert.equal(a.service.status().mode, "rules+llm");
  assert.equal(
    a.service.status().llmEnabled,
    true,
    "setMode 后 LLM 审查段同步开启",
  );
  a.service.setMode("off");
  assert.equal(a.service.status().mode, "off");
  assert.equal(a.service.status().enabled, false, "运行态 off 视为未启用");
  a.service.setMode("rules");
  assert.equal(a.service.status().mode, "rules");
  assert.equal(
    a.service.status().configuredMode,
    "rules",
    "configuredMode 不随运行态改",
  );
  a.dispose();
});

// ---------------------------------------------------------------------------
// 审批与执行前裁定
// ---------------------------------------------------------------------------

test("approval/request：只读类放行不碰面板；拒绝名单直接 rejected 不碰面板；灰区由面板裁定", async () => {
  const a = assemble({ config: { deny: { tools: ["mcp__*"] } } });
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0, "只读类命中即裁定，不调面板");

  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "mcp__figma__read", callId: "m1" }),
    ),
    "rejected",
  );
  assert.equal(a.panel.calls, 0, "拒绝名单直接拒，不调面板");

  assert.equal(
    await a.approval(approvalRequest(a, { callId: "b1" })),
    "rejected",
    "名单外的 bash 无参数调用由面板裁定（模拟面板返回 rejected）",
  );
  assert.equal(a.panel.calls, 1);
  a.dispose();
});

test("approval/request：信号已中断回 cancelled 且不调面板；面板抛错归一 unavailable", async () => {
  const a = assemble();
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        toolName: "read",
        callId: "r1",
        signal: controller.signal,
      }),
    ),
    "cancelled",
  );
  assert.equal(a.panel.calls, 0, "已中断的请求不自动裁定也不交面板");
  assert.equal(a.service.recent(5).length, 0, "中断不写审计");

  a.panel.behavior = "throw";
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "b1" })),
    "unavailable",
  );
  assert.equal(a.panel.calls, 1);
  a.dispose();
});

test("tools/pre-execute：拒绝名单命中直接 deny 不交下一位；其余原样 next；enabled: false 不拦", async () => {
  const a = assemble({ config: { deny: { tools: ["mcp__*"] } } });
  const denied = await a.preExecute(
    preExecuteExecution(a, {
      name: "mcp__figma__read",
      callId: "m1",
    }),
  );
  assert.equal(denied.kind, "deny");
  if (denied.kind === "deny") {
    assert.match(denied.reason, /auto-approve 拒绝了工具 "mcp__figma__read"/);
  }
  assert.equal(a.toolsNext.calls, 0, "拒绝名单命中不交下一位");

  const passed = await a.preExecute(preExecuteExecution(a, { name: "read" }));
  assert.deepEqual(passed, { kind: "allow" });
  assert.equal(a.toolsNext.calls, 1, "未命中不提前放行，交下一位");

  const disabled = assemble({
    config: { enabled: false, deny: { tools: ["mcp__*"] } },
  });
  const inert = await disabled.preExecute(
    preExecuteExecution(disabled, {
      name: "mcp__figma__read",
      callId: "m2",
    }),
  );
  assert.deepEqual(inert, { kind: "allow" }, "enabled: false 时不拦");
  assert.equal(disabled.toolsNext.calls, 1, "enabled: false 时直接交下一位");
  disabled.dispose();
  a.dispose();
});

test("两处裁定共用参数表：pre-execute 记录的 bash 参数供审批层命中命令白名单", async () => {
  const a = assemble({
    config: { allow: { commands: { bash: ["^git status\\b"] } } },
  });
  assert.deepEqual(
    await a.preExecute(
      preExecuteExecution(a, {
        arguments: '{"command":"git status"}',
        callId: "c1",
      }),
    ),
    { kind: "allow" },
  );
  assert.equal(a.toolsNext.calls, 1);
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c1" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  const row = a.service.recent(1)[0];
  assert.equal(row?.source, "rule");
  assert.equal(row?.ruleId, "allow.commands:bash:0");
  assert.equal(row?.callId, "c1");
  a.dispose();
});

// ---------------------------------------------------------------------------
// 事件观测、审计双写与 LLM 灰区
// ---------------------------------------------------------------------------

test("事件消费者：工具调用参数反查命中命令白名单；未观测 callId 落面板", async () => {
  const a = assemble({
    config: {
      mode: "rules+llm",
      allow: { commands: { bash: ["^git status\\b"] } },
    },
  });
  const session = sessionOf(a);
  a.sessionEvent(session, requestHeaderEvent("deepseek", "deepseek-flash"));
  a.sessionEvent(
    session,
    toolCallEvent("c7", "bash", '{"command":"git status"}'),
  );
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c7" })),
    "allowed-once",
    "参数来自 session/event 的 tool/call",
  );
  assert.equal(a.panel.calls, 0);
  // 观测不到的 callId：取不到参数，命令白名单不生效 → 落面板
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c8" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.equal(a.llm.calls.length, 0, "缺参数直接落面板，不调 LLM");
  a.dispose();
});

test("事件消费者：readEvents() 异步历史进入审查；观测请求头路由优先于会话默认路由", async () => {
  const a = assemble({ config: { mode: "rules+llm" } });
  const session = sessionOf(a);
  session.events.push(userMessageEvent("把测试跑绿"));
  a.sessionEvent(
    session,
    requestHeaderEvent("observed-provider", "observed-model"),
  );
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"pg_dump prod"}',
      callId: "c9",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, { callId: "c9", reason: "生产库只读查询" }),
    ),
    "allowed-once",
  );
  assert.equal(a.llm.calls.length, 1);
  const call = a.llm.calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.provider, "observed-provider");
  assert.equal(call.model, "observed-model");
  assert.equal(
    session.requestHeader()?.config?.provider,
    "deepseek",
    "会话默认路由与观测值不同，确认路由取自观测请求头",
  );
  const text = reviewTextOf(a);
  assert.match(text, /FILTERED_HISTORY/);
  assert.match(text, /PENDING_ACTION/);
  // 人工指令落在 FILTERED_HISTORY 段（而非其它段），角色为 human-instruction
  const historyPart = text.slice(
    text.indexOf("FILTERED_HISTORY"),
    text.indexOf("PENDING_ACTION"),
  );
  assert.match(historyPart, /human-instruction/);
  assert.match(historyPart, /把测试跑绿/);
  a.dispose();
});

test("审计双写：JSONL 一行 + cMemory P 级同形（不记参数原文）+ recent 一致", async () => {
  const a = assemble();
  // 先经 session/event 观测工具调用（会话观测面记下 cwd），再走只读放行
  a.sessionEvent(sessionOf(a), toolCallEvent("c0", "read", "{}"));
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  await flushAudit();

  const raw = readFileSync(join(a.root, "s1", AUDIT_FILE), "utf8").trim();
  const rawLines = raw.split("\n");
  assert.equal(rawLines.length, 1);
  const rows = auditRowsOf(a);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.ok(row !== undefined);
  const rawLine = rawLines[0];
  assert.ok(rawLine !== undefined);
  assert.equal(rawLine, JSON.stringify(row));
  assert.equal(row.sessionId, "s1");
  assert.equal(row.toolName, "read");
  assert.equal(row.outcome, "allowed-once");
  assert.equal(row.source, "readonly");
  assert.equal(row.ruleId, "readonly:read");
  assert.equal(row.mode, "rules");
  assert.equal("arguments" in row, false, "审计行不含参数原文");
  assert.equal(raw.includes('"arguments"'), false, "JSONL 不含参数原文");

  const writes = projectWritesOf(a);
  assert.equal(writes.length, 1);
  const write = writes[0];
  assert.ok(write !== undefined);
  assert.equal(write.level, "P");
  assert.equal(write.category, "approval_audit");
  assert.equal(write.sessionId, "s1");
  assert.deepEqual(write.tags, ["auto-approve"]);
  assert.equal(write.key.startsWith("auto-approve:s1:r1:"), true);
  assert.equal(write.text, rawLine, "text 与 JSONL 行同形");
  assert.deepEqual(JSON.parse(write.text), row);

  assert.equal(a.service.recent(5).length, 1);
  assert.deepEqual(a.service.recent(5), rows, "recent 与落盘行一致");
  a.dispose();
});

test("LLM 灰区提示注入：四段数据含环境 / AGENTS.md / 历史 / 待审动作，审查与审计字段一致", async () => {
  const a = assemble({
    config: {
      mode: "rules+llm",
      review: { provider: "deepseek", model: "deepseek-flash" },
    },
  });
  writeFileSync(
    join(a.project, "AGENTS.md"),
    "项目约束: 不要动生产库\n",
    "utf8",
  );
  assert.deepEqual(
    await a.preExecute(
      preExecuteExecution(a, {
        arguments: '{"command":"pg_dump prod"}',
        callId: "c3",
      }),
    ),
    { kind: "allow" },
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, { callId: "c3", reason: "生产库只读查询" }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  assert.equal(a.llm.calls.length, 1);
  const call = a.llm.calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.provider, "deepseek");
  assert.equal(call.model, "deepseek-flash");
  assert.equal(call.temperature, 0);
  assert.equal(call.system, REVIEW_POLICY);
  assert.equal(call.purpose, "auto-approve");

  const text = reviewTextOf(a);
  assert.match(text, /ENVIRONMENT/);
  assert.equal(text.includes(`"cwd":"${a.project}"`), true);
  assert.match(text, /PROJECT_INSTRUCTIONS/);
  assert.match(text, /项目约束: 不要动生产库/);
  assert.match(text, /AGENTS\.md/);
  assert.match(text, /FILTERED_HISTORY/);
  assert.match(text, /PENDING_ACTION/);
  assert.match(text, /pg_dump prod/);
  assert.match(text, /生产库只读查询/);

  await flushAudit();
  const row = auditRowsOf(a)[0];
  assert.ok(row !== undefined);
  assert.equal(row.source, "llm");
  assert.equal(row.reviewerModel, "deepseek/deepseek-flash");
  assert.equal(row.outcome, "allowed-once");
  assert.deepEqual(row, a.service.recent(1)[0]);
  a.dispose();
});

// ---------------------------------------------------------------------------
// 命令面与生命周期
// ---------------------------------------------------------------------------

test("命令面：status / mode / log / clear-fingerprints / off / on 回执与非法入参", async () => {
  const a = assemble();
  const rootStatus = await a.invokeCommand([]);
  assert.equal(rootStatus.kind, "success");
  assert.match(rootStatus.text ?? "", /auto-approve: 已启用/);
  assert.match(rootStatus.text ?? "", /模式: rules（配置默认 rules）/);

  const status = await a.invokeCommand(["status"]);
  assert.equal(status.kind, "success");
  assert.match(status.text ?? "", /auto-approve: 已启用/);
  assert.match(status.text ?? "", /模式: rules（配置默认 rules）/);

  const mode = await a.invokeCommand(["mode"], { mode: "all" });
  assert.equal(mode.kind, "success");
  assert.match(mode.text ?? "", /模式已切到 all/);
  assert.equal(a.service.status().mode, "all", "运行态立即生效");

  const log = await a.invokeCommand(["log"], { n: 3 });
  assert.equal(log.kind, "success");
  assert.match(log.text ?? "", /还没有自动裁定记录/);

  const cleared = await a.invokeCommand(["clear-fingerprints"]);
  assert.equal(cleared.kind, "success");
  assert.match(cleared.text ?? "", /已清空 0 条会话指纹/);

  const learn = await a.invokeCommand(["learn"]);
  assert.deepEqual(learn, {
    kind: "success",
    text: "auto-approve: 全部会话没有学来的形态",
  });
  const learnOff = await a.invokeCommand(["learn", "off"]);
  assert.deepEqual(learnOff, {
    kind: "success",
    text: "auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）",
  });
  assert.equal(a.service.status().learnEnabled, false, "learn off 关闭学习");
  const learnOn = await a.invokeCommand([COMMAND_NAME, "learn", "on"]);
  assert.deepEqual(learnOn, {
    kind: "success",
    text: "auto-approve: 学习已开启（人工放行照常入表）",
  });
  assert.equal(a.service.status().learnEnabled, true, "learn on 恢复学习");
  const learnUndo = await a.invokeCommand(["learn", "undo"], {});
  assert.equal(learnUndo.kind, "error");
  assert.match(learnUndo.text ?? "", /用法: \/autoapprove learn undo/);
  const learnClear = await a.invokeCommand(["learn", "clear"]);
  assert.match(learnClear.text ?? "", /已清空 0 条学来的形态（全部会话/);

  const off = await a.invokeCommand(["off"]);
  assert.deepEqual(off, {
    kind: "success",
    text: "auto-approve: 已关闭（未命中的请求回到审批面板）",
  });
  assert.equal(a.service.status().mode, "off");
  assert.equal(a.service.status().enabled, false);

  const on = await a.invokeCommand([COMMAND_NAME, "on"]);
  assert.deepEqual(on, {
    kind: "success",
    text: "auto-approve: 已开启（模式 rules）",
  });
  assert.equal(a.service.status().mode, "rules");
  assert.equal(a.service.status().enabled, true);

  const badMode = await a.invokeCommand(["mode"], { mode: "yolo" });
  assert.equal(badMode.kind, "error");
  assert.match(badMode.text ?? "", /用法: \/autoapprove mode/);
  assert.equal(a.service.status().mode, "rules", "非法模式不改运行态");

  // 未知子命令：装配器按路径查找命令树，找不到直接抛错
  await assert.rejects(a.invokeCommand(["bogus"]), /找不到命令/);
  a.dispose();
});

test("生命周期：dispose 摘除监听器与命令 disposer；请求落面板；二次 dispose 幂等", async () => {
  const a = assemble();
  assert.deepEqual(a.commands.disposed, []);
  a.dispose();
  assert.equal(a.host.count("tools/pre-execute"), 0);
  assert.equal(a.host.count("session/event"), 0);
  assert.equal(a.host.count("approval/request"), 1, "只剩模拟面板");
  assert.deepEqual(
    a.commands.disposed,
    [COMMAND_NAME],
    "命令 disposer 被调用一次",
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "rejected",
    "卸载后只读类不再自动放行，落面板",
  );
  assert.equal(a.panel.calls, 1);
  assert.doesNotThrow(() => a.dispose());
  assert.deepEqual(a.commands.disposed, [COMMAND_NAME], "二次 dispose 幂等");
});

test("cCommand 缺席：不登记命令、cCommand 告警恰一次，服务面与裁定照常", async () => {
  const a = assemble({ withCommands: false });
  assert.equal(a.commands.specs.length, 0);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /cCommand/);
  assert.equal(
    a.host.logs.filter((line) => line.includes("cCommand")).length,
    1,
    "cCommand 告警恰一次",
  );
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  assert.equal(a.service.status().mode, "rules");
  a.dispose();
});
