# TUI：致命异常文本绕过 stderr 桥直写终端（接取条目：`docs/BACKLOG.md`「TUI：未捕获异常的报错文本被 stderr 桥截走，闪退时无输出」）

状态：关闭　　开启：2026-12-18　　关闭：2026-12-18
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 运行期发生 `uncaughtException` / `unhandledRejection` 时，渲染器退出处理器恢复终端后，把异常文本直达真实 stderr（即使运行期 stderr 桥已安装），不再被桥转成回合区 notice 后随 `process.exit(1)` 静默丢失。
2. 普通运行期 stderr 仍由桥按行转回合区，行为不变；异常文本格式保持 `String(injected) + "\n"`，不改堆栈输出。
3. 桥内未成行的残行不随致命退出刷出（用户 2026-12-18 选 a 的已知取舍）。

## 调研 （来源：源码 / 子进程复现）

1. 现象与链路：渲染器退出处理器 `TUI/src/renderer/index.ts:293-302` 先 `restore()`，再写 `process.stderr.write(异常文本 + "\n")`，随后 `process.exit(1)`；App 启动时 `TUI/src/app/index.ts:1918-1921` 用 `installStderrBridge` 接管 `process.stderr.write`，桥（`TUI/src/app/adapter/stderr-bridge.ts:61-98`）把完整行交 `#notice` 进回合区（等下一帧）；`process.exit(1)` 立即执行，notice 来不及上屏；桥只在 `#stop()`（`TUI/src/app/index.ts:1938-1941`，由 `main.ts` 的 `process.once("exit")` 触发）还原，已晚于该写入。
2. 复现（node v24.16.0 子进程，`createRenderer({ rawMode: false, exitOnClose: false, write: () => {} })` 后 `Promise.reject(new Error(...))`）：
   - 不装桥：stderr 输出 `Error: boom-repro-no-bridge`，退出码 1。
   - 装桥（sink 落盘）：stderr 为空，退出码 1；sink 文件收到 `SINK:Error: boom-repro`。
3. 现有测试：`TUI/tests/exit-handlers.test.ts` 只覆盖 SIGHUP / SIGINT / SIGTERM；`TUI/tests/stderr-bridge.test.ts` 覆盖桥的按行交付 / 回调 / 还原；致命异常路径无测试。
4. 既有约定：renderer 是终端基座，负责 raw mode 与退出恢复；stderr 桥属 app 适配层；renderer 不 import app。

## 决策 （决策项 = 数字、选项 = abcd；用户 2026-12-18 选定）

1. 致命异常文本的输出通道：
   - a 渲染器退出处理器直写原始 stderr（`fs.writeSync(2, …)`，失败回退 `process.stderr.write`），桥与 App 不改。
   - b 渲染器经回调通知 App 先 `restore()` 桥再走原写出通道。
   - c 保留桥，退出前同步把 notice 刷上屏再退出。
   - 选定：**a**。
   - 理由：改动集中在渲染器退出路径，不新增渲染器与 App 的协调接口，不依赖桥的安装时机；普通运行期 stderr 行为不受影响。代价是桥内未成行残行不随致命退出刷出，记为已知取舍。
