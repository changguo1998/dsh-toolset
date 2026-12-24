/**
 * 装配集成用例（`auto-approve/tests/assemble.ts` 驱动，按新代服务面与配置口径适配）。
 *
 * 覆盖（b4/c4/e1）：
 * - `apply` 契约与启动日志（默认 rules、readonly=9、无 clock 告警）；dispose 摘除监听器与命令 disposer。
 * - 默认只读放行 / 名单外交面板；监听顺序（本插件先于 TUI 面板，命中不调面板）。
 * - 沙箱升级端到端（二维命中、指纹复用、目标更宽交面板、rc.4 带 host 理由）；
 *   默认内置 `git-worktree-commit` 与 `deny.escalation.to` 优先级。
 * - 拒绝名单（审批直接拒、pre-execute 直接 deny 不交下一位、升级例外优先于升级白名单）；
 *   `enabled: false` 不裁定不写审计。
 * - 运行态模式（`service.setMode` 与 `/autoapprove off` / `on` / `mode`）；
 *   `c_run` 的 `callId` 对齐（gate 记录参数、answerer 按 `callId` 取参数）。
 * - LLM 灰区：蓝区不调 LLM、四段消息、low / medium allow 与 medium / high deny 的审计字段、
 *   非法输出 / `onFailure: reject` / 超时 / 无路由 / 无 llm / `review.enabled: false` 兜底。
 * - 审计双写（会话 JSONL + cMemory P 级同形、key 唯一、不记参数原文）、`audit.project: false`、
 *   会话审计与项目审计降级、`withCommands: false`、不消费 security-guard、`status` 快照。
 *
 * 边界：不起真宿主、不调真实模型；会话目录与项目目录均为临时目录。
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { AUDIT_FILE_NAME } from "../src/audit.ts";
import { name } from "../src/index.ts";
import type { ApprovalOutcome, AuditLine } from "../src/types.ts";
import {
  approvalRequest,
  assemble,
  assistantMessageEvent,
  COMMAND_NAME,
  flushAudit,
  preExecuteExecution,
  requestHeaderEvent,
  sessionOf,
  toolCallEvent,
  userMessageEvent,
  type Assembled,
} from "./assemble.ts";
import type { FakeLlm } from "./fakes.ts";

/** 告警行（宿主 logger 出口的告警前缀）。 */
function warningsOf(assembled: Assembled): string[] {
  return assembled.host.logs.filter((line) =>
    line.startsWith("[auto-approve] warn: "),
  );
}

/** 读会话审计 JSONL 行（按写入顺序）；文件不存在时抛错（由用例决定是否预期）。 */
function auditRowsOf(assembled: Assembled): AuditLine[] {
  const raw = readFileSync(
    join(assembled.root, "s1", AUDIT_FILE_NAME),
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

/** 走一次灰区：先经 gate 记录参数（缺省 `pg_dump prod`），再发审批请求。 */
async function gray(
  assembled: Assembled,
  overrides: {
    command?: string;
    callId?: string;
    reason?: string;
  } = {},
): Promise<ApprovalOutcome> {
  const callId = overrides.callId ?? "c3";
  const command = overrides.command ?? "pg_dump prod";
  const reason = overrides.reason ?? "生产库只读查询";
  await assembled.preExecute(
    preExecuteExecution(assembled, {
      name: "bash",
      arguments: JSON.stringify({ command }),
      callId,
    }),
  );
  return await assembled.approval(
    approvalRequest(assembled, { toolName: "bash", callId, reason }),
  );
}

/** 永不产出帧的假 LLM：只等中止信号（用于验证 `review.timeoutMs` 超时兜底）。 */
function createHangingLlm(): FakeLlm {
  const llm: FakeLlm = {
    calls: [],
    stream(options) {
      llm.calls.push(options);
      return (async function* () {
        await new Promise<void>((resolve) => {
          if (options.signal?.aborted === true) {
            resolve();
            return;
          }
          options.signal?.addEventListener("abort", () => resolve(), {
            once: true,
          });
        });
      })();
    },
  };
  return llm;
}

// ---------------------------------------------------------------------------
// 装配契约与基础行为
// ---------------------------------------------------------------------------

test("apply 契约与启动日志：默认 rules / readonly=9 / 无 clock 告警；dispose 摘除监听器并调用命令 disposer", () => {
  const a = assemble();
  assert.equal(name, "auto-approve");
  assert.equal(a.service, a.host.provided.get("autoApprove"));
  const status = a.service.status();
  assert.equal(status.mode, "rules");
  assert.equal(status.configuredMode, "rules");
  assert.equal(status.llmEnabled, false);
  assert.equal(a.host.count("approval/request"), 2, "本插件 + 模拟 TUI");
  assert.equal(a.host.count("tools/pre-execute"), 1);
  assert.equal(a.host.count("session/event"), 1);
  assert.deepEqual(a.host.logs, [
    "auto-approve mounted: mode=rules readonly=9 allow=0 deny=0 upgrade=1 llm=off learn=on forms=0 audit.session=ok audit.project=ok",
  ]);
  assert.equal(
    a.host.logs.some((line) => /clock/i.test(line)),
    false,
    "新代无 clock 告警",
  );
  assert.equal(a.commands.specs.length, 1);
  assert.equal(a.commands.specs[0]?.name, COMMAND_NAME);
  assert.equal(a.commands.registerOptions[0]?.ctx, a.host);

  a.dispose();
  assert.equal(a.host.count("approval/request"), 1, "dispose 后只剩模拟 TUI");
  assert.equal(a.host.count("tools/pre-execute"), 0);
  assert.equal(a.host.count("session/event"), 0);
  assert.deepEqual(a.commands.disposed, [COMMAND_NAME]);
  a.dispose();
  assert.deepEqual(a.commands.disposed, [COMMAND_NAME], "二次 dispose 幂等");
});

test("默认配置：只读类（read / grep）自动放行不碰面板；名单外（bash）交面板", async () => {
  const a = assemble();
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "grep", callId: "r2", reason: "检索" }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "bash", callId: "b1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  await flushAudit();
  const rows = auditRowsOf(a);
  assert.deepEqual(
    rows.map((row) => [row.toolName, row.source, row.ruleId]),
    [
      ["read", "readonly", "readonly:read"],
      ["grep", "readonly", "readonly:grep"],
    ],
  );
  assert.equal(a.service.recent(5).length, 2);
  assert.equal(a.service.recent(1)[0]?.toolName, "grep");
  assert.equal(a.service.fingerprints().length, 2);
});

test("顺序：本插件先于 TUI 面板；未命中调面板一次，命中不调面板；面板抛错归一 unavailable", async () => {
  const a = assemble({
    config: { allow: { commands: { bash: ["^git status\\b"] } } },
  });
  assert.equal(a.host.count("approval/request"), 2, "本插件 + 模拟 TUI");
  // 未命中（参数尚未观测 → 命令白名单不生效）：交面板，面板返回 rejected
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c1", reason: "deps" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  // 命中：经 session/event 的 tool/call 反查参数 → 本插件放行，不调面板
  a.sessionEvent(
    sessionOf(a),
    toolCallEvent("c2", "bash", '{"command":"git status"}'),
  );
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c2" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 1, "命中时不调面板");
  const row = a.service.recent(1)[0];
  assert.equal(row?.source, "rule");
  assert.equal(row?.ruleId, "allow.commands:bash:0");
  // 面板抛错：未命中请求归一为 unavailable（fail-closed）
  a.panel.behavior = "throw";
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c3" })),
    "unavailable",
  );
  assert.equal(a.panel.calls, 2);
});

