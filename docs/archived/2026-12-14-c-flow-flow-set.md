# c-flow：`/flow set` 人工指定节点状态

条目（接取时同题）：c-flow：`/flow` 加 `set` 子命令，人工指定节点状态。

## 1. 背景与判据

- 现象：语义验收的一次性子代理只拿到「节点 id / 目标 / 验收标准」三行（`c-flow/src/accept.ts:133`），口径写成「用户确认…」时必然判 `不通过` 并重试到上限（`maxRetries`，缺省 8）置 `failed`；模型面只有 `c_flow_run`（new / continue / pause），用户无法人工纠正节点状态。本任务建树时踩到：`root3/a4/b2` 卡在 `running`，整棵树推进停摆。
- 用户裁定（2026-12-14）：「给 `/flow` 加一个子命令，用来人工指定某个节点的状态」，并按推荐方案实现。
- 判据（机械）：
  1. `/flow set <node-id> <state>`，`state` 取 `pending` / `done` / `failed` / `blocked`；状态非法、缺节点 id、节点不存在、无任务树都回错误回执。
  2. 越过自动判据：有未完成子节点也能置 `done`，回执注明「还有 N 个未完成子节点…（未核验子节点）」。
  3. 副作用：追加一条 `advance` 变更日志且字段带 `source=manual`；不写阶段记录；置 `pending` 清重试计数；置 `failed` / `blocked` 同时暂停推进；刷新清单；不动 `currentNodeId`（当前任务仍按树现算）。
  4. 每次调用只改一个节点，写入次序与其他推进路径一致（日志与节点、元数据一并 `commit`）。

## 2. 计划改动文件清单

1. `c-flow/src/commands.ts`：`/flow` 加 `set` 子命令（`node-id` / `state` / `--json`），导出 `SET_SUBCOMMAND` / `SET_PARAM_NODE` / `SET_PARAM_STATE` / `SET_STATES` / `toNodeStatus`；`FlowCommandApi` 加 `setNodeStatus`。
2. `c-flow/src/index.ts`：实现 `setNodeStatus`（读树 → 校验节点 → 写日志与节点 → 刷清单 → 终态暂停推进 → 状态行）并接到 `commandApi`。
3. `c-flow/tests/command-set.test.ts`（新增 6 例）：登记形态、强制置 `done` 回执、日志与阶段记录、置 `pending` 清重试、置终态停推进、四类错误回执。
4. `c-flow/tests/commands.test.ts`：桩 `FlowCommandApi` 补 `setNodeStatus`。
5. 文档：`docs/new-generation/IMPLEMENTATION.md` 5.0.3 第 5 条与 5.15 第 8 条、`docs/new-generation/PACKAGES.md` §15 slash 命令段、`docs/BACKLOG.md`、本文件。

## 3. 执行记录

| 编号 | 改动                                                                                                      | 结论                                      |
| ---- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1    | `commands.ts`：`set` 子命令 + 状态归一（`toNodeStatus`）+ `FlowCommandApi.setNodeStatus`                  | 回执「已把节点 X 人工置为 Y」+ 任务树文本 |
| 2    | `index.ts`：`setNodeStatus` 落盘（`advance` 日志带 `source=manual`、节点状态与重试计数、`nextLogSeq` +1） | 与自动路径同一次 `commit`                 |
| 3    | 置 `failed` / `blocked` 时 `engine.setPaused(true)` + `cPush.pause()`；`pending` 时 `retries = 0`         | 推进状态与人工意图一致                    |
| 4    | 用例 6 例（含四类错误回执），`commands.test.ts` 桩补齐                                                    | c-flow 201 例全过                         |

## 4. 验收

```sh
pnpm -C c-flow run test    # 全过
pnpm run check             # 21 包 OK
pnpm run build             # 21 包 OK
pnpm run check:docs        # 通过
```

真机确认（2026-12-14，已通过）：安装同步并重启后在真实会话里执行三条 `/flow set … done`（`root3/a4/b2`、`root3/a4`、`root3/a5`），全部落 `source=manual` 的 `advance` 日志（日志序号 14–16，字段含 `source`）；`root3` 随后作为父节点通过、整树完成，保持位回到「开始任务时优先建任务树」。强制置 `done` 时的“还有 N 个未完成子节点”提示由用例覆盖（真机未命中该分支）。
