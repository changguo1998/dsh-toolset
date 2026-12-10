/**
 * `exec` 主链装配: 校验 → 审批 → 解释器 → 语法检查 → 执行 → 回执(第 1 节第 1 行)。
 *
 * 职责: 把一次执行收敛成确定性动作, 各段职责单一: 入参校验、审批(never / ask)、解释器解析
 *   (带缓存与探测痕迹)、语法检查(cParse 或原生, 不可用放过并告警一次)、子进程执行(超时与
 *   进程组终止)、回执裁剪(只加可选 `timedOut`)。
 * 边界: 不订阅宿主钩子、不登记工具; 单次执行不保状态(不写历史、不复用子进程); 溢写目录经
 *   c-path 取会话目录, 会话未知或不可写时降级系统临时目录。
 */

import { statSync } from "node:fs";
import { join, resolve } from "node:path";

import type { CParse } from "@dsh-toolset/c-parse";
import type { CPath } from "@dsh-toolset/c-path";

import { ensureApproved, type ApprovalFace } from "./approval.ts";
import {
  clampTimeout,
  type ApprovalMode,
  type ResolvedCRunConfig,
} from "./config.ts";
import { isPosixPlatform, type WarnOnce, type WarnSink } from "./faces.ts";
import {
  interpreterArgs,
  normalizeLanguage,
  type RunLanguage,
} from "./languages.ts";
import { SpillStore, type SpillSession } from "./output.ts";
import {
  InterpreterCache,
  renderProbeSteps,
  resolveInterpreter,
} from "./probe.ts";
import { runScript, type RunOutcome } from "./run.ts";
import { checkSyntax, type NativeChecker } from "./syntax.ts";
import type { RunExecInput, RunExecResult } from "./index.ts";

/** 环境变量键白名单。 */
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 服务面依赖(全部由入口注入; 用例可替换)。 */
export interface CRunServiceDeps {
  readonly config: ResolvedCRunConfig;
  readonly warn: WarnSink;
  readonly warnOnce: WarnOnce;
  readonly getParse: () => CParse | undefined;
  readonly getApproval: () => ApprovalFace | undefined;
  readonly getPath: () => CPath | undefined;
  /** 本次调用的会话 id(工具面经 `noteSession` 记下; 未知时溢写降级系统临时目录)。 */
  readonly sessionId: () => string | undefined;
  /** 原生语法检查器(用例注入; 缺省用真实解释器)。 */
  readonly nativeCheck?: NativeChecker | undefined;
}

/**
 * 按脚本内容粗判语言: 只认 python / node 的强特征, 没有特征回 `undefined`。
 *
 * 说明: cParse 的内容嗅探把 python 的行首 `if` / `for` 也当命令位, 这类脚本会被嗅探成
 * shell 且置信度仅 0.5, 故低置信结论要用本函数复核。
 */