test("服务注入：services 透传并可覆盖默认假面；缺省不注入 agents / sessions", () => {
  const plain = assemble();
  assert.equal(plain.host.services.has("agents"), false);
  assert.equal(plain.host.services.has("sessions"), false);

  const agents = { list: () => [] };
  const custom = assemble({ services: { agents } });
  assert.equal(custom.host.services.get("agents"), agents);

  const sessionQuery = { readSession: async () => [] };
  const extra = assemble({ services: { sessionQuery } });
  assert.equal(extra.host.services.get("sessionQuery"), sessionQuery);

  const withAgents = assemble({ withAgents: true });
  const agentsFace = withAgents.host.services.get("agents") as {
    list(): unknown[];
  };
  assert.deepEqual(agentsFace.list(), [withAgents.agent]);

  const withSessions = assemble({ withSessions: true });
  const sessionsFace = withSessions.host.services.get("sessions") as {
    get(id: string): unknown;
  };
  assert.equal(sessionsFace.get("s1"), withSessions.session);
  assert.equal(sessionsFace.get("s2"), undefined);
});

// ---------------------------------------------------------------------------
// 沙箱升级与拒绝名单
// ---------------------------------------------------------------------------

test("沙箱升级端到端：二维命中 → allowed-once；第二次等价调用走指纹；目标模式更宽交面板；含 rc.4 带 host 理由", async () => {
  const a = assemble({
    config: {
      escalation: {
        allow: [
          { id: "npm-test", match: "^npm test\\b", to: ["workspace-write"] },
        ],
      },
    },
  });
  const rc4Reason =
    "escalate sandbox to workspace-write on host-1 in /w: node_modules 只读";
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"npm test"}',
      callId: "c1",
    }),
  );
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "c1", reason: rc4Reason })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  const firstRow = a.service.recent(1)[0];
  assert.equal(firstRow?.source, "upgrade");
  assert.equal(firstRow?.ruleId, "npm-test");
  assert.match(firstRow?.fingerprintHash ?? "", /^[0-9a-f]{16}$/);

  // 第二次等价调用（新 callId、同参数同目标）：先经 gate 记参数，再命中指纹
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"npm test"}',
      callId: "c2",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        callId: "c2",
        reason: "escalate sandbox to workspace-write: node_modules 只读",
      }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  const secondRow = a.service.recent(1)[0];
  assert.equal(secondRow?.source, "fingerprint");
  assert.equal(
    secondRow?.ruleId,
    `fingerprint:${firstRow?.fingerprintHash ?? ""}`,
  );
  assert.equal(secondRow?.fingerprintHash, firstRow?.fingerprintHash);

  // 目标模式更宽（danger-full-access 不在 to 内）→ 不放行，交面板
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"npm test"}',
      callId: "c3",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        callId: "c3",
        reason: "escalate sandbox to danger-full-access: 用户已授权",
      }),
    ),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.equal(a.service.recent(10).length, 2, "交面板不写自动裁定审计");
});

