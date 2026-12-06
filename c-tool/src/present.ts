/**
 * c-tool 的精简呈现与严格校验。
 *
 * 职责: 派生模型面短说明、造宽松占位 schema、派发前按全文做 JSON Schema 子集校验
 *   （`type` / `required` / `properties` / `additionalProperties` / `enum` / `items`）,
 *   违规抛结构化错误且不调原执行回调（IMPLEMENTATION 5.4 第 1 条「统一入口」）。
 * 边界: 不引宿主校验器包（该包不在本仓依赖树内, PLAN 第 2 节第 13 条）; 覆盖面小于
 *   宿主完整校验器, 覆盖项与取舍见 `c-tool/DESIGN.md` 第 2 节。
 */

/** 模型面短说明尾句: 指向查询入口。 */
export const REVEAL_HINT = "完整说明与参数 schema 经 c_tool_query 查询。";

/** 宽松占位的 `description`: 避免模型照占位猜参数。 */
export const PLACEHOLDER_HINT = "完整参数 schema 经 c_tool_query 查询";

/** 参数校验失败的稳定错误码。 */
export const INVALID_ARGUMENTS_CODE = "TOOL_INVALID_ARGUMENTS";

/** 参数校验失败: 携带逐条违规说明, 由宿主管线落成工具错误结果。 */
export class ToolArgumentsError extends Error {
  /** 稳定错误码。 */
  readonly code = INVALID_ARGUMENTS_CODE;
  /** 逐条违规（`参数路径: 说明`）。 */
  readonly violations: readonly string[];

  constructor(violations: readonly string[]) {
    super(`参数不符合完整 schema: ${violations.join("; ")}`);
    this.name = "ToolArgumentsError";
    this.violations = [...violations];
  }
}

/** 完整说明的首个非空行（显式短说明缺省时的派生来源）。 */
export function firstLine(description: string): string {
  for (const line of description.split("\n")) {
    const text = line.trim();
    if (text.length > 0) return text;
  }
  return "";
}

/**
 * 短说明: 显式字段优先, 缺省取完整说明首个非空行; 未含 `c_tool_query` 时补一句指向。
 *
 * @param name 工具名（完整说明为空时的兜底文案来源）。
 * @param description 完整说明。
 * @param explicit 显式短说明。
 * @returns 模型面首屏呈现的短说明。
 */
export function deriveShortDescription(
  name: string,
  description: string,
  explicit?: string | undefined,
): string {
  const given = typeof explicit === "string" ? explicit.trim() : "";
  const base = given.length > 0 ? given : firstLine(description);
  const head = base.length > 0 ? base : `工具 ${name}`;
  return head.includes("c_tool_query") ? head : `${head} ${REVEAL_HINT}`;
}

/** 宽松占位: 任意对象都通过宿主校验, 严格校验交给派发前包装（每次返回新对象）。 */
export function placeholderParameters(): Record<string, unknown> {
  return {
    type: "object",
    properties: {},
    additionalProperties: true,
    description: PLACEHOLDER_HINT,
  };
}

/** 类型名集合（JSON Schema 子集支持的 `type` 取值）。 */
const TYPES = new Set([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);

/** 是否为普通对象（非数组、非 null）。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 一家之言式的 JSON 相等（子集校验的 enum 判定）。 */
function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    return left.every((item, index) => jsonEqual(item, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        jsonEqual(left[key], right[key]),
    );
  }
  return false;
}

