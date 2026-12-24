/**
 * `/autoapprove` 命令用例（`auto-approve/src/command.ts`）。
 *
 * 判据（b4/c2/d1）：
 * - 命令树：顶层 `autoapprove`、`definitionId: "auto-approve:autoapprove"`、七个子命令顺序固定；
 *   `mode` 枚举、`log` 可选条数与 `learn` 子树声明齐备；顶层无参等价 `status`。
 * - 渲染：`status` 覆盖模式 / LLM 路由 / 名单计数 / 指纹 / 学习 / 审计两处与降级文案；
 *   `log` 行含时间、放行 / 拒绝、工具名、来源、规则、风险，不含参数原文；
 *   `renderForms` 覆盖范围、空表、来源与升级目标。
 * - 行为：`mode` 合法切换与非法报错、`on` / `off` 回执与 `modes` 序列、`log` 条数策略、
 *   `clear-fingerprints` 调用与条数回报；`learn` 的 list / undo / clear / off / on 回执、
 *   本会话范围与 8 位前缀、缺参 / 未匹配 / 学习层缺失报错。
 * - 登记：缺 `cCommand` 面或登记抛错只告警一次且不抛；成功后捕获声明与 `{ ctx }` 选项，
 *   `learn` / `sessionId` 透传；摘除幂等。
 *
 * 边界：桩服务面 + 假 cCommand 面，不碰磁盘、不起宿主。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  COMMAND_NAME,
  buildAutoApproveCommand,
  registerAutoApproveCommand,
  renderLog,
  renderForms,
  renderStatus,
  type CommandResultLike,
  type CommandSpecLike,
  type LearnCommandHandles,
  type RouteInputLike,
} from "../src/command.ts";
import { FormStore } from "../src/learn-rules.ts";
import type {
  AuditHealth,
  AuditLine,
  AutoApproveMode,
  AutoApproveService,
  AutoApproveStatus,
  FormView,
} from "../src/types.ts";
import { createFakeHost } from "./fakes.ts";

/** 一次 `recent` 调用的入参记录。 */
interface StubService extends AutoApproveService {
  readonly modes: AutoApproveMode[];
  readonly recentCalls: number[];
  readonly formCalls: Array<string | undefined>;
}

/** 默认审计健康度（可被 `status.audit` 整体覆盖）。 */
const HEALTHY_AUDIT: AuditHealth = {
  sessionWritable: true,
  sessionFilePath: "/sessions/s1/auto-approve-audit.jsonl",
  projectWritable: true,
  projectSkipped: 0,
  sessionLines: 7,
  truncated: false,
};

/** 默认状态（模式随运行态变化，可逐字段覆盖）。 */
function defaultStatus(mode: AutoApproveMode): AutoApproveStatus {
  return {
    enabled: mode !== "off",
    mode,
    configuredMode: "rules",
    llmEnabled: mode === "rules+llm",
    llmRoute: "session",
    readonlyTools: 9,
    allowRules: 2,
    denyRules: 1,
    upgradeRules: 3,
    fingerprints: 4,
    forms: 3,
    learnEnabled: true,
    audit: { ...HEALTHY_AUDIT },
  };
}

/** 一条审计行（默认放行只读 `read`；可选字段按需覆盖或省略）。 */
function line(overrides: Partial<AuditLine> = {}): AuditLine {
  return {
    t: "2026-10-17T00:00:00.000Z",
    sessionId: "s1",
    callId: "c1",
    toolName: "read",
    outcome: "allowed-once",
    source: "readonly",
    mode: "rules",
    ...overrides,
  };
}