test("默认内置 git-worktree-commit：缺省配置下 git commit 升级放行；复合命令交面板；deny.escalation.to 优先", async () => {
  const a = assemble();
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"git commit -m \\"x\\""}',
      callId: "g1",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        callId: "g1",
        reason: "escalate sandbox to danger-full-access: worktree 提交",
      }),
    ),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  const row = a.service.recent(1)[0];
  assert.equal(row?.source, "upgrade");
  assert.equal(row?.ruleId, "git-worktree-commit");

  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"git commit && rm -rf /"}',
      callId: "g2",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        callId: "g2",
        reason: "escalate sandbox to danger-full-access: worktree 提交",
      }),
    ),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.equal(a.service.recent(10).length, 1);

  // deny.escalation.to 优先于内置升级白名单（审批理由给出目标模式）
  const denied = assemble({
    config: { deny: { escalation: { to: ["danger-full-access"] } } },
  });
  await denied.preExecute(
    preExecuteExecution(denied, {
      arguments: '{"command":"git commit -m \\"x\\""}',
      callId: "g1",
    }),
  );
  assert.equal(
    await denied.approval(
      approvalRequest(denied, {
        callId: "g1",
        reason: "escalate sandbox to danger-full-access: worktree 提交",
      }),
    ),
    "rejected",
  );
  assert.equal(denied.panel.calls, 0);
  const deniedRow = denied.service.recent(1)[0];
  assert.equal(deniedRow?.source, "rule");
  assert.equal(deniedRow?.ruleId, "deny.escalation:danger-full-access");
  assert.equal(deniedRow?.outcome, "rejected");
});

test("拒绝名单：mcp__* 审批直接 rejected；tools/pre-execute 命中直接 deny 且不交下一位；升级拒绝例外优先于升级白名单", async () => {
  const a = assemble({
    config: {
      deny: { tools: ["mcp__*"], escalation: { to: ["danger-full-access"] } },
      escalation: {
        allow: [{ match: "^npm test\\b", to: ["danger-full-access"] }],
      },
    },
  });
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "mcp__figma__read", callId: "m1" }),
    ),
    "rejected",
  );
  assert.equal(a.panel.calls, 0);
  const mcpRow = a.service.recent(1)[0];
  assert.equal(mcpRow?.source, "rule");
  assert.equal(mcpRow?.ruleId, "deny.tools:mcp__figma__read");
  assert.equal(mcpRow?.outcome, "rejected");

  // tools/pre-execute 命中：直接 deny，不交下一位（toolsNext 不计数）
  const gateDeny = await a.preExecute(
    preExecuteExecution(a, {
      name: "mcp__figma__read",
      arguments: "{}",
      callId: "m2",
    }),
  );
  assert.equal(gateDeny.kind, "deny");
  if (gateDeny.kind === "deny") {
    assert.match(gateDeny.reason, /mcp__figma__read/);
  }
  assert.equal(a.toolsNext.calls, 0);
  assert.equal(a.panel.calls, 0);
  const gateRow = a.service.recent(1)[0];
  assert.equal(gateRow?.callId, "m2");
  assert.equal(gateRow?.source, "rule");
  assert.equal(gateRow?.ruleId, "deny.tools:mcp__figma__read");
  assert.equal(gateRow?.outcome, "rejected");

  // 升级拒绝例外优先于升级白名单（尽管 ^npm test 允许升到 danger-full-access）
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"npm test"}',
      callId: "e1",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, {
        callId: "e1",
        reason: "escalate sandbox to danger-full-access: 已授权",
      }),
    ),
    "rejected",
  );
  assert.equal(a.panel.calls, 0);
  const escalationRow = a.service.recent(1)[0];
  assert.equal(escalationRow?.source, "rule");
  assert.equal(escalationRow?.ruleId, "deny.escalation:danger-full-access");
  assert.equal(escalationRow?.outcome, "rejected");
  assert.equal(a.service.recent(10).length, 3);
});

test("enabled: false：不裁定、不写审计（与未挂载一致）", async () => {
  const a = assemble({ config: { enabled: false } });
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.deepEqual(
    await a.preExecute(
      preExecuteExecution(a, {
        name: "read",
        arguments: "{}",
        callId: "p1",
      }),
    ),
    { kind: "allow" },
  );
  assert.equal(a.toolsNext.calls, 1, "gate 不提前放行");
  await flushAudit();
  assert.equal(a.service.recent(5).length, 0);
  assert.equal(a.service.fingerprints().length, 0);
  assert.equal(a.cPath.calls.length, 0);
  assert.equal(a.cMemory.writes.length, 0);
  assert.equal(
    existsSync(join(a.root, "s1", AUDIT_FILE_NAME)),
    false,
    "不写会话审计",
  );
});

