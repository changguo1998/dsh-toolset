// TUI/src/app/runtime/status-queries.ts — 状态行数据源（时间 / cwd / git 摘要）
//
// 与旧代 `app/status.ts` 同口径原样移植：时间只到分钟；cwd 把家目录缩成 `~`；
// git 用 `status --porcelain --branch` 解析出「分支 ↑领先 ↓落后 +新增 ~修改 -删除」。
// 解析与格式化都是纯函数，便于单测；子进程调用用 execFile（不阻塞事件循环，1.5s 超时）。

/** 状态项查询器；git 为异步子进程调用，time/cwd 同步 */
export interface StatusQueries {
  time(): string;
  cwd(): string;
  git(): Promise<string> | string;
}

/** 家目录简写为 ~；非家目录下原样返回 */
export function shortenHome(path: string, home = process.env["HOME"]): string {
  if (home === undefined || home === "") return path;
  if (path === home) return "~";
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

/**
 * git 工作区状态摘要（**未暂存视角**：新增 / 修改 / 删除只统计工作区一侧，
 * 仅已 `git add` 暂存、工作区一致的改动不计入）。
 */
export interface GitStatusSummary {
  /** 当前分支名（detached / 未出生分支按 git 原文） */
  branch: string;
  /** 本地领先上游的提交数（无上游 = 0） */
  ahead: number;
  /** 本地落后上游的提交数（无上游 = 0） */
  behind: number;
  /** 未跟踪文件数（未暂存的新增） */
  added: number;
  /** 未暂存修改数（含类型变更 T / 重命名 R / 复制 C） */
  modified: number;
  /** 未暂存删除数 */
  deleted: number;
}

/**
 * 解析 `git status --porcelain --branch` 输出（纯函数）。
 * 无 `## ` 分支行（非仓库 / 异常输出）返回 null。
 * 工作区列（Y）语义：`??` = 未跟踪、`D` = 删除、`M`/`T`/`R`/`C` = 修改、`A` = 新增。
 */
export function parseGitStatus(stdout: string): GitStatusSummary | null {
  const lines = stdout.split("\n").filter((l) => l !== "");
  const branchLine = lines.find((l) => l.startsWith("## "));
  if (branchLine === undefined) return null;
  const body = branchLine.slice(3);
  // `main...origin/main [ahead 2, behind 1]` → head=`main...origin/main`、ab=`ahead 2, behind 1`
  const abMatch = /\[([^\]]*)\]$/.exec(body);
  const ab = abMatch?.[1] ?? "";
  const head = abMatch === null ? body : body.slice(0, abMatch.index);
  const branch = (head.split("...")[0] ?? "").trim();
  const ahead = Number(/ahead (\d+)/.exec(ab)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(ab)?.[1] ?? 0);
  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const line of lines) {
    if (line.startsWith("## ")) continue;
    if (line.startsWith("??")) {
      added += 1;
      continue;
    }
    if (line.length < 2) continue;
    // 只看工作区列（Y）；Y 为空格 = 仅暂存改动，不属「未暂存」不计
    const y = line[1] ?? "";
    if (y === "D") deleted += 1;
    else if (y === "M" || y === "T" || y === "R" || y === "C") modified += 1;
    else if (y === "A") added += 1;
  }
  return { branch, ahead, behind, added, modified, deleted };
}

/**
 * 摘要 → 状态行文本：`分支 ↑N ↓N +N ~N -N`（计数为 0 省略）。
 * 符号：`↑` 领先提交 / `↓` 落后提交 / `+` 未暂存新增 / `~` 未暂存修改 / `-` 未暂存删除。
 * 分支名为空 → `—` 占位。
 */
export function formatGitStatus(s: GitStatusSummary): string {
  if (s.branch === "") return "—";
  const parts = [s.branch];
  if (s.ahead > 0) parts.push(`↑${s.ahead}`);
  if (s.behind > 0) parts.push(`↓${s.behind}`);
  if (s.added > 0) parts.push(`+${s.added}`);
  if (s.modified > 0) parts.push(`~${s.modified}`);
  if (s.deleted > 0) parts.push(`-${s.deleted}`);
  return parts.join(" ");
}

/**
 * 读取 git 状态摘要文本：`main`（干净）/ `main ↑1 +2 ~3 -1` / `—`（非仓库或读取失败）。
 * 用 execFile 避免阻塞事件循环；超时 1500ms 防挂起。
 */
export function gitStatus(): Promise<string> {
  return new Promise((resolve) => {
    import("node:child_process")
      .then(({ execFile }) => {
        execFile(
          "git",
          ["status", "--porcelain", "--branch"],
          { timeout: 1500, encoding: "utf8" },
          (err, stdout) => {
            if (err) {
              resolve("—");
              return;
            }
            const parsed = parseGitStatus(stdout);
            resolve(parsed === null ? "—" : formatGitStatus(parsed));
          },
        );
      })
      .catch(() => resolve("—"));
  });
}

/** 默认查询器：time/cwd 同步，git 走子进程（异常时返回占位 `—`）；时间精确到分钟。 */
export function createProcessStatusQueries(): StatusQueries {
  return {
    time: () =>
      new Date().toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    cwd: () => shortenHome(process.cwd()),
    git: () => gitStatus(),
  };
}
