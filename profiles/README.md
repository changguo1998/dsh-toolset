# profiles

随仓库分发的 DSH **profile 配置示例**：`example/` 是可直接复制的 profile 三件套骨架，演示本项目插件如何挂进 profile，以及用户层如何覆盖宿主 / 插件配置（含个人模型配置的占位写法）。

本目录是 **profile**（进程装配与插件挂载层，装到 `~/.dsh/profiles/`）：本项目只用 TUI，agent 面就由这里的 profile 全局组合提供，**不使用 agent preset**（说明与依据见 `../docs/host/AGENT-COMPOSITION.md`）。

## 内容

| 文件                          | 作用                                                                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `example/package.json`        | profile 清单：`dsh.profile.bundles` 列出要加载的 bundle 层，`dependencies` 指向本仓库包（`link:` 实时开发 / `file:` 稳定快照，见下方「用法」） |
| `example/cordis.patch.yml`    | 用户层 patch：`- id:` 覆盖既有条目、`- insert:` 新增条目；含个人模型配置的 `PROVIDER` / `MODEL` 占位写法                                       |
| `example/pnpm-workspace.yaml` | profile 内 pnpm 行为（`nodeLinker: hoisted`），与宿主 `initProfile` 生成的默认内容一致                                                         |

## 用法

一键安装（推荐，含 dsh、全部插件构建与 profile 挂载）：

```sh
scripts/install.sh                 # profile 名默认 fff；同时生成 fff-test（软链接版）
scripts/install.sh --profile dev   # 换 profile 名（伴随名 dev-test）；--plugins 可只选哪些插件
scripts/install.sh --help          # 全部选项
```

一次运行生成两个 profile，只有插件链接方式不同：主 profile（默认 `fff`）依赖值用 `file:`，pnpm 把插件内容落成 `node_modules` 下的真实副本并在装完后断开与仓库的硬链接（仓库改动不影响它，重跑安装才刷新）；伴随 profile（默认 `fff-test`）依赖值用 `link:`，改完 `pnpm run build` 即生效。两者除依赖协议外一致（`bundles` / `cordis.patch.yml` / `pnpm-workspace.yaml` 都按主 profile 成品复制）。`--no-test-profile` 只装主 profile，`--profile-test <名>` 改伴随名，`--mode link` 让主 profile 也用软链接。

profile 侧脚本写下的都是**副本**（`package.json` / `cordis.patch.yml` / `pnpm-workspace.yaml`）；插件本身按上面的协议指向仓库或留快照。想让插件彻底不依赖仓库路径，用 `dsh plugin --profile <p> add <包名或 tarball>` 换成发布式安装。

手工复制示例（`profiles/example/` 是最小子集模板：只含 5 个本仓包——`tui` / `c-path` / `c-memory` / `c-constrain` / `c-flow`；完整 20 包清单由 `scripts/install.sh` 生成）：

```sh
# 1) 复制示例到宿主 profile 目录（目录名 = `dsh --profile <名字>` 的名字）
cp -r profiles/example ~/.dsh/profiles/myprofile

# 2) 把 package.json 里的依赖占位路径改成本仓库真实路径
#    "link:/path/to/dsh-toolset/TUI" → "link:$PWD/TUI"（实时开发）
#    或 "file:$PWD/TUI"（稳定快照；装完后再整包复制一份断开 pnpm 建的硬链接）。
#    注意 pnpm 对 file: 目录依赖不跟踪内容变化（已实测，见 docs/DEVELOPMENT.md）：改源码后要重装才生效
#    （删掉 node_modules/.modules.yaml 再 pnpm install，scripts/install.sh 已代劳）。

# 3) 装依赖：全部指向本仓库包时可跳过（link:）或不联网（file:）；含第三方包时必须装
cd ~/.dsh/profiles/myprofile && pnpm install

# 4) 核对组合树后启动
dsh --profile myprofile --dump-config
dsh --profile myprofile
```

## 边界

