/**
 * c-run 插件入口(DSH bundle 接入面)。
 *
 * 职责: 声明 bundle 条目与服务面 `cRun`, 归配置、挂服务面 `exec`、登记模型工具 `c_run`、向
 *   c-boundary 注册「工具执行前」判别 `c-run:interpreter`, 并把撤销动作挂到 `ctx.effect`; 畸形
 *   ctx 与缺面只告警一次, 装配期异常不掀翻宿主启动。卸载幂等: 注销工具与判别、清解释器缓存、
 *   删本进程建过的溢写目录。
 * 实现分文件: 类型与装配 `index.ts`、配置 `config.ts`、语言 `languages.ts`、解释器 `probe.ts`、
 *   语法检查 `syntax.ts`、执行与超时 `run.ts`、输出与溢写 `output.ts`、审批 `approval.ts`、
 *   bash 直调拦截 `guard.ts`、模型工具 `tool.ts`、主链 `service.ts`、宿主面 `faces.ts`。
 * 边界: 依赖包只 `import type` 公共类型并按 `ctx.get` 读取(不 import 实现); 不建虚拟环境、不改
 *   项目环境、不开常驻进程、不保会话状态。
 * 契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 c-run 段、5.0.2 第 13 条、5.19 与
 *   「批次 3 参数增补与口径收窄」第 5 条; 功能边界见 `docs/new-generation/PACKAGES.md` 第 19 节。
 */

import type { CParse } from "@dsh-toolset/c-parse";
import type { CPath } from "@dsh-toolset/c-path";

import { readApprovalFace } from "./approval.ts";
import { resolveConfig, type CRunConfig } from "./config.ts";
import {
  attachEffect,
  createWarnOnce,
  isPosixPlatform,
  pickWarn,
  readService,
} from "./faces.ts";
import { installGuard, readBoundaryFace } from "./guard.ts";
import type { RunLanguage } from "./languages.ts";
import { CRunService } from "./service.ts";
import { readToolFace, registerRunTool } from "./tool.ts";

/** bundle 条目 id(与 cordis.patch.yml / profile 层一致)。 */
export const name = "c-run";

/** 服务面挂载声明: 其他包经 `ctx.get("cRun")` 取用。 */
export const provide = ["cRun"];

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 语法检查取 `cParse`、执行目录
 * 与溢写取 `cPath`、bash 直调拦截挂 `cBoundary`、`c_run` 工具登记进 `cTool`; 四者都是本包
 * 核心能力的前提, 故声明式等待而不是装配期靠缺面告警降级。
 */
export const inject = ["cParse", "cPath", "cBoundary", "cTool"];

export type { ApprovalMode, CRunConfig, ResolvedCRunConfig } from "./config.ts";
export type { RunLanguage } from "./languages.ts";

/** `exec` 的入参。 */
export interface RunExecInput {
  /** 语言(必填; 取 `bash` / `python` / `node`, 别名 `sh` / `py` / `js` 等可写; 不做自动识别)。 */
  language: RunLanguage;
  /** 要执行的命令或脚本正文。 */
  script: string;
  /** 执行目录(可选; 缺省宿主进程当前目录)。 */
  cwd?: string;
  /** 审批方式(可选; 缺省取配置, 配置缺省 `never`)。 */
  approval?: "never" | "ask";
  /** 追加到执行环境的环境变量(可选)。 */
  env?: Readonly<Record<string, string>>;
  /** 执行上限(毫秒, 可选; 缺省 1 分钟, 上限 10 分钟)。 */
  timeoutMs?: number;
  /**
   * 发起调用的宿主 agent（可选）：审批面按 `req.agent.session` 判会话与策略，
   * 缺了会在宿主侧抛 TypeError；由工具执行上下文透传。
   */
  agent?: unknown;
  /**
   * 本次工具调用 id（可选；透传给审批面，便于自动审批按调用对齐；服务直调可不传）。
   */
  callId?: string;
}