// ---------------------------------------------------------------------------
// 运行态模式、命令面与 c_run
// ---------------------------------------------------------------------------

test('运行态：service.setMode("off") 后请求交面板、mode 立即生效；rules 恢复', async () => {
  const a = assemble();
  a.service.setMode("off");
  assert.equal(a.service.status().mode, "off");
  assert.equal(a.service.status().enabled, false);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.deepEqual(
    await a.preExecute(
      preExecuteExecution(a, { name: "read", arguments: "{}", callId: "p1" }),
    ),
    { kind: "allow" },
  );
  assert.equal(a.toolsNext.calls, 1);
  assert.equal(a.service.recent().length, 0);

  a.service.setMode("rules");
  assert.equal(a.service.status().mode, "rules");
  assert.equal(a.service.status().enabled, true);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r2" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 1);
  assert.equal(a.service.recent().length, 1);
});

test("命令面：/autoapprove off 后交面板、on 恢复；mode 切换与未知子命令抛错", async () => {
  const a = assemble();
  const off = await a.invokeCommand(["off"]);
  assert.deepEqual(off, {
    kind: "success",
    text: "auto-approve: 已关闭（未命中的请求回到审批面板）",
  });
  assert.equal(a.service.status().mode, "off");
  assert.equal(a.service.status().enabled, false);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  assert.equal(a.service.recent().length, 0);

  const on = await a.invokeCommand([COMMAND_NAME, "on"]);
  assert.deepEqual(on, {
    kind: "success",
    text: "auto-approve: 已开启（模式 rules）",
  });
  assert.equal(a.service.status().mode, "rules");
  assert.equal(a.service.status().enabled, true);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r2" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 1);

  const modeOff = await a.invokeCommand([COMMAND_NAME, "mode"], {
    mode: "off",
  });
  assert.deepEqual(modeOff, {
    kind: "success",
    text: "auto-approve: 已关闭（未命中的请求回到审批面板）",
  });
  assert.equal(a.service.status().mode, "off");
  const modeRules = await a.invokeCommand(["mode"], { mode: "rules" });
  assert.deepEqual(modeRules, {
    kind: "success",
    text: "auto-approve: 模式已切到 rules",
  });
  assert.equal(a.service.status().mode, "rules");

  const statusReceipt = await a.invokeCommand([]);
  assert.equal(statusReceipt.kind, "success");
  assert.match(statusReceipt.text ?? "", /auto-approve: 已启用/);
  await assert.rejects(a.invokeCommand(["missing"]), /找不到命令/);
});

test("withCommands: false：命令面缺席只告警一次，服务面与裁定照常", async () => {
  const a = assemble({ withCommands: false });
  assert.equal(a.commands.specs.length, 0);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /cCommand/);
  await assert.rejects(a.invokeCommand(["off"]), /没有已注册的命令/);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "allowed-once",
  );
  assert.equal(a.service.status().mode, "rules");
});

test("c_run 的 callId 对齐：gate 记录参数后命令白名单放行；callId 不一致或未配名单交面板", async () => {
  const scriptArgs = '{"language":"bash","script":"echo hi"}';
  const reason = "c-run 执行 bash 脚本: echo hi";

  const allowed = assemble({
    config: { allow: { commands: { c_run: ["^echo "] } } },
  });
  assert.deepEqual(
    await allowed.preExecute(
      preExecuteExecution(allowed, {
        name: "c_run",
        arguments: scriptArgs,
        callId: "run-1",
      }),
    ),
    { kind: "allow" },
  );
  assert.equal(allowed.toolsNext.calls, 1);
  assert.equal(
    await allowed.approval(
      approvalRequest(allowed, {
        toolName: "c_run",
        callId: "run-1",
        reason,
      }),
    ),
    "allowed-once",
  );
  assert.equal(allowed.panel.calls, 0);
  const row = allowed.service.recent(1)[0];
  assert.equal(row?.toolName, "c_run");
  assert.equal(row?.callId, "run-1");
  assert.equal(row?.source, "rule");
  assert.equal(row?.ruleId, "allow.commands:c_run:0");

  // callId 对不上：参数表取不到 → 需要参数的判据不生效 → 交面板
  assert.equal(
    await allowed.approval(
      approvalRequest(allowed, {
        toolName: "c_run",
        callId: "run-other",
        reason,
      }),
    ),
    "rejected",
  );
  assert.equal(allowed.panel.calls, 1);

  // 同场景未配置白名单：即使参数对齐也交面板
  const plain = assemble();
  assert.deepEqual(
    await plain.preExecute(
      preExecuteExecution(plain, {
        name: "c_run",
        arguments: scriptArgs,
        callId: "run-1",
      }),
    ),
    { kind: "allow" },
  );
  assert.equal(
    await plain.approval(
      approvalRequest(plain, { toolName: "c_run", callId: "run-1", reason }),
    ),
    "rejected",
  );
  assert.equal(plain.panel.calls, 1);
  assert.equal(plain.service.recent().length, 0);
});

// ---------------------------------------------------------------------------
// LLM 灰区审查
// ---------------------------------------------------------------------------