function scriptHint(script: string): RunLanguage | undefined {
  if (/^\s*(?:import|from|def|class)\s/m.test(script)) return "python";
  if (/^\s*print\s*\(/m.test(script)) return "python";
  if (/^\s*(?:const|let|var|require\()/m.test(script)) return "node";
  if (/\bconsole\.(?:log|error|warn|info)\s*\(/.test(script)) return "node";
  if (/^\s*(?:function|export)\s/m.test(script)) return "node";
  return undefined;
}

/** 语言自动识别: 先问 cParse, 低置信 shell 用粗判复核, 最后落到 bash。 */
async function detectLanguage(
  script: string,
  parse: CParse | undefined,
): Promise<RunLanguage> {
  const hint = scriptHint(script);
  if (parse !== undefined) {
    try {
      const detected = await parse.detectLanguage({ text: script });
      switch (detected.language) {
        case "py":
          return "python";
        case "js":
        case "ts":
          return "node";
        case "shell":
          // 低置信 shell 只是「没排除」, 不是断言: 脚本带 python / node 特征时以粗判为准。
          return detected.confidence < 0.6 && hint !== undefined
            ? hint
            : "bash";
        default:
          break;
      }
    } catch {
      // 落到下面的粗判
    }
  }
  return hint ?? "bash";
}

/** 校验工作目录(缺省宿主进程当前目录; 不存在即回错)。 */
function resolveCwd(requested: string | undefined): string {
  const cwd = resolve(requested ?? process.cwd());
  try {
    if (!statSync(cwd).isDirectory()) {
      throw new Error(`c-run: 工作目录不是目录(${cwd})`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("c-run:"))
      throw error;
    throw new Error(`c-run: 工作目录不存在(${cwd})`);
  }
  return cwd;
}

/** 归一调用方环境变量: 只收合法键, 非法键告警一次。 */
function buildEnv(
  extra: Readonly<Record<string, string>> | undefined,
  cwd: string,
  warnOnce: WarnOnce,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (!ENV_KEY_PATTERN.test(key)) {
      warnOnce("env-key", `[c-run] warn: 环境变量键「${key}」非法, 已忽略`);
      continue;
    }
    env[key] = value;
  }
  env["PWD"] = cwd;
  return env;
}

/** 裁剪公开回执: 只保留约定字段, 可选字段缺省时省略。 */
function toResult(outcome: RunOutcome): RunExecResult {
  return {
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    code: outcome.code,
    ...(outcome.truncated ? { truncated: true } : {}),
    ...(outcome.overflowPath === undefined
      ? {}
      : { overflowPath: outcome.overflowPath }),
    ...(outcome.timedOut ? { timedOut: true } : {}),
  };
}

/** `cRun.exec` 的服务实现。 */
export class CRunService implements CRunServiceLike {
  readonly #deps: CRunServiceDeps;
  readonly #cache = new InterpreterCache();
  readonly #spill: SpillStore;
  #sessionId: string | undefined;

  constructor(deps: CRunServiceDeps) {
    this.#deps = deps;
    this.#spill = new SpillStore({
      keep: deps.config.spillKeep,
      warnOnce: deps.warnOnce,
    });
  }

  /** 记本次调用的会话 id(工具面在 `execute` 开头调用)。 */
  noteSession(sessionId: string | undefined): void {
    this.#sessionId = sessionId;
  }

  /** 当前记下的会话 id(用例断言用)。 */
  currentSessionId(): string | undefined {
    return this.#sessionId;
  }

  /** 溢写目录清单(用例断言与卸载清理用)。 */
  spillDirs(): readonly string[] {
    return this.#spill.dirs();
  }

  /** 清解释器缓存与溢写目录(卸载调用, 幂等)。 */
  dispose(): void {
    this.#cache.clear();
    this.#spill.clearAll();
    this.#sessionId = undefined;
  }

  async exec(input: RunExecInput): Promise<RunExecResult> {
    if (!isPosixPlatform()) {
      throw new Error("c-run: 不支持非 POSIX 平台(进程组与信号语义不成立)");
    }
    const { config, warnOnce } = this.#deps;

    // 入参校验
    const script = input.script;
    if (typeof script !== "string" || script.trim().length === 0) {
      throw new Error("c-run: 脚本正文不能为空");
    }
    const language =
      input.language === undefined
        ? await detectLanguage(script, this.#deps.getParse())
        : normalizeLanguage(input.language);
    if (language === undefined) {
      throw new Error(
        `c-run: 不支持的语言「${String(input.language)}」(取 bash / python / node)`,
      );
    }
    const cwd = resolveCwd(input.cwd);
    const approvalMode: ApprovalMode = input.approval ?? config.approval;

    // 审批: never 不读审批面; ask 仅 allowed-once 放行
    await ensureApproved({
      mode: approvalMode,
      face: approvalMode === "ask" ? this.#deps.getApproval() : undefined,
      language,
      script,
      ...(input.agent === undefined ? {} : { agent: input.agent }),
    });

    // 解释器(缓存优先, 未命中再走七级探测)
    let interpreter = this.#cache.get(language, cwd);
    if (interpreter === undefined) {
      const probe = resolveInterpreter({
        language,
        cwd,
        config,
        env: process.env,
      });
      if (probe.path === undefined) {
        throw new Error(
          `c-run: 解释器缺失(${language}): ${renderProbeSteps(probe.steps)}`,
        );
      }
      interpreter = probe.path;
      this.#cache.set(language, cwd, interpreter);
    }

    // 语法检查: 语法错不执行; 两种检查都不可用则放过并告警一次
    const syntax = await checkSyntax({
      language,
      script,
      interpreter,
      parse: this.#deps.getParse(),
      native: this.#deps.nativeCheck,
    });
    if (syntax.status === "error") throw new Error(syntax.message);
    if (syntax.status === "unavailable") {
      warnOnce(
        "syntax-unavailable",
        `[c-run] warn: 语法检查不可用(${language}), 本次照常执行: ${syntax.reason}`,
      );
    }

    // 执行
    const spill = await this.#createSpill();
    const outcome = await runScript({
      interpreter,
      args: interpreterArgs(language),
      script,
      cwd,
      env: buildEnv(input.env, cwd, warnOnce),
      timeoutMs: clampTimeout(
        input.timeoutMs ?? config.timeoutMs,
        config.maxTimeoutMs,
      ),
      timeoutGraceMs: config.timeoutGraceMs,
      maxOutputChars: config.maxOutputChars,
      spill,
    });
    if (spill !== undefined && !outcome.truncated) this.#spill.discard(spill);
    return toResult(outcome);
  }

  /** 建本次溢写目录(会话目录下 `c-run/tmp/`, 不可用时由 SpillStore 降级)。 */
  async #createSpill(): Promise<SpillSession | undefined> {
    // 工具面记下的会话 id 优先; 服务面直接调用时取依赖注入的会话 id
    const sessionId = this.#sessionId ?? this.#deps.sessionId();
    let base: string | undefined;
    if (sessionId !== undefined) {
      const path = this.#deps.getPath();
      if (path === undefined) {
        this.#deps.warnOnce(
          "spill-path-missing",
          "[c-run] warn: cPath 不可用, 溢写降级到系统临时目录",
        );
      } else {
        try {
          const sessionDir = await path.ensure(sessionId);
          base = join(sessionDir, "c-run", "tmp");
        } catch {
          // 会话目录不可写: 基目录缺省交给 SpillStore 降级, 这里只留一次告警
          this.#deps.warnOnce(
            "spill-fallback",
            "[c-run] warn: 会话目录不可写, 溢写降级到系统临时目录",
          );
        }
      }
    }
    return this.#spill.create(base);
  }
}

/** 服务面类型(入口按它挂载; 与 `CRun` 结构一致)。 */
export interface CRunServiceLike {
  exec(input: RunExecInput): Promise<RunExecResult>;
}
