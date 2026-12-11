# 会话区历史回合折叠过早：补回旧代容量自适应扩窗（接取条目：`docs/BACKLOG.md`「TUI：会话区历史回合折叠过早」）

状态：已关闭　　开启：2026-12-11　　关闭：2026-12-11
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：主工作区（分支 `main`，tag `2.0.0` 之后）。

## 目标

恢复旧代行为：会话区贴底跟随时，只要还有空位就不折叠——按可视容量自动把更早回合组补进来，凑满一屏才出现「更早回复已折叠」。完成判据：见「测试与证据」三条用例；`TUI` 的 `check` / `build` / `test` 与全仓 `check` 全绿。

## 调研

1. 常量两代一致：`DIALOGUE_KEEP_REPLIES = 3`、`WINDOW_GROW_STEP = 3`（`TUI/src/app/layout/frame-rows.ts:88,90`），旧代同值，故不是常量问题。
2. 旧代 `git show 1.0.0:TUI/src/app/runtime/frame.ts:227-247`：贴底（`dialogueTop === null`）时先取 `keepWindow`，再循环试算——只要 `dialogueMaxScroll === 0`（内容没占满会话区）且还有未物化的更早组，就 `+WINDOW_GROW_STEP`，直到装不下或全量物化；注释口径「**还有空位就不折叠**」，且用 scratch 报表一次到位（不逐帧写 state）。
3. 新代 `TUI/src/app/runtime/frame.ts` 只有三处滚动触发的 `window-grow`（↑↓ 近顶、跳用户消息、Home），**没有**贴底时的容量自适应；`sectionGroupCount` 之外无 `keepWindow` / `trialDialogueMaxScroll` 等旧符号。
4. 组切分口径两代相同（`frame-rows.ts:87` 起注释：用户消息或 final 回复起组，工具与思考不计），故新代「过两个回合就折叠」= 缺少第 2 条的自动扩窗。

## 决策

决策项 1：扩窗判据与实现位置

- (a) 在 `runtime/frame.ts` 的帧循环里恒等判定（贴底 + 有未物化组 + `dialogueMaxScroll === 0` → 补步长），与旧代同构
- (b) 改常量或加配置项
- 选定 **(a)**。理由：用户裁定「按旧代码的逻辑走」；旧代即此实现，行为可对照。

决策项 2：试算方式

- (a) 用现有 `paneReport()`（真实 dispatch 后重建报表，逐轮推进）
- (b) 新增 scratch 报表函数只试算不写 state（旧代形态）
- 选定 **(a)**。理由：新代 `paneReport()` 本身就是「不出帧的报表重算」，语义等价；且 dispatch 的 `window-grow` 只改组数，末期一次清脏出帧即可，无需额外 scratch 抽象。

## 规划

计划改动文件清单：

1. `TUI/src/app/runtime/frame.ts`：新增 `growDialogueToFill()`（贴底容量扩窗），在 `flush()`、`paintNow()`、`refresh()` 出帧前调用。
2. `TUI/tests/frame-window-grow.test.ts`（新增）：容量内自动补满、超一屏停在装得下的组数、离开贴底不再扩窗。
3. `docs/BACKLOG.md`、本文件。

明确不做：不改 `DIALOGUE_KEEP_REPLIES` 常量；不加配置项；不动组切分口径；不动上滚/Home 的既有扩窗路径。

## 实现记录

1. 2026-12-11 `TUI/src/app/runtime/frame.ts`：新增 `growDialogueToFill()`——贴底（`dialogueTop === null`）+ 仍有未物化组 + `paneReport().dialogueMaxScroll === 0` 时，按 `WINDOW_GROW_STEP` 推进组数直到装不下或全量物化（guard 512 上限防自激）；三处出帧入口（`flush` / `paintNow` / `refresh`）在构建帧前调用，扩窗的 dispatch 会标脏，随后统一清脏只出一帧。
2. 2026-12-11 `TUI/tests/frame-window-grow.test.ts`（新增 3 例）：①内容不足一屏 → 全量物化、无 `MARKER_KEY` 占位行、溢出 ≤ 1 行；②内容超一屏 → 扩窗后停在装得下的组数（`dialogueMaxScroll > 0` 且未全量）；③离开贴底（`dialogueTop !== null`）不再扩窗。

## 测试与证据

1. `pnpm -C TUI run check`：退出码 0；`pnpm run build`：21 包全 OK；`pnpm run check`：21 包全 OK。
2. `sh scripts/test-parallel.sh TUI`：`pass 1125 fail 0`（改前 1122，新增 3 例）。
3. 行为判据（机械）：`paintNow()` 后，3 回合场景 `windowGroups === sectionGroupCount(sectionsOf(state))` 且报表首段非 `MARKER_KEY`；20 回合场景 `3 < windowGroups < total` 且 `dialogueMaxScroll > 0`；非贴底场景 `windowGroups` 不变。

## 收尾

1. 真机确认（2026-12-11 用户确认）：会话区在装得下时不显示「更早回复已折叠」，凑满一屏才折叠，问题已消除。
2. 已清理 `docs/BACKLOG.md` 条目（转入 §1 第 31 行）、本文件移入 `docs/archived/`。
