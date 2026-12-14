# TUI：Jobs 块用 bash 工具的 description 作展示标签

条目（接取时同题）：TUI：状态列 Jobs 块改用 bash 工具参数里的 `description` 作展示标签。

## 1. 背景与判据

- 宿主 `bash` 工具的参数是 `{ description, command }`（`dsh-tool-bash` 的 schema），但作业注册时 `label` 只取 `command`，`JobView` 也没有 `description` 字段（只有 `kind` / `label` / `status` / `progress` / `detail`）。
- 期望（用户 2026-12-14 口述）：状态列 Jobs 显示内容时，若有 description 就改用 description。
- 判据（机械）：
  1. `bash` 作业的 `label` 命中「命令原文 → description」映射时，展示标签换成 description；
  2. 非 `bash` 作业、映射未命中时原样；
  3. 参数不是 JSON、缺 `description` / `command`、description 为空白时不记映射。

## 2. 计划改动文件清单

1. `TUI/src/app/adapter/host-jobs.ts`：新增 `jobDescriptionOf`（解析参数）与 `applyJobDescriptions`（改写 label）。
2. `TUI/src/app/index.ts`：`tool/call` 记映射（上限 200 条，切会话清空）；`applyJobs` 应用映射。
3. `TUI/tests/jobs-description.test.ts`（新增）：两条纯函数用例。

## 3. 执行记录

| 编号 | 改动                                                                                                             | 结论                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1    | `jobDescriptionOf` 从 `bash` 参数取 `[command, description]`；`applyJobDescriptions` 只改 `kind === "bash"` 的行 | 非 bash 作业与非命中情形原样返回，`/jobs` 面板同一字段同步生效 |
| 2    | `App` 侧维护「命令原文 → description」映射：`tool/call`（name 为 `bash`）时记一条，超 200 条丢最早，切会话清空   | —                                                              |
| 3    | 新增 `TUI/tests/jobs-description.test.ts`（3 例）                                                                | TUI 1213 例全过                                                |

## 4. 验收

```sh
pnpm -C TUI run check && pnpm -C TUI run test
```

两条均退出码 0；`pnpm run check` 21 包、`pnpm run build` 21 包、`pnpm run check:docs` 均通过。

## 5. 真机确认（2026-12-14 部署重启后）

| 编号 | 项                      | 结论       | 证据                                                                                                                     |
| ---- | ----------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1    | Jobs 块用 `description` | ✓ 真机确认 | 状态列 Jobs 块显示 bash 工具的 `description`（如 `后台长任务：等 40 秒`）而不是命令原文；无 `description` 时回落命令原文 |
| 2    | pending 状态符号        | ✓ 正常     | `pending` 仍为 `•`，与整列符号口径一致                                                                                   |
