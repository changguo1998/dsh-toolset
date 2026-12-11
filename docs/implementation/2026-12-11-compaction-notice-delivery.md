# 压缩过程提示接入节缓存交付

条目（`docs/BACKLOG.md` §2）：

1. TUI：compact 过程只显示结束提示，缺「正在压缩」开始提示〔进行中: 2026-12-11〕
2. TUI：事件桥的 notice / 本地行分支仍未投节缓存交付（压缩之外的同类项）——本次**只登记**，不实现

## 1. 现象与根因

`/compact` 与自动压缩期间，界面看不到「正在压缩上下文...」，结束时也看不到 TUI 自己的「压缩完成」提示；旧代两条都显示。已核对：`compaction/start` 与 `compaction/end` 事件确实产生并落日志（宿主 `dsh-compaction-basic/lib/index.js:469`、`:484`），归一化与 reducer 文案新旧逐字相同。

根因在新代渲染口径的迁移：真机构帧只读节缓存（`TUI/src/app/layout/pipeline/frame.ts:266-271` 的 `sectionsOf` 只取 `state.pipeline`，`TUI/src/app/state/types.ts:40` 注明「缓冲不再参与构帧」），而事件桥 `TUI/src/app/runtime/events.ts` 的 `case "compaction"` 只派发状态 action（reducer 写 `state.local`），不投 `BlockDelivery`；`compaction-summary` 在 `planEvent` 整条分支缺失，摘要 toast 与 `compactionBySession` 留档都拿不到。旧代按 `state.local` 构帧，所以同一份 reducer 在新代不可见。

`TUI/tests/layout4.test.ts` 的旧用例能过，是因为测试包装函数把 `state.local` 重放成节缓存（`sectionsFromLocal`），与真机口径不同——本次补的用例按真机口径渲染。

## 2. 计划改动文件清单

| 编号 | 文件                                                           | 改动                                                                             |
| ---- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | `TUI/src/app/runtime/events.ts`                                | `compaction` 分支补 notice 交付；新增 `compaction-summary` 分支（action + 交付） |
| 2    | `TUI/tests/compaction-notice.test.ts`                          | 新增：桥交付断言、桥→节缓存→帧可见、无交付时不可见的守成用例                     |
| 3    | `docs/BACKLOG.md`                                              | 条目切「进行中」、补根因；追加同类项新条目                                       |
| 4    | `docs/implementation/2026-12-11-compaction-notice-delivery.md` | 本追踪文档                                                                       |

## 3. 实现

1. `compaction`：保留状态 action（`compactingBySession` 标记不许丢），同帧投 `{ kind: "notice", text, tone }`——start 为「正在压缩上下文...」/ `info`，end 为「压缩完成」/ `success`，与 reducer 文案一致。
2. `compaction-summary`：补 `planEvent` 分支，派发 `compaction-summary` action（reducer 留档 `compactionBySession`）并投「压缩完成：<text 首行>」（空摘要给「压缩完成（无摘要）」）`success` 交付。
3. 状态层与节缓存双写文本逐字相同，`/copy` 与测试读 `state.local` 的口径不变。

## 4. 验证

| 编号 | 命令                                                                         | 结果                                |
| ---- | ---------------------------------------------------------------------------- | ----------------------------------- |
| 1    | `cd TUI && pnpm run check`                                                   | 退出码 0（`tsc --noEmit` 无输出）   |
| 2    | `node --experimental-transform-types --test tests/compaction-notice.test.ts` | pass 3 / fail 0                     |
| 3    | `sh scripts/test-parallel.sh TUI`                                            | `pass 1128 fail 0`（改前 1125，+3） |
| 4    | `pnpm run check` / `pnpm run build`                                          | 见收尾记录                          |
| 5    | `pnpm run check:docs`                                                        | 见收尾记录                          |

手工样例（复现缺陷的最小片段，脚本形式）：

```sh
cd TUI && node --experimental-transform-types --test tests/compaction-notice.test.ts
```

第 3 条用例即缺陷复现：只走状态 action 时 `state.local` 有「正在压缩上下文...」而帧里没有；补上交付后帧里可见。

## 5. 遗留与后续

1. 同类项（`retry` 无分支、`command` / `workflow` / `hook` / `rule-injection` / `approval-closed` 只有状态 action）已登记为 `docs/BACKLOG.md` §2 新条目，未在本次实现。
2. 真机确认待重装 `fff` profile 后重启会话执行一次 `/compact`。
