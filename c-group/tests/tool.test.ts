/**
 * 用例：模型面工具 `c_group`（声明、参数校验与八动作分派）。
 *
 * 判据: 声明含 `name: "c_group"` / `initial: false` / `source: "c-group"` / 八动作枚举; 八动作
 *   各分派到对应服务方法并回 `ok: true` 文本; 未知动作回可用动作清单; 非法参数回 `ok: false`
 *   且 `code: "invalid"`（不抛到宿主）; 服务面的 `GroupError` 变成带 `code` 与 `next` 的回执;
 *   connect 把工具上下文的会话 id 当发起者传下去; 登记面缺 / 抛错回对应原因。口径见
 *   `IMPLEMENTATION.md` 5.0.2 第 12 条与 `PLAN.md` 第 1 节。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildGroupTool,
  GROUP_ACTIONS,
  GROUP_PARAMETERS,
  GROUP_TOOL,
  registerGroupTool,
  renderBroadcast,
  renderGroup,
  renderInstruct,
  renderSettle,
  toDisposer,
  type GroupToolDeps,
} from "../src/tool.ts";
import {
  GroupError,
  type GroupView,
  type MemberSettleView,
  type SettleView,
} from "../src/types.ts";
import { FakeToolRegistrar } from "./helpers/fakes.ts";

/** 假组视图。 */
const GROUP_VIEW: GroupView = {
  name: "g1",
  closed: false,
  createdAt: 1_700_000_000_000,
  memberCount: 1,
  members: [{ sessionId: "s-a", alias: "A1", joinedAt: 1_700_000_000_000 }],
  connections: [],
  recordCount: 0,
};

/** 假结算成员。 */
const MEMBER_SETTLE: MemberSettleView = {
  sessionId: "s-a",
  alias: "A1",
  joinedAt: 1_700_000_000_000,
  online: true,
  instructions: 1,
  replies: 1,
  lastReply: {
    messageId: "r-1",
    from: "s-a",
    text: "已开工",
    at: 1_700_000_000_100,
  },
};

/** 造八动作桩（记录调用; 可按需让某个动作抛错）。 */
function makeDeps(options: { failInstruct?: boolean } = {}) {
  const calls: Array<{ kind: string; input: unknown }> = [];
  const deps: GroupToolDeps = {
    async create(input) {
      calls.push({ kind: "create", input });
      return GROUP_VIEW;
    },
    async addMember(input) {
      calls.push({ kind: "addMember", input });
      return {
        group: GROUP_VIEW,
        member: { sessionId: "s-a", alias: "A1", joinedAt: 1_700_000_000_000 },
      };
    },
    async removeMember(input) {
      calls.push({ kind: "removeMember", input });
      return {
        group: GROUP_VIEW,
        member: { sessionId: "s-a", alias: "A1", joinedAt: 1_700_000_000_000 },
      };
    },
    async connect(input) {
      calls.push({ kind: "connect", input });
      return {
        group: GROUP_VIEW,
        connection: {
          kind: input.mode,
          member: "s-a",
          other: "s-root",
          createdAt: 1_700_000_000_000,
        },
        masterDefaulted: input.mode === "master-slave",
      };
    },
    async instruct(input) {
      calls.push({ kind: "instruct", input });
      if (options.failInstruct === true) {
        throw new GroupError("offline", "成员不在线");
      }
      return {
        group: "g1",
        member: "s-a",
        instructionId: "i-1",
        messageId: "m-1",
        timedOut: false,
        replies: [
          {
            messageId: "r-1",
            from: "s-a",
            text: "已开工",
            at: 1_700_000_000_100,
          },
        ],
      };
    },
    async broadcast(input) {
      calls.push({ kind: "broadcast", input });
      return {
        group: "g1",
        sent: [{ member: "s-a", messageId: "m-1" }],
        failed: [{ member: "s-b", error: "c-channel: 不在线" }],
      };
    },
    async settle(input) {
      calls.push({ kind: "settle", input });
      const view: SettleView = {
        group: "g1",
        closed: false,
        members: [MEMBER_SETTLE],
      };
      return view;
    },
    async close(input) {
      calls.push({ kind: "close", input });
      return { group: GROUP_VIEW, changed: true };
    },
  };
  return { deps, calls };
}

