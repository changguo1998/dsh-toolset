/**
 * c-run 用例共用夹具: 真解释器前置检查、临时目录、服务面装配。
 *
 * 职责: 按 `command --version` 判外部解释器是否就位(缺则相关用例记「未执行」), 建临时目录,
 *   用假 ctx 组装 `CRunService` 与默认配置。
 * 边界: 只服务本包用例; 不启宿主进程、不改项目环境。
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CParse } from "@dsh-toolset/c-parse";
import type { CPath } from "@dsh-toolset/c-path";

import { readApprovalFace } from "../src/approval.ts";
import {
  resolveConfig,
  type CRunConfig,
  type ResolvedCRunConfig,
} from "../src/config.ts";
import { createWarnOnce, type WarnOnce } from "../src/faces.ts";
import { CRunService } from "../src/service.ts";
import type { NativeChecker } from "../src/syntax.ts";
import { FakeCtx } from "./fake-ctx.ts";

/** 某个外部可执行是否就位(跑一次 `--version`)。 */
export function hasExecutable(command: string): boolean {
  const result = spawnSync(command, ["--version"], {
    stdio: "ignore",
    timeout: 10000,
  });
  return result.status === 0;
}

/** 本机是否有 `bash`。 */
export const HAS_BASH = hasExecutable("bash");

/** 本机是否有 `python3`。 */
export const HAS_PYTHON = hasExecutable("python3");

/** 本机是否有 `node`。 */
export const HAS_NODE = hasExecutable(process.execPath);

/** 建一个用例自己的临时目录。 */
export function makeTempDir(prefix = "c-run-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** 删临时目录(失败只忽略)。 */
export function removeTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // 清理失败不影响用例结论。
  }
}

/** 用例侧告警记录。 */
export interface WarnLog {
  readonly lines: string[];
  readonly warn: (message: string) => void;
  readonly warnOnce: WarnOnce;
}

/** 建一个记录型告警出口。 */
export function makeWarnLog(): WarnLog {
  const lines: string[] = [];
  const warn = (message: string): void => {
    lines.push(message);
  };
  return { lines, warn, warnOnce: createWarnOnce(warn) };
}

/** 组装服务的入参。 */
export interface ServiceOptions {
  /** 原始配置(缺省全默认)。 */
  readonly config?: CRunConfig;
  /** 假 ctx(缺省新造一个)。 */
  readonly ctx?: FakeCtx;
  /** 本次调用的会话 id(溢写取会话目录用)。 */
  readonly sessionId?: string;
  /** 原生语法检查器(缺省用真解释器)。 */
  readonly nativeCheck?: NativeChecker;
  /** 已归一的配置(直接给时覆盖 `config`)。 */
  readonly resolved?: ResolvedCRunConfig;
}

/** 组装好的服务与观察面。 */
export interface ServiceBundle {
  readonly service: CRunService;
  readonly ctx: FakeCtx;
  readonly config: ResolvedCRunConfig;
  readonly warns: WarnLog;
}

/** 用假 ctx 组装 `CRunService`。 */
export function makeService(options: ServiceOptions = {}): ServiceBundle {
  const ctx = options.ctx ?? new FakeCtx();
  const warns = makeWarnLog();
  const config = options.resolved ?? resolveConfig(options.config, warns.warn);
  const sessionId = options.sessionId;
  const service = new CRunService({
    config,
    warn: warns.warn,
    warnOnce: warns.warnOnce,
    getParse: () => (ctx.parse?.asCParse() as CParse | undefined) ?? undefined,
    getApproval: () => readApprovalFace(ctx),
    getPath: () => (ctx.path as CPath | undefined) ?? undefined,
    sessionId: () => sessionId,
    nativeCheck: options.nativeCheck,
  });
  return { service, ctx, config, warns };
}