/** 一条形态视图（默认本会话 s1 的 bash 人工放行形态）。 */
function formView(overrides: Partial<FormView> = {}): FormView {
  return {
    sessionId: "s1",
    formHash: "a1b2c3d4e5f60718",
    form: "git status",
    toolName: "bash",
    source: "manual",
    approvedAt: "2026-10-17T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * 桩服务面：可切换 `mode` 并记录历次 `setMode`；记录 `recent(n)` 入参。
 * `status` 覆盖用于构造 LLM 路由 / 降级 / 关闭等状态；`lines` 为 `recent` 返回的行；
 * `forms` 为形态表数据源（数组按会话过滤，函数直接透传），并记录 `forms(sessionId)` 入参。
 */
function stubService(
  options: {
    readonly initialMode?: AutoApproveMode;
    readonly status?: Partial<AutoApproveStatus>;
    readonly lines?: readonly AuditLine[];
    readonly forms?:
      readonly FormView[] | ((sessionId?: string) => readonly FormView[]);
  } = {},
): StubService {
  let mode = options.initialMode ?? "rules";
  const modes: AutoApproveMode[] = [];
  const recentCalls: number[] = [];
  const formCalls: Array<string | undefined> = [];
  const formsOption = options.forms;
  const formsOf = (sessionId?: string): readonly FormView[] => {
    if (typeof formsOption === "function") return formsOption(sessionId);
    const rows = formsOption ?? [];
    return sessionId === undefined
      ? rows
      : rows.filter((row) => row.sessionId === sessionId);
  };
  const rows = options.lines ?? [
    line({
      t: "2026-10-17T00:02:00.000Z",
      callId: "c2",
      toolName: "read",
      ruleId: "readonly:read",
    }),
    line({
      t: "2026-10-17T00:01:00.000Z",
      callId: "c1",
      toolName: "bash",
      outcome: "rejected",
      source: "rule",
      ruleId: "deny-bash",
    }),
  ];
  return {
    modes,
    recentCalls,
    formCalls,
    status: () => ({ ...defaultStatus(mode), ...options.status }),
    recent: (n = 10) => {
      recentCalls.push(n);
      return rows.slice(0, n);
    },
    fingerprints: () => [],
    forms: (sessionId?: string) => {
      formCalls.push(sessionId);
      return formsOf(sessionId);
    },
    setMode: (value: AutoApproveMode) => {
      mode = value;
      modes.push(value);
    },
  };
}

/** 取某个子命令的声明。 */
function subcommand(spec: CommandSpecLike, name: string): CommandSpecLike {
  const found = (spec.subcommands ?? []).find((item) => item.name === name);
  assert.ok(found !== undefined, `应有子命令 ${name}`);
  return found;
}

/** 直调命令声明的 `execute`（等价 c-command 路由后的入参形状）。 */
async function run(
  spec: CommandSpecLike,
  path: readonly string[],
  params: Record<string, string | number | boolean> = {},
  rawInput = "",
): Promise<CommandResultLike> {
  const execute = spec.execute;
  assert.ok(execute !== undefined, `命令 ${spec.name} 应有 execute`);
  const input: RouteInputLike = {
    path,
    params,
    rawInput,
    attachments: [],
  };
  const result = await execute(input);
  assert.ok(
    result !== undefined && result !== null,
    `命令 ${spec.name} 应返回回执`,
  );
  return result as CommandResultLike;
}

/** 取回执正文（success 省略 text 时为空串）。 */
function textOf(result: CommandResultLike): string {
  return result.text ?? "";
}

/** 假 cCommand 面：捕获声明与 `register` 选项；disposer 不自行去重（用于验证包装层幂等）。 */
interface FakeCommandFace {
  readonly specs: CommandSpecLike[];
  readonly options: Array<{ readonly ctx?: unknown } | undefined>;
  disposeCount: number;
  register(
    spec: CommandSpecLike,
    registerOptions?: { readonly ctx?: unknown },
  ): () => void;
}

/** 造一个假 cCommand 面；`throwOnRegister` / `throwOnDispose` 可注入故障。 */
function createFakeCommandFace(
  mode: {
    readonly throwOnRegister?: boolean;
    readonly throwOnDispose?: boolean;
  } = {},
): FakeCommandFace {
  const face: FakeCommandFace = {
    specs: [],
    options: [],
    disposeCount: 0,
    register(spec, registerOptions) {
      if (mode.throwOnRegister === true) throw new Error("命令表已满");
      face.specs.push(spec);
      face.options.push(registerOptions);
      return () => {
        face.disposeCount += 1;
        if (mode.throwOnDispose === true) throw new Error("宿主已摘除");
      };
    },
  };
  return face;
}

test("声明：autoapprove 命令树、七个子命令顺序、mode 枚举、log 与 learn 参数", () => {
  const spec = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
  });
  assert.equal(COMMAND_NAME, "autoapprove");
  assert.equal(spec.name, COMMAND_NAME);
  assert.equal(spec.definitionId, "auto-approve:autoapprove");
  assert.equal(
    spec.description,
    "自动审批插件：查看状态与放行记录、切换模式、清空会话指纹、管理人工放行学来的形态（学习层）",
  );
  assert.match(spec.description, /学习|形态/);
  assert.equal(typeof spec.execute, "function");
  assert.deepEqual(
    (spec.subcommands ?? []).map((item) => item.name),
    ["status", "mode", "on", "off", "log", "clear-fingerprints", "learn"],
  );
  for (const item of spec.subcommands ?? []) {
    assert.ok(item.description.length > 0, `${item.name} 应有说明`);
    assert.equal(typeof item.execute, "function", `${item.name} 应有 execute`);
  }
  const mode = subcommand(spec, "mode");
  assert.equal(mode.params?.length, 1);
  const modeParam = mode.params?.[0];
  assert.ok(modeParam !== undefined);
  assert.equal(modeParam.name, "mode");
  assert.equal(modeParam.type, "string");
  assert.equal(modeParam.required, true);
  assert.equal(modeParam.flag === true, false);
  assert.deepEqual(modeParam.enum, ["rules", "rules+llm", "all", "off"]);
  assert.ok((modeParam.hint ?? "").length > 0);
  const log = subcommand(spec, "log");
  assert.equal(log.params?.length, 1);
  const logParam = log.params?.[0];
  assert.ok(logParam !== undefined);
  assert.equal(logParam.name, "n");
  assert.equal(logParam.type, "number");
  assert.equal(logParam.required, false);
  assert.equal(logParam.flag === true, false);
  assert.equal(logParam.hint, "条数，缺省 10");
  assert.equal(logParam.enum, undefined);
  for (const name of ["status", "on", "off", "clear-fingerprints"]) {
    assert.equal(subcommand(spec, name).params, undefined, `${name} 应无参数`);
  }

  // learn 子树：off / on / list / undo <hash> / clear；无 action 等价 list
  const learn = subcommand(spec, "learn");
  assert.match(learn.description, /学习|形态/);
  assert.equal(typeof learn.execute, "function");
  assert.deepEqual(
    (learn.subcommands ?? []).map((item) => item.name),
    ["off", "on", "list", "undo", "clear"],
  );
  for (const item of learn.subcommands ?? []) {
    assert.ok(item.description.length > 0, `learn ${item.name} 应有说明`);
    assert.equal(
      typeof item.execute,
      "function",
      `learn ${item.name} 应有 execute`,
    );
  }
  const undo = subcommand(learn, "undo");
  assert.equal(undo.params?.length, 1);
  const undoParam = undo.params?.[0];
  assert.ok(undoParam !== undefined);
  assert.equal(undoParam.name, "hash");
  assert.equal(undoParam.type, "string");
  assert.equal(undoParam.required, true);
  assert.equal(undoParam.flag === true, false);
  assert.equal(undoParam.hint, "形态 id（见 learn list；支持 8 位前缀）");
  for (const name of ["off", "on", "list", "clear"]) {
    assert.equal(
      subcommand(learn, name).params,
      undefined,
      `learn ${name} 应无参数`,
    );
  }
});

