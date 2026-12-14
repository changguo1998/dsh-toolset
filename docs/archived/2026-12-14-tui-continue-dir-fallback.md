# TUI：`-c` 恢复最近会话（服务并发装载 + 旧代选择口径 + 会话目录回落）

条目（接取时同题）：TUI：`-c` / `--continue` 在本 profile 下失效，总是新建会话。

## 1. 背景与判据

- 现象：`dsh --profile fff -c` 总是进一个空会话，历史不恢复。
- 参数链已排除：宿主启动器只解析自己的 `--profile` / `--patch` / dump，其余原样交给树（宿主 `@deepseek-ai/dsh-cmdline`），用户确认 `-c` 写在 `--profile fff` 之后，属内层参数；TUI 的 `parseStartupArgs`（`TUI/src/app/runtime/lifecycle.ts:37`）确实会读到 `-c`。
- 根因（2026-12-14 二次定位，与旧代同款）：宿主服务随插件树**并发装载**，本包 `inject` 只含 `agents` / `cmdlineArgs` / `sessionTitle` / `llm`（`TUI/src/main.ts:48`），`sessionQuery` 与回落用的 `cPath` 在 apply 入口都可能尚未挂载；早读得 undefined 被当成「无记录」→ 静默新建会话。旧代记录：`tmp/old-tui/TUI/docs/archived/2026-09-27-sessionquery-read-timing.md`（任务 TUI#19），修法是 `waitForHostService` 有界等待 + `pickRecentSession` 选择口径。
- 同时缺旧代的三条判据：已持久化、非活跃（活着的会话被别的窗口占着，resume 必失败）、编辑时间最新（宿主 `listSessions()` 是创建时间序）。
- 前一轮修法（仅加会话目录回落）不足以恢复：两条来源在同一早读点都为空。
- 裁定（用户 2026-12-14）：「照旧代改四处」——有界等待、补三条判据、等待超时才回落 `cPath` 目录、补用例；跨项目回落（新代先前行为）随旧代口径取消。
- 判据（机械）：
  1. `waitForHostService(read, ms)`：读到即回；超时回 `undefined`；步进 50ms。
  2. `-c` 选目标 = 同 cwd + `persisted === true` + `live !== true`，按编辑时间（`listEvents` 末条 `time`，缺失回退 `createdAt`）降序取第一条；无候选 → 不跨项目回落。
  3. `sessionQuery` 未挂载 / 读不出候选 / 抛错 → 回落 `cPath.listSessions({ cwd })` 取第一条（目录 mtime 倒序）。
  4. 两路都空 → 告警一次并新建会话。

## 2. 计划改动文件清单

1. `c-path/src/index.ts`：服务面新增 `listSessions(options?: { cwd?: string })` 与 `SessionDirEntry`。
2. `c-path/tests/list-sessions.test.ts`（新增）：分桶、mtime 倒序、cwd 过滤、坏目录跳过、只读。
3. `TUI/src/main.ts`：`recentSessionId` 改「有界等待 → 旧代口径挑选 → 目录回落」；新增 `waitForHostService`、`mapLimit`、`lastEventTime`、`byUpdatedDesc`。
4. `TUI/tests/main-continue.test.ts`：重写为 11 例（选择口径 3 例、跨项目不回落、晚挂载、目录回落 2 例、双缺告警、`--resume` 2 例、等待三态）。
5. `c-run/tests/fake-ctx.ts`：假 `cPath` 补 `listSessions`（实现新接口）。
6. 文档：`docs/BACKLOG.md`、本文件、`PACKAGES.md` c-path 段、`IMPLEMENTATION.md` 5.8。

## 3. 执行记录

| 编号 | 改动                                                                                                                                         | 结论                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1    | `cPath.listSessions`：按桶读目录 → 目录名 `decodeSegment` 还原 id → 目录内需有 `session*.jsonl(.zstd｜.gz)` 才算会话目录 → 按目录 mtime 倒序 | 只读；根/桶缺失回空数组           |
| 2    | TUI `-c`：`waitForHostService` 先等 `sessionQuery`（上限 3 秒），超时/无候选再看 `cPath`（用剩余预算）                                       | 只跨并发装载窗口，不阻断启动      |
| 3    | TUI `-c` 选择：同 cwd + 已持久化 + 非活跃 + 编辑时间最新；跨项目回落取消                                                                     | 与旧代 `pickRecentSession` 同口径 |
| 4    | 用例：c-path 4 例、TUI 新增/重写 11 例                                                                                                       | c-path 50 例、TUI 1226 例全过     |

## 4. 验收

```sh
pnpm -C c-path run test    # 50 例全过
pnpm -C TUI run test       # 1226 例全过
pnpm run check             # 21 包 OK
pnpm run build             # 21 包 OK
pnpm run check:docs        # 通过
```

真机确认（2026-12-14，已通过）：安装同步并重启后 `dsh --profile fff -c` 恢复本目录最近编辑的会话，不再新建空会话；`--resume <id>` 行为不变。

## 5. 途中发现（不在本次范围）

1. 先前失败的 `-c` 会留下只有 seed 行的空会话目录（如 `tui-mxmzreb5-32jkzese`，472 字节）；它一旦成为「同目录编辑时间最新」就会被 `-c` 选中，现象仍是「没有恢复」。已在 `docs/BACKLOG.md` 登记「`-c` 应跳过无用户消息的空会话」条目。
2. 会话被别的窗口占用（live）时 `-c` 现在会跳过它改取次新；若本目录只有这一个会话，则仍是新建会话并告警。是否需要「提示占用」文案，待用户裁定。

## 6. 收尾

- 回写：`docs/BACKLOG.md` 条目移除；`PACKAGES.md` c-path 段与 `IMPLEMENTATION.md` 5.8 已补 `listSessions`；本文件移入 `docs/archived/`，完成登记见 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 64 行。
- 清理：临时产物无（本轮只读真机会话目录，未落临时文件）。
- 遗留：第 5 节两条——空会话跳过已登记 BACKLOG（P2），live 占用提示文案待用户裁定。