- 只放配置骨架，**不含凭据、令牌、私有端点或真实模型名**：模型 provider 名、访问凭据与端点由 profile patch 中的对应插件条目管理（如 `llm-pi-ai`），本目录**不包含它们**，个人模型配置一律以 `PROVIDER` / `MODEL` 占位、复制后替换；示例里的依赖路径一律用 `/path/to/...` 占位（`link:` / `file:` 两种写法见「用法」），需自行替换。
- 用户层 patch 的 `config` 是**整键替换**（`dsh-app-boot` 的 `composeEntries` → `cordis-plugin-include` 的 `applyEntryPatches` 按顶层键赋值）：覆盖带默认表的条目（如 `compaction-basic` / `llm-pi-ai`）时，未重述的字段回落到插件 schema 默认值，故示例只重述要改的字段。
- 行**缺 `config`** 时宿主按该包 `Config` schema 校验 `undefined`：只含带默认值 / 可选字段的包照常激活，但**含 `.required()` 字段**的包会激活失败并打 `N entry did not activate`（如 `message-feedback.maxNoteBytes`）——`--dump-config` **查不出来**（它不实例化插件），须真机启动看 stderr。新增 `- insert:` 官方行前先核对目标包 schema 的 `.required()` 字段。
- 示例的条目 id 取自当前基线 rc.4：宿主 `dsh-base` 的 `compaction-basic` / `hmr` / `session-title-llm` / `agent-default-model` / `llm-pi-ai` / `agent-team` / `plan-mode` / `tool-goal` / `tool-todo`（后两条停挂）等，以及本仓 `tui` / `c-path` / `c-memory` / `c-flow` / `c-constrain` / `c-spawn` 与 `subagent` / `tool-subagent` / `deepseek-account` / `llm-deepseek-account` 等覆盖行、多组 `- insert:` 行；`rc.4` 相关项已按 2026-12-19 D4/D6 裁定处理：`apply_patch` 接受默认开启并加入 `c-tool` 初始工具集（profile 不写 `applyPatch:false`）；`message-feedback` 明确 TUI-only、不提供冷反馈（不挂 `session-controller`）；`workspace-changes` 接受默认 `timeoutMs: 3000`（不显式覆盖）；`subagent-model-selection-settings` 注释改为实时采样（不补 `defaultModel`）；`profiles/new-gen-batch7` 的 `task-engine` 陈旧行已删除；仓内 profiles 已按上述处理，真实 `~/.dsh/profiles/fff` / `fff-test` 后续经用户批准同步（备份 `~/.dsh/backups/2026-12-19-profile-d4-20261219-225528/`）并于 23:16 重启验收；2026-12-20 08:32 再次将 21 包同步到真实 `fff` 快照与 `fff-test` link（含 `c-spawn` socket 修复、TUI `/tools` / `/fork`、`c-boundary` 等）并重启（08:35 起新会话）；`/tools` 真机验收通过；`/fork` 真机验收发现 live 子会话 `/session` 不可切换，已由 `04c5971a` 修复，08:59 再次同步 21 包并重启；TUI bundle 挂载 `time-context` 于 09:03 随 `--sync` 带入 `fff`，09:05 重启后生效并真机验收通过（提示行正常；`/fork` → `/session` 切换同轮复验通过）。背景见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §3.2 与 §5.3。宿主升级后若 id 变化，`dsh --profile <p> --dump-config` 与启动日志里的 patch 告警是最快的核对手段。`hmr` 生成区由 `install.sh` 按 profile 分化：主 profile 默认**配置热重载**（`root: []`，只监听 profile 配置、不监听仓库，省 inotify）；伴随 profile（link: 开发形态）才写启用仓库监视版——`base` 指仓库绝对路径、`root: ['.']` 相对 base，忽略 `**/*.md` / `**/docs/**`（hmr 的 baseDir 默认是 profile 目录，只写 root 会监听错位置）。
- 示例不含 profile 根的 `cordis.yml`：它是宿主在**每次启动时重写**的空条目桩（只作 loader 的 anchor，手改无效），配置一律写在 `cordis.patch.yml`。同理 `node_modules/`、`.dsh-module-fallback/` 与 `$DSH_HOME/profiles/node_modules` 也由宿主每次启动自行维护。