test("顶层无参：等价 status，并随运行态模式变化", async () => {
  const service = stubService();
  const spec = buildAutoApproveCommand(service, {
    clearFingerprints: () => 0,
  });
  const top = await run(spec, [], {});
  const status = await run(subcommand(spec, "status"), ["status"], {});
  assert.deepEqual(top, status);
  assert.deepEqual(top, { kind: "success", text: renderStatus(service) });
  await run(subcommand(spec, "mode"), ["mode"], { mode: "off" });
  const afterOff = await run(spec, [], {});
  assert.deepEqual(afterOff, {
    kind: "success",
    text: renderStatus(service),
  });
  assert.match(textOf(afterOff), /^auto-approve: 已关闭/m);
});

test("renderStatus：模式 / LLM 路由 / 名单计数 / 指纹 / 学习 / 审计两处", () => {
  const text = renderStatus(stubService());
  assert.equal(
    text,
    [
      "auto-approve: 已启用",
      "模式: rules（配置默认 rules）",
      "LLM 审查: 关闭",
      "名单: 只读类 9 · 白名单 2 · 拒绝名单 1 · 升级白名单 3",
      "本会话指纹: 4",
      "学习（人工放行）: 开启 · 形态 3",
      "审计（会话）: /sessions/s1/auto-approve-audit.jsonl · 7 行",
      "审计（项目）: 可用",
    ].join("\n"),
  );
});

test("renderStatus：LLM 开启与路由、学习关闭、审计降级 / 截断 / 项目跳过", () => {
  const llm = renderStatus(stubService({ initialMode: "rules+llm" }));
  assert.match(llm, /模式: rules\+llm（配置默认 rules）/);
  assert.match(llm, /LLM 审查: 开启（路由 session）/);

  const custom = renderStatus(
    stubService({
      status: { llmEnabled: true, llmRoute: "deepseek/deepseek-chat" },
    }),
  );
  assert.match(custom, /LLM 审查: 开启（路由 deepseek\/deepseek-chat）/);

  const noLearn = renderStatus(
    stubService({ status: { learnEnabled: false } }),
  );
  assert.match(noLearn, /学习（人工放行）: 关闭/);
  assert.doesNotMatch(noLearn, /形态/);

  const degraded = renderStatus(
    stubService({
      status: {
        audit: {
          ...HEALTHY_AUDIT,
          sessionWritable: false,
          degradedReason: "会话审计目录不可写",
          sessionFilePath: undefined,
          sessionLines: 0,
        },
      },
    }),
  );
  assert.match(degraded, /审计（会话）: 不可用（会话审计目录不可写） · 0 行/);

  const unknown = renderStatus(
    stubService({
      status: {
        audit: {
          ...HEALTHY_AUDIT,
          sessionWritable: false,
          sessionFilePath: undefined,
          sessionLines: 0,
        },
      },
    }),
  );
  assert.match(unknown, /审计（会话）: 不可用（原因未知） · 0 行/);

  const truncated = renderStatus(
    stubService({
      status: {
        audit: {
          ...HEALTHY_AUDIT,
          sessionLines: 5,
          truncated: true,
          projectWritable: false,
          projectSkipped: 3,
        },
      },
    }),
  );
  assert.match(
    truncated,
    /审计（会话）: \/sessions\/s1\/auto-approve-audit\.jsonl · 5 行 · 已截断/,
  );
  assert.match(truncated, /审计（项目）: 跳过（已跳过 3 行）/);

  const disabled = renderStatus(stubService({ initialMode: "off" }));
  assert.match(disabled, /^auto-approve: 已关闭/m);
  assert.match(disabled, /模式: off（配置默认 rules）/);
});

