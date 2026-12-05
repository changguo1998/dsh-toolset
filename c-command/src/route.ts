/**
 * 子命令匹配、参数归约与回调派发。
 *
 * 职责：先按词段精确匹配子命令并递归到最深命中，再把剩余词段按 `ParamSpec` 归约
 * （位置参数按声明顺序，`flag` 参数取 `--name value`、`--name=value` 或裸 `--name`），
 * 最后先调 `validate`、未通过不调 `execute`，把回调结果归一为宿主回执；回调抛异常在此
 * 转成 `kind: "error"` 回执，不冒泡到宿主。
 * 边界：不做词法（parse.ts 给词段）、不碰宿主命令表（host.ts）。
 */

import type {
  CommandResult,
  NormalizedCommand,
  ParamSpec,
  RouteInput,
} from "./spec.ts";

/** 归约后的具名参数表。 */
export type ReducedParams = Readonly<Record<string, string | number | boolean>>;

/** 匹配结果：命中节点与路径加归约参数，或错误回执。 */
export type RouteOutcome =
  | {
      readonly ok: true;
      readonly node: NormalizedCommand;
      readonly path: readonly string[];
      readonly params: ReducedParams;
    }
  | { readonly ok: false; readonly receipt: CommandResult };

/** 归约结果：参数表或错误文案。 */
type ReduceOutcome =
  | { readonly ok: true; readonly params: ReducedParams }
  | { readonly ok: false; readonly text: string };

function errorText(text: string): CommandResult {
  return { kind: "error", text };
}

/** 按声明类型转换单个取值。 */
function convertValue(
  param: ParamSpec,
  raw: string,
):
  { ok: true; value: string | number | boolean } | { ok: false; text: string } {
  if (param.enum !== undefined) {
    if (!param.enum.includes(raw)) {
      return {
        ok: false,
        text: `参数 ${param.name} 取值不在枚举内：${raw}（可用：${param.enum.join(", ")}）`,
      };
    }
  }
  if (param.type === "string") return { ok: true, value: raw };
  if (param.type === "number") {
    const value = Number(raw);
    if (raw.length === 0 || !Number.isFinite(value))
      return { ok: false, text: `参数 ${param.name} 需要数字：${raw}` };
    return { ok: true, value };
  }
  if (raw === "true") return { ok: true, value: true };
  if (raw === "false") return { ok: true, value: false };
  return { ok: false, text: `参数 ${param.name} 需要 true 或 false：${raw}` };
}

/** 拼错误文案：剩余词既不是子命令也不是可用参数时。 */
function unmatchedWord(node: NormalizedCommand, word: string): string {
  if (node.subcommands.length > 0) {
    const names = node.subcommands.map((child) => child.name).join(", ");
    return `未知子命令：${word}（可用：${names}）`;
  }
  return `多余参数：${word}`;
}

/**
 * 按参数表归约词段。
 *
 * 位置参数按声明顺序消费；`--name` 取 `flag` 参数，`--name=value` 同理；`--` 之后的词
 * 一律作位置取值。未知参数、越界词、枚举 / 类型不符、必填缺失各回错误文案。
 */
export function reduceParams(
  params: readonly ParamSpec[],
  words: readonly string[],
  node: NormalizedCommand,
): ReduceOutcome {
  const byName = new Map(
    params
      .filter((param) => param.flag === true)
      .map((param) => [param.name, param]),
  );
  const positional = params.filter((param) => param.flag !== true);
  const result: Record<string, string | number | boolean> = {};
  let position = 0;
  let literal = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (!literal && word === "--") {
      literal = true;
      continue;
    }
    if (!literal && word.startsWith("--") && word.length > 2) {
      const body = word.slice(2);
      const equals = body.indexOf("=");
      const name = equals < 0 ? body : body.slice(0, equals);
      const param = byName.get(name);
      if (param === undefined)
        return { ok: false, text: `未知参数：--${name}` };
      if (param.type === "boolean") {
        const inline = equals < 0 ? undefined : body.slice(equals + 1);
        if (inline === undefined) {
          result[param.name] = true;
          continue;
        }
        const converted = convertValue(param, inline);
        if (!converted.ok) return converted;
        result[param.name] = converted.value;
        continue;
      }
      const inline = equals < 0 ? undefined : body.slice(equals + 1);
      const value = inline ?? words[index + 1];
      if (value === undefined)
        return { ok: false, text: `参数 --${name} 缺取值` };
      if (inline === undefined) index += 1;
      const converted = convertValue(param, value);
      if (!converted.ok) return converted;
      result[param.name] = converted.value;
      continue;
    }
    const param = positional[position];
    if (param === undefined)
      return { ok: false, text: unmatchedWord(node, word) };
    position += 1;
    const converted = convertValue(param, word);
    if (!converted.ok) return converted;
    result[param.name] = converted.value;
  }
  for (const param of params) {
    if (param.required === true && result[param.name] === undefined) {
      return {
        ok: false,
        text: `缺必填参数：${param.flag === true ? `--${param.name}` : param.name}`,
      };
    }
  }
  return { ok: true, params: Object.freeze(result) };
}

