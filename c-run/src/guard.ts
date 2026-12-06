/**
 * bash 直调拦截: 向 c-boundary 注册「工具执行前」判别 `c-run:interpreter`(第 3 条口径、
 * 第 7 节第 4 项)。
 *
 * 职责: 只在宿主 `bash` 工具调用上判, 从原始参数取命令正文; 命令位首词(或前缀词 `env` /
 *   `uv run` / `nohup` / `time` / `xargs` / `sudo` / `command` 之后的第一个非选项词)落在
 *   python / node 解释器家族即回 `deny`; 其余一律弃权。命令位识别优先走
 *   `cParse.structure({ kind: "commandline" })`, 缺面时退化为按行首词扫描并告警一次。
 * 边界: 只读上下文与 cParse, 不执行命令、不改参; 从不回 `review`(送审只许判别链末位的 c-flow)。
 */

import { basename } from "node:path";

import type {
  BoundaryContext,
  BoundaryRegistration,
  CBoundary,
  JudgeResult,
} from "@dsh-toolset/c-boundary";
import type {
  CommandlineStructureResult,
  CParse,
  StructureResult,
} from "@dsh-toolset/c-parse";

import {
  asNonEmptyString,
  asRecord,
  readService,
  type WarnOnce,
} from "./faces.ts";

/** 判别 id(约定 `<包名>:<用途>`)。 */
export const GUARD_ID = "c-run:interpreter";

/** 判别时机: 工具执行前。 */
export const GUARD_STAGE = "pre-execute" as const;

/** 判别用途: 参与判定。 */
export const GUARD_USE = "judge" as const;

/** 命中时的固定理由(一行, 含 `c_run` 便于模型照做)。 */
export const DENY_REASON =
  "改用 `c_run` 执行(python / node): 需按工作目录选解释器并做语法检查";

/** 只判宿主 bash 工具。 */
export const BASH_TOOL_NAME = "bash";

/** python 解释器家族: `python` / `python3` / `python3.<数字>` / `py`。 */
const PYTHON_NAMES = /^(?:python(?:3(?:\.\d+)?)?|py)$/;

/** node 解释器家族: `node` / `nodejs` / `ts-node` / `tsx`。 */
const NODE_NAMES = /^(?:node|nodejs|ts-node|tsx)$/;

/** 前缀词: 其后第一个非选项词才是真正的命令位。 */
const PREFIX_NAMES: ReadonlySet<string> = new Set([
  "env",
  "nohup",
  "time",
  "xargs",
  "sudo",
  "command",
  "exec",
  "builtin",
  "uv",
]);

/** 是否是解释器词(python / node 家族)。 */
export function isInterpreterWord(word: string): boolean {
  return PYTHON_NAMES.test(word) || NODE_NAMES.test(word);
}