test("LLM 灰区：蓝区（只读 / 名单命中）不调 LLM；灰区交审查且请求带四段消息；low allow 放行并记审计字段", async () => {
  const a = assemble({
    config: {
      mode: "rules+llm",
      allow: { commands: { bash: ["^git status\\b"] } },
    },
    withAgents: true,
  });
  writeFileSync(join(a.project, "AGENTS.md"), "只改测试，不动实现", "utf8");
  a.session.events.push(
    userMessageEvent("把测试跑绿"),
    assistantMessageEvent("好的，马上处理"),
  );

  // 蓝区 1：只读类不调 LLM
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  assert.equal(a.llm.calls.length, 0);
  // 蓝区 2：命令白名单（参数经 gate 记录）不调 LLM
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: '{"command":"git status"}',
      callId: "g1",
    }),
  );
  assert.equal(
    await a.approval(
      approvalRequest(a, { callId: "g1", reason: "检查工作区" }),
    ),
    "allowed-once",
  );
  assert.equal(a.llm.calls.length, 0);
  assert.equal(a.panel.calls, 0);

  // 灰区：交 LLM 审查
  const outcome = await gray(a, {
    command: "pg_dump prod",
    callId: "c3",
    reason: "生产库只读查询",
  });
  assert.equal(outcome, "allowed-once");
  assert.equal(a.panel.calls, 0);
  assert.equal(a.llm.calls.length, 1);
  const call = a.llm.calls[0];
  assert.ok(call !== undefined);
  assert.equal(call.provider, "deepseek");
  assert.equal(call.model, "deepseek-flash");
  assert.equal(call.temperature, 0);
  assert.equal(call.purpose, "auto-approve");
  assert.equal(call.sessionId, "s1");
  assert.match(call.system ?? "", /REVIEW_POLICY/);
  const rendered = JSON.stringify(call.messages);
  assert.match(rendered, /ENVIRONMENT/);
  assert.match(rendered, /PROJECT_INSTRUCTIONS/);
  assert.match(rendered, /FILTERED_HISTORY/);
  assert.match(rendered, /PENDING_ACTION/);
  assert.equal(rendered.includes(a.project), true, "ENVIRONMENT 带会话 cwd");
  assert.match(rendered, /只改测试，不动实现/);
  assert.match(rendered, /把测试跑绿/);
  assert.equal(
    rendered.includes("好的，马上处理"),
    false,
    "assistant 正文不进审查",
  );
  assert.match(rendered, /pg_dump prod/);
  assert.match(rendered, /生产库只读查询/);

  // 审计行：source llm / ruleId llm:<risk> / risk / reviewerDecision / reviewerModel
  await flushAudit();
  const rows = auditRowsOf(a);
  assert.equal(rows.length, 3, "read + git status + 灰区 LLM 各一行");
  const row = rows[2];
  assert.ok(row !== undefined);
  assert.deepEqual(row, a.service.recent(1)[0]);
  assert.equal(row.callId, "c3");
  assert.equal(row.toolName, "bash");
  assert.equal(row.outcome, "allowed-once");
  assert.equal(row.source, "llm");
  assert.equal(row.ruleId, "llm:low");
  assert.equal(row.risk, "low");
  assert.equal(row.reviewerDecision, "allow");
  assert.equal(row.reviewerModel, "deepseek/deepseek-flash");
  assert.equal(row.mode, "rules+llm");
  assert.match(row.fingerprintHash ?? "", /^[0-9a-f]{16}$/);
});

test("LLM 灰区：medium allow 放行；route 选项进入请求与 reviewerModel", async () => {
  const a = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    route: { provider: "provider-x", model: "model-y" },
    llmText: '{"risk":"medium","decision":"allow"}',
  });
  assert.equal(await gray(a), "allowed-once");
  assert.equal(a.panel.calls, 0);
  assert.equal(a.llm.calls.length, 1);
  assert.equal(a.llm.calls[0]?.provider, "provider-x");
  assert.equal(a.llm.calls[0]?.model, "model-y");
  const row = a.service.recent(1)[0];
  assert.equal(row?.source, "llm");
  assert.equal(row?.ruleId, "llm:medium");
  assert.equal(row?.risk, "medium");
  assert.equal(row?.reviewerDecision, "allow");
  assert.equal(row?.reviewerModel, "provider-x/model-y");
});

test("LLM 灰区路由：观测到的 request/header 优先于会话 requestHeader()", async () => {
  const a = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    llmText: '{"risk":"low","decision":"allow"}',
  });
  a.sessionEvent(sessionOf(a), requestHeaderEvent("observed", "seen-model"));
  assert.equal(await gray(a), "allowed-once");
  assert.equal(a.llm.calls[0]?.provider, "observed");
  assert.equal(a.llm.calls[0]?.model, "seen-model");
  assert.equal(a.service.recent(1)[0]?.reviewerModel, "observed/seen-model");
});

