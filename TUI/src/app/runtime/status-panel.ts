// TUI/src/app/runtime/status-panel.ts — 通用状态选项面板（`/policy`、`/permission`）
//
// 面板本体在 `components/StatusPanel.ts`（单列选项 + 预选星号），本文件只决定「列什么」与
// 「怎么提交」：`↑/↓` 移焦点、`空格` 预选（再按取消）、`Enter` 提交（无预选回退焦点行）并关闭、
// `Esc` 取消。提交后按面板 kind 走两条写路径：
//   - policy：宿主 `ctx.approval.setPolicy(agent, ask|never)`；
//   - permission：转发宿主 `/permission <预设名>`（宿主校验预设名并写 sandbox/审批两档）。

import type { KeyEvent } from "../../renderer/index.ts";
import type { PermissionCatalogRead } from "../adapter/host-policy.ts";
import type { NoticeTone } from "../adapter/types.ts";
import type { AppState, StatusPanelState } from "../state.ts";
import type { StateAction } from "../state.ts";

/** `/policy` 面板（两态）：当前值来自 7b-1 已接的 `approval-policy` 状态字段（未知则无预选）。 */
export function policyStatusPanel(
  current: "ask" | "never" | undefined,
): StatusPanelState {
  return {
    kind: "policy",
    title: "/policy 审批策略",
    options: [
      { id: "ask", label: "ask", desc: "（每次工具调用询问）" },
      // never = 不弹审批面板；需要审批的调用由宿主短路为 rejected，不是自动放行
      {
        id: "never",
        label: "never",
        desc: "（不弹审批面板；需审批的调用直接拒绝）",
      },
    ],
    index: 0,
    selected: current ?? null,
  };
}

/** `/permission` 面板：选项 = 宿主预设目录；当前预设名作预选（读不到则无预选）。 */
export function permissionStatusPanel(
  catalog: PermissionCatalogRead,
): StatusPanelState {
  return {
    kind: "permission",
    title: "/permission 权限预设",
    options: catalog.options.map((option) => ({
      id: option.id,
      ...(option.label === undefined ? {} : { label: option.label }),
      ...(option.desc === undefined ? {} : { desc: option.desc }),
    })),
    index: 0,
    selected: catalog.current === "" ? null : catalog.current,
  };
}

/** 状态面板的副作用出口（App 注入）。 */
export interface StatusPanelHost {
  getState(): AppState;
  dispatch(action: StateAction): void;
  /** 写宿主审批策略；服务不可用 / 写入失败抛错 */
  setApprovalPolicy(policy: "ask" | "never"): Promise<void>;
  /** 转发一条宿主命令（`/permission <名>` 的写路径；服务不可用由 App 侧告警） */
  forwardHostCommand(line: string): void;
  notice(text: string, tone?: NoticeTone): void;
}

/** 策略两态的提示文案（/policy 面板提交与带参直写共用，两处口径一致）。 */
export function policyNotice(policy: "ask" | "never"): string {
  return policy === "ask"
    ? "审批策略：ask（每次工具调用询问）"
    : "审批策略：never（不弹审批面板；需审批的调用直接拒绝）";
}

/**
 * 提交面板：取预选（无预选回退焦点行）→ 先关面板 → 按 kind 写路径应用。
 * 写失败只提示，不回滚面板（宿主侧未改，重新打开即可看到真实当前值）。
 */
export async function commitStatusPanel(host: StatusPanelHost): Promise<void> {
  const panel = host.getState().statusPanel;
  if (panel === null) return;
  const id = panel.selected ?? panel.options[panel.index]?.id;
  host.dispatch({ type: "status-panel-close" });
  if (id === undefined || id === "") return;
  if (panel.kind === "permission") {
    host.forwardHostCommand(`/permission ${id}`);
    return;
  }
  if (id !== "ask" && id !== "never") return;
  try {
    await host.setApprovalPolicy(id);
    host.notice(policyNotice(id), "success");
  } catch (error) {
    host.notice(
      `审批策略服务不可用：${String(error instanceof Error ? error.message : error)}`,
      "warn",
    );
  }
}

/** 状态面板按键入口（面板打开时由 `runtime/keys.ts` 分派进来）。 */
export function handleStatusPanelKey(
  key: KeyEvent,
  host: StatusPanelHost,
): void {
  if (host.getState().statusPanel === null) return;
  switch (key.name) {
    case "up":
      host.dispatch({ type: "status-panel-move", delta: -1 });
      return;
    case "down":
      host.dispatch({ type: "status-panel-move", delta: 1 });
      return;
    case " ":
    case "space":
      host.dispatch({ type: "status-panel-select" });
      return;
    case "enter":
      void commitStatusPanel(host);
      return;
    case "escape":
      host.dispatch({ type: "status-panel-close" });
      return;
    default:
      // 其余键吞掉（不落入输入区）
      return;
  }
}
