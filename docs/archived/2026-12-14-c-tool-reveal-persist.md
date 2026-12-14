# c-tool：揭示授权改在首次揭示时落 S 级

条目（接取时同题）：c-tool：揭示授权未跨重启保留。

## 1. 背景与判据

- 现象（2026-12-14 真机复核）：宿主重启后，重启前揭示的 `c_flow_status` 授权丢失——保持位清单只剩重启后揭示的 `c_run`，再查 `c_flow_status` 回 `state: "revealed"` 而不是 `already-revealed`。
- 现场证据：S 级库 `~/.dsh/sessions/<项目>/tui-mxkl8eme-nxih8lkb/c-memory/session.db` 里没有 `c-tool` 分类；`session.db-wal` 的 mtime 停在 11:34:32，重启（15:10:22 起新进程、`session.db-shm` 15:10:28 被打开）之后没有任何写入。
- 根因：`persistGrants` 只在 `session/disposed` 与插件卸载钩子里调用（`c-tool/src/index.ts:565`、`:639`）。宿主重启不保证走这两条路径，授权在进程内随进程消失。
- 决策（用户 2026-12-14 选方案 1）：**首次揭示就写 S 级**，不等退出时机。
- 判据（机械）：
  1. 首次揭示成功即写出 `{level:"S", category:"c-tool", key:"revealed-tools", text: JSON 数组, sessionId}`；
  2. 重复查询（`already-revealed`）不再写；
  3. 会话释放与卸载仍各写一次（清单变化由这两处覆盖）；
  4. 缺 S 级写口只告警一次，进程内授权照常。

## 2. 计划改动文件清单

1. `c-tool/src/reveal.ts`：`revealTool` 首次揭示后调 `persistGrants`；`persistGrants` 注释补「首次揭示、会话释放与卸载时调」。
2. `c-tool/tests/reveal-persist.test.ts`：新增「首次揭示即落盘，不等会话释放」与「重复查询不重复写 S 级」两例；文件头判据同步。
3. `c-tool/tests/reveal.test.ts`：两例的告警条数由 1 改 2（缺投递面与缺 S 级写口各一次），断言同步。

## 3. 执行记录

| 编号 | 改动                                                                                                 | 结论                                        |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1    | `revealTool` 在 `deliver` 之后、返回 `revealed` 之前调 `persistGrants(deps, sessionId)`              | 首次揭示即落盘；`already-revealed` 分支不写 |
| 2    | 新增两例：揭示后**未**触发 `session/disposed` 时 S 级已含工具名；重复查询后 `memory.writes` 条数不变 | 两例均通过                                  |
| 3    | `reveal.test.ts` 两例：缺面与投递抛错场景的告警由 1 条改 2 条（多出 `cMemory 无 S 级写口`）          | 反映新增的落盘尝试                          |

## 4. 验收

```sh
pnpm -C c-tool run check   # tsc 无错
pnpm -C c-tool run test    # 91 例全过（原 89 + 新增 2）
pnpm run check             # 21 包 OK
pnpm run build             # 21 包 OK
pnpm run check:docs        # 通过
```

真机确认（待用户执行）：`sh scripts/install.sh --profile fff --sync` 并重启 → 揭示任一工具（如 `c_flow_status`）→ **再重启一次** → 该工具应回 `already-revealed`，且 S 级库出现 `c-tool` 分类与 `revealed-tools` 键。

真机确认（2026-12-14 通过）：

| 编号 | 步骤           | 证据                                                                                                                                                                |
| ---- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 安装并重启     | 安装副本 `~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-tool/dist/src/reveal.js`（15:18:40）含首次揭示即落盘的代码；宿主重启于 15:18:54（`session.db-shm` mtime） |
| 2    | 揭示后立即落盘 | 揭示 `c_flow_status` 后未等退出，S 级库即出现分类 `c-tool`、键 `revealed-tools`、正文 `["c_flow_status"]`，`updated_at` 15:19:10，`session.db-wal` 同步写           |
| 3    | 再重启后读回   | 再次重启（15:19:41）后查询 `c_flow_status` 回 `state: "already-revealed"`、`delivered: false`，无须重新揭示；S 级条目仍在                                           |