test("LLM 灰区：medium / high deny 直接拒绝（不交面板，审计记 source llm）", async () => {
  const medium = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    llmText: '{"risk":"medium","decision":"deny"}',
  });
  assert.equal(await gray(medium), "rejected");
  assert.equal(medium.panel.calls, 0);
  assert.equal(medium.llm.calls.length, 1);
  const mediumRow = medium.service.recent(1)[0];
  assert.equal(mediumRow?.outcome, "rejected");
  assert.equal(mediumRow?.source, "llm");
  assert.equal(mediumRow?.ruleId, "llm:medium");
  assert.equal(mediumRow?.risk, "medium");
  assert.equal(mediumRow?.reviewerDecision, "deny");
  assert.equal(mediumRow?.reviewerModel, "deepseek/deepseek-flash");
  assert.equal(mediumRow?.fallback, undefined);

  const high = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    llmText: '{"risk":"high","decision":"deny","reason":"会把密钥发到外部"}',
  });
  assert.equal(await gray(high), "rejected");
  assert.equal(high.panel.calls, 0);
  assert.equal(high.llm.calls.length, 1);
  const highRow = high.service.recent(1)[0];
  assert.equal(highRow?.outcome, "rejected");
  assert.equal(highRow?.source, "llm");
  assert.equal(highRow?.ruleId, "llm:high");
  assert.equal(highRow?.risk, "high");
  assert.equal(highRow?.reviewerDecision, "deny");
  assert.equal(highRow?.reviewerModel, "deepseek/deepseek-flash");
  assert.equal(highRow?.fallback, undefined);
});

test("LLM 灰区：high + allow 非法输出 → 失败兜底面板 + 一次警告（不静默放行）", async () => {
  const a = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    llmText: '{"risk":"high","decision":"allow"}',
  });
  assert.equal(await gray(a), "rejected", "面板返回 rejected");
  assert.equal(a.panel.calls, 1);
  assert.equal(a.llm.calls.length, 1);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /LLM 审查失败/);
  assert.equal(a.service.recent().length, 0, "失败兜底不写自动裁定审计");
});

test('LLM 灰区：onFailure: "reject" → 直接拒绝、不交面板并记 fallback: reject', async () => {
  const a = assemble({
    config: { mode: "rules+llm", review: { onFailure: "reject" } },
    withAgents: true,
    llmText: "不是 JSON",
  });
  assert.equal(await gray(a), "rejected");
  assert.equal(a.panel.calls, 0);
  assert.equal(a.llm.calls.length, 1);
  const row = a.service.recent(1)[0];
  assert.equal(row?.outcome, "rejected");
  assert.equal(row?.source, "llm");
  assert.equal(row?.ruleId, "llm:failure");
  assert.equal(row?.fallback, "reject");
  assert.equal(row?.mode, "rules+llm");
  assert.equal(warningsOf(a).length, 0, "reject 兜底是正常拒绝，不告警");
});

test(
  "LLM 灰区：超时 → 失败兜底面板 + 一次警告（不静默放行）",
  { timeout: 5000 },
  async () => {
    const hanging = createHangingLlm();
    const a = assemble({
      config: { mode: "rules+llm", review: { timeoutMs: 100 } },
      withAgents: true,
      llm: hanging,
    });
    assert.equal(await gray(a), "rejected");
    assert.equal(a.panel.calls, 1);
    assert.equal(hanging.calls.length, 1);
    const warns = warningsOf(a);
    assert.equal(warns.length, 1);
    assert.match(warns[0] ?? "", /LLM 审查失败/);
    assert.match(warns[0] ?? "", /review timeout/);
    assert.equal(a.service.recent().length, 0);
  },
);

test("LLM 灰区：无路由 → 失败兜底面板 + 一次警告（不静默放行）", async () => {
  const a = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    route: null,
  });
  assert.equal(await gray(a), "rejected");
  assert.equal(a.panel.calls, 1);
  assert.equal(a.llm.calls.length, 0);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /LLM 审查失败/);
  assert.match(warns[0] ?? "", /无法确定审查模型路由/);
  assert.equal(a.service.recent().length, 0);
});

test("LLM 灰区：无 llm 服务 → 失败兜底面板 + 一次警告（不静默放行）", async () => {
  const a = assemble({
    config: { mode: "rules+llm" },
    withAgents: true,
    withLlm: false,
  });
  assert.equal(a.host.services.has("llm"), false);
  assert.equal(await gray(a), "rejected");
  assert.equal(a.panel.calls, 1);
  assert.equal(a.llm.calls.length, 0);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /LLM 审查失败/);
  assert.match(warns[0] ?? "", /llm 服务不可用/);
  assert.equal(a.service.recent().length, 0);
});

test("LLM 灰区：review.enabled: false 不调 LLM、直接交面板", async () => {
  const a = assemble({
    config: { mode: "rules+llm", review: { enabled: false } },
    withAgents: true,
  });
  assert.equal(a.service.status().llmEnabled, false);
  assert.equal(await gray(a), "rejected");
  assert.equal(a.panel.calls, 1);
  assert.equal(a.llm.calls.length, 0);
  assert.equal(warningsOf(a).length, 0, "未进入审查失败分支，不告警");
  assert.equal(a.service.recent().length, 0);
});

// ---------------------------------------------------------------------------
// 审计双写与降级
// ---------------------------------------------------------------------------