test("mode：合法取值切换运行态并回执；非法、缺失、非字符串报错且不改状态", async () => {
  const service = stubService();
  const spec = buildAutoApproveCommand(service, { clearFingerprints: () => 0 });
  const mode = subcommand(spec, "mode");
  for (const value of ["rules", "rules+llm", "all"] as const) {
    const result = await run(mode, ["mode"], { mode: value });
    assert.equal(result.kind, "success");
    assert.equal(textOf(result), `auto-approve: 模式已切到 ${value}`);
  }
  const off = await run(mode, ["mode"], { mode: "off" });
  assert.equal(off.kind, "success");
  assert.equal(textOf(off), "auto-approve: 已关闭（未命中的请求回到审批面板）");
  assert.deepEqual(service.modes, ["rules", "rules+llm", "all", "off"]);
  assert.match(renderStatus(service), /模式: off（配置默认 rules）/);

  const usage = "用法: /autoapprove mode <rules|rules+llm|all|off>";
  for (const params of [{ mode: "yolo" }, {}, { mode: true }]) {
    const result = await run(mode, ["mode"], params);
    assert.equal(result.kind, "error");
    assert.equal(textOf(result), usage);
  }
  assert.deepEqual(service.modes, ["rules", "rules+llm", "all", "off"]);
});

test("on / off：回执文案与 setMode 序列", async () => {
  const service = stubService();
  const spec = buildAutoApproveCommand(service, { clearFingerprints: () => 0 });
  const mode = subcommand(spec, "mode");
  const on = subcommand(spec, "on");
  const off = subcommand(spec, "off");
  const first = await run(mode, ["mode"], { mode: "rules+llm" });
  assert.equal(textOf(first), "auto-approve: 模式已切到 rules+llm");
  const second = await run(mode, ["mode"], { mode: "off" });
  assert.equal(
    textOf(second),
    "auto-approve: 已关闭（未命中的请求回到审批面板）",
  );
  const onResult = await run(on, ["on"], {});
  assert.equal(onResult.kind, "success");
  assert.equal(textOf(onResult), "auto-approve: 已开启（模式 rules）");
  assert.match(renderStatus(service), /模式: rules（配置默认 rules）/);
  const offResult = await run(off, ["off"], {});
  assert.equal(offResult.kind, "success");
  assert.equal(
    textOf(offResult),
    "auto-approve: 已关闭（未命中的请求回到审批面板）",
  );
  assert.deepEqual(service.modes, ["rules+llm", "off", "rules", "off"]);
  assert.match(renderStatus(service), /^auto-approve: 已关闭/m);
});

test("log：缺省 10 条、n 收窄与向下取整、非法条数回落缺省、defaultLogLines 可覆盖", async () => {
  const rows = Array.from({ length: 12 }, (_, index) =>
    line({
      t: `2026-10-17T00:${String(index).padStart(2, "0")}:00.000Z`,
      callId: `c${index}`,
      toolName: `tool${index}`,
    }),
  );
  const service = stubService({ lines: rows });
  const spec = buildAutoApproveCommand(service, { clearFingerprints: () => 0 });
  const log = subcommand(spec, "log");

  const defaulted = await run(log, ["log"], {});
  assert.equal(defaulted.kind, "success");
  const defaultText = textOf(defaulted);
  assert.match(defaultText, /^最近 10 条自动裁定:/m);
  assert.match(defaultText, /tool0/);
  assert.match(defaultText, /tool9/);
  assert.doesNotMatch(defaultText, /tool10|tool11/);
  assert.deepEqual(service.recentCalls, [10]);

  const one = await run(log, ["log"], { n: 1 });
  assert.match(textOf(one), /^最近 1 条自动裁定:/m);
  assert.match(textOf(one), /tool0/);
  assert.doesNotMatch(textOf(one), /tool1/);
  assert.deepEqual(service.recentCalls, [10, 1]);

  const floored = await run(log, ["log"], { n: 2.9 });
  assert.match(textOf(floored), /^最近 2 条自动裁定:/m);
  assert.doesNotMatch(textOf(floored), /tool2/);
  assert.deepEqual(service.recentCalls, [10, 1, 2]);

  const fallbackValues = [0, -3, 0.5, Number.NaN, Number.POSITIVE_INFINITY];
  for (const n of fallbackValues) {
    const result = await run(log, ["log"], { n });
    assert.equal(result.kind, "success");
    assert.match(textOf(result), /^最近 10 条自动裁定:/m);
  }
  assert.deepEqual(service.recentCalls, [
    10,
    1,
    2,
    ...fallbackValues.map(() => 10),
  ]);

  const limited = stubService({ lines: rows });
  const limitedSpec = buildAutoApproveCommand(limited, {
    clearFingerprints: () => 0,
    defaultLogLines: 3,
  });
  const limitedLog = subcommand(limitedSpec, "log");
  const three = await run(limitedLog, ["log"], {});
  assert.match(textOf(three), /^最近 3 条自动裁定:/m);
  assert.deepEqual(limited.recentCalls, [3]);
  await run(limitedLog, ["log"], { n: 1 });
  assert.deepEqual(limited.recentCalls, [3, 1]);
});

