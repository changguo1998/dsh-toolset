# c-tool：会话释放写 S 级授权的异步拒绝未处理（接取条目：`docs/BACKLOG.md`「c-tool：会话释放时写 S 级授权的异步拒绝未处理，切换会话致 TUI 闪退」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 修复 `/session` 切换会话时的静默闪退：`session/disposed` 后 `c-tool` 写 S 级授权失败产生的异步拒绝不再成为 `unhandledRejection`，不再触发 TUI 退出。
2. 保留首次揭示、会话释放、插件卸载三处落盘时机与既有失败告警口径；S 级写入同步抛错或异步拒绝都只告警一次，不阻断切换与工具使用。
3. 残留的 TUI 静默异常问题不纳入本次修复，追加 BACKLOG 条目交后续任务。

## 调研 （来源：代码 / 既有诊断 / 2026-12-18 隔离副本复现）

1. 现象：用户先 `dsh --profile fff` 启动，再用 `/session` 切换到旧会话（如 tui-mxo7）时 TUI 立即静默退出，退出码 1；直接 `--resume tui-mxo7` 正常。
2. 复现：在 `tmp/` 下复制真实 `~/.dsh`，用 tmux 起 `dsh --profile fff` 并 `/session` 切换；切到 tui-mxo7 或任意其它会话均退出码 1。`NODE_OPTIONS=--trace-exit` 显示 `process.exit(1)` 由渲染器的 `unhandledRejection` 出口触发（`TUI/src/renderer/terminal.ts:64` → `TUI/src/renderer/index.ts:293-302`）。
3. 异常原文（在副本渲染器临时落盘取得）：

   ```text
   Error: cPath.resolve: 会话「tui-mxs4b4qd-ss1mm2va」不在宿主的 sessions 里，无法解析其 cwd
       at #cwdForSession (c-path/dist/src/index.js:134:19)
       at CPathService.resolve (c-path/dist/src/index.js:34:58)
       at CPathService.ensure (c-path/dist/src/index.js:37:32)
       at #pathFor (c-memory/dist/src/store.js:335:27)
       at #open (c-memory/dist/src/store.js:346:41)
       at StoreSet.write (c-memory/dist/src/store.js:279:36)
       at CMemoryService.write (c-memory/dist/src/index.js:86:28)
       at persistGrants (c-tool/dist/src/reveal.js:165:16)
       at Object.<anonymous> (c-tool/dist/src/index.js:383:9)
   ```

4. 链路：切换会话时 `resumeHostSession` 先采纳新句柄、再释放旧句柄（`TUI/src/app/controller/session-switch.ts:103-108`）→ 宿主移除旧会话并发出 `session/disposed` → `c-tool/src/index.ts:558-567` 的监听器调 `persistGrants` → `c-memory/src/store.ts:343` 的 `write` 为 async，内部经 `#open`/`#pathFor` 调 `cPath.ensure` → `c-path/src/index.ts:180-195` 的 `#cwdForSession` 从宿主 `sessions` 取会话，此时已取不到而抛错。
5. 异常未被处理：`c-tool/src/reveal.ts:255-279` 的 `persistGrants` 只在同步 `try/catch` 内调 `memory.write(...)`；`c-memory.write` 返回 Promise，拒绝逃逸为 `unhandledRejection`。对照同文件 `deliver`（`reveal.ts:146-175`）已对 `memorize` 的 thenable 挂 `.then(undefined, …)`，`persistGrants` 未同步该做法。
6. 为什么静默：TUI 启动后 `#stderrBridge` 接管 `process.stderr.write`（`TUI/src/app/index.ts:1918-1921`），渲染器退出处理器写入的异常文本被转成回合区 notice，紧接 `process.exit(1)` 未及出帧；因此终端无任何报错文本（登记为独立 BACKLOG 条目）。
7. 与 tui-mxo7 无关：从新建空会话切到 tui-mxo7、从 c8ef 切到 tui-mxo7 均复现；报错中的会话 id 为被切走的旧会话。`--resume` 启动不发生旧会话释放，故不触发。
8. 既有落盘口径：首次揭示成功即落 S 级（commit `f28d153f`），会话释放与卸载再落一次；`persistGrants` 注释明确「至少写一次空数组也写」，测试 `c-tool/tests/reveal-persist.test.ts` 覆盖首次揭示、重复不写、会话释放与卸载各写一次。
9. `c-path` 契约明确「会话取不到即抛明示例外」，不以磁盘回落；若在已删除空会话后回落补写 S 级目录，还会给已清理会话留下僵尸目录，故不在 `c-path`/`c-memory` 侧兜底。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 修复范围（2026-12-18 用户选择）：
   - a c-tool 单包：`persistGrants` 对 `memory.write` 返回的 thenable 挂拒绝处理并告警一次，保留首次揭示 / 会话释放 / 卸载三处落盘；补异步拒绝用例与 README 说明。
   - b 在 a 基础上让会话释放 / 卸载不再重复落盘（首次揭示已落盘）。
   - c 在 a 基础上同时让 TUI 致命异常文本绕过 stderr 桥直写终端（改 TUI 渲染器）。
   - 选定：**a**。
   - 理由：最小改动且直接消除未处理拒绝；保留既有三处落盘契约，不改 `c-path` 抛错语义与已清理会话不留目录；TUI 报错可见性属独立缺陷，登记为后续条目。