/** 词段的命令名: 去引号与结构符, 取 basename。 */
function commandNameOf(word: string): string {
  const trimmed = word.replace(/^[([{!]+/, "").replace(/[)\]};]+$/, "");
  return basename(trimmed.replace(/^["']+|["']+$/g, ""));
}

/** 是否变量赋值(`FOO=1 python x` 里的赋值不属于命令位)。 */
function isAssignment(word: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
}

/** 从原始参数取命令正文: 字符串即正文, 对象取 `command` 字段。 */
export function commandTextOf(argumentsValue: unknown): string | undefined {
  if (typeof argumentsValue === "string") return argumentsValue;
  const record = asRecord(argumentsValue);
  if (record === undefined) return undefined;
  return asNonEmptyString(record["command"]);
}

/**
 * 从一串词里的某个位置开始判: 当前位置是解释器即命中; 是前缀词就往后跳到第一个非选项词
 * (`uv` 还要跳过子命令 `run`); 其余一律未命中。
 */
function matchAt(words: readonly string[], start: number): string | undefined {
  let index = start;
  // 前缀词最多连续三层(如 `env sudo python3 -c ...`), 防止死循环
  for (let hop = 0; hop < 4; hop += 1) {
    const word = words[index];
    if (word === undefined) return undefined;
    const name = commandNameOf(word);
    if (isInterpreterWord(name)) return name;
    if (!PREFIX_NAMES.has(name)) return undefined;
    index += 1;
    while (index < words.length && (words[index] ?? "").startsWith("-")) {
      index += 1;
    }
    if (name === "uv" && words[index] === "run") index += 1;
    while (index < words.length && isAssignment(words[index] ?? "")) {
      index += 1;
    }
  }
  return undefined;
}

/** 按命令位判(走 cParse 的 commandline 结构)。 */
function matchParsed(result: CommandlineStructureResult): string | undefined {
  const words = result.nodes.map((node) => node.value);
  for (const position of result.commands) {
    const hit = matchAt(words, position.word);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** 退化扫描: 按行与命令分隔符切段, 每段首个非赋值词起判。 */
export function scanCommandText(command: string): string | undefined {
  for (const segment of command.split(/[\n;|&]+/)) {
    const words = segment
      .trim()
      .split(/\s+/)
      .filter((word) => word !== "");
    let index = 0;
    while (index < words.length && isAssignment(words[index] ?? "")) {
      index += 1;
    }
    const hit = matchAt(words, index);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** 从 cParse 的返回里取命令行结构(种类不符回 `undefined`)。 */
function commandlineOf(
  result: StructureResult,
): CommandlineStructureResult | undefined {
  return result.kind === "commandline" ? result : undefined;
}

/**
 * 找命令位上的解释器直调。
 *
 * cParse 可用且返回命令行结构时按命令位判; 缺面 / 抛错 / 回 `reason` 时退化为行首词扫描,
 * 告警一次。
 */
export async function findInterpreterCall(options: {
  readonly command: string;
  readonly parse: CParse | undefined;
  readonly warnOnce: WarnOnce;
}): Promise<string | undefined> {
  const { command, parse, warnOnce } = options;
  if (parse !== undefined) {
    try {
      const structure = commandlineOf(
        await parse.structure({
          text: command,
          language: "shell",
          kind: "commandline",
        }),
      );
      if (structure !== undefined && structure.reason === undefined) {
        return matchParsed(structure);
      }
    } catch {
      // 落到下面的退化扫描
    }
  }
  warnOnce(
    "guard-parse-fallback",
    "[c-run] warn: cParse 不可用, bash 直调识别退化为按行首词扫描",
  );
  return scanCommandText(command);
}

/** 构造判别回调。 */
export function buildGuardCallback(deps: {
  readonly getParse: () => CParse | undefined;
  readonly warnOnce: WarnOnce;
}): (context: BoundaryContext) => Promise<JudgeResult | undefined> {
  return async (context) => {
    if (context.toolName !== BASH_TOOL_NAME) return undefined;
    const command = commandTextOf(context.arguments);
    if (command === undefined) return undefined;
    const hit = await findInterpreterCall({
      command,
      parse: deps.getParse(),
      warnOnce: deps.warnOnce,
    });
    if (hit === undefined) return undefined;
    return { verdict: "deny", reason: DENY_REASON };
  };
}

/** 读取 cBoundary 服务面(缺面 / 形状不符回 `undefined`)。 */
export function readBoundaryFace(ctx: unknown): CBoundary | undefined {
  const face = readService<CBoundary>(ctx, "cBoundary");
  if (face === undefined) return undefined;
  if (asRecord(face) === undefined) return undefined;
  if (typeof face.register !== "function") return undefined;
  return face;
}

/** 判别注册入参(供用例断言)。 */
export function guardRegistration(deps: {
  readonly getParse: () => CParse | undefined;
  readonly warnOnce: WarnOnce;
}): BoundaryRegistration {
  return {
    id: GUARD_ID,
    use: GUARD_USE,
    stage: GUARD_STAGE,
    callback: buildGuardCallback(deps),
  };
}

/** 注册判别; 缺面回 `registered: false`(装配层告警一次)。 */
export function installGuard(deps: {
  readonly face: CBoundary | undefined;
  readonly getParse: () => CParse | undefined;
  readonly warnOnce: WarnOnce;
}): { readonly registered: boolean; readonly dispose: () => void } {
  const noop = (): void => {};
  const face = deps.face;
  if (face === undefined) {
    deps.warnOnce(
      "guard-face-missing",
      "[c-run] warn: cBoundary 不可用, bash 直调解释器拦截未注册",
    );
    return { registered: false, dispose: noop };
  }
  let disposed = false;
  let returned: unknown;
  try {
    returned = face.register(guardRegistration(deps));
  } catch (error) {
    deps.warnOnce(
      "guard-register-failed",
      `[c-run] warn: 判别注册失败, bash 直调解释器拦截未注册: ${String(error)}`,
    );
    return { registered: false, dispose: noop };
  }
  return {
    registered: true,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (typeof returned !== "function") return;
      try {
        (returned as () => void)();
      } catch {
        // cBoundary 已卸载: 忽略。
      }
    },
  };
}