test("log：空记录文案", async () => {
  const service = stubService({ lines: [] });
  const spec = buildAutoApproveCommand(service, { clearFingerprints: () => 0 });
  assert.equal(renderLog(service, 5), "auto-approve: 本进程还没有自动裁定记录");
  assert.deepEqual(service.recentCalls, [5]);
  const result = await run(subcommand(spec, "log"), ["log"], { n: 5 });
  assert.equal(result.kind, "success");
  assert.equal(textOf(result), "auto-approve: 本进程还没有自动裁定记录");
  assert.deepEqual(service.recentCalls, [5, 5]);
});

test("renderLog：格式含时间、放行 / 拒绝、工具名、来源、规则、风险，且不泄露参数原文", () => {
  const rows: AuditLine[] = [
    line({
      t: "2026-10-17T00:00:00.000Z",
      toolName: "read",
      outcome: "allowed-once",
      source: "readonly",
      ruleId: "readonly:read",
    }),
    line({
      t: "2026-10-17T00:01:00.000Z",
      toolName: "run_code",
      outcome: "allowed-once",
      source: "fingerprint",
    }),
    line({
      t: "2026-10-17T00:02:00.000Z",
      toolName: "bash",
      outcome: "rejected",
      source: "rule",
      ruleId: "deny-bash",
    }),
    line({
      t: "2026-10-17T00:03:00.000Z",
      toolName: "bash",
      outcome: "rejected",
      source: "llm",
      risk: "high",
    }),
  ];
  const text = renderLog(stubService({ lines: rows }), 4);
  assert.equal(
    text,
    [
      "最近 4 条自动裁定:",
      "2026-10-17T00:00:00.000Z 放行 read 来源=readonly 规则=readonly:read",
      "2026-10-17T00:01:00.000Z 放行 run_code 来源=fingerprint",
      "2026-10-17T00:02:00.000Z 拒绝 bash 来源=rule 规则=deny-bash",
      "2026-10-17T00:03:00.000Z 拒绝 bash 来源=llm 风险=high",
    ].join("\n"),
  );

  const leaky = {
    ...line({
      t: "2026-10-17T00:04:00.000Z",
      toolName: "bash",
      outcome: "allowed-once",
      source: "rule",
      ruleId: "allow-git",
    }),
    arguments: { command: "curl -H 'Authorization: Bearer secret-token'" },
    rawInput: "curl secret-token",
  } as AuditLine;
  const leakText = renderLog(stubService({ lines: [leaky] }), 10);
  assert.match(leakText, /放行 bash 来源=rule 规则=allow-git/);
  assert.doesNotMatch(leakText, /secret-token|Authorization|curl/);
  assert.doesNotMatch(leakText, /arguments|rawInput/);
});

test("clear-fingerprints：只在该子命令调用清理并报告条数", async () => {
  const service = stubService();
  let calls = 0;
  const spec = buildAutoApproveCommand(service, {
    clearFingerprints: () => {
      calls += 1;
      return 3;
    },
  });
  await run(subcommand(spec, "status"), ["status"], {});
  await run(subcommand(spec, "log"), ["log"], {});
  assert.equal(calls, 0);
  const result = await run(
    subcommand(spec, "clear-fingerprints"),
    ["clear-fingerprints"],
    {},
  );
  assert.equal(result.kind, "success");
  assert.equal(textOf(result), "auto-approve: 已清空 3 条会话指纹");
  assert.equal(calls, 1);

  const zeroSpec = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
  });
  const zero = await run(
    subcommand(zeroSpec, "clear-fingerprints"),
    ["clear-fingerprints"],
    {},
  );
  assert.equal(zero.kind, "success");
  assert.equal(textOf(zero), "auto-approve: 已清空 0 条会话指纹");
});

test("renderForms：范围文案、空表、来源与升级目标、8 位形态 id", () => {
  assert.equal(
    renderForms([], undefined),
    "auto-approve: 全部会话没有学来的形态",
  );
  assert.equal(
    renderForms([], "sess1234"),
    "auto-approve: 本会话 sess1234没有学来的形态",
  );
  const rows: FormView[] = [
    formView(),
    formView({
      formHash: "b2c3d4e5f6071829",
      form: "npm test",
      target: "danger-full-access",
    }),
  ];
  assert.equal(
    renderForms(rows, "sess1234"),
    [
      "本会话 sess1234学来的形态（2 条）:",
      "a1b2c3d4 git status · bash · 来源=manual",
      "b2c3d4e5 npm test · bash · 来源=manual · 升级 danger-full-access",
    ].join("\n"),
  );
  assert.match(renderForms(rows, undefined), /^全部会话学来的形态（2 条）:\n/);
});

