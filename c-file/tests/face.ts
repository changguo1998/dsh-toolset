/**
 * c-file 用例的公共假件：假 cParse / cTool / cPath / ctx, 临时目录与 stderr 捕获。
 *
 * 职责: 让用例不起宿主进程就能跑通三个工具的全链 —— 解析面按脚本回放（记录调用参数,
 *   可抛错）, 工具面记录登记与注销, 路径面按表回项目目录或抛错; 另给临时目录（仓库根
 *   `tmp/` 下, 用例结束清理）与 stderr 行捕获（断言「告警一次」用）。
 * 边界: 只服务本包用例; 不模拟宿主执行管线与真实语法解析。
 * 口径: 假解析面的缺省行为对齐 c-parse 的公开约定 —— 给了 `language` 就返回归一后的
 *   方言（配合 `text: ""` 用来归一别名）, 给了 `path` 按扩展名猜方言。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  CParseLike,
  CPathLike,
  ParseInputLike,
  ParseLanguageResultLike,
  ParseStructureInputLike,
  ParseStructureResultLike,
  ParseTargetsResultLike,
  ToolFaceLike,
  ToolHandleLike,
  ToolRegistrationLike,
} from "../src/types.ts";

/** 包目录与仓库根（临时目录落在仓库根 `tmp/` 下）。 */
export const PACKAGE_ROOT = fileURLToPath(new URL("../", import.meta.url));
export const REPO_ROOT = resolve(PACKAGE_ROOT, "..");

/** 方言别名（只覆盖用例用到的几个, 行为对齐 c-parse 的归一）。 */
const ALIASES: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  js: "js",
  javascript: "js",
  py: "py",
  python: "py",
  md: "md",
  markdown: "md",
  yaml: "yaml",
  yml: "yaml",
};

/** 扩展名 → 方言（缺省回 `unknown`）。 */
const EXTENSIONS: Record<string, string> = {
  ".ts": "ts",
  ".js": "js",
  ".py": "py",
  ".md": "md",
  ".yml": "yaml",
  ".yaml": "yaml",
};

/** 按扩展名猜方言。 */
export function languageOfPath(path: string): string {
  return EXTENSIONS[extname(path).toLowerCase()] ?? "unknown";
}

/** 假解析面的脚本：给函数就按函数回, 不给按缺省回。 */
export interface ParseScript {
  readonly detect?: (input: ParseInputLike) => ParseLanguageResultLike;
  readonly structure?: (
    input: ParseStructureInputLike,
  ) => ParseStructureResultLike;
  readonly targets?: (
    input: ParseInputLike & { readonly symbol: string },
  ) => ParseTargetsResultLike;
}

/** 假 cParse: 记录每次调用, 按脚本回放（脚本抛错即抛错）。 */
export class FakeParse implements CParseLike {
  /** `detectLanguage` 的调用参数（按序）。 */
  readonly detectCalls: ParseInputLike[] = [];
  /** `structure` 的调用参数（按序）。 */
  readonly structureCalls: ParseStructureInputLike[] = [];
  /** `extractTargets` 的调用参数（按序）。 */
  readonly targetCalls: Array<ParseInputLike & { readonly symbol: string }> =
    [];
  /** 回放脚本（可在用例中途换）。 */
  script: ParseScript;

  constructor(script: ParseScript = {}) {
    this.script = script;
  }

  async detectLanguage(
    input: ParseInputLike,
  ): Promise<ParseLanguageResultLike> {
    this.detectCalls.push(input);
    if (this.script.detect !== undefined) return this.script.detect(input);
    if (input.language !== undefined) {
      const normalized = ALIASES[input.language.toLowerCase()];
      return {
        language: normalized ?? input.language.toLowerCase(),
        confidence: 1,
      };
    }
    if (input.path !== undefined)
      return { language: languageOfPath(input.path), confidence: 0.9 };
    return { language: "unknown", confidence: 0 };
  }

