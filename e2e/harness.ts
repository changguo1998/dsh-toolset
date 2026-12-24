/**
 * e2e 夹具（子进程形态）：在临时 `DSH_HOME` 里装配真宿主 profile，并用伪终端跑起 TUI。
 *
 * 做法：把仓内 `profiles/<名字>/` 的清单复制到临时 home（`link:../../x` 重写成仓内绝对路径），
 * 用独立 pnpm store 装依赖（不污染根工作区），再用 `script -qec` 起 PTY 跑 `dsh`：
 * 用例按时间点向 stdin 写提示与按键，最后从捕获的屏幕文本里断言。
 *
 * 边界：只覆盖「需要真宿主 + 真模型」的场景；不需要模型的结构断言放各包的 `tests/`。
 * 依赖：`dsh` 在 PATH 上、`script`（util-linux）、`redis-server`（c-sync）、`herdr`（c-spawn）、
 * 以及 `TOLLGATE_API_KEY`（模型网关凭据；缺省时相关用例跳过）。
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

/** 仓库根（e2e/ 的上一级）。 */
export const ROOT = resolve(import.meta.dirname, "..");

/** 临时物根（`tmp/` 已被 .gitignore 忽略）。 */
export const TMP = join(ROOT, "tmp", "e2e");

/** 被测 profile 名（仓内 `profiles/<名字>/`）。 */
export const PROFILE = process.env["E2E_PROFILE"] ?? "new-gen-batch7";

/** 模型网关凭据是否就位（缺省时需模型的用例跳过）。 */
export function hasModelKey(): boolean {
  const key = process.env["TOLLGATE_API_KEY"];
  return key !== undefined && key !== "";
}

/** 模型与插件覆盖层：模型路由（tg/ds41f）+ provider 段 + 审批链需要 c-run ask。 */
export function writeModelPatch(): string {
  const path = join(TMP, "model.patch.yml");
  mkdirSync(TMP, { recursive: true });
  const body = [
    "# e2e 覆盖层：模型路由与审批模式（不含真实凭据，key 走环境变量）",
    "- id: c-run",
    "  config:",
    "    approval: ask",
    "",
    "- id: agent-default-model",
    "  config:",
    "    provider: tg",
    "    model: ds41f",
    "    reasoningEffort: low",
    "",
    "- id: llm-pi-ai",
    "  config:",
    "    providers:",
    "      tg:",
    "        api: openai-completions",
    "        apiKeyEnv: TOLLGATE_API_KEY",
    "        baseURL: http://127.0.0.1:8787/v1",
    "        reasoning: max",
    "        compat:",
    "          supportsDeveloperRole: false",
    // 宿主 0.2.2 起，provider 的模型必须显式声明（catalog 不描述 tg 路由）
    "        models:",
    "          - id: ds41f",
    "            contextWindow: 1000000",
    "            maxTokens: 393216",
    "            reasoningEfforts:",
    "              'off': none",
    "              high: high",
    "              low: low",
    "              max: max",
    "",
  ].join("\n");
  writeFileSync(path, body, "utf8");
  return path;
}

/**
 * 准备临时 home 里的 profile（幂等）：清单重写 + 依赖安装。
 *
 * @returns 临时 `DSH_HOME`；`ok: false` 时 `reason` 说明前置缺失
 */
export function prepareHome():
  { ok: true; home: string } | { ok: false; reason: string } {
  const home = process.env["E2E_DSH_HOME"] ?? join(TMP, "dsh-home");
  const src = join(ROOT, "profiles", PROFILE);
  if (!existsSync(join(src, "package.json"))) {
    return { ok: false, reason: `profile 不存在：${src}` };
  }
  const target = join(home, "profiles", PROFILE);
  const ready = join(target, "node_modules");
  if (existsSync(ready)) return { ok: true, home };
  mkdirSync(target, { recursive: true });
  const manifest = readFileSync(join(src, "package.json"), "utf8").replaceAll(
    "link:../../",
    `link:${ROOT}/`,
  );
  writeFileSync(join(target, "package.json"), manifest, "utf8");
  for (const extra of ["cordis.patch.yml", "pnpm-workspace.yaml"]) {
    const from = join(src, extra);
    if (existsSync(from)) {
      writeFileSync(join(target, extra), readFileSync(from));
    }
  }
  const install = spawnSync(
    "pnpm",
    [
      "--dir",
      target,
      "install",
      "--ignore-workspace",
      "--store-dir",
      join(TMP, "pnpm-store"),
    ],
    { encoding: "utf8", timeout: 10 * 60 * 1000 },
  );
  if (install.status !== 0) {
    return {
      ok: false,
      reason: `profile 依赖安装失败：${install.stderr?.slice(-400) ?? ""}`,
    };
  }
  return { ok: true, home };
}

/** 一段按时间点投递的输入：`atMs` 起写 `text`（`key` 非空时再发一次按键）。 */
export interface InputStep {
  readonly atMs: number;
  readonly text?: string;
  /** `enter` / `ctrl-d` / `esc` / 审批与问答面板的单键答复。 */
  readonly key?: "enter" | "ctrl-d" | "ctrl-c" | "1" | "2" | "y" | "n" | "esc";
  /** 等到屏幕输出出现该固定文本后再投递（异步 UI 面板用；等待上限见 `awaitTimeoutMs`）。 */
  readonly awaitText?: string;
  /** 等待 `awaitText` 的上限（毫秒，缺省 120000）。 */
  readonly awaitTimeoutMs?: number;
}