test("learn list：只列本会话并带来源；无 action 等价 list；无 sessionId 时列全部会话", async () => {
  const rows: FormView[] = [
    formView({ sessionId: "sess1234" }),
    formView({
      sessionId: "other000",
      formHash: "cccccccc11112222",
      form: "ls -la",
    }),
    formView({
      sessionId: "sess1234",
      formHash: "b2c3d4e5f6071829",
      form: "npm test",
      target: "danger-full-access",
    }),
  ];
  const service = stubService({ forms: rows });
  const spec = buildAutoApproveCommand(service, {
    clearFingerprints: () => 0,
    sessionId: () => "sess1234",
  });
  const learn = subcommand(spec, "learn");
  const viaList = await run(subcommand(learn, "list"), ["learn", "list"], {});
  const viaRoot = await run(learn, ["learn"], {});
  assert.deepEqual(viaRoot, viaList, "learn 无 action 等价 learn list");
  assert.equal(viaList.kind, "success");
  assert.equal(
    textOf(viaList),
    [
      "本会话 sess1234学来的形态（2 条）:",
      "a1b2c3d4 git status · bash · 来源=manual",
      "b2c3d4e5 npm test · bash · 来源=manual · 升级 danger-full-access",
    ].join("\n"),
  );
  assert.deepEqual(service.formCalls, ["sess1234", "sess1234"]);
  assert.doesNotMatch(textOf(viaList), /ls -la|other000/);

  // 无 sessionId：scope 全部会话，service.forms(undefined) 返回全部
  const allService = stubService({ forms: rows });
  const allSpec = buildAutoApproveCommand(allService, {
    clearFingerprints: () => 0,
  });
  const all = await run(subcommand(allSpec, "learn"), ["learn"], {});
  assert.match(textOf(all), /^全部会话学来的形态（3 条）:/);
  assert.match(textOf(all), /ls -la · bash · 来源=manual/);
  assert.deepEqual(allService.formCalls, [undefined]);

  // 空表：按范围给空表文案
  const emptyScoped = buildAutoApproveCommand(stubService({ forms: [] }), {
    clearFingerprints: () => 0,
    sessionId: () => "sess1234",
  });
  assert.deepEqual(await run(subcommand(emptyScoped, "learn"), ["learn"], {}), {
    kind: "success",
    text: "auto-approve: 本会话 sess1234没有学来的形态",
  });
  const emptyAll = buildAutoApproveCommand(stubService({ forms: [] }), {
    clearFingerprints: () => 0,
  });
  assert.deepEqual(await run(subcommand(emptyAll, "learn"), ["learn"], {}), {
    kind: "success",
    text: "auto-approve: 全部会话没有学来的形态",
  });
});

test("learn undo / clear：真实形态表下只删 / 只清本会话，支持 8 位前缀", async () => {
  const forms = new FormStore(16);
  forms.add("sess1234", "git status", "bash", "manual");
  forms.add("sess1234", "npm test", "bash", "manual");
  forms.add("other000", "git status", "bash", "manual");
  const session = "sess1234";
  const handles: LearnCommandHandles = {
    isEnabled: () => true,
    setEnabled: () => {},
    undo: (hash) => forms.remove(hash, session),
    clear: () => forms.clear(session),
  };
  const service = stubService({ forms: (sessionId) => forms.list(sessionId) });
  const spec = buildAutoApproveCommand(service, {
    clearFingerprints: () => 0,
    learn: handles,
    sessionId: () => session,
  });
  const learn = subcommand(spec, "learn");
  const listed = await run(subcommand(learn, "list"), ["learn", "list"], {});
  assert.match(textOf(listed), /^本会话 sess1234学来的形态（2 条）:/);
  assert.doesNotMatch(textOf(listed), /other000/);

  // 8 位前缀只删本会话命中那一条，其它会话保留
  const target = forms.list(session).find((row) => row.form === "npm test");
  assert.ok(target !== undefined);
  const prefix = target.formHash.slice(0, 8);
  const undo = await run(subcommand(learn, "undo"), ["learn", "undo"], {
    hash: prefix,
  });
  assert.equal(undo.kind, "success");
  assert.equal(textOf(undo), "auto-approve: 已撤销 1 条形态");
  assert.deepEqual(
    forms.list(session).map((row) => row.form),
    ["git status"],
  );
  assert.equal(forms.size("other000"), 1, "其它会话形态不受影响");

  // clear 只清本会话
  const cleared = await run(subcommand(learn, "clear"), ["learn", "clear"], {});
  assert.equal(cleared.kind, "success");
  assert.equal(
    textOf(cleared),
    "auto-approve: 已清空 1 条学来的形态（本会话；不影响运行时裁定与精确指纹）",
  );
  assert.equal(forms.size(session), 0);
  assert.equal(forms.size("other000"), 1, "其它会话形态不受 clear 影响");

  // 再撤销已删前缀 → 未匹配文案（支持完整 id 与 8 位前缀）
  const again = await run(subcommand(learn, "undo"), ["learn", "undo"], {
    hash: prefix,
  });
  assert.equal(again.kind, "success");
  assert.equal(
    textOf(again),
    `auto-approve: 没有匹配 ${prefix} 的形态（支持完整 id 与 8 位前缀）`,
  );
});