  async structure(
    input: ParseStructureInputLike,
  ): Promise<ParseStructureResultLike> {
    this.structureCalls.push(input);
    if (this.script.structure !== undefined)
      return this.script.structure(input);
    const language =
      input.language === undefined
        ? languageOfPath(input.path ?? "")
        : (ALIASES[input.language.toLowerCase()] ?? "unknown");
    return { language, kind: input.kind ?? "symbols", nodes: [] };
  }

  async extractTargets(
    input: ParseInputLike & { readonly symbol: string },
  ): Promise<ParseTargetsResultLike> {
    this.targetCalls.push(input);
    if (this.script.targets !== undefined) return this.script.targets(input);
    return { language: languageOfPath(input.path ?? ""), targets: [] };
  }
}

/** 假 cTool: 记录登记与注销, 可造登记抛错。 */
export class FakeToolFace implements ToolFaceLike {
  /** 已登记的声明（按登记序）。 */
  readonly registrations: ToolRegistrationLike[] = [];
  /** 已注销的工具名（按注销序）。 */
  readonly disposed: string[] = [];
  /** 故障开关: `register` 一律抛错。 */
  failRegister = false;

  register(registration: ToolRegistrationLike): ToolHandleLike {
    if (this.failRegister) throw new Error("fake: register 拒绝（用例造）");
    this.registrations.push(registration);
    return {
      name: registration.name,
      dispose: (): void => {
        this.disposed.push(registration.name);
        const index = this.registrations.indexOf(registration);
        if (index >= 0) this.registrations.splice(index, 1);
      },
    };
  }

  /** 按名取登记声明。 */
  get(name: string): ToolRegistrationLike | undefined {
    return this.registrations.find((item) => item.name === name);
  }
}

/** 假 cPath: 按会话 id 回项目目录, 可造抛错。 */
export class FakePath implements CPathLike {
  /** 会话 id → 项目目录。 */
  readonly cwds = new Map<string, string>();
  /** 故障开关: `projectCwd` 一律抛错。 */
  fail = false;

  async projectCwd(sessionId: string): Promise<string> {
    if (this.fail) throw new Error("fake: projectCwd 拒绝（用例造）");
    const cwd = this.cwds.get(sessionId);
    if (cwd === undefined)
      throw new Error(`fake: 会话「${sessionId}」没有 header.cwd`);
    return cwd;
  }
}

/** 假插件 ctx: 服务面表加 `get` / `provide`。 */
export class FakeCtx {
  /** 服务面表。 */
  readonly services = new Map<string, unknown>();

  constructor(services: Record<string, unknown> = {}) {
    for (const [name, value] of Object.entries(services))
      this.services.set(name, value);
  }

  get(name: string): unknown {
    return this.services.get(name);
  }

  provide(name: string, value: unknown): void {
    this.services.set(name, value);
  }
}

/** stderr 捕获: 把 `process.stderr.write` 换成收集器。 */
export interface StderrCapture {
  /** 收到的行（按写入序）。 */
  readonly lines: string[];
  /** 复原 `process.stderr.write`。 */
  restore(): void;
}

/** 开始捕获 stderr。 */
export function captureStderr(): StderrCapture {
  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: unknown): boolean => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  return {
    lines,
    restore: (): void => {
      process.stderr.write = original;
    },
  };
}

/** 在仓库根 `tmp/` 下建一个临时目录（用例结束用 `removeTmp` 清理）。 */
export function makeTmpDir(prefix = "c-file-test-"): string {
  const base = join(REPO_ROOT, "tmp");
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

/** 在临时目录下写一个文件（自动建父目录）。 */
export function writeTmpFile(root: string, name: string, text: string): string {
  const full = join(root, name);
  mkdirSync(resolve(full, ".."), { recursive: true });
  writeFileSync(full, text, "utf8");
  return full;
}

/** 清理临时目录。 */
export function removeTmp(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
