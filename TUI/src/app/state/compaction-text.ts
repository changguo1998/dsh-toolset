// TUI/src/app/state/compaction-text.ts — 压缩提示文案（缓冲与节缓存两个落点的唯一来源）
//
// 口径（2026-12-11 用户要求「提示风格保持一致」）：正文向宿主 `/compact` 回执看齐，用英文句式
// ——`Compacted N history items (~M tokens).` 那一套。句数与 token 只存在于 `/compact` 回执里
// （`compaction/end` 载荷只有 compactionId / turn / error），故压缩提示不带数字。
//
// 前缀（`[hh:mm:ss tui]`）不在这里给：缓冲行无时钟（reducer 是纯函数），由事件桥交付时补。

/** 压缩开始 / 结束提示正文（`compaction` 事件的两个 phase）。 */
export function compactionNoticeText(phase: "start" | "end"): string {
  return phase === "start"
    ? "Compacting history..."
    : "Compacted history items.";
}

/** 压缩摘要提示正文：取摘要首行；空摘要给占位。 */
export function compactionSummaryText(text: string): string {
  return text === ""
    ? "Compacted history items (no summary)."
    : "Compacted history items: " + text.split("\n")[0];
}
