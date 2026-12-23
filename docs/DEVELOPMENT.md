# 开发与部署手册（agent 查用）

> 职责：agent 开发查用——命令全量、单包子包命令、人工验收入口、新机器一键安装、agent 面组合口径、构建 → 部署到 profile 的完整流程
> 不负责：每次会话必读的行为规范（语言 / 符号 / 术语 / 格式化 / 变更流程 / 内容变更规范）见根 `AGENTS.md`；包清单与职责见 `docs/PACKAGES.md`；面向人的快速开始与 profile 接入见根 `README.md`
> 过期条件：命令或脚本接口变化时随仓库维护

## 命令全量

仓库根 `package.json` 委托全部子包:

```sh
pnpm run check             # 全部子包类型检查（tsc --noEmit；与 test 同款并行调度）
pnpm run build             # 全部子包编译到 dist/（并行；按 scripts/pkg-order.sh 的拓扑分波）
pnpm run test              # 全部子包测试并行运行（scripts/test-parallel.sh：GNU parallel 为主、xargs 兜底，node --test）
pnpm run test:tui          # TUI 单包测试（开发迭代常用，避免全包并行）
pnpm run test:integration  # 集成测试入口（当前无包注册脚本，各包记 SKIP）
pnpm run test:coverage     # 覆盖率采集与汇总（dev/coverage/）
pnpm run check:docs        # 文档与注释标准检查（dev/standard/；改动文档后跑）
pnpm run check:docs:strict # 同上，警告也算失败
pnpm run test:e2e          # 真宿主端到端用例（scripts/test-e2e.sh；子进程形态，见 e2e/README.md）
pnpm run test:smoke        # 真机 smoke（scripts/run-smoke.sh；包名显式传入，缺省不跑）
pnpm run run:new-gen       # 人工验收：临时 DSH_HOME + 临时 profile 里起新代 TUI（不碰 ~/.dsh；等价 sh scripts/run-new-gen.sh）
```

`scripts/run-new-gen.sh` 是人工验收入口：它先按拓扑序构建全部子包（`--skip-build` 可跳过），再把仓内 profile 的清单复制到临时 `DSH_HOME` 下的 `profiles/new-gen-batch7/`（`link:../../x` 重写成仓内绝对路径，于是在该临时目录里装依赖），最后把 dsh 领进当前终端。缺省 `DSH_HOME` 为 `tmp/dsh-home`，可用 `NEWGEN_DSH_HOME` 覆盖；脚本拒绝使用 `~/.dsh`。**所有运行产物（`node_modules`、宿主生成的 `cordis.yml`、宽度符号列表 `tui-width-symbols.json`）都落在该临时目录（缺省 `tmp/`）下**（已被 `.gitignore` 忽略），仓内 `profiles/new-gen-batch7/` 只留声明文件（含 `pnpm-lock.yaml`）。退出后临时物留在该目录，可自行检查或删除；`dsh --profile new-gen-batch7 --dump-config` 可复核登录条目。`test:e2e` 仍走**子进程形态**（`e2e/harness.ts`：临时 `DSH_HOME` + `script -qec` PTY，见 `e2e/README.md`）；`c-path` 的真宿主对照用例经根 devDep `@deepseek-ai/dsh` 的 `profile-boot` 子路径在进程内起宿主（rc.4 无独立 `dsh-profile-boot` 包；需根 `node_modules` 已装 rc.4）；人工验收仍走这个入口。

`scripts/test-parallel.sh` 调度 `check` / `build` / `test` 时默认按包缓存跳过：首次通过后，`scripts/test-one.sh` 在 `node_modules/.cache/test-hash/` 记录该包输入哈希（`build` 另记 `dist` 摘要）；再次运行时哈希未变即记 `CACHE` 跳过，`build` 还须本包 `dist` 摘要与记录一致。输入哈希覆盖本包代码与配置（`src/`、`tests/`、`package.json`、`tsconfig.json`、`cordis.patch.yml`、`pnpm-lock.yaml` 等，排除 `dist`、文档与运行时产物）、传递依赖的 `@dsh-toolset` 包同口径文件及其 `dist` 摘要、根清单与调度脚本、脚本原文、Node 版本与平台；`test` 另含本包 `dist` 摘要（`c-path` 宿主用例读自身 `dist`）。失败会清除该包该脚本的缓存记录；`TEST_CACHE=0` 不读缓存、全部重跑（成功刷新记录、失败仍清除记录）。清空缓存直接删 `node_modules/.cache/test-hash/`；`test:integration` 当前无包注册脚本，`test:e2e` / `test:smoke` 不接入缓存。

