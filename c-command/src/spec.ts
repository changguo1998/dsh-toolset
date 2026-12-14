/**
 * 命令声明的数据类型与注册期校验。
 *
 * 职责：定义声明方交来的数据形状（CommandSpec / ParamSpec / RouteInput / CommandResult /
 * CompletionNode / CCommand），把声明归一为只读注册项，并在注册期拒绝查得出的非法声明
 * （命令名不合法、执行回调与非空子命令都空、枚举取值与同级子命令重名、同级子命令重名、
 * 参数名重名或参数名带前导 --）。
 * 边界：不做词法（parse.ts）、不做路由与参数归约（route.ts）、不碰宿主命令表（host.ts）。
 */

/** 参数取值类型；归约时按此转换并校验。 */
export type ParamType = "string" | "number" | "boolean";

/**
 * 参数声明。
 *
 * 缺省按声明顺序作位置参数；`flag: true` 时以 `--name` 给出（见 `PLAN.md` 第 2 节第 2 条）。
 */
export interface ParamSpec {
  /** 参数名，小写、不含前导 `--`，同时充当归约后的键名。 */
  readonly name: string;
  /** 取值类型。 */
  readonly type: ParamType;
  /** 必填；缺省非必填。 */
  readonly required?: boolean;
  /** 取值枚举（仅 `type: "string"` 可用）；不合枚举即拒绝。 */
  readonly enum?: readonly string[];
  /** 说明文案，用于补全与提示。 */
  readonly hint?: string;
  /** 以 `--name` 形式给出；缺省按位置参数。 */
  readonly flag?: boolean;
}

/** 宿主命令回执形状（与宿主 `CommandResult` 同形；本包只补文案不改形状）。 */
export type CommandResult =
  | { readonly kind: "success"; readonly text?: string }
  | { readonly kind: "error"; readonly text: string };

/** 回调入参：命中的子命令路径、归约后的具名参数、宿主原文与附件原样透传。 */
export interface RouteInput {
  /** 命中的子命令名数组，顶层命令为空数组。 */
  readonly path: readonly string[];
  /** 归约后的具名参数；未给出的可选参数不出现。 */
  readonly params: Readonly<Record<string, string | number | boolean>>;
  /** 宿主 `CommandInvocation.rawInput`（命令名之后的原文）。 */
  readonly rawInput: string;
  /** 宿主透传的附件块，原样交给声明方处理。 */
  readonly attachments: readonly unknown[];
  /** 目标会话 id（取自宿主 invocation 的 agent；宿主未给时省略）。 */
  readonly sessionId?: string | undefined;
}

/** 执行回调返回值；`undefined` 按 `{ kind: "success" }` 处理。 */
export type ExecuteResult =
  CommandResult | undefined | void | Promise<CommandResult | undefined | void>;

/**
 * 校验回调返回值。
 *
 * `true` / `undefined` / 空串为通过；`false` 或以非空字符串表示未通过（字符串即回执文案）；
 * 也可直接回错误回执。
 */
export type ValidateResult =
  | boolean
  | string
  | CommandResult
  | undefined
  | void
  | Promise<boolean | string | CommandResult | undefined | void>;

/** 命令声明（纯数据树形声明，不用文法串）。 */
export interface CommandSpec {
  /** 命令名，小写、不带前导斜杠（宿主口径）。 */
  readonly name: string;
  /** 面向使用者的说明。 */
  readonly description: string;
  /** 参数表；缺省无参数。 */
  readonly params?: readonly ParamSpec[];
  /** 子命令树（同型递归）。 */
  readonly subcommands?: readonly CommandSpec[];
  /** 执行回调。 */
  readonly execute?: (input: RouteInput) => ExecuteResult;
  /** 校验回调；由声明方提供，未通过时不调执行回调。 */
  readonly validate?: (input: RouteInput) => ValidateResult;
  /** 声明插件标识，缺省 `c-command:<命令名>`。 */
  readonly definitionId?: string;
  /** 是否收附件（对应宿主 `input.attachments`），缺省 false。 */
  readonly attachments?: boolean;
  /** 是否记录命令原文（对应宿主 `recordInput`），缺省不传按宿主行为。 */
  readonly recordInput?: boolean;
}

/** 补全节点：结构投影，供 TUI 补全到子命令一级。 */
export interface CompletionNode {
  readonly name: string;
  readonly description: string;
  readonly params: readonly ParamSpec[];
  readonly subcommands: readonly CompletionNode[];
}

/** 登记选项。 */
export interface RegisterOptions {
  /**
   * 调用方 ctx（可选）：给了且它带 `effect` 时，本包把注销挂到该 ctx 上 ——
   * 插件卸载即自动撤销登记（`PACKAGES.md` 第 6 节「注销挂调用方 ctx」）。
   * 不给仍返回注销函数（向后兼容）。
   */
  ctx?: unknown;
}

/** 服务面；语义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.6，落地见 `PLAN.md`。 */
export interface CCommand {
  /** 登记一条命令声明；返回幂等注销函数。声明非法时抛 `SpecError`。 */
  register(spec: CommandSpec, options?: RegisterOptions): () => void;
  /** 查结构读口，也是补全来源；前缀按空白切段逐级过滤。 */
  completions(prefix?: string): readonly CompletionNode[];
}

