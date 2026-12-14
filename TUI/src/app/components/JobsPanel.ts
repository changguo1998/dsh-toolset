// TUI/src/app/components/JobsPanel.ts — /jobs 后台任务面板渲染（纯函数）
//
// 输出恰 height 行（渲染在回合区窗口并占满可视行；底部两行（输入区 + 提示行）以空白占位）。
// 数据源为 ctx.jobs 快照（adapter 经 events.subscribe 增量推送 + 打开时 refreshJobs 拉全量）：
//   - 首行标题 + 任务计数；每任务一行：`>` 高亮标记 + 状态符号 + label（detail 作后缀）
//   - 状态着色：running/stopping 黄、failed/error 红、killed/cancelled/canceled 灰、其余默认
//   - 按键提示不在面板内（统一由提示行区显示，见 TUI/src/app/layout/hints.ts 的 JOBS_HINT_LINE）
// 高亮行恒在可见窗口内（窗口随 index 平移），列表放不下时截断显示。
// 无 ANSI 之外的着色；显示宽度截断（与 HistoryPanel 同风格）。

import type { ColorName } from "../../renderer/theme.ts";
import type { JobInfo } from "../adapter/types.ts";
import { truncateToWidth } from "../layout.ts";
import type { Box } from "../layout/box.ts";
import { v, styled } from "../layout/box.ts";
import { seg } from "../layout/primitives.ts";

/**
 * 后台任务面板 Box 生成器：标题 + 运行中
 * 计数（青）头部行、任务行（高亮`>` + 状态符号着色）、空列表占位。按键提示
 * 不在面板内（见 TUI/src/app/layout/hints.ts 的 JOBS_HINT_LINE）。滚动窗口与截断算法保留
 * 在 build 内；叶子 styled wrap:false。
 */
export function buildJobsPanelBox(
  jobs: JobInfo[],
  index: number,
  height: number,
  width: number,
): Box {
  const rows = Math.max(1, height);
  const leaves = [];

  // 首行：标题（青）；按键提示不在面板内（统一由提示行区显示，见 TUI/src/app/layout/hints.ts）
  const activeCount = jobs.filter(
    (j) => j.status === "running" || j.status === "stopping",
  ).length;
  const header =
    activeCount > 0
      ? `后台任务 (${jobs.length}，运行中 ${activeCount}）`
      : `后台任务 (${jobs.length}）`;
  const headerVisible = truncateToWidth(header, width);
  leaves.push(
    styled([{ text: headerVisible, style: { fg: "cyan" as ColorName } }], {
      wrap: { mode: "none", hint: "none" },
    }),
  );

  // 空列表占位
  if (jobs.length === 0) {
    leaves.push(
      styled([seg("（无后台任务）", { fg: "gray" as ColorName })], {
        wrap: { mode: "none", hint: "none" },
      }),
    );
    while (leaves.length < rows) leaves.push(styled([seg("")]));
    return v(leaves);
  }

  const taskRows = Math.max(1, rows - leaves.length);
  const clamped = Math.max(0, Math.min(index, jobs.length - 1));
  const windowStart = Math.max(0, Math.min(clamped, jobs.length - taskRows));
  for (let i = windowStart; i < jobs.length && leaves.length < rows; i++) {
    const job = jobs[i]!;
    const mark = statusMark(job.status);
    const label =
      job.label + (job.detail && job.detail !== "" ? ` ${job.detail}` : "");
    const line = `${i === clamped ? "> " : "  "}${mark.symbol} ${job.status} ${label}`;
    const text = truncateToWidth(line, width);
    leaves.push(
      mark.color
        ? styled([seg(text, { fg: mark.color })], {
            wrap: { mode: "none", hint: "none" },
          })
        : styled([seg(text)], { wrap: { mode: "none", hint: "none" } }),
    );
  }
  while (leaves.length < rows) leaves.push(styled([seg("")]));
  return v(leaves);
}

/** 状态 → 符号 + 语义色名（运行中黄 / 失败红 / 取消灰 / 成功默认前景） */
export function statusMark(status: string): {
  symbol: string;
  color: "yellow" | "red" | "gray" | undefined;
} {
  if (status === "running" || status === "stopping") {
    return { symbol: "●", color: "yellow" };
  }
  if (status === "failed" || status === "error") {
    return { symbol: "✗", color: "red" };
  }
  // 宿主 dsh-jobs 的终态枚举是 `killed`（view.d.ts）；`cancelled/canceled` 是旧代与共享面板
  // 的写法，一并按已取消处理（灰、不加删除线）。
  // 任务树待办行（`/task` 面板）：与状态列同口径，用小实心圆点
  if (status === "pending") {
    return { symbol: "•", color: undefined };
  }
  if (status === "killed" || status === "cancelled" || status === "canceled") {
    return { symbol: "○", color: "gray" };
  }
  // 共享面板（/agents）的冷条目与诊断条目：统一灰显（jobs 无此状态值，向后兼容）
  if (status === "inactive" || status === "diagnostic") {
    return { symbol: "○", color: "gray" };
  }
  return { symbol: "✓", color: undefined };
}