/** 执行一次工具并断言返回对象。 */
async function exec(
  deps: GroupToolDeps,
  input: unknown,
  context?: { sessionId?: string },
): Promise<Record<string, unknown>> {
  const result = await buildGroupTool(deps).execute(input, context);
  assert.ok(result !== null && typeof result === "object");
  return result as Record<string, unknown>;
}

test("入参包装: cTool 派发的 {arguments} 执行上下文里也能取到 action", async () => {
  // 真机契约（2026-12-10 修）：register 的执行体收到的是 { arguments, callId, agent, … }，
  // 只读裸对象会把整份参数读成空，表现为「未知动作 undefined」。
  const result = await exec(makeDeps().deps, {
    arguments: { action: "create", group: "g1" },
    callId: "call-1",
  });
  assert.equal(result["ok"], true);
  assert.equal(result["action"], "create");
});

test("声明: 名称、八动作、非初始工具、来源与短说明", () => {
  const tool = buildGroupTool(makeDeps().deps);
  assert.equal(tool.name, GROUP_TOOL);
  assert.equal(tool.name, "c_group");
  assert.equal(tool.initial, false);
  assert.equal(tool.source, "c-group");
  assert.equal(typeof tool.shortDescription, "string");
  assert.match(tool.description, /本进程内有效/u);
  assert.match(tool.description, /超时不算错误/u);
  const parsed = GROUP_PARAMETERS as {
    properties: Record<string, { enum?: string[] }>;
    required: string[];
  };
  assert.deepEqual(parsed.properties["action"]?.enum, [...GROUP_ACTIONS]);
  assert.deepEqual(parsed.required, ["action"]);
  assert.deepEqual(GROUP_ACTIONS, [
    "create",
    "add-member",
    "connect",
    "instruct",
    "broadcast",
    "settle",
    "remove-member",
    "close",
  ]);
});

test("分派: 八个动作各走对应方法并回 ok 文本", async () => {
  const { deps, calls } = makeDeps();
  const cases: Array<{ input: Record<string, unknown>; kind: string }> = [
    { input: { action: "create", group: "g1" }, kind: "create" },
    {
      input: { action: "add-member", group: "g1", member: "A1" },
      kind: "addMember",
    },
    {
      input: { action: "connect", group: "g1", member: "A1", mode: "peer" },
      kind: "connect",
    },
    {
      input: {
        action: "instruct",
        group: "g1",
        member: "A1",
        instruction: "做",
      },
      kind: "instruct",
    },
    {
      input: { action: "broadcast", group: "g1", content: "全体" },
      kind: "broadcast",
    },
    { input: { action: "settle", group: "g1" }, kind: "settle" },
    {
      input: { action: "remove-member", group: "g1", member: "A1" },
      kind: "removeMember",
    },
    { input: { action: "close", group: "g1" }, kind: "close" },
  ];
  for (const item of cases) {
    const result = await exec(deps, item.input, { sessionId: "s-root" });
    assert.equal(result["ok"], true, `${item.kind} 应成功`);
    assert.equal(result["action"], item.input["action"]);
    assert.equal(typeof result["text"], "string");
    assert.equal(calls.at(-1)?.kind, item.kind);
  }
});

test("分派: connect 把工具上下文的会话 id 当发起者传下去", async () => {
  const { deps, calls } = makeDeps();
  await exec(
    deps,
    { action: "connect", group: "g1", member: "A1", mode: "master-slave" },
    { sessionId: "s-root" },
  );
  const call = calls.find((item) => item.kind === "connect");
  assert.deepEqual(call?.input, {
    group: "g1",
    member: "A1",
    mode: "master-slave",
    initiator: "s-root",
  });

  await exec(deps, {
    action: "connect",
    group: "g1",
    member: "A1",
    mode: "peer",
    master: "s-other",
  });
  const second = calls.filter((item) => item.kind === "connect").at(-1);
  assert.equal((second?.input as { master?: string }).master, "s-other");
});