/**
 * 匹配最深命中的子命令并归约剩余词段。
 *
 * 子命令优先于位置参数（精确匹配先走一路，两路都不中才报错）。
 */
export function matchRoute(
  root: NormalizedCommand,
  words: readonly string[],
): RouteOutcome {
  let node = root;
  const path: string[] = [];
  let index = 0;
  for (;;) {
    const word = words[index];
    if (word === undefined) break;
    const child = node.subcommands.find((candidate) => candidate.name === word);
    if (child === undefined) break;
    node = child;
    path.push(child.name);
    index += 1;
  }
  const rest = words.slice(index);
  if (node.execute === undefined) {
    const names = node.subcommands.map((child) => child.name).join(", ");
    return {
      ok: false,
      receipt: errorText(`需要子命令：${node.name}（可用：${names}）`),
    };
  }
  const reduced = reduceParams(node.params, rest, node);
  if (!reduced.ok) {
    return {
      ok: false,
      receipt: errorText(`${[root.name, ...path].join(" ")}: ${reduced.text}`),
    };
  }
  return { ok: true, node, path: Object.freeze(path), params: reduced.params };
}

/** 把回调返回值归一为宿主回执；形状不合约定回错误回执。 */
function normalizeResult(value: unknown, source: string): CommandResult {
  if (value === undefined || value === null) return { kind: "success" };
  if (typeof value !== "object")
    return errorText(`${source}返回不合约定：需要命令回执对象`);
  const record = value as Record<string, unknown>;
  const kind = record["kind"];
  if (kind === "success") {
    const text = record["text"];
    if (text !== undefined && typeof text !== "string")
      return errorText(`${source}返回不合约定：text 不是字符串`);
    return text === undefined ? { kind: "success" } : { kind: "success", text };
  }
  if (kind === "error") {
    const text = record["text"];
    if (typeof text !== "string" || text.length === 0)
      return errorText(`${source}返回不合约定：error 回执缺 text`);
    return { kind: "error", text };
  }
  return errorText(`${source}返回不合约定：kind 不是 success 或 error`);
}

/** 归约校验回调结论：通过 / 未通过并给文案。 */
function normalizeValidation(
  value: unknown,
): { ok: true } | { ok: false; text: string } {
  if (value === undefined || value === null || value === true || value === "")
    return { ok: true };
  if (value === false) return { ok: false, text: "命令校验未通过" };
  if (typeof value === "string") return { ok: false, text: value };
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (
      record["kind"] === "error" &&
      typeof record["text"] === "string" &&
      record["text"].length > 0
    ) {
      return { ok: false, text: record["text"] };
    }
    if (record["kind"] === "success") return { ok: true };
  }
  return { ok: false, text: "命令校验未通过：validate 返回不合约定" };
}

/**
 * 先校验再执行；回调抛异常转错误回执，不冒泡到宿主。
 *
 * 有 `validate` 时未通过不再调 `execute`；执行回调返回 `undefined` 按 `{ kind: "success" }`。
 */
export async function dispatchCommand(
  node: NormalizedCommand,
  input: RouteInput,
): Promise<CommandResult> {
  const execute = node.execute;
  if (execute === undefined) return errorText(`命令不支持执行：${node.name}`);
  if (node.validate !== undefined) {
    let validation: unknown;
    try {
      validation = await node.validate(input);
    } catch (error) {
      return errorText(
        `校验回调异常：${String(error instanceof Error ? error.message : error)}`,
      );
    }
    const outcome = normalizeValidation(validation);
    if (!outcome.ok) return errorText(outcome.text);
  }
  try {
    return normalizeResult(await execute(input), "执行回调");
  } catch (error) {
    return errorText(
      `执行回调异常：${String(error instanceof Error ? error.message : error)}`,
    );
  }
}
