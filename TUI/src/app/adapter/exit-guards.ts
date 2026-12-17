// TUI/src/app/adapter/exit-guards.ts — 退出守卫与重启交接契约（旧代 app/exit-guards.ts 同口径）
//
// 三件事：
//   1. 退出确认面板的合成 id 与选项文案（与旧代同名同序，便于真机对照）；
//   2. `Ctrl+C` 双击窗口与 `Ctrl+D` 判据常量；
//   3. 重启交接文件：路径取自环境变量（启动器声明），写入当前会话 id（0600）。

import { writeFileSync } from "node:fs";

/** 退出确认面板的合成 id（不进宿主应答链） */
export const EXIT_CONFIRM_PANEL_ID = "tui-exit-confirm";

/** 「取消」选项文案（默认高亮项） */
export const EXIT_CONFIRM_CANCEL_LABEL = "取消";
/** 「退出 dsh」选项文案 */
export const EXIT_CONFIRM_EXIT_LABEL = "退出 dsh";
/** 「清理并退出」选项文案（删本会话记录，不可恢复） */
export const EXIT_CONFIRM_CLEAN_LABEL = "清理并退出";
/** 「重启 dsh」选项文案（仅启动器声明交接文件时提供） */
export const EXIT_CONFIRM_RESTART_LABEL = "重启 dsh";

/** `Ctrl+C` 双击判定窗口（ms；旧代 `CTRL_C_DOUBLE_MS`） */
export const CTRL_C_DOUBLE_MS = 750;

/** 退出时空会话清理的最长等待（ms）：防会话服务挂起把退出卡死（旧代 5000ms 同口径）。 */
export const EXIT_CLEAN_TIMEOUT_MS = 5000;

/**
 * 重启交接文件路径（启动器经环境变量声明；缺省 / 空串 = 不支持重启）。
 * 兼容旧代 `DSH_RESTART_FILE`（在用启动器 `~/fff/config/aliases.d/10-ai.sh:132` 仍设旧名）
 * 与新名 `DSH_TUI_RESTART_FILE`；新名优先，旧名兜底，两者皆空视为无启动器。
 */
export function restartHandoffPath(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const next = env["DSH_TUI_RESTART_FILE"];
  if (next !== undefined && next !== "") return next;
  const legacy = env["DSH_RESTART_FILE"];
  return legacy === undefined || legacy === "" ? undefined : legacy;
}

/**
 * 写重启交接文件：当前活跃会话 id 单行（0600）。
 * 失败只返回错误文案（退出码 75 不变，启动器读不到会退回 `-c`）。
 */
export function writeRestartHandoff(
  path: string,
  sessionId: string,
): { ok: true } | { ok: false; reason: string } {
  if (sessionId === "")
    return { ok: false, reason: "无活跃会话，未写交接文件" };
  try {
    writeFileSync(path, `${sessionId}\n`, { mode: 0o600 });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** `Ctrl+D` 判据：输入区为空且不在忙（旧代另含「压缩中视为活跃」，新代 busy 已涵盖） */
export function canExitOnCtrlD(input: {
  inputText: string;
  busy: boolean;
}): boolean {
  return input.inputText === "" && !input.busy;
}
