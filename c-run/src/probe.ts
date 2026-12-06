/**
 * 解释器探测与选择(第 2 节第 2 条七级规则)与进程内缓存。
 *
 * 职责: 按「显式配置 → 环境变量 → 工作目录 `.venv` → `uv` → 版本管理器 shim → PATH →
 *   常见绝对路径」逐级取首个可执行, 逐级记录探测痕迹; 本次未命中时不回落(前两级)或按序
 *   继续(其余); 解释器结果按「语言 + 绝对工作目录」入进程内 LRU(上限 32)。
 * 边界: 只读文件系统与 PATH, 不建 `.venv`、不改项目环境; `uv` 探测跑一次只读查询, 失败即
 *   回落; 不抛异常, 缺失由调用方转成 `c-run: 解释器缺失(...)`。
 */

import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import type { ResolvedCRunConfig } from "./config.ts";
import {
  ABSOLUTE_CANDIDATES,
  LANGUAGE_ENV_KEYS,
  PATH_CANDIDATES,
  VERSION_FILES,
  type RunLanguage,
} from "./languages.ts";

/** 一级探测痕迹。 */
export interface ProbeStep {
  /** 级别标识: config / env / venv / uv / version-manager / path / absolute。 */
  readonly level: string;
  /** 该级看的候选或命令。 */
  readonly target: string;
  /** 是否命中可执行文件。 */
  readonly hit: boolean;
}

/** 探测结果: 命中给路径, 未命中给逐级痕迹与原因。 */
export interface ProbeOutcome {
  readonly path: string | undefined;
  readonly steps: readonly ProbeStep[];
  /** 未命中的原因(`config-not-executable` / `env-not-executable` / `missing`)。 */
  readonly reason: string | undefined;
}

/** 解释器缓存的键。 */
function cacheKey(language: RunLanguage, cwd: string): string {
  return `${language}\u0000${cwd}`;
}

/** 解释器缓存(按最近最少用淘汰, 卸载清空)。 */
export class InterpreterCache {
  readonly #limit: number;
  readonly #entries = new Map<string, string>();

  constructor(limit = 32) {
    this.#limit = limit;
  }

  get(language: RunLanguage, cwd: string): string | undefined {
    const key = cacheKey(language, cwd);
    const hit = this.#entries.get(key);
    if (hit === undefined) return undefined;
    // 刷新最近使用次序
    this.#entries.delete(key);
    this.#entries.set(key, hit);
    return hit;
  }

