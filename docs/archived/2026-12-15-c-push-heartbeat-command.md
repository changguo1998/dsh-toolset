# c-push：新增 /heartbeat on|off slash 命令

状态：关闭　　开启：2026-12-15　　关闭：2026-12-15
本文件是本任务唯一的追踪文档与文档改动位置；计划外文件不改。

## 目标

按用户 2026-12-15 的裁定，为 c-push 增加人工心跳入口：

1. 新增独立 slash 命令 `/heartbeat`，带 `on` / `off` 两个子命令，经 `cCommand` 登记，作用于根会话。
2. `/heartbeat on <秒>`：间隔以秒为单位且必填；设置心跳间隔（调用 `cPush.schedule({ intervalMs })`）并排期，但不改变当前推进模式。
3. `/heartbeat off`：清除心跳间隔并撤销定时句柄，不改变当前推进模式。
4. `/push on` / `/push off` 保持原语义：`off` 暂停并撤销定时但保留已设间隔，`on` 按原间隔恢复排期。

完成判据：`/heartbeat on <秒>` 在自动推进态立即排期、在暂停态只记录间隔（`/push on` 后生效）；`/heartbeat off` 清除并撤定时；`/push off` 保留间隔、`/push on` 恢复；非法参数回错误回执；`c-push` 的 check / build / test 与全仓 check / build / check:docs 通过；文档与命令树同步；追踪文档归档。

## 调研

1. c-push 现有命令面只有 `push on|off`（`c-push/src/command.ts`），子命令 `execute` 不接受参数，自持类型不支持 `params`；`c-command` 已支持 `params` 位置参数、必填校验与数字转换（`c-command/src/route.ts:41-64`、`:129-144`），c-flow 的 `flow set` 已有带参子命令先例（`c-flow/src/commands.ts:347-390`）。
2. `cPush.schedule(input)` 已支持 `{ intervalMs }`，返回只撤本次排期的注销函数；自动推进态调用即排期，暂停态只记录参数；`pause` 撤销全部定时句柄但保留已登记参数，`advance` 按已登记参数重新排期（`c-push/src/index.ts:114-148`、`c-push/src/timer.ts:154-169`）。定时触发在会话活跃时跳过，空闲时到点注入默认推进消息（`c-push/src/cycle.ts:74-77`、`:106`）。
3. `push` 命令当前经 `cCommand` 登记，缺面时告警一次并在宿主 `ready` 后重试（`c-push/src/index.ts:199-237`）；测试假面 `FakeCommand` 支持多份声明与按名查找（`c-push/tests/fake-host.ts:139-160`）。
4. 宿主命令树与补全由 `cCommand.completions()` 投影，TUI 自动纳入补全候选；TUI 标题栏定时符号读 `cPush.status().scheduled`（`c-push/README.md:23`），设置/清除间隔后状态即更新，无需 TUI 改动。
5. 契约约束：命令树改动须同步 `docs/new-generation/IMPLEMENTATION.md` 5.0.3 与 5.13，新增命令须写进 `docs/new-generation/PACKAGES.md` 第 13 节（`IMPLEMENTATION.md:520-522`）。

## 决策

已定（用户 2026-12-15 问答选择）：

1. 命令形态：新增独立 `/heartbeat` 命令，带 `on` / `off` 两个子命令；不并入 `/push` 子命令。
2. 间隔与打开语义：秒为单位、`on <秒>` 必填、只设间隔；调用 `cPush.schedule({ intervalMs })`，不改当前 `paused` / `automatic` 模式。
3. 关闭语义：`/heartbeat off` 清除间隔并撤定时、不改模式；`/push off` 保留间隔、`/push on` 恢复原间隔。

规划补充（唯一做法）：

