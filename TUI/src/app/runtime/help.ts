// TUI/src/app/runtime/help.ts — `/help` 文案（命令表 + 键位表，纯函数）
//
// 排版交给 `layout/help.ts` 的双列档位（命令列定宽、描述列独立落档、续行悬挂缩进），
// 本文件只决定「列什么」。命令段 = 本地界面命令目录（`commands.ts` 的单一来源）+ 命令目录
// （`cCommand.completions()` 与宿主 `commands.list()` 的合并投影，落在 `state.registryCommands`），
// 两者合并后按命令名字母序排。
// 键位段按**本代真实绑定**列（`runtime/keys.ts`），不搬旧代的、尚未接上的键。

import { type CommandCandidate, LOCAL_COMMANDS } from "../commands.ts";
import { helpTableLines, sortHelpRows } from "../layout.ts";
import type { NoticeLine } from "../state.ts";

/** `/help` 输出的一行（`NoticeLine` 结构：可带悬挂缩进与紧凑豁免）。 */
export type HelpLine = NoticeLine;

/** 键位表（顺序固定：滚动 → 编辑 → 提交与模式 → 历史 / 清空 → 视图与焦点 → 退出）。
 *  逐项与 `runtime/keys.ts` 实际绑定对齐（含面板焦点语义与 Ctrl 键组合）。 */
const HELP_KEY_ROWS: readonly { cmd: string; desc: string }[] = [
  {
    cmd: "↑/↓",
    desc: "补全候选间移动；无焦点时输入区按行移光标；有焦点时滚动对应面板一行",
  },
  { cmd: "C-↑/↓", desc: "半屏滚动（回合区 / 会话区）" },
  {
    cmd: "PgUp/PgDn",
    desc: "面板整页滚动；有焦点时会话区跳上 / 下一条用户输入；无焦点时输入行首 / 行尾",
  },
  {
    cmd: "Home/End",
    desc: "有焦点时翻到最旧已加载内容 / 回到最新；无焦点时输入行首 / 行尾",
  },
  { cmd: "←/→", desc: "输入区光标移动" },
  {
    cmd: "Backspace",
    desc: "删除光标前字符（Delete 删光标后字符）；光标在开头时回退输入模式到 `>`",
  },
  {
    cmd: "Enter",
    desc: "按输入模式提交（`>` 发送 / `<` 排队等下一回合 / `!` 打断并发送 / `/` 命令 / `$` 本地 shell）",
  },
  {
    cmd: "$ / < / ! /",
    desc: "光标在输入开头时按之切换输入模式（`/` 同时是斜杠命令前缀；Backspace 回退 `>`）",
  },
  { cmd: "C-p/n", desc: "输入历史回溯（上一条 / 下一条；面板焦点下不接管）" },
  { cmd: "C-j", desc: "输入区插入换行（Enter 仍为提交）" },
  { cmd: "C-l", desc: "强制整帧重绘" },
  {
    cmd: "C-e/t/s",
    desc: "聚焦会话区 / 回合区 / 状态列（状态列再按收起；Esc 空输入退出焦点）",
  },
  { cmd: "Tab", desc: "接受补全候选（命令名 / `@` 文件提及）" },
  {
    cmd: "Esc",
    desc: "关闭面板 / 收起补全候选；空输入且有焦点时退出焦点（不打断运行、不丢正文）",
  },
  { cmd: "C-c", desc: "连按两次打开退出确认面板（750ms 内）；单次只提示" },
  { cmd: "C-d", desc: "请求退出（仅空闲且输入区为空时）" },
];

/** 命令段一行：`/name` + 说明（说明里已含用法时不再重复）。 */
function commandRow(candidate: CommandCandidate): {
  cmd: string;
  desc: string;
} {
  return { cmd: `/${candidate.name}`, desc: candidate.desc };
}

/** 本地命令行（`LOCAL_COMMANDS` 的 `desc`）与宿主命令行合并：本地优先，同名宿主项不重复。 */
export function helpCommandRows(
  hostCommands: readonly CommandCandidate[] = [],
): { cmd: string; desc: string }[] {
  const seen = new Set<string>();
  const rows: { cmd: string; desc: string }[] = [];
  for (const candidate of LOCAL_COMMANDS) {
    seen.add(candidate.name);
    rows.push(commandRow(candidate));
  }
  for (const candidate of hostCommands) {
    if (seen.has(candidate.name)) continue;
    seen.add(candidate.name);
    rows.push(commandRow(candidate));
  }
  return sortHelpRows(rows);
}

/** `/help` 全量文案：标题行 + 键位双列表 + 命令双列表 + 尾注。 */
export function buildHelpLines(
  hostCommands: readonly CommandCandidate[] = [],
): HelpLine[] {
  return [
    { text: "按键：", noCompact: true },
    ...helpTableLines(HELP_KEY_ROWS),
    { text: "面板内按键见提示行区（随面板切换）。", noCompact: true },
    { text: "本地命令、插件命令与宿主命令：", noCompact: true },
    ...helpTableLines(helpCommandRows(hostCommands)),
    {
      text: "未列出的 /name 仍交宿主命令表执行；两侧都未命中时提示未知命令（该行不会发给模型）。",
      noCompact: true,
    },
  ];
}
