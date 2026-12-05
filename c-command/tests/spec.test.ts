import assert from "node:assert/strict";
import test from "node:test";

import { normalizeCommandSpec, SpecError } from "../src/spec.ts";

const noop = () => ({ kind: "success" as const });

test("合法声明归一：默认 definitionId、attachments 与空参数表", () => {
  const spec = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    execute: noop,
  });
  assert.equal(spec.name, "memory");
  assert.equal(spec.definitionId, "c-command:memory");
  assert.equal(spec.attachments, false);
  assert.deepEqual(spec.params, []);
  assert.deepEqual(spec.subcommands, []);
});

test("声明里的 definitionId / attachments / recordInput 原样落地", () => {
  const spec = normalizeCommandSpec({
    name: "guide",
    description: "规则清单",
    execute: noop,
    definitionId: "c-guide:guide",
    attachments: true,
    recordInput: false,
  });
  assert.equal(spec.definitionId, "c-guide:guide");
  assert.equal(spec.attachments, true);
  assert.equal(spec.recordInput, false);
});

test("多级子命令递归归一，子命令路径名保持声明顺序", () => {
  const spec = normalizeCommandSpec({
    name: "memory",
    description: "多级记忆",
    subcommands: [
      {
        name: "search",
        description: "检索",
        params: [{ name: "keyword", type: "string", required: true }],
        execute: noop,
      },
      {
        name: "show",
        description: "查看",
        subcommands: [{ name: "deep", description: "深层", execute: noop }],
      },
    ],
  });
  assert.deepEqual(
    spec.subcommands.map((child) => child.name),
    ["search", "show"],
  );
  assert.deepEqual(
    spec.subcommands[1]?.subcommands.map((child) => child.name),
    ["deep"],
  );
  assert.deepEqual(
    spec.subcommands[0]?.params.map((param) => param.name),
    ["keyword"],
  );
});

test("无回调且无子命令的声明在注册期被拒（5.0.5 第 3 条）", () => {
  assert.throws(
    () => normalizeCommandSpec({ name: "empty", description: "空命令" }),
    (error: unknown) =>
      error instanceof SpecError &&
      /既无执行回调也无非空子命令/.test(error.message),
  );
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "empty",
        description: "空命令",
        subcommands: [],
      }),
    (error: unknown) =>
      error instanceof SpecError &&
      /既无执行回调也无非空子命令/.test(error.message),
  );
});

test("命令名不合法在注册期被拒", () => {
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "/Memory",
        description: "大写与前导斜杠",
        execute: noop,
      }),
    (error: unknown) =>
      error instanceof SpecError && /命令名不合法/.test(error.message),
  );
  assert.throws(
    () =>
      normalizeCommandSpec({ name: "", description: "空名", execute: noop }),
    (error: unknown) =>
      error instanceof SpecError &&
      /命令名必须是非空字符串/.test(error.message),
  );
});

test("枚举取值与同级子命令重名在注册期被拒", () => {
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "push",
        description: "自主推进",
        params: [{ name: "mode", type: "string", enum: ["on", "off"] }],
        subcommands: [{ name: "on", description: "开启", execute: noop }],
      }),
    (error: unknown) =>
      error instanceof SpecError &&
      /枚举取值 on 与子命令重名/.test(error.message),
  );
});

test("同级子命令重名在注册期被拒", () => {
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "task",
        description: "任务树",
        subcommands: [
          { name: "list", description: "列出", execute: noop },
          { name: "list", description: "重复列出", execute: noop },
        ],
      }),
    (error: unknown) =>
      error instanceof SpecError && /同级子命令重名：list/.test(error.message),
  );
});

test("参数表校验：重名、非法类型、enum 配错类型各被拒", () => {
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "a",
        description: "参数重名",
        params: [
          { name: "n", type: "string" },
          { name: "n", type: "number" },
        ],
        execute: noop,
      }),
    (error: unknown) =>
      error instanceof SpecError && /参数名重名：n/.test(error.message),
  );
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "a",
        description: "非法类型",
        params: [{ name: "n", type: "list" as never }],
        execute: noop,
      }),
    (error: unknown) =>
      error instanceof SpecError && /type 不合法/.test(error.message),
  );
  assert.throws(
    () =>
      normalizeCommandSpec({
        name: "a",
        description: "enum 配错类型",
        params: [{ name: "n", type: "number", enum: ["1"] }],
        execute: noop,
      }),
    (error: unknown) =>
      error instanceof SpecError &&
      /enum 只可用于 type: "string"/.test(error.message),
  );
});

test("归一结果只读：改不动参数表与子命令数组", () => {
  const spec = normalizeCommandSpec({
    name: "flow",
    description: "流程",
    params: [{ name: "id", type: "string" }],
    execute: noop,
  });
  assert.equal(Object.isFrozen(spec), true);
  assert.equal(Object.isFrozen(spec.params), true);
  assert.equal(Object.isFrozen(spec.subcommands), true);
});