/** 单值类型判定。 */
function matchesType(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

/** 参数路径显示（根路径为空串时叫 `arguments`）。 */
function pathText(path: string): string {
  return path.length === 0 ? "参数" : `参数 ${path}`;
}

/**
 * 校验 `type`: 支持单个类型名与类型名数组（任一命中即通过）。
 *
 * @returns 违规说明; 通过时 undefined。
 */
function checkType(
  schema: Record<string, unknown>,
  value: unknown,
  path: string,
): string | undefined {
  const type = schema["type"];
  if (type === undefined) return undefined;
  const names = Array.isArray(type) ? type : [type];
  const valid = names
    .filter((item): item is string => typeof item === "string")
    .filter((item) => TYPES.has(item));
  if (valid.length === 0) return undefined;
  if (valid.some((item) => matchesType(item, value))) return undefined;
  return `${pathText(path)} 应为 ${valid.join(" / ")}`;
}

/** 校验 `enum`: 值必须与其中一项 JSON 相等。 */
function checkEnum(
  schema: Record<string, unknown>,
  value: unknown,
  path: string,
): string | undefined {
  const options = schema["enum"];
  if (!Array.isArray(options)) return undefined;
  if (options.some((option) => jsonEqual(option, value))) return undefined;
  const rendered = options.map((option) => JSON.stringify(option)).join(" / ");
  return `${pathText(path)} 只接受 ${rendered}`;
}

/** 该节点的 `type` 声明（数组形态归一为类型名列表）。 */
function declaredTypes(schema: Record<string, unknown>): readonly string[] {
  const type = schema["type"];
  if (typeof type === "string") return [type];
  if (Array.isArray(type))
    return type.filter((item): item is string => typeof item === "string");
  return [];
}

/** 递归校验（对象属性 / 数组元素）; 只在值的结构与声明一致时下钻。 */
function checkValue(
  schema: unknown,
  value: unknown,
  path: string,
  violations: string[],
): void {
  if (!isPlainObject(schema)) return;
  const typeViolation = checkType(schema, value, path);
  if (typeViolation !== undefined) violations.push(typeViolation);
  const enumViolation = checkEnum(schema, value, path);
  if (enumViolation !== undefined) violations.push(enumViolation);

  const types = declaredTypes(schema);
  const allowsArray = types.length === 0 || types.includes("array");
  const allowsObject = types.length === 0 || types.includes("object");

  if (Array.isArray(value) && allowsArray) {
    const items = schema["items"];
    if (items !== undefined) {
      value.forEach((item, index) => {
        checkValue(items, item, `${path}[${index}]`, violations);
      });
    }
    return;
  }
  if (!isPlainObject(value) || !allowsObject) return;

  const properties = isPlainObject(schema["properties"])
    ? (schema["properties"] as Record<string, unknown>)
    : {};
  const required = Array.isArray(schema["required"])
    ? schema["required"].filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  for (const key of required) {
    if (Object.prototype.hasOwnProperty.call(value, key)) continue;
    violations.push(
      `${pathText(path.length === 0 ? key : `${path}.${key}`)} 是必填项, 未给`,
    );
  }
  const additional = schema["additionalProperties"];
  for (const [key, item] of Object.entries(value)) {
    const childPath = path.length === 0 ? key : `${path}.${key}`;
    const property = properties[key];
    if (property !== undefined) {
      checkValue(property, item, childPath, violations);
      continue;
    }
    if (additional === false) {
      violations.push(
        `${pathText(childPath)} 不在完整参数 schema 的允许字段内`,
      );
      continue;
    }
    if (isPlainObject(additional))
      checkValue(additional, item, childPath, violations);
  }
}

/**
 * 按完整参数 schema 校验一次工具参数。
 *
 * @param schema 完整参数 schema（JSON Schema 子集）。
 * @param value 模型给的参数（原样）。
 * @returns 逐条违规说明; 空数组表示通过。
 */
export function validateArguments(
  schema: unknown,
  value: unknown,
): readonly string[] {
  const violations: string[] = [];
  checkValue(schema, value, "", violations);
  return violations;
}

/** 执行回调形态（与 `ToolRegistration.execute` 同形）。 */
export type ExecuteFn = (input: unknown, context?: unknown) => Promise<unknown>;

/**
 * 派发前插严格校验: 违规抛 `ToolArgumentsError`, 不调原执行回调。
 *
 * @param fullParameters 完整参数 schema。
 * @param run 原执行回调。
 * @returns 包装后的执行回调（入参与上下文原样转交）。
 */
export function wrapExecute(
  fullParameters: unknown,
  run: ExecuteFn,
): ExecuteFn {
  return async (input: unknown, context?: unknown): Promise<unknown> => {
    const violations = validateArguments(fullParameters, input);
    if (violations.length > 0) throw new ToolArgumentsError(violations);
    return run(input, context);
  };
}