test("审计双写：会话 JSONL 与 cMemory P 级同形、key 唯一、不含参数原文", async () => {
  const a = assemble({
    config: { allow: { commands: { bash: ["^deploy --token "] } } },
  });
  assert.equal(
    await a.approval(
      approvalRequest(a, { toolName: "read", callId: "r1", reason: "只读" }),
    ),
    "allowed-once",
  );
  await flushAudit();
  const single = auditRowsOf(a);
  assert.equal(single.length, 1);
  const row = single[0];
  assert.ok(row !== undefined);
  assert.deepEqual(row, a.service.recent(1)[0], "JSONL 行与 recent 一致");
  assert.equal(row.sessionId, "s1");
  assert.equal(row.agentId, "agent-1");
  assert.equal(row.callId, "r1");
  assert.equal(row.toolName, "read");
  assert.equal(row.outcome, "allowed-once");
  assert.equal(row.source, "readonly");
  assert.equal(row.ruleId, "readonly:read");
  assert.equal(row.mode, "rules");
  assert.match(row.fingerprintHash ?? "", /^[0-9a-f]{16}$/);

  const firstWrites = projectWritesOf(a);
  assert.equal(firstWrites.length, 1);
  const firstWrite = firstWrites[0];
  assert.ok(firstWrite !== undefined);
  assert.equal(firstWrite.level, "P");
  assert.equal(firstWrite.category, "approval_audit");
  assert.equal(firstWrite.sessionId, "s1");
  assert.deepEqual(firstWrite.tags, ["auto-approve"]);
  assert.equal(firstWrite.key.startsWith("auto-approve:s1:r1:"), true);
  const rawAfterFirst = readFileSync(
    join(a.root, "s1", AUDIT_FILE_NAME),
    "utf8",
  )
    .trim()
    .split("\n");
  assert.equal(firstWrite.text, rawAfterFirst[0], "text 与 JSONL 行同形");
  assert.deepEqual(JSON.parse(firstWrite.text), row);

  // 第二次放行：让含 token 的命令命中白名单，审计两处都不得出现参数原文
  const secret = "top-secret-token-9f3a";
  await a.preExecute(
    preExecuteExecution(a, {
      arguments: JSON.stringify({ command: `deploy --token ${secret}` }),
      callId: "s1",
    }),
  );
  assert.equal(
    await a.approval(approvalRequest(a, { callId: "s1", reason: "部署" })),
    "allowed-once",
  );
  await flushAudit();
  const raw = readFileSync(join(a.root, "s1", AUDIT_FILE_NAME), "utf8");
  const rows = auditRowsOf(a);
  assert.equal(rows.length, 2);
  const writes = projectWritesOf(a);
  assert.equal(writes.length, 2);
  assert.equal(
    new Set(writes.map((write) => write.key)).size,
    2,
    "key 逐行唯一",
  );
  const rawLines = raw.trim().split("\n");
  assert.deepEqual(rows[1], a.service.recent(1)[0]);
  assert.deepEqual(rows[0], a.service.recent(2)[1]);
  assert.equal(writes[0]?.text, rawLines[0]);
  assert.equal(writes[1]?.text, rawLines[1]);
  assert.equal(rows[1]?.source, "rule");
  assert.equal(rows[1]?.ruleId, "allow.commands:bash:0");
  const surfaces = [
    raw,
    JSON.stringify(a.service.recent(5)),
    ...writes.map((write) => write.text),
  ];
  for (const text of surfaces) {
    assert.equal(text.includes(secret), false, "不记 token 原文");
    assert.equal(text.includes("deploy --token"), false, "不记命令全文");
  }
  const status = a.service.status().audit;
  assert.equal(status.sessionLines, 2);
  assert.equal(status.sessionFilePath, join(a.root, "s1", AUDIT_FILE_NAME));
  assert.equal(status.projectWritable, true);
  assert.equal(status.projectSkipped, 0);
});

test("audit.project: false：不写 cMemory、不告警", async () => {
  const a = assemble({ config: { audit: { project: false } } });
  assert.deepEqual(warningsOf(a), []);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "allowed-once",
  );
  await flushAudit();
  assert.equal(a.cMemory.writes.length, 0);
  assert.equal(a.service.recent().length, 1);
  const status = a.service.status().audit;
  assert.equal(status.sessionWritable, true);
  assert.equal(status.projectWritable, false);
  assert.equal(status.projectSkipped, 0);
  assert.deepEqual(warningsOf(a), []);
  const raw = readFileSync(join(a.root, "s1", AUDIT_FILE_NAME), "utf8").trim();
  assert.equal(raw.split("\n").length, 1);
  assert.deepEqual(JSON.parse(raw), a.service.recent(1)[0]);
});

test("审计降级：withCPath: false → 首次放行退回面板 + 一次警告 + status 降级（degradedReason 含 cPath）", async () => {
  const a = assemble({ withCPath: false });
  assert.equal(a.host.services.has("cPath"), false);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /cPath/);
  const initial = a.service.status().audit;
  assert.equal(initial.sessionWritable, false);
  assert.match(initial.degradedReason ?? "", /cPath/);

  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  await flushAudit();
  assert.equal(a.cPath.calls.length, 0);
  assert.equal(a.cMemory.writes.length, 0, "会话份不可用时项目份不写");
  assert.equal(a.service.recent().length, 0);
  assert.equal(a.service.fingerprints().length, 0);
  assert.equal(warningsOf(a).length, 1, "只警告一次");
  assert.equal(
    existsSync(join(a.root, "s1", AUDIT_FILE_NAME)),
    false,
    "不写会话审计",
  );
});