/** 跑一次 TUI 的入参。 */
export interface RunTuiOptions {
  /** 等待首帧的上限（毫秒）。 */
  readonly totalMs: number;
  readonly steps?: readonly InputStep[];
  /** 追加的 `--patch` 路径。 */
  readonly patch?: string | undefined;
  /** 起会话参数（如 `-c`）。 */
  readonly args?: readonly string[];
  /** 落盘名（给了就把捕获文本写到 `tmp/e2e/<name>.log`，失败时便于复盘）。 */
  readonly dumpAs?: string | undefined;
}

/** 控制字节映射（与 TUI 的按键解码一致）。 */
const KEY_BYTES: Record<NonNullable<InputStep["key"]>, string> = {
  enter: "\r",
  "ctrl-d": "\u0004",
  "ctrl-c": "\u0003",
  "1": "1",
  "2": "2",
  y: "y",
  n: "n",
  esc: "\u001b",
};

/** shell 单引号转义。 */
function shq(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/**
 * e2e 子进程环境：在 `process.env` 之上叠加覆盖，并清掉 herdr 握手变量。
 * 否则在 herdr 面板内跑 e2e 时，被测 TUI 会继承当前 pane 的握手信息并把状态上报到真实面板。
 */
function e2eChildEnv(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides };
  for (const key of ["HERDR_ENV", "HERDR_SOCKET_PATH", "HERDR_PANE_ID"]) {
    delete env[key];
  }
  return env;
}

/**
 * 起一次 TUI 并捕获屏幕文本。
 *
 * 输入按 `steps` 的分秒投递到 PTY 的 stdin；`totalMs` 到点后杀掉进程。
 *
 * @returns 捕获的原始屏幕文本（含 ANSI）与去 ANSI 的纯文本、以及是否超时被杀
 */
export function runTui(options: RunTuiOptions): {
  output: string;
  text: string;
  timedOut: boolean;
} {
  const prepared = prepareHome();
  if (!prepared.ok) throw new Error(prepared.reason);
  const patch = options.patch ?? writeModelPatch();
  const args = (options.args ?? []).join(" ");
  const command = [
    "env",
    `DSH_HOME=${shq(prepared.home)}`,
    "dsh",
    "--profile",
    PROFILE,
    "--patch",
    shq(patch),
    args,
  ]
    .filter((part) => part !== "")
    .join(" ");

  // 输入脚本：按时间点 sleep 后写文本 / 按键
  const steps = [...(options.steps ?? [])].sort((a, b) => a.atMs - b.atMs);
  // `script` 的 typescript 文件：既留作现场，也供 `awaitText` 轮询屏幕输出
  const screenFile = dumpPath(
    `.script-${process.pid}-${options.dumpAs ?? "run"}.typescript`,
  );
  rmSync(screenFile, { force: true });
  let elapsed = 0;
  const feeders: string[] = [];
  for (const step of steps) {
    const wait = Math.max(0, step.atMs - elapsed);
    elapsed += wait;
    const parts: string[] = [];
    if (wait > 0) parts.push(`sleep ${(wait / 1000).toFixed(2)}`);
    if (step.awaitText !== undefined) {
      const tries = Math.max(
        1,
        Math.ceil((step.awaitTimeoutMs ?? 120_000) / 500),
      );
      parts.push(
        `i=0; while [ "$i" -lt ${tries} ]; do grep -qF ${shq(step.awaitText)} ${shq(screenFile)} 2>/dev/null && break; sleep 0.5; i=$((i+1)); done; sleep 0.5`,
      );
    }
    if (step.text !== undefined) {
      parts.push(`printf '%s' ${shq(step.text)}`);
    }
    if (step.key !== undefined) {
      parts.push(`printf ${shq(KEY_BYTES[step.key])}`);
    }
    if (parts.length > 0) feeders.push(parts.join("; "));
  }
  const feeder = feeders.length === 0 ? "sleep 1" : feeders.join("; ");

  const shell = `( ${feeder} ) | script -qec ${shq(command)} ${shq(screenFile)}`;
  const run = spawnSync(
    "timeout",
    [String(Math.ceil(options.totalMs / 1000) + 5), "sh", "-c", shell],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: e2eChildEnv({
        // 本地网关不走代理：宿主把 all_proxy 当 SOCKS 时会拒绝并把请求发不出去
        ALL_PROXY: "",
        all_proxy: "",
        HTTP_PROXY: "",
        http_proxy: "",
        HTTPS_PROXY: "",
        https_proxy: "",
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
        TERM: "xterm-256color",
        COLUMNS: "120",
        LINES: "30",
      }),
    },
  );
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const code = run.status ?? 0;
  const text = stripAnsi(output);
  // 落盘：真宿主行为不可复现时的唯一现场证据（`tmp/` 已被 .gitignore 忽略）
  if (options.dumpAs !== undefined) {
    writeFileSync(dumpPath(`${options.dumpAs}.log`), `${text}\n`, "utf8");
    writeFileSync(dumpPath(`${options.dumpAs}.ansi.log`), output, "utf8");
  }
  return { output, text, timedOut: code === 124 };
}

/** 去掉 ANSI 控制序列（断言按纯文本匹配，避免转义把一行里的词拆开）。 */
export function stripAnsi(text: string): string {
  // CSI / OSC / 单字符控制序列
  return text
    .replaceAll(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replaceAll(/\u001B\][^\u0007]*\u0007/g, "");
}

/** 从仓库根算起的可读路径（用例失败时贴出来）。 */
export function dumpPath(name: string): string {
  const path = join(TMP, name);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}