1. 秒数校验：必须是正数且换算后至少 1 毫秒（允许小数秒）；非法回 `{ kind: "error" }` 并给示例 `/heartbeat on 30`，不改已有排期。
2. 回执：`/heartbeat on` 写明间隔秒数、作用范围与排期状态（已排期 / 暂停态待 `/push on`）；`/heartbeat off` 写明已清除并撤销定时、推进模式保持值；`/push on|off` 回执保持原文案。
3. 心跳开关的注销句柄由 `c-push/src/index.ts` 持有：`/heartbeat on` 调 `service.schedule` 并保存返回的注销函数，`/heartbeat off` 调它并清空；重复 `on` 由 `schedule` 先撤旧句柄再按新参数排期；`/push on|off` 不动该句柄。
4. 命令层只通过 `PushCommandDeps` 调服务面动作，不直接 import c-command；`PushCommandSpec` 补 `params` 与带参 `execute`，保持结构兼容。
5. 任务树因回合末唤醒问题待后续处理，采用单根节点 + 综合机械验收一次收束，避免多节点跨回合卡住；工作流文档仍按标准流程登记与归档。

## 规划

阶段一（登记）：BACKLOG 条目、追踪文档与 c-flow 单根任务树。

阶段二（实现与测试）：`c-push/src/command.ts` 声明 `/heartbeat on|off` 与 `/push`；`c-push/src/index.ts` 接线并登记两个命令；`c-push/tests/command.test.ts` 与 `fake-host.ts` 适配并补心跳用例。