test("审计降级：cPathFail: true → 首次放行退回面板（不缓存 / 不记 recent / 不写 cMemory）+ 一次警告", async () => {
  const a = assemble({ cPathFail: true });
  assert.equal(
    a.service.status().audit.sessionWritable,
    true,
    "首次写入前尚未降级",
  );
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 1);
  await flushAudit();
  assert.deepEqual(a.cPath.calls, ["s1"], "ensure 只尝试一次");
  assert.equal(a.cMemory.writes.length, 0);
  assert.equal(a.service.recent().length, 0);
  assert.equal(a.service.fingerprints().length, 0);
  const status = a.service.status().audit;
  assert.equal(status.sessionWritable, false);
  assert.match(status.degradedReason ?? "", /cPath/);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /自动放行已停用/);

  // 不缓存：同一 callId 再次请求仍交面板；不重试 ensure、不再告警
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "rejected",
  );
  assert.equal(a.panel.calls, 2);
  assert.deepEqual(a.cPath.calls, ["s1"]);
  assert.equal(warningsOf(a).length, 1);
  assert.equal(a.service.recent().length, 0);
});

test("审计降级：withMemory: false → 项目份跳过 + 一次警告，裁定不受影响", async () => {
  const a = assemble({ withMemory: false });
  assert.equal(a.host.services.has("cMemory"), false);
  const warns = warningsOf(a);
  assert.equal(warns.length, 1);
  assert.match(warns[0] ?? "", /cMemory/);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "allowed-once",
  );
  assert.equal(a.panel.calls, 0);
  await flushAudit();
  const status = a.service.status().audit;
  assert.equal(status.sessionWritable, true);
  assert.equal(status.projectWritable, false);
  assert.equal(status.projectSkipped, 1);
  assert.equal(a.service.recent().length, 1);
  const rows = auditRowsOf(a);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.ruleId, "readonly:read");
  assert.equal(a.cMemory.writes.length, 0);
  assert.equal(warningsOf(a).length, 1, "只警告一次");
});

// ---------------------------------------------------------------------------
// 边界与状态快照
// ---------------------------------------------------------------------------

test("不消费 security-guard：ctx 无 guard 服务时行为不变", async () => {
  const a = assemble();
  assert.equal(a.host.services.has("guard"), false);
  assert.equal(
    await a.approval(approvalRequest(a, { toolName: "read", callId: "r1" })),
    "allowed-once",
  );
  assert.equal(a.service.status().readonlyTools > 0, true);
  assert.equal(
    a.host.logs.some((line) => line.includes("guard")),
    false,
    "日志不出现 guard 字样",
  );
  assert.deepEqual(warningsOf(a), []);
});

test("status 快照：默认 upgradeRules === 1；自定义名单计数与路由标签一致", () => {
  const base = assemble();
  const status = base.service.status();
  assert.equal(status.enabled, true);
  assert.equal(status.mode, "rules");
  assert.equal(status.configuredMode, "rules");
  assert.equal(status.llmEnabled, false);
  assert.equal(status.llmRoute, "session");
  assert.equal(status.readonlyTools, 9);
  assert.equal(status.allowRules, 0);
  assert.equal(status.denyRules, 0);
  assert.equal(status.upgradeRules, 1);
  assert.equal(status.fingerprints, 0);
  assert.equal(status.forms, 0);
  assert.equal(status.learnEnabled, true);
  assert.equal(status.audit.sessionWritable, true);
  assert.equal(status.audit.projectWritable, true);
  base.dispose();

  const custom = assemble({
    config: {
      mode: "rules+llm",
      readonlyTools: ["read", "grep", "glob"],
      allow: { commands: { bash: ["^ls"] }, paths: { read: ["^/var/log/"] } },
      deny: { tools: ["mcp__*"], escalation: { to: ["danger-full-access"] } },
      escalation: {
        allow: [
          { match: "^git status\\b", to: ["workspace-write"] },
          { match: "^npm test\\b", to: ["workspace-write"] },
        ],
      },
      review: { provider: "p", model: "m" },
    },
  });
  const customStatus = custom.service.status();
  assert.equal(customStatus.enabled, true);
  assert.equal(customStatus.mode, "rules+llm");
  assert.equal(customStatus.configuredMode, "rules+llm");
  assert.equal(customStatus.llmEnabled, true);
  assert.equal(customStatus.llmRoute, "p/m");
  assert.equal(customStatus.readonlyTools, 3);
  assert.equal(customStatus.allowRules, 2);
  assert.equal(customStatus.denyRules, 2);
  assert.equal(customStatus.upgradeRules, 2);
  assert.equal(customStatus.audit.sessionWritable, true);
  assert.equal(customStatus.audit.projectWritable, true);
  custom.dispose();
});
