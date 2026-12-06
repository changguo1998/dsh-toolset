/**
 * 语法检查: cParse 优先, 语言原生退化, 两种都不可用时放过并告警一次(第 5 节第 1 条、
 * 第 7 节第 2 项)。
 *
 * 职责: 把「这段脚本能否被解释器解析」收敛成一个三态结果(通过 / 语法错 / 检查不可用);
 *   cParse 报 `parse-error` 即判语法错; 其余原因(语法包缺失、语言不认识、空输入)退化到
 *   语言原生检查: bash 走 `bash -n`(stdin)、python 走 `include ast` 编译检查(stdin)、node
 *   写临时文件后走 `node --check`。原生检查本身要用的解释器就是本次执行将要用的那个。
 * 边界: 只读语法、不执行脚本正文; 临时文件用完即删; 不可用时不抛错, 由调用方告警并照常执行。
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CParse } from "@dsh-toolset/c-parse";

import { languageLabel, type RunLanguage } from "./languages.ts";

/** 原生检查超时(毫秒): 语法检查不该把执行面拖住。 */
const NATIVE_CHECK_TIMEOUT_MS = 20000;

/** python 编译检查脚本(读 stdin, 只解析不执行)。 */
const PYTHON_CHECK_SCRIPT = "import ast, sys; ast.parse(sys.stdin.read())";

/** 语法检查结果: 三态。 */
export type SyntaxOutcome =
  | { readonly status: "ok" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "unavailable"; readonly reason: string };

/** 原生检查结果。 */
export type NativeCheckOutcome =
  | { readonly status: "ok" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "unavailable"; readonly reason: string };

/** 原生检查器(用例可注入, 缺省用真实解释器)。 */
export type NativeChecker = (request: {
  readonly language: RunLanguage;
  readonly interpreter: string;
  readonly script: string;
}) => NativeCheckOutcome;

/** cParse 的 `structure` 返回里与语法检查有关的字段。 */
interface StructureProbe {
  readonly reason?: string | undefined;
}

/** 取本次语言对应的 cParse 方言名。 */
function parseLanguageOf(language: RunLanguage): string {
  switch (language) {
    case "bash":
      return "shell";
    case "python":
      return "py";
    case "node":
      return "js";
  }
}

/** 原生检查: 按语言分派。 */
function runNativeCheck(request: {
  readonly language: RunLanguage;
  readonly interpreter: string;
  readonly script: string;
}): NativeCheckOutcome {
  switch (request.language) {
    case "bash":
      return checkViaStdin([request.interpreter, "-n"], request.script);
    case "python":
      return checkViaStdin(
        [request.interpreter, "-c", PYTHON_CHECK_SCRIPT],
        request.script,
      );
    case "node":
      return checkNodeFile(request.interpreter, request.script);
  }
}

/** 取 spawnSync 的错误码(取不到回空串)。 */
function errorCodeOf(error: Error | undefined): string {
  if (error === undefined) return "";
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === "string" ? code : "";
}

/** 经 stdin 跑一次检查命令。 */
function checkViaStdin(
  args: readonly string[],
  script: string,
): NativeCheckOutcome {
  const [command, ...rest] = args;
  if (command === undefined) {
    return { status: "unavailable", reason: "检查命令为空" };
  }
  const result = spawnSync(command, [...rest], {
    input: script,
    timeout: NATIVE_CHECK_TIMEOUT_MS,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (errorCodeOf(result.error) === "ENOENT") {
    return { status: "unavailable", reason: `解释器不可执行: ${command}` };
  }
  if (result.status === 0) return { status: "ok" };
  const detail = (result.stderr ?? "").trim();
  return { status: "error", message: detail === "" ? "检查未通过" : detail };
}

/** node 需要文件才能 `--check`: 写临时文件, 用完即删。 */
function checkNodeFile(
  interpreter: string,
  script: string,
): NativeCheckOutcome {
  const looksEsm = /^\s*(?:import|export)\b/m.test(script);
  const extension = looksEsm ? ".mjs" : ".cjs";
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "dsh-c-run-check-"));
    const file = join(dir, `script${extension}`);
    writeFileSync(file, script, { mode: 0o600 });
    const result = spawnSync(interpreter, ["--check", file], {
      timeout: NATIVE_CHECK_TIMEOUT_MS,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (errorCodeOf(result.error) === "ENOENT") {
      return {
        status: "unavailable",
        reason: `解释器不可执行: ${interpreter}`,
      };
    }
    if (result.status === 0) return { status: "ok" };
    const detail = (result.stderr ?? "").trim();
    return { status: "error", message: detail === "" ? "检查未通过" : detail };
  } catch (error) {
    return {
      status: "unavailable",
      reason: `临时文件不可写: ${String(error)}`,
    };
  } finally {
    if (dir !== undefined) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // 临时区清理失败不影响检查结论。
      }
    }
  }
}

/** 截短检查器原文(回执一行足够)。 */
function shorten(detail: string): string {
  const firstLine = detail.split("\n")[0]?.trim() ?? "";
  return firstLine.length > 200 ? `${firstLine.slice(0, 200)}…` : firstLine;
}

/**
 * 检查语法。
 *
 * 返回三态: 通过、语法错(带一行原因)、不可用(带一行原因);
 * 不抛错、不执行脚本正文。
 */
export async function checkSyntax(options: {
  readonly language: RunLanguage;
  readonly script: string;
  readonly interpreter: string;
  readonly parse: CParse | undefined;
  readonly native?: NativeChecker | undefined;
}): Promise<SyntaxOutcome> {
  const { language, script, interpreter, parse } = options;
  const native = options.native ?? runNativeCheck;

  // 一级: cParse
  if (parse !== undefined) {
    let reason: string | undefined;
    try {
      const structure = await parse.structure({
        text: script,
        language: parseLanguageOf(language),
        kind: "symbols",
      });
      reason = (structure as StructureProbe).reason;
    } catch {
      reason = "grammar-unavailable";
    }
    if (reason === undefined) return { status: "ok" };
    if (reason === "parse-error") {
      return {
        status: "error",
        message: `c-run: 语法检查未通过(${languageLabel(language)}): cParse 报语法错`,
      };
    }
    // 其余原因走原生检查
  }

  // 二级: 语言原生检查
  const outcome = native({ language, interpreter, script });
  if (outcome.status === "ok") return { status: "ok" };
  if (outcome.status === "error") {
    return {
      status: "error",
      message: `c-run: 语法检查未通过(${languageLabel(language)}): ${shorten(outcome.message)}`,
    };
  }
  return { status: "unavailable", reason: outcome.reason };
}
