import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveShortDescription,
  firstLine,
  placeholderParameters,
  validateArguments,
  wrapExecute,
} from "../src/present.ts";

test("短说明: 显式字段优先, 缺省取全文首个非空行, 都补指向 c_tool_query 的一句", () => {
  assert.equal(
    deriveShortDescription("t", "第一行\n第二行", "  显式短说明  "),
    "显式短说明 完整说明与参数 schema 经 c_tool_query 查询。",
  );
  assert.equal(
    deriveShortDescription("t", "\n\n第一行\n第二行"),
    "第一行 完整说明与参数 schema 经 c_tool_query 查询。",
  );
  assert.equal(
    deriveShortDescription("t", "", undefined),
    "工具 t 完整说明与参数 schema 经 c_tool_query 查询。",
  );
  assert.equal(
    deriveShortDescription("t", "已含 c_tool_query 说明"),
    "已含 c_tool_query 说明",
    "已提到查询入口时不重复补",
  );
  assert.equal(firstLine("  x  \n y "), "x");
});

test("宽松占位 schema: 对象根 + 任意字段放行, 每次新对象", () => {
  const first = placeholderParameters();
  const second = placeholderParameters();
  assert.deepEqual(first, {
    type: "object",
    properties: {},
    additionalProperties: true,
    description: "完整参数 schema 经 c_tool_query 查询",
  });
  assert.notEqual(first, second);
});

test("严格校验: type / required / properties / enum / items 合规时零违规", () => {
  const schema = {
    type: "object",
    properties: {
      action: { type: "string", enum: ["query", "note"] },
      levels: {
        type: "array",
        items: { type: "string", enum: ["G", "P", "S"] },
      },
      limit: { type: "integer" },
      nested: {
        type: "object",
        properties: { deep: { type: "boolean" } },
        required: ["deep"],
      },
    },
    required: ["action"],
    additionalProperties: false,
  };
  assert.deepEqual(
    validateArguments(schema, {
      action: "query",
      levels: ["G", "S"],
      limit: 3,
      nested: { deep: true },
    }),
    [],
  );
});

test("严格校验: 违规逐条报出（类型 / 必填 / 枚举 / 数组元素 / 未知字段）", () => {
  const schema = {
    type: "object",
    properties: {
      action: { type: "string", enum: ["query", "note"] },
      levels: {
        type: "array",
        items: { type: "string", enum: ["G", "P", "S"] },
      },
      limit: { type: "integer" },
    },
    required: ["action", "category"],
    additionalProperties: false,
  };
  const violations = validateArguments(schema, {
    action: "delete",
    levels: ["G", "X"],
    limit: 1.5,
    extra: 1,
  });
  const text = violations.join(" | ");
  assert.match(text, /参数 action 只接受 "query" \/ "note"/);
  assert.match(text, /参数 category 是必填项, 未给/);
  assert.match(text, /参数 levels\[1\] 只接受 "G" \/ "P" \/ "S"/);
  assert.match(text, /参数 limit 应为 integer/);
  assert.match(text, /参数 extra 不在完整参数 schema 的允许字段内/);
});

test("严格校验: additionalProperties 为 schema 时按它校验未知字段", () => {
  const schema = {
    type: "object",
    additionalProperties: { type: "string" },
  };
  assert.deepEqual(validateArguments(schema, { any: "文本" }), []);
  assert.match(
    validateArguments(schema, { any: 1 }).join(" | "),
    /参数 any 应为 string/,
  );
});

test("严格校验: 无 type 的注解式 schema 放行, 嵌套对象必填缺失报出", () => {
  assert.deepEqual(validateArguments({}, { anything: [1, 2] }), []);
  assert.match(
    validateArguments(
      {
        type: "object",
        properties: {
          nested: { type: "object", required: ["deep"] },
        },
      },
      { nested: {} },
    ).join(" | "),
    /参数 nested\.deep 是必填项, 未给/,
  );
});

test("派发前包装: 违规抛结构化错误且不调原执行回调; 合规原样转交", async () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string" } },
    required: ["name"],
    additionalProperties: false,
  };
  const seen: unknown[] = [];
  const wrapped = wrapExecute(schema, async (input, context) => {
    seen.push({ input, context });
    return "ok";
  });
  await assert.rejects(
    () => wrapped({ wrong: 1 }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "TOOL_INVALID_ARGUMENTS");
      assert.equal(
        (error as { name?: string }).name,
        "ToolArgumentsError",
        "错误形态稳定, 便于宿主管线落成工具错误结果",
      );
      assert.ok(Array.isArray((error as { violations?: unknown }).violations));
      return true;
    },
  );
  assert.equal(seen.length, 0, "违规时不得调用原执行回调");
  const context = { sessionId: "s1" };
  assert.equal(await wrapped({ name: "x" }, context), "ok");
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], { input: { name: "x" }, context });
});
