/**
 * 可执行语言归一、解释器参数与候选表。
 *
 * 职责: 把调用方给的语言名(含别名)归一到 `bash` / `python` / `node` 三种, 给出各语言的
 *   解释器参数(脚本正文一律经 stdin, 不落临时脚本)、环境变量覆盖键、PATH 候选名与常见
 *   绝对路径候选。
 * 边界: 只做纯映射, 不探可执行文件、不读环境、不起子进程(探测归 `probe.ts`)。
 */

/** 可执行语言。 */
export type RunLanguage = "bash" | "python" | "node";

/** 语言别名表(键为小写; 未命中的一律视为不支持)。 */
const LANGUAGE_ALIASES: Readonly<Record<string, RunLanguage>> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  shellscript: "bash",
  python: "python",
  py: "python",
  python3: "python",
  node: "node",
  nodejs: "node",
  js: "node",
  javascript: "node",
};

/** 语言归一: 接受别名与小写化, 不支持的写法回 `undefined`。 */
export function normalizeLanguage(value: unknown): RunLanguage | undefined {
  if (typeof value !== "string") return undefined;
  return LANGUAGE_ALIASES[value.trim().toLowerCase()];
}

/** 解释器参数: 脚本正文经 stdin 投递(`bash -s` / `python -u -` / `node -`)。 */
export function interpreterArgs(language: RunLanguage): readonly string[] {
  switch (language) {
    case "bash":
      return ["-s"];
    case "python":
      return ["-u", "-"];
    case "node":
      return ["-"];
  }
}

/** 环境变量覆盖键(第 2 节第 2 条第 2 级)。 */
export const LANGUAGE_ENV_KEYS: Readonly<Record<RunLanguage, string>> = {
  bash: "C_RUN_BASH",
  python: "C_RUN_PYTHON",
  node: "C_RUN_NODE",
};

/** PATH 候选名(按序取首个命中)。 */
export const PATH_CANDIDATES: Readonly<Record<RunLanguage, readonly string[]>> =
  {
    bash: ["bash"],
    python: ["python3", "python"],
    node: ["node"],
  };

/** 常见绝对路径候选(第 2 节第 2 条第 7 级)。 */
export const ABSOLUTE_CANDIDATES: Readonly<
  Record<RunLanguage, readonly string[]>
> = {
  bash: ["/bin/bash", "/usr/bin/bash", "/usr/local/bin/bash"],
  python: [
    "/usr/bin/python3",
    "/usr/local/bin/python3",
    "/opt/homebrew/bin/python3",
  ],
  node: ["/usr/bin/node", "/usr/local/bin/node", "/opt/homebrew/bin/node"],
};

/** 版本管理器启用与否按工作目录里的版本文件判(第 2 节第 2 条第 5 级)。 */
export const VERSION_FILES: Readonly<Record<RunLanguage, readonly string[]>> = {
  bash: [],
  python: [".python-version"],
  node: [".node-version", ".nvmrc"],
};

/** 语言的中文标签(错误文案与说明用)。 */
export function languageLabel(language: RunLanguage): string {
  switch (language) {
    case "bash":
      return "bash";
    case "python":
      return "python";
    case "node":
      return "node";
  }
}