test("未知动作: 回可用动作清单（不抛）", async () => {
  const result = await exec(makeDeps().deps, { action: "nope" });
  assert.equal(result["ok"], false);
  assert.match(String(result["error"]), /只支持 create/u);
});

test("参数校验: 非法参数回 invalid 回执", async () => {
  const { deps } = makeDeps();
  const badInputs: Array<Record<string, unknown>> = [
    { action: "create" },
    { action: "create", group: 42 },
    { action: "create", group: "g1", members: "A1" },
    { action: "create", group: "g1", members: [1] },
    { action: "add-member", group: "g1" },
    { action: "connect", group: "g1", member: "A1" },
    { action: "connect", group: "g1", member: "A1", mode: "bogus" },
    { action: "instruct", group: "g1", member: "A1" },
    {
      action: "instruct",
      group: "g1",
      member: "A1",
      instruction: "x",
      waitMs: 0,
    },
    {
      action: "instruct",
      group: "g1",
      member: "A1",
      instruction: "x",
      waitMs: "9",
    },
    { action: "broadcast", group: "g1" },
    { action: "settle" },
    { action: "settle", group: "g1", members: [""] },
    { action: "close" },
  ];
  for (const input of badInputs) {
    const result = await exec(deps, input);
    assert.equal(result["ok"], false, `${JSON.stringify(input)} 应失败`);
    assert.equal(result["code"], "invalid");
    assert.match(String(result["error"]), /参数非法/u);
  }
});

test("服务面失败: 回带 code 与 next 的回执", async () => {
  const { deps } = makeDeps({ failInstruct: true });
  const result = await exec(deps, {
    action: "instruct",
    group: "g1",
    member: "A1",
    instruction: "做",
  });
  assert.equal(result["ok"], false);
  assert.equal(result["code"], "offline");
  assert.match(String(result["error"]), /成员不在线/u);
  assert.match(String(result["next"]), /等它登记/u);
});

test("渲染: 组、指令、广播与结算文本各含关键口径", () => {
  assert.match(renderGroup(GROUP_VIEW), /本进程内有效/u);
  assert.match(
    renderInstruct({
      group: "g1",
      member: "s-a",
      instructionId: "i-1",
      messageId: "m-1",
      timedOut: true,
      replies: [],
    }),
    /超时未回报/u,
  );
  assert.match(
    renderBroadcast({
      group: "g1",
      sent: [{ member: "s-a", messageId: "m-1" }],
      failed: [{ member: "s-b", error: "c-group: 不在线" }],
    }),
    /成功 1 人 \/ 失败 1 人/u,
  );
  const settleText = renderSettle({
    group: "g1",
    closed: true,
    members: [MEMBER_SETTLE],
  });
  assert.match(settleText, /已关闭/u);
  assert.match(settleText, /在线/u);
  assert.match(settleText, /回报 1 条/u);
});

test("登记: 缺面回 missing 并告警, 抛错回 failed, 正常回注销句柄", () => {
  const { deps } = makeDeps();
  const warnings: string[] = [];

  const missing = registerGroupTool(undefined, deps, (message) =>
    warnings.push(message),
  );
  assert.equal(missing.registered, false);
  assert.equal(missing.registered === false && missing.reason, "missing");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cTool 未就绪/u);

  const registrar = new FakeToolRegistrar();
  const good = registerGroupTool(registrar, deps, (message) =>
    warnings.push(message),
  );
  assert.equal(good.registered, true);
  assert.equal(registrar.tools[0]?.source, "c-group");
  if (good.registered) {
    good.dispose();
    assert.deepEqual(registrar.disposed, ["c_group"]);
  }

  const failing = new FakeToolRegistrar();
  failing.failRegister = true;
  const failed = registerGroupTool(failing, deps, (message) =>
    warnings.push(message),
  );
  assert.equal(failed.registered, false);
  assert.equal(failed.registered === false && failed.reason, "failed");
});

test("toDisposer: 函数 / { dispose } / 空三态都回可调用的注销函数", () => {
  let calls = 0;
  toDisposer(() => {
    calls += 1;
  })();
  toDisposer({ dispose: () => (calls += 1) })();
  toDisposer(undefined)();
  assert.equal(calls, 2);
});