阶段三（文档同步）：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`。

阶段四（验收与收尾）：format、`c-push` check / build / test、全仓 check / build / check:docs；追踪文档归档、BACKLOG 移除、完成索引追加；汇报并询问提交。

逻辑验收标准：

1. `cCommand` 登记 `push` 与 `heartbeat` 两个命令；`heartbeat` 含 `on` / `off` 子命令，`on` 的 `seconds` 参数必填且为数字类型。
2. 自动推进态 `/heartbeat on 30` 后 `status()` 为 `{ scheduled: true, armed: true }`，手控时钟拨 30 秒触发一次注入；重复 `on` 覆盖旧间隔。
3. 暂停态 `/heartbeat on 30` 后 `status()` 为 `{ scheduled: true, armed: false }`，拨钟不注入；`/push on` 后 `armed` 为真并按间隔注入。
4. `/heartbeat off` 后 `scheduled` 与 `armed` 均为假、待触发定时为 0、拨钟不注入，模式不变；`/push off` 后 `scheduled` 仍真、`armed` 假，`/push on` 恢复排期。
5. 非法秒数回错误回执且不改已有排期；命令注销、缺面与 `ready` 重试覆盖两个命令。

## 计划改动文件清单

1. `docs/BACKLOG.md`、`docs/implementation/2026-12-15-c-push-heartbeat-command.md`（本文件）。
2. `c-push/src/command.ts`、`c-push/src/index.ts`、`c-push/tests/fake-host.ts`、`c-push/tests/command.test.ts`。
3. `c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`。
4. `docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`。
5. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加第 71 条）。

明确不做：

1. 不修改 `CPush` 服务面签名（不加 `clearSchedule` 等方法），不改变 `schedule`/`advance`/`pause`/`status` 语义。
2. 不设置默认心跳间隔，不新增 c-push 配置键，不自动开启心跳。
3. `/heartbeat on` 不改变 `paused` / `automatic` 模式，也不立即注入；首次触发在一个间隔之后。
4. 不修复回合末 c-push 唤醒竞态（用户要求稍后再看），不在本次修改 `turn.ts` / `cycle.ts` / `inject.ts`。
5. 不改 TUI 代码；不代为刷新 fff profile；不提交（收尾后询问）。

## 实现记录

1. 2026-12-15 登记：`docs/BACKLOG.md` 加入 `/heartbeat on|off` 条目；建本追踪文档；建 c-flow 任务树 `root3`（根）与单个机械验收子任务 `root3/a1`（覆盖本任务全部交付物；因回合末唤醒问题待修，单子任务一次收束）。
2. 2026-12-15 命令实现：`c-push/src/command.ts` 新增 `HEARTBEAT_COMMAND` / `HEARTBEAT_PARAM` / `HEARTBEAT_MIN_SECONDS` / `HEARTBEAT_INVALID_TEXT`、`PushCommandDeps.setHeartbeat` / `clearHeartbeat`、`parseHeartbeatSeconds`、`buildHeartbeatCommand`、`buildPushCommands`、`registerPushCommands`；`PushCommandSpec` 补 `params` / 带参 `execute`；`push` 回执文案不变，描述补「on 恢复间隔、off 保留间隔」；登记失败时回滚已登记项，告警改为 `push / heartbeat` 口径。
3. 2026-12-15 入口接线：`c-push/src/index.ts` 新增 `heartbeatDisposer` 与 `commandDeps`（`setHeartbeat` 调 `service.schedule({ intervalMs })` 并保存注销函数，`clearHeartbeat` 调它并清空；`advance` / `pause` 原样）；`registerPushCommands` 替换原单命令登记，缺面告警与 `ready` 重试覆盖两个命令；卸载时清空 `heartbeatDisposer`。
4. 2026-12-15 测试：`c-push/tests/command.test.ts` 扩为 12 例（原 6 + 心跳 6），覆盖两命令声明、自动推进态 `heartbeat on 30` 排期与到点注入、暂停态只记录与 `/push on` 恢复、五类非法秒数不改已有排期、`heartbeat off` 清间隔撤定时且模式不变、`/push off` 保留间隔与 `/push on` 恢复、重复 `on` 覆盖旧间隔、缺面与 `ready` 重试、卸载、登记失败回滚；`fake-host.ts` 未改（原假面已支持多声明与按名查找）。
5. 2026-12-15 文档：`c-push/README.md` 命令段与目录表、`c-push/PLAN.md` §1.5/§2/§3 步骤 9/§7.7/§8.11、`c-push/TASKS.md` 第 12 行、`docs/new-generation/PACKAGES.md` §13、`docs/new-generation/IMPLEMENTATION.md` 5.0.3 与 5.13 同步；`docs/BACKLOG.md` 移除本条目、更新完成范围并登记回合末唤醒问题（P1）；完成索引追加第 71 条。
6. 2026-12-15 收尾：追踪文档关闭并移入 `docs/archived/2026-12-15-c-push-heartbeat-command.md`；未提交，等待用户确认；`fff` profile 刷新由用户自行执行安装脚本。

## 偏差

1. c-flow 本拟用「单根节点综合验收」一次收束，但 `c_flow_run new` 建出的根节点 `acceptKind: skipped` 且无子节点会被判异常叶子；改为 `root3` 下挂单个机械验收子节点 `root3/a1`，全部交付物由 a1 的验收命令核对；根节点完成需下一回合末，受回合末唤醒问题影响（按用户要求本轮先做 slash 命令，后置处理），`c_flow_run continue` 已开启自动推进，c-push 会留存一条待续消息，下一次用户输入即可推进根节点验收。
2. `/heartbeat off` 只清除本命令经入口持有的排期注销句柄；未来若有其他上层直接调 `cPush.schedule`，其排期仍由调用方用自己的注销函数清除（本次不改 `CPush` 服务面签名）。
3. 秒数允许小数（换算后至少 1 毫秒），未限制整数；回执按输入值回显（如 `0.5 秒`）。
4. 回合末唤醒竞态按用户要求后置未修；已登记 `docs/BACKLOG.md` P1 条目（含宿主 `wakeDriver` 与 `turn()` 的竞态位置、日志证据与 c-flow `pause` 因素）。

## 测试与证据

1. `pnpm -C c-push run check` → 退出码 0，无 `error TS`。
2. `pnpm -C c-push run build` → 退出码 0，生成 `c-push/dist/src/index.js`。
3. `pnpm -C c-push run test` → `tests 78 / pass 78 / fail 0`（原 72 例 + 新增 6 例心跳用例）。
4. `pnpm run check` → 21 包 OK；`pnpm run build` → 21 包 OK；`pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 694 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
5. `pnpm run test` → 20 包 OK；`c-spawn` `pass 97 / fail 1`（`tests/live.test.ts:90` 既有环境失败：`c-spawn: herdr socket 不在（/home/guochang/herdr/herdr.sock）`）。
6. 真实 `c-command` 路由冒烟（`c-push` dist + `c-command` dist 的 `normalizeCommandSpec` / `matchRoute` / `dispatchCommand`）：
   - `push on` → `{"kind":"success","text":"自动推进已开启（作用于根会话）"}`
   - `heartbeat on 30` → `{"kind":"success","text":"心跳已开启：每 30 秒（作用于根会话，当前推进为暂停态，/push on 后开始计时）"}`
   - `heartbeat on 0.5` → 成功，间隔 500 毫秒
   - `heartbeat on` → `heartbeat on: 缺必填参数：seconds`
   - `heartbeat on 30 extra` → `heartbeat on: 多余参数：extra`
   - `heartbeat on abc` → `heartbeat on: 参数 seconds 需要数字：abc`
   - `heartbeat off` → `{"kind":"success","text":"心跳已关闭：已清除间隔并撤销定时（作用于根会话；推进模式保持暂停）"}`
   - 调用序列：`["advance","set:30000","set:500","clear"]`（未触发的非法输入未调用服务面）。