/** `exec` 的返回: 三样输出加可选截断标记、溢写路径与超时标记。 */
export interface RunExecResult {
  /** 单流保留尾部至多 `maxOutputChars` 字符。 */
  stdout: string;
  /** 同上。 */
  stderr: string;
  /** 退出码; 被信号杀死回 `128 + 信号号`, 超时回 `124`。 */
  code: number;
  /** 任一流被截断时为 `true`, 否则省略。 */
  truncated?: boolean;
  /** 有截断时指向本次执行的溢写目录, 否则省略。 */
  overflowPath?: string;
  /** 超时时为 `true`, 否则省略(批次 3 增补)。 */
  timedOut?: boolean;
}

/** 服务面; 语义见 5.0.1 与 `PLAN.md`。 */
export interface CRun {
  exec(input: RunExecInput): Promise<RunExecResult>;
}

/**
 * 挂载: 挂服务面、登记 `c_run`、注册 `c-run:interpreter`, 返回幂等卸载函数。
 *
 * 极简 ctx 无 `provide` 时退回直接属性挂载; 无 `effect` 时暴露 `ctx.cRunDispose`, 供宿主手工
 * 撤销。非 POSIX 平台只挂服务面(`exec` 抛明示例外), 不登记工具与判别。
 */
export function apply(ctx: unknown, config?: CRunConfig): () => void {
  const noop = (): void => {};
  if (ctx === null || typeof ctx !== "object") {
    process.stderr.write("[c-run] warn: ctx 不可用, 服务面 cRun 未注册\n");
    return noop;
  }
  const record = ctx as Record<string, unknown>;
  const warn = pickWarn(ctx);
  const warnOnce = createWarnOnce(warn);
  const resolved = resolveConfig(config, warn);

  let sessionId: string | undefined;
  const service = new CRunService({
    config: resolved,
    warn,
    warnOnce,
    getParse: () => readService<CParse>(ctx, "cParse"),
    getApproval: () => readApprovalFace(ctx),
    getPath: () => readService<CPath>(ctx, "cPath"),
    sessionId: () => sessionId,
  });

  // 服务面: cordis `provide` 优先, 极简 ctx 退回属性挂载
  const provideFn = record["provide"];
  if (typeof provideFn === "function") {
    try {
      (provideFn as (key: string, value: unknown) => void).call(
        ctx,
        "cRun",
        service,
      );
    } catch (error) {
      warn(`[c-run] warn: 服务面注册失败: ${String(error)}`);
    }
  } else {
    try {
      record["cRun"] = service;
    } catch (error) {
      warn(`[c-run] warn: 服务面注册失败: ${String(error)}`);
    }
  }

  const disposers: Array<() => void> = [];
  const track = (dispose: () => void): void => {
    disposers.push(dispose);
  };

  if (!isPosixPlatform()) {
    warnOnce(
      "non-posix",
      "[c-run] warn: 非 POSIX 平台, 模型工具与拦截判别未注册(exec 不可用)",
    );
  } else {
    const tool = registerRunTool({
      face: readToolFace(ctx),
      warn,
      deps: {
        exec: (input) => service.exec(input),
        noteSession: (nextSessionId) => {
          sessionId = nextSessionId;
          service.noteSession(nextSessionId);
        },
      },
    });
    if (tool.registered) track(tool.dispose);

    const guard = installGuard({
      face: readBoundaryFace(ctx),
      getParse: () => readService<CParse>(ctx, "cParse"),
      warnOnce,
    });
    if (guard.registered) track(guard.dispose);
  }

  track(() => {
    service.dispose();
  });

  let disposed = false;
  const disposeAll = (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (error) {
        warn(`[c-run] warn: 卸载异常: ${String(error)}`);
      }
    }
  };
  if (!attachEffect(ctx, disposeAll)) {
    try {
      record["cRunDispose"] = disposeAll;
    } catch {
      // 只读 ctx: 忽略。
    }
  }
  return disposeAll;
}
