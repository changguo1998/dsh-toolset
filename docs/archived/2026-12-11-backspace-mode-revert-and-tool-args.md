# TUI 两处小缺陷：Backspace 回退输入模式、工具参数列表退化（接取条目：`docs/BACKLOG.md`「TUI：切到 `!` / `/` / `$` / `<` 模式后按 Backspace 不回 `>`」与「TUI：工具调用的参数列表显示与旧代不一致（回合区参数逐条成行退化）」）

状态：关闭　　开启：2026-12-11　　关闭：2026-12-11
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：主工作区（分支 `main`，tag `2.0.0` 之后）。

## 目标

1. 输入为空且模式非默认时，Backspace 回退到 `>`（`steer`），与旧代口径一致。
2. 回合区工具块的参数列表恢复旧代「每个参数一行」：投递链带原始 `arguments`，`toolParams()` 能按 JSON 原序逐项成行；会话区工具行仍用单行摘要，不受影响。

完成判据：两条行为可由用例断言；`TUI` 的 `check` / `build` / `test` 与全仓 `check` 全绿。

## 调研

1. 模式回退：`TUI/src/app/runtime/keys.ts:348-356` 的 `backspace` 回退分支排在 `edit !== undefined` 的 `return`（`:335-346`）之后；`editInput()` 对 `backspace` 恒返回编辑结果（光标 0、文本为空时也返回原文本），故该分支不可达。
2. 参数列表：回合区按 `toolUnits()` 逐条出参数行（`TUI/src/app/layout/pipeline/tool-units.ts:92` → `toolParams(call.args)`，口径见 `TUI/src/app/adapter/normalize.ts:227-252`）。实时投递处写的是 `args: event.summary`（`TUI/src/app/runtime/events.ts:130`），而事件归一 `TUI/src/app/adapter/host-events.ts:405-421` 的 `tool/call` 只保留摘要、丢了 `data.arguments`；旧代为整块原始参数（`git show 1.0.0:TUI/src/app/adapter/dsh-events.ts:722-730` 的 `args: argsRaw, full: true`）。

## 决策

决策项 1：`arguments` 原文的携带方式

- (a) 归一事件与 `tool-call` 动作各加可选 `args` 字段，投递处优先用它、缺失回落摘要
- (b) 投递处直接从原始 session 事件读 `arguments`
- 选定 **(a)**。理由：与既有分层一致（adapter 归一 → action → runtime 投递），历史回放路径没有原文时能自然回落摘要。

决策项 2：`backspace` 回退的判定位置

- (a) 在 `editInput()` 之前判「文本为空且模式非默认」
- (b) 在 `editInput()` 之后判「编辑结果无变化」
- 选定 **(a)**。理由：语义最直接，不受 `editInput()` 恒返回结果的影响。

## 规划

计划改动文件清单：

1. `TUI/src/app/runtime/keys.ts`：把 `backspace` 模式回退判定提到 `editInput()` 之前，删除原不可达分支。
2. `TUI/src/app/adapter/types/events.ts`：`tool-call` 归一事件增可选 `args`。
3. `TUI/src/app/adapter/host-events.ts`：`tool/call` 归一携带原始 `arguments`。
4. `TUI/src/app/state/actions.ts`：`tool-call` 动作增可选 `args`。
5. `TUI/src/app/runtime/events.ts`：投递 `args: event.args ?? event.summary`。
6. `TUI/tests/runtime-keys.test.ts`、`TUI/tests/host-events.test.ts`、`TUI/tests/runtime-events.test.ts`：补用例。
7. `docs/BACKLOG.md`、本文件。

明确不做：不改 `toolParams()` 口径；不改会话区工具行（仍用摘要）；不改历史回放路径的摘要回落；不动状态列条目。

## 实现记录

1. 2026-12-11 `TUI/src/app/runtime/keys.ts`：`backspace` 的「输入为空且模式非默认 → 回退 `steer`」判定提到 `editInput()` 之前（含 `!key.ctrl && !key.meta` 守卫），并删除原在 `edit !== undefined` 之后、不可达的旧分支。
2. 2026-12-11 `TUI/src/app/adapter/types/events.ts`：归一事件 `tool-call` 增可选 `args`（原始入参串）。
3. 2026-12-11 `TUI/src/app/adapter/host-events.ts`：`tool/call` 归一在保留 `summary` 的同时携带 `args`（`arguments` 为空串时不带该字段）。
4. 2026-12-11 `TUI/src/app/state/actions.ts`：`tool-call` 动作增可选 `args`。
5. 2026-12-11 `TUI/src/app/runtime/events.ts`：投递改 `args: event.args ?? event.summary`，注释说明历史回放无原文时回落摘要。
6. 2026-12-11 用例：`TUI/tests/runtime-keys.test.ts` 增「输入为空时 Backspace 回退模式（四个模式 + 默认模式不动 + 有正文只删字符）」；`TUI/tests/runtime-events.test.ts` 增「有原始入参时整块投递原文」；`TUI/tests/host-events.test.ts` 断言 `tool-call` 归一携带原文、无 `arguments` 时不带该字段。

## 测试与证据

1. `pnpm -C TUI run check`：退出码 0；`pnpm run build`：21 包全 OK。
2. `sh scripts/test-parallel.sh TUI`：`pass 1122 fail 0`（改前 1120，新增 2 例；`host-events` 为在原用例上补断言）。
3. `pnpm run check`：21 包全 OK；`pnpm run check:docs`：97 篇现行 Markdown / 644 个 `.ts`，错误 0 / 警告 0。
4. 行为自检（机械）：`handleKey(backspace)` 在 `inputText === ""` 且 `inputMode !== "steer"` 时只派发 `{ type: "input-mode", mode: "steer" }`；投递链在有 `args` 时 `full: true` 且 `args` 为原始 JSON 串，`toolParams()` 得以按 JSON 原序逐条成行。

## 收尾

1. 真机确认待办：代码与用例已验（见「测试与证据」），但尚未做真机目视确认；重装 `fff` profile 并重启会话后可核对两项行为（`/`、`!`、`$`、`<` 后按 Backspace 回 `>`；回合区工具块逐参数成行），有偏差另立条目。
2. 2026-12-11 关闭：`docs/BACKLOG.md` 两条目移入 §1 已完成索引，本文件移入 `docs/archived/`。