/** 归一后的注册项（只读、注册期一次性算出）。 */
export interface NormalizedCommand {
  readonly name: string;
  readonly description: string;
  readonly params: readonly ParamSpec[];
  readonly subcommands: readonly NormalizedCommand[];
  readonly execute?: (input: RouteInput) => ExecuteResult;
  readonly validate?: (input: RouteInput) => ValidateResult;
  readonly definitionId: string;
  readonly attachments: boolean;
  readonly recordInput?: boolean;
}

/** 注册期拒绝：声明不合法（5.0.5 第 3 条与 `PLAN.md` 第 1 节第 3 条）。 */
export class SpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpecError";
  }
}

const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/** 命令名与参数名的公共校验：小写、不以符号开头。 */
function assertName(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new SpecError(`${what}必须是非空字符串`);
  }
  if (!NAME_PATTERN.test(value)) {
    throw new SpecError(
      `${what}不合法：${value}（要求小写字母开头，只含小写字母、数字与连字符）`,
    );
  }
  return value;
}

/** 校验并归一参数表：类型取值、枚举与类型配套、名字唯一。 */
function normalizeParams(
  params: readonly ParamSpec[] | undefined,
): readonly ParamSpec[] {
  if (params === undefined) return [];
  if (!Array.isArray(params)) throw new SpecError("params 必须是数组");
  const seen = new Set<string>();
  const normalized: ParamSpec[] = [];
  for (const param of params) {
    const name = assertName(param.name, "参数名");
    if (seen.has(name)) throw new SpecError(`参数名重名：${name}`);
    seen.add(name);
    if (
      param.type !== "string" &&
      param.type !== "number" &&
      param.type !== "boolean"
    ) {
      throw new SpecError(`参数 ${name} 的 type 不合法：${String(param.type)}`);
    }
    if (param.enum !== undefined) {
      if (param.type !== "string")
        throw new SpecError(`参数 ${name} 的 enum 只可用于 type: "string"`);
      if (!Array.isArray(param.enum) || param.enum.length === 0) {
        throw new SpecError(`参数 ${name} 的 enum 必须是非空数组`);
      }
      for (const value of param.enum) {
        if (typeof value !== "string" || value.length === 0) {
          throw new SpecError(`参数 ${name} 的 enum 取值必须是非空字符串`);
        }
      }
    }
    normalized.push(Object.freeze({ ...param }));
  }
  return Object.freeze(normalized);
}

/** 归一一个节点（含递归子命令）；同级重名在父节点的循环里查。 */
function normalizeNode(spec: CommandSpec): NormalizedCommand {
  if (spec === null || typeof spec !== "object")
    throw new SpecError("命令声明必须是对象");
  const name = assertName(spec.name, "命令名");
  if (typeof spec.description !== "string" || spec.description.length === 0) {
    throw new SpecError(`命令 ${name} 的 description 必须是非空字符串`);
  }
  if (spec.execute !== undefined && typeof spec.execute !== "function") {
    throw new SpecError(`命令 ${name} 的 execute 必须是函数`);
  }
  if (spec.validate !== undefined && typeof spec.validate !== "function") {
    throw new SpecError(`命令 ${name} 的 validate 必须是函数`);
  }
  const params = normalizeParams(spec.params);
  const rawSubcommands = spec.subcommands;
  if (rawSubcommands !== undefined && !Array.isArray(rawSubcommands)) {
    throw new SpecError(`命令 ${name} 的 subcommands 必须是数组`);
  }
  const children = rawSubcommands ?? [];
  if (spec.execute === undefined && children.length === 0) {
    throw new SpecError(
      `命令 ${name} 既无执行回调也无非空子命令（5.0.5 第 3 条）`,
    );
  }
  const childNames = new Set<string>();
  const subcommands: NormalizedCommand[] = [];
  for (const child of children) {
    if (child !== null && typeof child === "object") {
      const childName = assertName(child.name, "命令名");
      if (childNames.has(childName))
        throw new SpecError(`同级子命令重名：${childName}`);
      childNames.add(childName);
    }
    subcommands.push(normalizeNode(child));
  }
  // 注册期查得出的冲突：枚举取值与同级子命令重名（5.6 落地要点 3）。
  for (const param of params) {
    for (const value of param.enum ?? []) {
      if (childNames.has(value)) {
        throw new SpecError(
          `命令 ${name} 的参数 ${param.name} 枚举取值 ${value} 与子命令重名`,
        );
      }
    }
  }
  const normalized: NormalizedCommand = {
    name,
    description: spec.description,
    params,
    subcommands: Object.freeze(subcommands),
    ...(spec.execute !== undefined ? { execute: spec.execute } : {}),
    ...(spec.validate !== undefined ? { validate: spec.validate } : {}),
    definitionId: spec.definitionId ?? `c-command:${name}`,
    attachments: spec.attachments === true,
    ...(spec.recordInput !== undefined
      ? { recordInput: spec.recordInput === true }
      : {}),
  };
  return Object.freeze(normalized);
}

/** 归一顶层声明：校验并落在只读注册项。非法声明抛 `SpecError`。 */
export function normalizeCommandSpec(spec: CommandSpec): NormalizedCommand {
  return normalizeNode(spec);
}