2. 变更流程：走标准流程（追踪文档 + 检查点）；改动涉及退出路径、测试与文档，且需人工确认真机效果，不适用快速流程。
3. 决策文档提交点（2026-12-18）：用户选「否，合并到关闭后提交」。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记：BACKLOG 条目标〔进行中〕并挂本追踪文档（已完成）；
   2. 代码：`TUI/src/renderer/terminal.ts` 新增 `writeFatalError(text)`（同步写 fd 2，失败回退 `process.stderr.write`）；`TUI/src/renderer/index.ts` 退出处理器改用 `writeFatalError`；
   3. 测试：新增 `TUI/tests/renderer-fatal.test.ts`，子进程覆盖桥在场时 `unhandledRejection` 与 `uncaughtException` 两条路径：异常文本出现在 stderr、桥 sink 未收到异常文本、普通行仍进桥、退出码 1；
   4. 文档：`TUI/README.md` 退出链段与 `TUI/docs/DESIGN.md` §5 退出链补「致命异常文本直写原始 stderr（绕过运行期桥）」口径；
   5. 验证：TUI `check` / `build` / `test`、全仓 `pnpm run check` / `build` / `test`、`pnpm run check:docs`、`format`、`git diff --check`；真机或隔离副本验证（见「测试与证据」）；
   6. 收尾：BACKLOG 清理条目并更新完成范围、完成索引追加第 79 条、回写文档、追踪文档归档、清理临时物、按检查点询问提交。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-18-tui-fatal-error-bypass-bridge.md`；
   2. `TUI/src/renderer/terminal.ts`、`TUI/src/renderer/index.ts`；
   3. `TUI/tests/renderer-fatal.test.ts`；
   4. `TUI/README.md`、`TUI/docs/DESIGN.md`；
   5. 收尾时 `docs/archived/2026-12-18-tui-fatal-error-bypass-bridge.md`、`docs/archived/2026-12-13-backlog-new-gen-completed-index.md`。
3. 明确不做：
   1. 不改 `TUI/src/app/adapter/stderr-bridge.ts` 与 `TUI/src/app/index.ts`（桥的普通转交与还原口径不变）；
   2. 不改异常文本格式（仍 `String(injected)`，不加堆栈）；
   3. 不改信号退出（SIGINT / SIGTERM / SIGHUP）与正常退出链；
   4. 不刷出桥内未成行残行；
   5. 不改 `docs/new-generation/*`、其他包与其它 BACKLOG 条目；
   6. 不提交、不推送（按检查点询问）。

## 实现记录

1. 2026-12-18 登记：`docs/BACKLOG.md` 条目置〔进行中〕并挂本追踪文档；建 `docs/implementation/` 与本文档；用户选定方案 a，决策文档提交点选「否，合并到关闭后提交」。
2. `TUI/src/renderer/terminal.ts`：新增 `writeFatalError(text)`——`fs.writeSync(2, text)` 同步直写 fd 2，抛错时退回 `process.stderr.write(text)`（再抛即忽略）；文件头退出路径注释同步。
3. `TUI/src/renderer/index.ts`：退出处理器异常分支由 `process.stderr.write(...)` 改调 `writeFatalError(...)`，补注释说明此时运行期 stderr 桥仍在。
4. `TUI/tests/renderer-fatal.test.ts`（新）：2 例（`unhandledRejection` / `uncaughtException`）子进程探测：装桥 → 普通写入进桥 → 建渲染器 → 触发致命异常；断言 stderr 含 `Error: <marker>`、桥 sink 收到 `normal-before` 且不含 marker、退出码 1。
5. 文档：`TUI/README.md` 退出链段与 `TUI/docs/DESIGN.md` §5 退出链补「致命异常文本绕过运行期 stderr 桥直写原始 stderr」口径。
6. 验证：TUI `check` / `build` / `test` 与全仓 `pnpm run check` / `build` / `test`、`pnpm run check:docs` 全过；隔离副本真机验证通过（见「测试与证据」）。

## 偏差

无。

## 测试与证据

1. `pnpm -C TUI run check` → 退出码 0；`pnpm -C TUI run build` → 退出码 0。
2. `pnpm -C TUI run test` → `tests 1337 / pass 1337 / fail 0`（新增 2 例）：
   - `✔ 桥在场时 unhandledRejection：异常文本直达 stderr，桥 sink 不收异常文本，退出码 1`
   - `✔ 桥在场时 uncaughtException：异常文本直达 stderr，桥 sink 不收异常文本，退出码 1`
3. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（TUI `pass 1337 fail 0`，其余包 `fail 0`）。
4. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 707 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
5. `format` 对改动文件执行 → `TUI/src/renderer/index.ts`、`TUI/tests/renderer-fatal.test.ts` 有格式化，其余 `unchanged`；`git diff --check` 退出码 0。
6. 隔离副本真机验证（2026-12-18，真实 `dsh --profile fff` + 真实 TUI 入口与 stderr 桥）：
   - 准备：`cp -a ~/.dsh/profiles/fff tmp/tui-fatal-verify/profiles/fff`，用仓库 `TUI/dist` 覆盖副本 `node_modules/@dsh-toolset/tui/dist`；以 `DSH_HOME=tmp/tui-fatal-verify NODE_OPTIONS=--import tmp/tui-fatal-verify/probe.mjs dsh --profile fff` 在 tmux（120×32）内运行。
   - 探针：8.5s 写 `process.stderr.write("BRIDGE-ACTIVE-PROBE\n")`（验证桥已接管运行期普通写入），9s 触发 `Promise.reject(new Error("TUI-FATAL-VERIFY-20261218"))`。
   - 结果：6s 时 tmux 截屏有 30 行非空内容（TUI 界面已起）；进程退出码 1；stderr 含 `Error: TUI-FATAL-VERIFY-20261218`（1 行）；`BRIDGE-ACTIVE-PROBE` 在 stderr 中 0 次（桥已接管普通写入），异常文本未被桥截走。

## 收尾

1. 回写文档：`TUI/README.md` 退出链段与 `TUI/docs/DESIGN.md` §5 退出链已同步「致命异常文本直写原始 stderr（绕过运行期 stderr 桥）」；`ROADMAP.md`、`PACKAGES.md`、`IMPLEMENTATION.md` 未改（非接口或架构变更）。
2. 条目：`docs/BACKLOG.md` 移除已完成条目，完成范围更新为第 61–98 行；完成登记追加到 `docs/archived/2026-12-13-backlog-new-gen-completed-index.md` 第 79 条。
3. 追踪文档移入 `docs/archived/2026-12-18-tui-fatal-error-bypass-bridge.md`，`docs/implementation/` 清空。
4. 人工确认（2026-12-18）：用户认可隔离副本真机验证；未改动真实 `~/.dsh` profile。
5. 临时物：`tmp/tui-fatal-verify/`（隔离 profile 副本、探针、stderr / pane / exit 日志）与 `tmp/repro-sink.txt` 已删除；tmux 会话已结束。
6. 提交：测试点用户选「否，合并到关闭后提交」；关闭点按询问结果执行，该提交为本次变更最后一次提交。