test("learn clear / off / on：范围文案、开关序列与学习层缺失报错", async () => {
  const toggles: boolean[] = [];
  let clears = 0;
  const handles: LearnCommandHandles = {
    isEnabled: () => true,
    setEnabled: (on) => {
      toggles.push(on);
    },
    undo: () => 0,
    clear: () => {
      clears += 1;
      return 2;
    },
  };
  const scoped = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
    learn: handles,
    sessionId: () => "sess1234",
  });
  const learn = subcommand(scoped, "learn");
  const clearScoped = await run(
    subcommand(learn, "clear"),
    ["learn", "clear"],
    {},
  );
  assert.equal(clearScoped.kind, "success");
  assert.equal(
    textOf(clearScoped),
    "auto-approve: 已清空 2 条学来的形态（本会话；不影响运行时裁定与精确指纹）",
  );

  const unscoped = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
    learn: handles,
  });
  const clearAll = await run(
    subcommand(subcommand(unscoped, "learn"), "clear"),
    ["learn", "clear"],
    {},
  );
  assert.equal(
    textOf(clearAll),
    "auto-approve: 已清空 2 条学来的形态（全部会话；不影响运行时裁定与精确指纹）",
  );
  assert.equal(clears, 2);

  const off = await run(subcommand(learn, "off"), ["learn", "off"], {});
  assert.deepEqual(off, {
    kind: "success",
    text: "auto-approve: 学习已关闭（人工放行不再入表；已有形态仍生效）",
  });
  const on = await run(subcommand(learn, "on"), ["learn", "on"], {});
  assert.deepEqual(on, {
    kind: "success",
    text: "auto-approve: 学习已开启（人工放行照常入表）",
  });
  assert.deepEqual(toggles, [false, true]);

  // learn 缺失：off / on 报配置提示；clear 报学习层不可用
  const noLearn = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
  });
  const noLearnNode = subcommand(noLearn, "learn");
  for (const name of ["off", "on"]) {
    const result = await run(
      subcommand(noLearnNode, name),
      ["learn", name],
      {},
    );
    assert.equal(result.kind, "error");
    assert.equal(textOf(result), "学习层不可用（配置 learnFromManual: false）");
  }
  const noClear = await run(
    subcommand(noLearnNode, "clear"),
    ["learn", "clear"],
    {},
  );
  assert.equal(noClear.kind, "error");
  assert.equal(textOf(noClear), "学习层不可用");
});

test("learn undo：透传完整 id / 8 位前缀；未匹配、缺参、学习层缺失报错", async () => {
  const calls: string[] = [];
  let removed = 1;
  const handles: LearnCommandHandles = {
    isEnabled: () => true,
    setEnabled: () => {},
    undo: (hash) => {
      calls.push(hash);
      return removed;
    },
    clear: () => 0,
  };
  const spec = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
    learn: handles,
    sessionId: () => "sess1234",
  });
  const undo = subcommand(subcommand(spec, "learn"), "undo");
  const full = "a1b2c3d4e5f60718";
  for (const hash of [full.slice(0, 8), full]) {
    const result = await run(undo, ["learn", "undo"], { hash });
    assert.equal(result.kind, "success");
    assert.equal(textOf(result), "auto-approve: 已撤销 1 条形态");
  }
  assert.deepEqual(calls, [full.slice(0, 8), full]);

  removed = 0;
  const none = await run(undo, ["learn", "undo"], { hash: "deadbeef" });
  assert.equal(none.kind, "success");
  assert.equal(
    textOf(none),
    "auto-approve: 没有匹配 deadbeef 的形态（支持完整 id 与 8 位前缀）",
  );
  assert.deepEqual(calls, [full.slice(0, 8), full, "deadbeef"]);

  const usage = "用法: /autoapprove learn undo <形态 id>（见 learn list）";
  for (const params of [{}, { hash: "" }]) {
    const missing = await run(undo, ["learn", "undo"], params);
    assert.equal(missing.kind, "error");
    assert.equal(textOf(missing), usage);
  }

  // 缺参先于学习层缺失检查；给了 hash 但无学习层 → 学习层不可用
  const noHandles = buildAutoApproveCommand(stubService(), {
    clearFingerprints: () => 0,
  });
  const noUndo = subcommand(subcommand(noHandles, "learn"), "undo");
  const missingNoHandles = await run(noUndo, ["learn", "undo"], {});
  assert.equal(missingNoHandles.kind, "error");
  assert.equal(textOf(missingNoHandles), usage);
  const unavailable = await run(noUndo, ["learn", "undo"], {
    hash: full.slice(0, 8),
  });
  assert.equal(unavailable.kind, "error");
  assert.equal(textOf(unavailable), "学习层不可用");
});