2. 异步失败的处理口径（随 a 选定）：
   - 选定：`persistGrants` 对 `memory.write` 返回的 thenable 调 `.then(undefined, onRejected)`，与同文件 `deliver` 同一形态；同步抛错与异步拒绝共用 `warnOnce("persist-failed", …)`，同一进程只告警一次；告警文案不再断言「重启后一定需重新揭示」，改为区分「本次写入未生效；首次揭示时失败则重启后需重新揭示」。
   - 理由：`unhandledRejection` 是闪退直接原因；与 `deliver` 保持同构易于维护；去重键沿用既有 `persist-failed`，不新增告警面。
3. 变更流程（2026-12-18 用户选择）：走标准流程（BACKLOG 条目 + 追踪文档 + check/build/test + 真机确认 + 四点提交询问）。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记（已完成）：`docs/BACKLOG.md` 追加本条目〔进行中〕与 TUI 报错被吞的遗留条目；建本追踪文档；
   2. 代码：`c-tool/src/reveal.ts` 的 `persistGrants` 处理 thenable 拒绝，抽出告警文案；
   3. 测试：`c-tool/tests/reveal-persist.test.ts` 新增异步拒绝单测与装配态会话释放用例（验证无未处理拒绝、只告警一次、三处落盘调用次数不变）；
   4. 文档：`c-tool/README.md` 补 S 级写入失败只告警一次的口径；
   5. 验证：c-tool 单包与全仓 `check` / `build` / `test`、`check:docs`、`format`、`git diff --check`；隔离副本真机复现 `/session` 切换不再闪退；
   6. 收尾：归档追踪文档、清理 BACKLOG 已完成条目、按检查点询问提交。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-18-c-tool-persist-async-rejection.md`；
   2. `c-tool/src/reveal.ts`；
   3. `c-tool/tests/reveal-persist.test.ts`；
   4. `c-tool/README.md`；
   5. 收尾时 `docs/archived/2026-12-18-c-tool-persist-async-rejection.md`（由追踪文档移入）。
3. 明确不做：
   1. 不改 `c-path` 的会话取不到即抛错口径，不改 `c-memory` 的 S 级路径解析，不新增磁盘回落或缓存；
   2. 不改首次揭示 / 会话释放 / 卸载三处落盘时机，不改「空数组也写」口径；
   3. 不改 TUI 渲染器、`stderr-bridge` 与 `unhandledRejection` 退出策略（另行登记 BACKLOG）；
   4. 不改 `c-tool/src/index.ts` 的订阅与卸载逻辑；
   5. 不改其它包与其它进行中任务的追踪文档/BACKLOG 条目；
   6. 不提交、不推送（按检查点询问）。

## 实现记录

1. 2026-12-18：登记 `docs/BACKLOG.md` 两条（本任务条目置〔进行中〕；TUI 报错被吞条目仅登记）；建本追踪文档；完成调研、决策项 1–3。用户选择方案 a 与标准流程；决策点提交询问选「否，合并到关闭后提交」。
2. `c-tool/src/reveal.ts`：`persistGrants` 新增 `warnFailed`，对 `memory.write` 返回值做 thenable 判断并挂 `.then(undefined, warnFailed)`（与同文件 `deliver` 同口径）；同步 `catch` 复用同一告警；告警文案改为「本次写入未生效；首次揭示时失败则重启后需重新揭示」；注释补异步拒绝口径。
3. `c-tool/tests/reveal-persist.test.ts`：新增 2 例——`persistGrants：异步写拒绝只告警一次，不产生未处理拒绝`（单测，覆盖重复调用去重与告警文案）与 `装配：会话释放时 S 级异步拒绝只告警一次，不产生未处理拒绝`（装配态：首次揭示落盘 → 替换 `write` 为异步拒绝 → 触发 `session/disposed` → 等一轮事件循环后断言仍落盘一次、只告警一次、无未处理拒绝；随后 `dispose()` 不重复写、不抛）；文件头判据补一条。
4. `c-tool/README.md`：依赖与降级第 2 条补「S 级写入同步抛错或异步拒绝只告警一次、不向上抛、不影响会话切换与工具使用」。
5. 验证：`pnpm -C c-tool run check` / `build` / `test`、全仓 `pnpm run check` / `build` / `test`、`pnpm run check:docs`、`format`、`git diff --check` 均通过；隔离副本真机复验 `/session` 切换不再退出（详见「测试与证据」）。
6. 2026-12-18 测试检查点：用户选「你自行重装重启确认」与「否，合并到关闭后提交」；当前不提交、不关闭，待用户重装重启验证后收尾。
7. 2026-12-18 真机确认：用户执行重装并重启（主 profile 安装副本 `~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-tool/dist` 与仓库 `c-tool/dist` `diff -rq` 退出码 0，`reveal.js` 06:23:06），实测 `/session` 切换旧会话不再闪退，回复「重启并测试了,没有问题了」。

## 偏差

1. 计划外未改生产文件；测试与 README 均在计划清单内。
2. 新增 BACKLOG 遗留条目「TUI：未捕获异常的报错文本被 stderr 桥截走，闪退时无输出」（计划中已列明不做 TUI 修复，登记交后续任务）。
3. 真机确认方式：先在 `tmp/` 隔离副本（真实 `~/.dsh` 复制 + 换入仓库 `c-tool/dist`）用 tmux 复验切换不闪退；再由用户本人重装重启主 profile 确认真机通过。

## 测试与证据

1. `pnpm -C c-tool run check` → 退出码 0；`pnpm -C c-tool run build` → 退出码 0。
2. `pnpm -C c-tool run test` → `tests 94 / pass 94 / fail 0`（原 92，新增 2 例）；关键新用例：
   - `✔ persistGrants：异步写拒绝只告警一次，不产生未处理拒绝`
   - `✔ 装配：会话释放时 S 级异步拒绝只告警一次，不产生未处理拒绝`
3. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（c-tool `pass 94 fail 0`，其余包 `fail 0`）。
4. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 706 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
5. `format` 对改动文件执行 → 5 个文件全部 `unchanged`；`git diff --check` → 退出码 0。
6. 隔离副本真机复验（2026-12-18）：
   - 复现方法：`cp -a ~/.dsh tmp/repro-fix`，用仓库 `c-tool/dist` 覆盖副本 `profiles/fff/node_modules/@dsh-toolset/c-tool/dist`；tmux 内 `DSH_HOME=tmp/repro-fix dsh --profile fff`，等首帧后输 `/session`，选 `tui-mxo7` 回车。
   - 修复前（同方法、未换 dist）：切换后退出码 1，渲染器 `unhandledRejection` 出口触发；临时落盘取得 `cPath.resolve: 会话「…」不在宿主的 sessions 里` 栈。
   - 修复后：面板选中 tui-mxo7 回车，界面显示 `[06:21:18 tui] 已切换到会话「未完成条目按工作量推进与重启后验收」`，12 秒后 tmux 会话仍存活（`alive: YES`），stderr 仅两条启动告警、无异常文本与未处理拒绝；`tmp/repro-fix` 与临时日志已清理。
7. 真机重装确认（2026-12-18）：
   - `diff -rq c-tool/dist ~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-tool/dist` → 退出码 0；安装副本 `reveal.js` mtime `2026-12-18 06:23:06`，仓库构建 mtime `06:23:02`。
   - 用户重装并重启后实测 `/session` 切换旧会话正常、无闪退（用户确认「重启并测试了,没有问题了」）。

## 收尾

1. 回写文档：`c-tool/README.md` 已同步 S 级写入失败只告警一次的口径；`c-tool/DESIGN.md` 未记 S 级落盘细节，架构未变，未改；`ROADMAP.md` 无需改。
2. 追踪文档移入 `docs/archived/2026-12-18-c-tool-persist-async-rejection.md`；`docs/implementation/` 目录随之清空。
3. `docs/BACKLOG.md`：清理本任务已完成条目；保留新增遗留条目「TUI：未捕获异常的报错文本被 stderr 桥截走，闪退时无输出」（来源改指归档后的追踪文档）；完成登记追加到 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 78 条，完成范围更新为第 61–97 行。
4. 临时物：`tmp/repro-crash`、`tmp/repro-fix`、`tmp/crash-run1.*`、`tmp/fix.*`、`tmp/sw*.err`、`tmp/sw*.pipe`、`tmp/tui-crash.txt` 已清理；未改真实 `~/.dsh` 下的会话与配置（主 profile 由用户自行重装）。
5. 提交：按关闭点检查点询问，用户同意后提交本次剩余全部变更（c-tool 源码 / 测试 / README、BACKLOG、归档追踪文档与完成索引）；该提交为本次变更最后一次提交。