  set(language: RunLanguage, cwd: string, path: string): void {
    const key = cacheKey(language, cwd);
    this.#entries.delete(key);
    this.#entries.set(key, path);
    while (this.#entries.size > this.#limit) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
  }

  size(): number {
    return this.#entries.size;
  }
}

/** 是否可执行文件。 */
export function isExecutableFile(path: string): boolean {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 在 PATH 里找可执行文件(找不到回 `undefined`)。 */
export function searchExecutable(
  name: string,
  pathValue: string,
): string | undefined {
  for (const dir of pathValue.split(delimiter)) {
    if (dir === "") continue;
    const candidate = join(dir, name);
    if (isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

/** 取第一个可执行候选(每个候选都记一条痕迹)。 */
function firstExecutable(
  level: string,
  candidates: readonly string[],
  steps: ProbeStep[],
): string | undefined {
  for (const candidate of candidates) {
    const hit = isExecutableFile(candidate);
    steps.push({ level, target: candidate, hit });
    if (hit) return candidate;
  }
  return undefined;
}

/** 工作目录 `.venv` 候选(仅 python, 第 4 级)。 */
function venvCandidates(cwd: string): string[] {
  return [
    join(cwd, ".venv", "bin", "python"),
    join(cwd, ".venv", "bin", "python3"),
  ];
}

/** `uv` 探测(仅 python, 第 5 级): 工作目录有 `pyproject.toml` / `uv.lock` 时跑一次只读查询。 */
function uvInterpreter(
  cwd: string,
  env: NodeJS.ProcessEnv,
  steps: ProbeStep[],
): string | undefined {
  const uv = searchExecutable("uv", env["PATH"] ?? "");
  const enabled =
    existsSync(join(cwd, "pyproject.toml")) || existsSync(join(cwd, "uv.lock"));
  if (uv === undefined || !enabled) {
    steps.push({
      level: "uv",
      target: `${uv ?? "uv(未在 PATH)"} / pyproject.toml|uv.lock ${enabled ? "有" : "无"}`,
      hit: false,
    });
    return undefined;
  }
  const result = spawnSync(
    uv,
    ["run", "--", "python", "-c", "import sys; print(sys.executable)"],
    {
      cwd,
      env,
      timeout: 20000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const firstLine = (result.stdout ?? "").split("\n")[0]?.trim() ?? "";
  const hit = result.status === 0 && isExecutableFile(firstLine);
  steps.push({
    level: "uv",
    target: hit ? firstLine : `${uv} run python(未取到路径)`,
    hit,
  });
  return hit ? firstLine : undefined;
}

/** 版本管理器 shim 目录(第 6 级)。 */
function shimDirs(language: RunLanguage, env: NodeJS.ProcessEnv): string[] {
  const home = homedir();
  const dirs: string[] = [];
  const miseRoot = env["MISE_DATA_DIR"];
  dirs.push(join(miseRoot ?? join(home, ".local", "share", "mise"), "shims"));
  dirs.push(join(home, ".asdf", "shims"));
  if (language === "python") {
    dirs.push(join(env["PYENV_ROOT"] ?? join(home, ".pyenv"), "shims"));
  }
  if (language === "node") {
    dirs.push(join(env["NVM_DIR"] ?? join(home, ".nvm"), "versions", "node"));
    dirs.push(join(home, ".volta", "bin"));
  }
  return dirs;
}

/** nvm 版本目录按版本号降序(取最高版本); 其余目录原样返回。 */
function versionedDirs(dir: string): string[] {
  try {
    const versions = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^v?\d+\./.test(entry.name))
      .map((entry) => entry.name)
      .sort((left, right) => compareVersions(right, left));
    return versions.map((version) => join(dir, version, "bin"));
  } catch {
    return [dir];
  }
}

/** 粗粒度版本比较(只用于 node 版本目录排序)。 */
function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .replace(/^v/, "")
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 版本管理器级候选(工作目录有版本文件时才启用)。 */
function versionManagerCandidates(
  language: RunLanguage,
  cwd: string,
  env: NodeJS.ProcessEnv,
): string[] {
  const enabled = VERSION_FILES[language].some((file) =>
    existsSync(join(cwd, file)),
  );
  if (!enabled) return [];
  const candidates: string[] = [];
  for (const dir of shimDirs(language, env)) {
    for (const realDir of versionedDirs(dir)) {
      for (const name of PATH_CANDIDATES[language]) {
        candidates.push(join(realDir, name));
      }
    }
  }
  return candidates;
}

/** 显式配置值。 */
function configuredPath(
  language: RunLanguage,
  config: ResolvedCRunConfig,
): string | undefined {
  switch (language) {
    case "bash":
      return config.bashPath;
    case "python":
      return config.pythonPath;
    case "node":
      return config.nodePath;
  }
}

/**
 * 解析解释器(逐级取首个命中, 命中即停)。
 *
 * 前两级(配置 / 环境变量)给了却不可执行时判缺失, 不回落; 其余级未命中继续下一级。
 */
export function resolveInterpreter(options: {
  readonly language: RunLanguage;
  readonly cwd: string;
  readonly config: ResolvedCRunConfig;
  readonly env: NodeJS.ProcessEnv;
}): ProbeOutcome {
  const { language, cwd, config, env } = options;
  const steps: ProbeStep[] = [];

  // 第 1 级: 显式配置
  const configured = configuredPath(language, config);
  if (configured !== undefined) {
    const hit = isExecutableFile(configured);
    steps.push({ level: "config", target: configured, hit });
    if (hit) {
      return { path: configured, steps, reason: undefined };
    }
    return { path: undefined, steps, reason: "config-not-executable" };
  }
  steps.push({ level: "config", target: "未给", hit: false });

  // 第 2 级: 环境变量覆盖(bash 显式入口不走本级, 见第 2 节第 2 条)
  if (language !== "bash") {
    const key = LANGUAGE_ENV_KEYS[language];
    const fromEnv = env[key]?.trim();
    if (fromEnv !== undefined && fromEnv !== "") {
      const hit = isExecutableFile(fromEnv);
      steps.push({ level: "env", target: `${key}=${fromEnv}`, hit });
      if (hit) return { path: fromEnv, steps, reason: undefined };
      return { path: undefined, steps, reason: "env-not-executable" };
    }
    steps.push({ level: "env", target: `${key} 未给`, hit: false });
  }

  if (language === "python") {
    // 第 3 级: 工作目录 `.venv`
    const venv = firstExecutable("venv", venvCandidates(cwd), steps);
    if (venv !== undefined) return { path: venv, steps, reason: undefined };

    // 第 4 级: `uv`
    const uv = uvInterpreter(cwd, env, steps);
    if (uv !== undefined) return { path: uv, steps, reason: undefined };
  }

  if (language !== "bash") {
    // 第 5 级: 版本管理器 shim
    const versioned = versionManagerCandidates(language, cwd, env);
    if (versioned.length > 0) {
      const hit = firstExecutable("version-manager", versioned, steps);
      if (hit !== undefined) return { path: hit, steps, reason: undefined };
    } else {
      steps.push({
        level: "version-manager",
        target: "无版本文件",
        hit: false,
      });
    }
  }

  // 第 6 级: PATH 候选
  const pathValue = env["PATH"] ?? "";
  for (const name of PATH_CANDIDATES[language]) {
    const found = searchExecutable(name, pathValue);
    steps.push({
      level: "path",
      target: found ?? `${name} 未在 PATH`,
      hit: found !== undefined,
    });
    if (found !== undefined) return { path: found, steps, reason: undefined };
  }

  // 第 7 级: 常见绝对路径
  const absolute = firstExecutable(
    "absolute",
    ABSOLUTE_CANDIDATES[language],
    steps,
  );
  if (absolute !== undefined)
    return { path: absolute, steps, reason: undefined };

  return { path: undefined, steps, reason: "missing" };
}

/** 把探测痕迹渲染成一行(错误文案用)。 */
export function renderProbeSteps(steps: readonly ProbeStep[]): string {
  return steps
    .map(
      (step) =>
        `${step.level}:${step.target}${step.hit ? "(命中)" : "(未命中)"}`,
    )
    .join(" → ");
}
