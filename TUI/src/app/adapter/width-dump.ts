// TUI/src/app/adapter/width-dump.ts — 宽度实测诊断落盘（`TUI_WIDTH_DUMP=<文件>`）
//
// 旧代同口径：把这一批实测到的宽度、被丢弃的列差、被整块作废的批次写成文本，便于真机上
// 比对「实测 vs 静态」。只做格式化与写文件：未设开关时不产生任何开销。

import { writeFileSync } from "node:fs";
import type { ProbeReject, ProbeVoid } from "../../renderer/index.ts";
import { charWidth } from "../layout/markdown.ts";

/** 诊断开关：环境变量 `TUI_WIDTH_DUMP` 的文件路径（未设 / 空串 = 不落盘） */
export function widthDumpPath(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const path = env["TUI_WIDTH_DUMP"];
  return path === undefined || path === "" ? undefined : path;
}

function cpHex(ch: string): string {
  return `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()}`;
}

/** 一批实测结果 → 诊断文本（每行一条；无任何结果时返回空串） */
export function formatWidthDump(
  widths: Iterable<readonly [string, number]>,
  rejects: readonly ProbeReject[] = [],
  voids: readonly ProbeVoid[] = [],
): string {
  const lines: string[] = [];
  for (const [ch, width] of widths) {
    lines.push(
      `${cpHex(ch)} ${ch} measured=${width} effective=${charWidth(ch)}`,
    );
  }
  // 被丢弃的列差：列差落在 {1,2} 之外（`delta = null` 表示跨行）→ 退回静态宽度并重排队
  for (const reject of rejects) {
    lines.push(
      `REJECT ${cpHex(reject.ch)} ${reject.ch} delta=${reject.delta ?? "跨行"} row=${reject.row} col=${reject.col} prevRow=${reject.prevRow} prevCol=${reject.prevCol}`,
    );
  }
  // 整块作废：该块字符与应答的对应关系不可信 → 零产出并重排队
  for (const voided of voids) {
    const cps = voided.chars.map(cpHex).join(",");
    lines.push(
      `VOID reason=${voided.reason} responded=${voided.responded}/${voided.expected} chars=${cps}`,
    );
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

/** 落盘一批诊断（开关未设 / 无内容 / 写失败 → 静默） */
export function dumpWidthProbe(
  widths: Iterable<readonly [string, number]>,
  rejects: readonly ProbeReject[] = [],
  voids: readonly ProbeVoid[] = [],
): void {
  const path = widthDumpPath();
  if (path === undefined) return;
  const text = formatWidthDump(widths, rejects, voids);
  if (text === "") return;
  try {
    writeFileSync(path, text, { mode: 0o600 });
  } catch {
    // 诊断写失败不影响运行
  }
}