构建序不写死包名：`scripts/pkg-order.sh <包名...>` 读各包 `package.json` 的 `@dsh-toolset/*` 依赖做拓扑分波，`scripts/test-parallel.sh` 与 `scripts/install.sh` 共用同一份逻辑。

`test:tui` 直接转给 `pnpm -C TUI run test`，即 `node --test 'tests/*.test.ts'`；要按测试名过滤时，在 `TUI/` 目录下跑 `node --test --test-name-pattern '<正则>' 'tests/*.test.ts'`。2026-12-18 起全仓测试适配 Node 26 strip-only 类型擦除：20 包 `test` 脚本、`scripts/test-e2e.sh` 与测试子进程去掉已移除的 `--experimental-transform-types`，源码与用例中的构造器参数属性改为可擦除写法。全仓测试基线为 Node `v26.15.1`（`TEST_CACHE=0 pnpm run test`），Node 24.16 同样可运行；环境依赖与告警口径：`c-spawn` 真会话用例依赖本机 herdr socket（缺省 `$XDG_CONFIG_HOME/herdr/herdr.sock` 或 `~/.config/herdr/herdr.sock`，缺失时打印 `herdr-channel-missing` 跳过；验证时可用空 `XDG_CONFIG_HOME` 显式跳过）；`e2e` 需真宿主与本机模型网关，前置与实测状态见 `e2e/README.md`；`c-path` 真宿主对照用例在并行全量高负载下可能触发宿主 watcher 上限告警（inotify `ENOSPC`，本机 `fs.inotify.max_user_watches=65536`），单包复测 50/50 通过且无告警，属环境限制（见 `c-path/TASKS.md` 追记）。

单个子包内直接运行各自的 `pnpm run check / build / test`（新代 TUI 只有这三个脚本，旧代的 `demo` / `bench` / `smoke:pty` 未随新代重建）。

## 一键安装（新机器）

装 dsh → 构建全部插件 → 建 profile 挂载 20 个包（TUI + 19 个插件）:

```sh
scripts/install.sh          # profile 名默认 fff；默认安装 dsh 0.3.0-rc.4；幂等，--force 才覆盖
scripts/install.sh --help   # 全部选项见 README.md「Wiring into a DSH profile」（README.zh.md「接入 DSH profile」）
```

安装默认版本为 `dsh 0.3.0-rc.4`；脚本要求 Node `^24.22.3 || >=26.13.1`（与宿主一致），不满足时直接退出。`--dsh-version` 可覆盖版本；根与 20 包的 `engines.node` 已同步。

本项目只用 TUI：agent 面走 profile 全局组合，**不配置 agent preset**（依据见 `docs/host/AGENT-COMPOSITION.md`），改组合落 profile 用户 patch。

## 构建 → 部署到 profile（本地迭代）

`scripts/install.sh` 一次生成**两个** profile（`--profile fff` 即可，无需额外参数）:

| profile     | 依赖协议         | 生效方式                                                            | 用途                |
| ----------- | ---------------- | ------------------------------------------------------------------- | ------------------- |
| `fff`（主） | `file:` 快照     | 改仓库不影响；需重跑 `scripts/install.sh --profile fff --sync` 刷新 | 正在跑的会话 / 验收 |
| `fff-test`  | `link:` 符号链接 | 改完 `pnpm run build` 即生效                                        | 新窗口实时开发      |

1. `pnpm run build` 编译到 `dist/`（产物性改动后按 AGENTS.md「变更流程」同步构建）。
2. 开发迭代走 `fff-test`：`dsh --profile fff-test`，改代码 → `pnpm run build` → 重启即看到新行为。
3. 想让它进主 profile：`scripts/install.sh --profile fff --sync`——脚本会删掉 pnpm 的「已是最新」标记重新装、并在装完后断开 pnpm 建的硬链接（`file:` 目录依赖默认硬链接，原地改写会串到 profile；脚本逐包复制一份替换，使主 profile 与仓库彻底解耦）。只重跑 `pnpm install` 不刷新快照（pnpm 不跟踪目录内容变化，已实测）。
4. 两个 profile 除依赖协议外内容一致（`dsh.profile.bundles` / `cordis.patch.yml` / `pnpm-workspace.yaml` 由脚本按主 profile 成品复制）；`--no-test-profile` 可只装主 profile，`--profile-test <名>` 改伴随名，`--mode link` 让主 profile 也用软链接。
