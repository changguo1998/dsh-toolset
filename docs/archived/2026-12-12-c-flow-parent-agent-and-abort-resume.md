# c-flow 真机两处修：父 agent 回退取法与回滚后中止位复位（2026-12-12）

> 接取条目：`docs/BACKLOG.md`「c-flow：宿主 rc.5 的 `turn/end` 实参不带 `session.agent`，语义验收与 `subagent` / `workflow` 后端一律 `blocked`」；「c-flow：`flow rollback` 置上的中止位不复位，回滚后推进永久停摆」
> 状态：关闭（2026-12-13 关闭；真机复核结论见第 8 节）
> 层：项目级（`c-flow`）

## 1. 目标与判据

真机验收「c-flow 任务列表改为 DFS 当前叶子 + 分解」时暴露两处缺陷，本次一并修掉：

1. 宿主 `turn/end` 实参不带 `session.agent`，`parent` 恒取不到，语义验收与 `subagent` / `workflow` 后端一律 `blocked`，整树走不到 `done`。
2. `flow rollback` 置上的中止位只有插件重载才会清，回滚后 `c_flow_run continue` 无法恢复推进，`loop.message` 停在旧文案。

判据：

1. `turn/end` 实参没有 `session.agent`、但宿主 `ctx.agents` 有该会话的活 agent 时，语义验收按 `passed` 走完。
2. 两处都取不到父 agent 时仍按缺面 `blocked`（守成：不编造父级）。
3. `flow rollback` 之后回合末推进跳过且节点不动；再 `c_flow_run continue` 后中止位清除、`loop.message` 记「推进已开启」、回合末恢复推进。
4. `pnpm -C c-flow run check` / `run test` 通过，既有用例不退化。

## 2. 调研

1. 宿主 `AgentRegistry`（`@deepseek-ai/dsh-agent`）提供 `get(sessionId)`：按共享的 agent/session id 取活 agent，没有则 `undefined`（`lib/types/index.js:360-365`）。
2. `c-flow/src/hosts.ts:109-112` 的 `readParent` 只读 `session.agent`；`c-flow/src/engine.ts:687` 是唯一调用点。
3. `c-flow/src/engine.ts:651-654` 回合末遇中止位即跳过；`engine.reset()`（`:620-629`）清中止位，只在 `apply` 时调（`c-flow/src/index.ts:1009`）。
4. `c_flow_run continue` 分支（`c-flow/src/index.ts:822-826`）只做 `resetStoppedCurrent` + `push.advance()` + `setPaused(false)`。
5. `flow rollback` 调 `engine.abort(...)`（`c-flow/src/index.ts:690`），中止位用于打断正在跑的推进任务。

## 3. 决策（已定）

用户 2026-12-12 指令「先修复这两个问题, 然后重启验证」。实现口径由在下按调研定：

1. 父 agent：新增 `resolveParent(session, sessionId, agents)`，先 `session.agent` 再 `ctx.agents.get(sessionId)`；`EngineDeps.getAgents` 可选（缺省视为缺面），旧用例不必逐处补桩。
2. 中止位：`FlowEngine` 增 `clearAbort()`，由 `continue` 调用；`continue` 在未发生停住重试时记一行「推进已开启（c_flow_run continue）」，避免 `loop.message` 停留在旧文案。
3. 不动 `rollback` 置中止位的语义（打断在跑的推进仍是它的职责）。

## 4. 计划改动文件清单

| 编号 | 文件                                | 改动                                                                                |
| ---- | ----------------------------------- | ----------------------------------------------------------------------------------- |
| 1    | `c-flow/src/hosts.ts`               | 新增 `AgentsRegistryFace` / `readAgentsRegistry` / `resolveParent`                  |
| 2    | `c-flow/src/engine.ts`              | `EngineDeps.getAgents`（可选）、`FlowEngine.clearAbort`、回合末改用 `resolveParent` |
| 3    | `c-flow/src/index.ts`               | 装配 `getAgents`；`continue` 先 `clearAbort()`、按是否重试记状态行                  |
| 4    | `c-flow/tests/fake-host.ts`         | 新增 `FakeAgents`（`agents` 面）与 `agents` 选项 / 字段                             |
| 5    | `c-flow/tests/parent-agent.test.ts` | 新增三条用例（回退取父 agent、两处皆缺仍 blocked、回滚后 continue 恢复）            |
| 6    | `c-flow/DESIGN.md`                  | §3.3 中止位复位口径、§5.3 第 4 条父 agent 取法                                      |
| 7    | `docs/BACKLOG.md`                   | 登记两条并标〔进行中〕                                                              |

## 5. 实现记录

| 编号 | 任务       | 落地位置                                                                                     | 结论                                                |
| ---- | ---------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1    | 父 agent   | `hosts.ts` 的 `readAgentsRegistry` / `resolveParent`；`engine.ts` 回合末改用 `resolveParent` | ✓ 有 `agents` 面时语义验收 passed，无面时仍 blocked |
| 2    | 中止位复位 | `engine.ts` 的 `clearAbort`；`index.ts` 的 `continue` 分支、`resetStoppedCurrent` 改回布尔   | ✓ 回滚后回合末跳过，`continue` 后恢复推进           |
| 3    | 用例与文档 | `tests/parent-agent.test.ts`、`tests/fake-host.ts`、`DESIGN.md`、`docs/BACKLOG.md`           | ✓ 三条新用例通过                                    |

## 6. 验证

| 编号 | 范围   | 命令                                                                                | 结果                                        |
| ---- | ------ | ----------------------------------------------------------------------------------- | ------------------------------------------- |
| 1    | c-flow | `pnpm -C c-flow run check`                                                          | ✓ 退出码 0                                  |
| 2    | c-flow | `pnpm -C c-flow run test`                                                           | ✓ `pass 170` / `fail 0`（基线 167，新增 3） |
| 3    | 项目   | `pnpm run check` / `pnpm run build` / `pnpm run test`                               | 见第 7 节                                   |
| 4    | 真机   | 重启宿主后重跑 `c_flow_run new` → `c_flow_decompose({ mode: "plan" })` → `continue` | 待重启后复核                                |

## 7. 遗留

1. 真机复核未做：需重启宿主（插件重载才会清掉旧的中止位），再按第 6 节第 4 行验一遍六项。
2. 本文件的 `docs/BACKLOG.md` 条目清理与归档属收尾步骤，待提交确认后执行。

## 8. 真机复核结论（2026-12-13，本会话）

1. 父 agent：`c_flow_decompose({ mode: "plan" })` 后的语义验收不再报「取不到父 agent」，失败点前移到子代理 provider 未传（`SubagentError: no subagent provider registered for "undefined"`），说明回退取法生效；provider 缺口已另立条目。
2. 中止位：用户执行回滚后 `loop.state` 变 `paused`、消息「已回滚到节点 root」；随后 `c_flow_run continue` 返回 `paused: false`、消息「推进已开启（c_flow_run continue）」，推进恢复，无永久停摆。
