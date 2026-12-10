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

/** 键位表（顺序固定：编辑 → 提交 → 滚动 → 视图 → 补全 → 退出）。 */
const HELP_KEY_ROWS: readonly { cmd: string; desc: string }[] = [
  { cmd: "Enter", desc: "提交输入（slash 行按命令面路由，不发模型）" },
  { cmd: "←/→", desc: "输入区光标移动" },
  { cmd: "Home/End", desc: "光标跳到当前行首 / 行尾" },
  { cmd: "Backspace", desc: "删除光标前字符；Delete 删除光标后字符" },
  { cmd: "↑/↓", desc: "回合区滚动一行；补全候选打开时在候选间移动" },
  { cmd: "PgUp/PgDn", desc: "会话区翻半屏" },
  { cmd: "Tab", desc: "接受补全候选（命令名 / `@` 文件提及）" },
  { cmd: "Esc", desc: "收起补全候选；否则清空输入区" },
  { cmd: "C-l", desc: "强制整帧重绘" },
  { cmd: "C-c", desc: "连按两次退出（1.5 秒内）" },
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
    { text: "本地命令、插件命令与宿主命令：", noCompact: true },
    ...helpTableLines(helpCommandRows(hostCommands)),
    {
      text: "未列出的 /name 仍交宿主命令表执行；两侧都未命中时提示未知命令（该行不会发给模型）。",
      noCompact: true,
    },
  ];
}
