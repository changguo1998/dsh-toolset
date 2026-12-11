# 压缩过程提示接入节缓存交付

条目（`docs/BACKLOG.md` §2）：

1. TUI：compact 过程只显示结束提示，缺「正在压缩」开始提示〔进行中: 2026-12-11〕
2. TUI：事件桥的 notice / 本地行分支仍未投节缓存交付（压缩之外的同类项）——本次**只登记**，不实现

## 1. 现象与根因

`/compact` 与自动压缩期间，界面看不到「正在压缩上下文...」，结束时也看不到 TUI 自己的「压缩完成」提示；旧代两条都显示。已核对：`compaction/start` 与 `compaction/end` 事件确实产生并落日志（宿主 `dsh-compaction-basic/lib/index.js:469`、`:484`），归一化与 reducer 文案新旧逐字相同。

根因在新代渲染口径的迁移：真机构帧只读节缓存（`TUI/src/app/layout/pipeline/frame.ts:266-271` 的 `sectionsOf` 只取 `state.pipeline`，`TUI/src/app/state/types.ts:40` 注明「缓冲不再参与构帧」），而事件桥 `TUI/src/app/runtime/events.ts` 的 `case "compaction"` 只派发状态 action（reducer 写 `state.local`），不投 `BlockDelivery`；`compaction-summary` 在 `planEvent` 整条分支缺失，摘要 toast 与 `compactionBySession` 留档都拿不到。旧代按 `state.local` 构帧，所以同一份 reducer 在新代不可见。

`TUI/tests/layout4.test.ts` 的旧用例能过，是因为测试包装函数把 `state.local` 重放成节缓存（`sectionsFromLocal`），与真机口径不同——本次补的用例按真机口径渲染。

## 2. 计划改动文件清单

| 编号 | 文件                                                                 | 改动                                                                             |
| ---- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | `TUI/src/app/runtime/events.ts`                                      | `compaction` 分支补 notice 交付；新增 `compaction-summary` 分支（action + 交付） |
| 2    | `TUI/tests/compaction-notice.test.ts`                                | 新增：桥交付断言、桥→节缓存→帧可见、无交付时不可见的守成用例                     |
| 3    | `docs/BACKLOG.md`                                                    | 条目切「进行中」、补根因；追加同类项新条目                                       |
| 4    | `docs/implementation/2026-12-11-compaction-notice-delivery.md`       | 本追踪文档                                                                       |
| 5    | `TUI/src/app/state/compaction-text.ts`                               | 新增：压缩提示文案（缓冲与交付两个落点的唯一来源）                               |
| 6    | `TUI/src/app/state/reducer-tool.ts`                                  | 压缩提示与摘要 toast 改用共享文案，不再内联中文串                                |
| 7    | `TUI/tests/subagent-compaction.test.ts`、`TUI/tests/layout4.test.ts` | 跟随文案口径更新断言                                                             |

## 3. 实现

1. `compaction`：保留状态 action（`compactingBySession` 标记不许丢），同帧投 `{ kind: "notice", text, tone }`——start 为开始提示 / `info`，end 为结束提示 / `success`，与 reducer 文案一致（文案见第 4 条）。
2. `compaction-summary`：补 `planEvent` 分支，派发 `compaction-summary` action（reducer 留档 `compactionBySession`）并投摘要提示 `success` 交付。
3. 状态层与节缓存双写文本逐字相同，`/copy` 与测试读 `state.local` 的口径不变。
4. **提示风格统一（2026-12-11 第二轮，用户择「前缀与文案都向宿主看齐」）**：`/compact` 回执经 `TUI/src/app/index.ts:1724` → `#notice` → `formatNoticeLine`（`TUI/src/app/adapter/notice-format.ts:30`）渲染为 `[hh:mm:ss tui] Compacted N history items (~M tokens).`；压缩提示此前没有前缀且用中文，两种风格并存。
   1. 文案收进 `TUI/src/app/state/compaction-text.ts`（`compactionNoticeText` / `compactionSummaryText`），reducer 与事件桥共用，改两句就一致：开始 `Compacting history...`、结束 `Compacted history items.`、摘要 `Compacted history items: <首行>`（空摘要 `Compacted history items (no summary).`）。
   2. 前缀只在交付侧补（`TUI/src/app/runtime/events.ts` 用 `planEvent` 的 `now` 调 `formatNoticeLine`）：缓冲行由纯 reducer 生成，没有时钟，故 `state.local` 保留无前缀正文。
   3. 条数与 token 补不进去：`compaction/end` 载荷只有 `compactionId` / `turn` / `error`，数字只存在于 `/compact` 回执里。

## 4. 验证

| 编号 | 命令                                                                         | 结果                                |
| ---- | ---------------------------------------------------------------------------- | ----------------------------------- |
| 1    | `cd TUI && pnpm run check`                                                   | 退出码 0（`tsc --noEmit` 无输出）   |
| 2    | `node --experimental-transform-types --test tests/compaction-notice.test.ts` | pass 3 / fail 0                     |
| 3    | `sh scripts/test-parallel.sh TUI`                                            | `pass 1128 fail 0`（改前 1125，+3） |
| 4    | `pnpm run check` / `pnpm run build`                                          | 退出码 0，21 个包 OK                |
| 5    | `pnpm run check:docs`                                                        | 0 errors / 0 warnings               |

手工样例（复现缺陷的最小片段，脚本形式）：

```sh
cd TUI && node --experimental-transform-types --test tests/compaction-notice.test.ts
```

第 3 条用例即缺陷复现：只走状态 action 时 `state.local` 有开始提示而帧里没有；补上交付后帧里可见。文案与前缀的断言在 `TUI/tests/compaction-notice.test.ts:88-100`：帧文本须匹配 `[hh:mm:ss tui] Compacting history...`。

## 5. 遗留与后续

1. 同类项（`retry` 无分支、`command` / `workflow` / `hook` / `rule-injection` / `approval-closed` 只有状态 action）已在 `89150f15` 实现并关闭，见 `docs/BACKLOG.md` §1 第 27 行与 `docs/archived/2026-12-11-notice-delivery-title-e2e.md`。
2. 事件桥的通用 `notice` 分支（`TUI/src/app/runtime/events.ts:236-249`，宿主 stderr 等来源）仍原样透传 `event.text`，不过 `formatNoticeLine`，故前缀只覆盖压缩提示、重试、工作流结束与 TUI 自造提示；本次未改动该分支，也未另开条目，若要与宿主风格统一需单独立项。
3. 真机确认（2026-12-11）：重装 `fff` profile 后执行 `/compact`，压缩过程提示可见，用户已确认收尾。
