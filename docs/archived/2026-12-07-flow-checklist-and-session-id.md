# 清单只保当前任务 + c-command 透传会话 id

接取条目（`docs/BACKLOG.md` §2）：

- c-flow: 清单超长截断
- c-command: RouteInput 补会话 id

状态：完成　　开启：2026-12-07　　关闭：2026-12-07

## 目标

1. `c-flow` 的动态保持位只留存「当前任务」的描述，不下发完整任务树（用户 2026-12-07 口径）；原条目「清单超长截断」据此关闭。
2. `c-command` 的 `RouteInput` 补可选 `sessionId`，宿主命令 handler 从 invocation 的 agent 透传；`c-flow` 命令面优先用它。

## 计划改动文件清单

1. `c-flow/src/checklist.ts`（只拼当前节点与执行规划）、`c-flow/tests/checklist.test.ts`。
2. `c-flow/src/commands.ts`（`CommandInput.sessionId`、`runWithSession` 优先取透传）、`c-flow/tests/commands.test.ts`、`c-flow/tests/fake-host.ts`（假命令面支持传会话 id）。
3. `c-command/src/spec.ts`（`RouteInput.sessionId`）、`src/host.ts`（`HostCommandInvocation.agent` 与 `sessionIdOf`）、`src/index.ts`（handler 透传）、`tests/assemble.test.ts`。
4. 文档：`c-flow/PLAN.md` 第 5 节第 8 条与第 7.5 节、`c-flow/DESIGN.md` 第 4 节与第 7 节、`c-flow/TASKS.md` 任务 5；`c-command/README.md`、`c-command/PLAN.md`；本文件与 `docs/BACKLOG.md`。

## 决策

1. 清单内容：只写当前节点（id、阶段、目标）与执行规划条目，未完成节点列表与记号不再进保持位；整树进度由 `cFlow.status` 承担（用户 2026-12-07 裁定）。
2. 会话 id 透传：宿主 `CommandInvocation` 带 `agent`，会话 id 经 `agent.session.id` 取（duck type，不 import 宿主实现）；取不到时 `RouteInput` 省略该字段，`c-flow` 回退「最近一次认到的会话 id」。

## 执行记录

1. `c-flow`：`buildChecklist` 去掉未完成节点列表与 `nodeLine`；`checklist.test.ts` 三条用例改到新语义（只当前任务、前移只换当前任务、全部完成仍只写当前任务）。
2. `c-flow`：`CommandInput` 增 `sessionId?`；`runWithSession` 改为 `input.sessionId ?? api.currentSessionId()`；新增用例「命令优先用透传的会话 id」。
3. `c-command`：`RouteInput` 增 `sessionId?`；`HostCommandInvocation` 增 `agent?`；新增 `sessionIdOf` 并导出；handler 计算后按需放入派发入参；新增两条用例（有 agent 时透传、无 session 时省略字段）。
4. 文档同步；`docs/BACKLOG.md` 两条目在收尾时清理。

## 验收

| 编号 | 判据                       | 命令                                       | 结果                                      |
| ---- | -------------------------- | ------------------------------------------ | ----------------------------------------- |
| 1    | `c-flow` 类型检查与用例    | `pnpm -C c-flow run check` / `run test`    | 退出码 0；`tests 148 / pass 148 / fail 0` |
| 2    | `c-command` 类型检查与用例 | `pnpm -C c-command run check` / `run test` | 退出码 0；`tests 77 / pass 77 / fail 0`   |
| 3    | 构建                       | `pnpm run build`                           | 退出码 0                                  |
| 4    | 文档检查                   | `pnpm run check:docs`                      | 通过（错误 0 / 警告 0）                   |

## 偏差

1. 清单标题由「任务清单（根 …，模式 …）」改为「当前任务（根 …，模式 …）」，与内容一致；无其它形状变化。
2. `RouteInput.sessionId` 与 `HostCommandInvocation.agent` 均为可选字段，宿主未给时行为与改动前一致。

## 收尾

1. 回写 `c-flow`、`c-command` 的 `PLAN.md` / `README.md` / `DESIGN.md` / `TASKS.md` 相关段落。
2. `docs/BACKLOG.md` 清理上述两条目；本文件移入 `docs/archived/`。
