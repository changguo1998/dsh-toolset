// TUI/src/app/runtime/slash.ts — slash 行的三段落路由（本地 → 宿主命令表 → fail-close）
//
// 顺序固定且 fail-close：`/` 开头的行**绝不**走 `agent.followup`（模型不该看到命令文本）。
//   1. 本地界面命令目录命中 → 本地执行；
//   2. 未命中 → 宿主命令表（`ctx.get("commands").execute`，由 `c-command` 登记命令并路由）；
//   3. 宿主侧未解析 / 服务不可用 / 执行抛错 → 提示未知命令（输入区状态置失败）。
// 宿主回执的 `text` 直接进会话区 notice；`kind: "error"` 按失败色。

import type { NoticeTone } from "../adapter/types.ts";
import type { HostCommandResult } from "../adapter/host-command.ts";
import type { LocalReceipt } from "./local-commands.ts";

/** 路由结论（测试与回执断言用）。 */
export type SlashOutcome = "local" | "host" | "unknown";

/** 路由依赖：三段各给一个出口，本模块只做顺序与降级。 */
export interface SlashRouteDeps {
  /** 本地界面命令（未命中回 `undefined`） */
  runLocal(line: string): LocalReceipt | undefined;
  /** 宿主命令表（服务不可用 / 未命中回 `undefined`；可同步返回） */
  runHost(line: string): Promise<HostCommandResult | undefined> | undefined;
  /** 输入区状态色（本地或宿主成功 = success，未知命令 = failure） */
  setInputStatus(status: "success" | "failure"): void;
  /** 提示（fail-close 与宿主回执文案都走这里） */
  notice(text: string, tone?: NoticeTone): void;
}

/** 是否 slash 行：以 `/` 开头即算（名字不合法也按 slash 处理，仍 fail-close 不发给模型）。 */
export function isSlashLine(text: string): boolean {
  return text.startsWith("/");
}

/** 命令名（去前导 `/`）；名字不合法回 `undefined`。 */
export function slashCommandName(line: string): string | undefined {
  return /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/i.exec(line)?.[1]?.toLowerCase();
}

/**
 * 派发一条 slash 行（调用方已 trim、已清空输入区）。
 *
 * 返回结论供测试断言；界面副作用（提示、输入区状态色）全在 `deps` 里。
 */
export async function dispatchSlashLine(
  line: string,
  deps: SlashRouteDeps,
): Promise<SlashOutcome> {
  const local = deps.runLocal(line);
  if (local !== undefined) {
    deps.setInputStatus(local.kind === "success" ? "success" : "failure");
    return "local";
  }
  let host: HostCommandResult | undefined;
  try {
    host = await deps.runHost(line);
  } catch (error) {
    host = {
      kind: "error",
      text: `命令执行失败：${String(error instanceof Error ? error.message : error)}`,
    };
  }
  if (host === undefined) {
    // 语法或命令名在宿主命令表里也没解析：fail-close，绝不当用户消息发出
    deps.setInputStatus("failure");
    deps.notice(
      `未知命令：${line}（/help 查看可用命令；该行未发给模型）`,
      "error",
    );
    return "unknown";
  }
  const text = host.text ?? "";
  if (host.kind === "error") {
    deps.setInputStatus("failure");
    if (text !== "") deps.notice(text, "error");
    return "host";
  }
  deps.setInputStatus("success");
  if (text !== "") deps.notice(text, "info");
  return "host";
}