test("登记：缺 cCommand 面或 register 非函数时告警一次并返回幂等空 disposer", () => {
  const warnings: string[] = [];
  const warn = (message: string): void => {
    warnings.push(message);
  };
  const absent = registerAutoApproveCommand({
    ctx: createFakeHost(),
    service: stubService(),
    clearFingerprints: () => 0,
    warn,
  });
  assert.equal(typeof absent, "function");
  assert.doesNotThrow(() => {
    absent();
    absent();
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cCommand/);
  assert.match(warnings[0] ?? "", /\/autoapprove/);
  assert.match(warnings[0] ?? "", /未登记/);

  const malformed = registerAutoApproveCommand({
    ctx: createFakeHost({ cCommand: {} }),
    service: stubService(),
    clearFingerprints: () => 0,
    warn,
  });
  assert.equal(typeof malformed, "function");
  assert.doesNotThrow(() => malformed());
  assert.equal(warnings.length, 2);
  assert.match(warnings[1] ?? "", /cCommand/);
  assert.match(warnings[1] ?? "", /\/autoapprove/);
});

test("登记：warn 缺省时静默，不抛错", () => {
  const absent = registerAutoApproveCommand({
    ctx: createFakeHost(),
    service: stubService(),
    clearFingerprints: () => 0,
  });
  assert.equal(typeof absent, "function");
  assert.doesNotThrow(() => absent());

  const throwing = {
    register(): () => void {
      throw new Error("命令表已满");
    },
  };
  const failed = registerAutoApproveCommand({
    ctx: createFakeHost({ cCommand: throwing }),
    service: stubService(),
    clearFingerprints: () => 0,
  });
  assert.equal(typeof failed, "function");
  assert.doesNotThrow(() => failed());
});

test("登记：register 抛错时告警一次、不抛并返回幂等空 disposer", () => {
  const warnings: string[] = [];
  const face = createFakeCommandFace({ throwOnRegister: true });
  const ctx = createFakeHost({ cCommand: face });
  const dispose = registerAutoApproveCommand({
    ctx,
    service: stubService(),
    clearFingerprints: () => 0,
    warn: (message) => warnings.push(message),
  });
  assert.equal(typeof dispose, "function");
  assert.doesNotThrow(() => {
    dispose();
    dispose();
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /登记/);
  assert.match(warnings[0] ?? "", /\/autoapprove/);
  assert.match(warnings[0] ?? "", /命令表已满/);
  assert.equal(face.specs.length, 0);
  assert.equal(face.disposeCount, 0);
});

test("登记：成功时捕获声明与 { ctx } 选项、透传 defaultLogLines，摘除幂等", async () => {
  const service = stubService();
  const face = createFakeCommandFace();
  const ctx = createFakeHost({ cCommand: face });
  const warnings: string[] = [];
  let clearCalls = 0;
  const dispose = registerAutoApproveCommand({
    ctx,
    service,
    clearFingerprints: () => {
      clearCalls += 1;
      return 1;
    },
    defaultLogLines: 3,
    warn: (message) => warnings.push(message),
  });
  assert.equal(typeof dispose, "function");
  assert.equal(warnings.length, 0);
  assert.equal(face.specs.length, 1);
  const spec = face.specs[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.name, COMMAND_NAME);
  assert.equal(spec.definitionId, "auto-approve:autoapprove");
  assert.deepEqual(
    (spec.subcommands ?? []).map((item) => item.name),
    ["status", "mode", "on", "off", "log", "clear-fingerprints", "learn"],
  );
  assert.equal(face.options.length, 1);
  assert.deepEqual(Object.keys(face.options[0] ?? {}), ["ctx"]);
  assert.equal(face.options[0]?.ctx, ctx);

  assert.deepEqual(await run(spec, [], {}), {
    kind: "success",
    text: renderStatus(service),
  });
  const logResult = await run(subcommand(spec, "log"), ["log"], {});
  assert.equal(logResult.kind, "success");
  assert.deepEqual(service.recentCalls, [3]);
  const cleared = await run(
    subcommand(spec, "clear-fingerprints"),
    ["clear-fingerprints"],
    {},
  );
  assert.equal(textOf(cleared), "auto-approve: 已清空 1 条会话指纹");
  assert.equal(clearCalls, 1);

  dispose();
  dispose();
  dispose();
  assert.equal(face.disposeCount, 1);
});

test("登记：learn 与 sessionId 透传到命令树（list 按会话、off 生效）", async () => {
  const service = stubService({
    forms: [
      formView(),
      formView({ sessionId: "sess1234", formHash: "b2c3d4e5f6071829" }),
    ],
  });
  const face = createFakeCommandFace();
  const ctx = createFakeHost({ cCommand: face });
  const toggles: boolean[] = [];
  const dispose = registerAutoApproveCommand({
    ctx,
    service,
    clearFingerprints: () => 0,
    learn: {
      isEnabled: () => true,
      setEnabled: (on) => toggles.push(on),
      undo: () => 0,
      clear: () => 0,
    },
    sessionId: () => "sess1234",
  });
  const spec = face.specs[0];
  assert.ok(spec !== undefined);
  const learn = subcommand(spec, "learn");
  const listed = await run(learn, ["learn"], {});
  assert.equal(listed.kind, "success");
  assert.match(textOf(listed), /^本会话 sess1234学来的形态（1 条）:/);
  assert.match(textOf(listed), /b2c3d4e5 git status · bash · 来源=manual/);
  assert.deepEqual(service.formCalls, ["sess1234"]);
  await run(subcommand(learn, "off"), ["learn", "off"], {});
  assert.deepEqual(toggles, [false]);
  dispose();
});

test("登记：底层 disposer 抛错被吞掉，且仍只调用一次", () => {
  const face = createFakeCommandFace({ throwOnDispose: true });
  const ctx = createFakeHost({ cCommand: face });
  const dispose = registerAutoApproveCommand({
    ctx,
    service: stubService(),
    clearFingerprints: () => 0,
  });
  assert.doesNotThrow(() => dispose());
  assert.doesNotThrow(() => dispose());
  assert.equal(face.disposeCount, 1);
});