7. c-flow 任务树 `root3` 与 `root3/a1` 机械验收命令（收尾后手动执行）：

   ```text
   test -f docs/archived/2026-12-15-c-push-heartbeat-command.md && test ! -f docs/implementation/2026-12-15-c-push-heartbeat-command.md && ! grep -Fq 'c-push：新增 /heartbeat' docs/BACKLOG.md && grep -Fq 'c-push：新增 /heartbeat' docs/archived/2026-12-13-backlog-new-gen-completed-index.md && grep -Fq 'heartbeat on' c-push/README.md && grep -Fq 'heartbeat' c-push/PLAN.md && grep -Fq 'heartbeat' docs/new-generation/PACKAGES.md && grep -Fq 'heartbeat' docs/new-generation/IMPLEMENTATION.md && pnpm -C c-push run check && pnpm -C c-push run test && git diff --check && echo ROOT3-A1-ACCEPT-OK
   ```

   结果：`ROOT3-A1-ACCEPT-OK`（退出码 0；收尾后手动复核通过，回合末由 c-flow 再验收）。

## 收尾

1. 已回写：`c-push/README.md`、`c-push/PLAN.md`、`c-push/TASKS.md`、`docs/new-generation/PACKAGES.md`、`docs/new-generation/IMPLEMENTATION.md`；`docs/BACKLOG.md` 移除本条目并登记回合末唤醒问题（P1）。
2. 追踪文档已关闭并移入 `docs/archived/2026-12-15-c-push-heartbeat-command.md`；完成索引追加第 71 条（第 90 行），`docs/BACKLOG.md` 完成范围更新为第 61–90 行。
3. c-flow 任务树 `root3`：`root3/a1` 机械验收通过后当前节点前移到根 `root3`，根节点验收与整树完成按回合末推进（受回合末唤醒问题影响，`c_flow_run continue` 已开启自动推进并留存待续消息）；若未自动续推，下一次用户输入后即收束。
4. 遗留：回合末 c-push 唤醒竞态（`docs/BACKLOG.md` P1）；`fff` profile 刷新需用户执行 `scripts/install.sh --profile fff --sync` 并重启，之后真机验证 `/heartbeat on 30`、`/push on`、`/heartbeat off` 与 TUI 标题栏定时符号。
5. 未提交，等待用户确认提交范围。
