# agent 面组合与 preset 现状（TUI 走 profile 全局组合）

> 职责：agent 面组合现状与官方依据（TUI 走 profile 全局组合、不配 preset）
> 不负责：TUI 命令与渲染实现（见 `TUI/docs/`）
> 过期条件：宿主组合 / preset 机制变化时复核

> 结论一句话：**本项目只用 TUI，agent 面由 profile 的全局组合（`dsh-base` + 本项目 bundles + `cordis.patch.yml`）提供，不配置、不加载 agent preset。**
> 核对时间 2026-09-25；官方仓库 `~/GithubRepos/deepseek-harness` `master` `477b4f4205`（= tag `dsh-v0.1.7-rc.2`）；当时本项目运行基线 `dsh 0.1.7-rc.2`（历史）。
> 2026-12-15 复核：结论仍成立——新代 21 包的 `profiles/example/` 与 `profiles/new-gen-batch7/` 均无 `agent-presets` 行；宿主 0.2.2-rc.3 / rc.5 的升级记录未涉及 preset 机制变更（见 `docs/host/HOST-UPGRADE-0.2.2-rc.5.md`）。
> **2026-12-18 rc.4 复核（当前基线 `dsh 0.3.0-rc.4`）**：结论仍成立，但机制细节有增量——① `dsh-base` 现含 `agent-preset-registry` 行且 `disabled: true`（`packages/bundle/base/cordis.patch.yml:185-186`），由 `web-app`（`packages/bundle/web-app/cordis.patch.yml:711`）、`headless`（`packages/bundle/headless/cordis.patch.yml:15`）与 rc.4 新增的 `sdk-preset`（`packages/bundle/sdk-preset/cordis.patch.yml:123`）各自启用；TUI 这类单组合 profile 不启用。② registry 的 `default` 变可选（`defaultId: string | undefined`，新增 `selectedDefault` volatile 与 `agentPresetSelectable` / `composed` 投影）；启用 registry 时无预设会话首轮前自动补记 `agent-preset/selected`。③ 新代 TUI 命令表已无 `/preset`（40 条命令含 6 旧代别名），只被动消费 `agent-preset/selected` 作标题栏数据面。④ base 新增 `agent-team` / `tool-agent-team` 行（Team 模式新会话默认关闭），不属于 preset 机制。⑤ 真实 fff dump 实测无 `agent-presets` 活跃行（`agent-preset-registry` 行为 `disabled: true`，见 `docs/host/HOST-PACKAGES.md` §1/§2）。下文第 1、2 节为 2026-09-25 的历史核对记录（行号已按 rc.4 复核行更新），其余未重跑。

## 1. 官方设计：TUI 是"没有 preset 的单组合面"

- `packages/client/ui-user-questions/README.md:74`（同 `src/index.ts:7`，rc.4 行号）：`ask_user_question` 行属于需要它的各 preset，"**and to the TUI composition, which has no presets**"。
- `packages/bundle/web-app/cordis.patch.yml:596`（rc.4 行号）：base 保留那些 agent 面工具行是 "for the TUI, which is single-session and composes its agent process-wide"；Web 面才禁用它们并改由每会话 preset 装配。
- `packages/bundle/headless/src/index.ts:339`（rc.4 行号；另 193 行）：同类单组合面 "composes no preset roster, so the model-facing rows sit in the [agent plane]"，并拒绝恢复在 preset 下跑过的会话。
- rc.4 各 bundle 对 `agent-preset-registry` 的引用：`base` 含禁用行，`web-app` / `headless` / `sdk-preset` 各自启用，`sdk-app` / `sdk-minimal` / `acp-app` 仍为 0（2026-09-25 时 web-app 6 处、其余为 0；sdk-preset 为 rc.4 新增）。
- 官方自带 TUI 包（`packages/ui/tui`，`1119c537d0` 加入）已在 `10bb9cbf4a`（2026-08-04，"cleanup: remove TUI package and legacy dsh entrypoints"）删除；其 README 自述只拥有交互呈现——"Agent lifecycle, persistence, and the model-facing `ask_user_question` tool remain separate composition entries"，配置面没有 preset 概念（`sessionId` 默认 `main`，单会话身份）。

## 2. 本机验证（2026-09-25 历史记录）

- `dsh --profile fff --dump-config` 无 `agent-presets` 行；对照 `dsh --profile web --dump-config` 有该行（`default: standard`）。
- 新会话首轮工具目录（会话日志 `request/header`）= base 官方 agent 面 + 本项目插件工具共 37 个；缺 preset 独有工具（如官方 `standard` 的 `present`），也缺自定义 preset 里的工具（如 liangshen 的 `skill_search`/`skill_load`）。
- 系统提示为宿主默认 persona（composed tree 里 `personaPrefix: ''`），不是 preset 内 persona 行的前缀/后缀。
- 因此目录式 preset 配置（`$DSH_HOME/.agent-presets/<id>/` 与 `settings.yaml` 的 `agent-presets.default`）在本 profile 下是空配置：该 settings 命名空间没有 provider。TUI 的 `/preset` 提示「agent 预设服务不可用」是 fail-safe 正常路径（装配证据见 `../../TUI/docs/DESIGN.md`）。

**2026-12-18 rc.4 复核（实测）**：`dsh --profile fff --dump-config` 中 `agent-preset-registry` 行为 `disabled: true`，无活跃 `agent-preset` 声明行；新代 TUI 请求头工具面 **39** 个（22 初始完整 + 17 短说明 / 占位，c-tool 接管口径，D4 后；见 `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` §5.3）；新代 TUI 本地命令表无 `/preset`，只被动消费 `agent-preset/selected`；`agent-team` / `tool-agent-team` 行随 base 挂载但 Team 模式默认关闭。系统提示 persona 基线本轮未重测。

## 3. 落点：要改 agent 面就改 profile

- 改工具 / 提示 / 人格：`~/.dsh/profiles/<p>/cordis.patch.yml` 的用户 patch（本项目已用它覆盖 `compaction-basic.thresholdRatio`、替换会话标题 provider）。
- 需要多套组合：用多个 profile（`dsh --profile <p>`，`dsh --from-default-profile <模板>` 派生），或 `--patch` 叠加临时层。
- 新代 TUI 已无 `/preset` 命令（旧代保留该命令、宿主没挂 registry 时只提示不可用，属历史）；本项目不为其挂 preset roster，仅消费 `agent-preset/selected` 作标题栏数据面。
- 配置面同理：0.1.7 起 settings 的命名空间 = **profile 插件条目 id**，写入落 profile 的 `cordis.patch.yml`（`$DSH_HOME/settings.yaml` 只作一次性导入，随后改名 `.imported`）；provider / 凭据 / 插件配置都按「条目 id」定位，细节见 `docs/host/HOST-UPGRADE-0.1.7-rc.2.md` §3.6。

## 4. 版本断层（升级前必读）

preset 机制在官方 `0.1.7-alpha.1` 被重写（commit `d1e22a7e24`，"feat(preset): declare Agent compositions in profile YAML"）：

- `dsh-v0.1.5-rc.3`（当时运行基线）是**目录式** roster：`@deepseek-ai/dsh-agent-presets` 扫 `$DSH_HOME/.agent-presets`，默认值取自 `settings.agent-presets.default`。
- `dsh-v0.1.7-rc.2` 只剩 `agent-preset-registry` / `agent-preset` / `persona`：preset 改为 profile YAML 里的 `@deepseek-ai/dsh-agent-preset` 声明行（web-app 以 `presets/<id>.patch.yml` 分发），用户默认值是 registry 条目的 `selectedDefault`，编辑结果写回 `$DSH_HOME/profiles/<p>/cordis.patch.yml`；目录机制连同其 package 已删除（旧决策归档于官方 `.agents/notes/archived/architecture/2026-08-03-per-session-agent-presets.*`）。
- 结论不变：TUI 仍然不用 preset。仅当将来确实需要"同一 TUI 进程内不同会话用不同组合"时，才按 web-app 模式自建（启用 registry、声明 preset 行、禁用 base 的 agent 面行）；rc.4 起 base 已带 `disabled: true` 的 registry 行，只需在用户 patch 覆写启用并声明 preset，不必再自行增行。评估项曾记在旧代 BACKLOG 的 #37（旧代 BACKLOG 已归档，不再现行）。
- 同一断层还包含配置后端更换：`packages/settings/settings-file` 整包删除、settings 命名空间改 profile 条目 id；`agent-presets` 段不在迁移映射表内（旧段直接丢弃），对本项目无影响。

## 5. 清理记录

2026-09-25 起，本项目与部署不再保留 preset 配置：

- `Projects/dsh-toolset/`：删除 `presets/`（资产与安装说明）；`scripts/install.sh` 移除 `--preset` / `--preset-link` 选项与 preset 安装步骤，不再写 preset 目录或 settings 段。
- `~/.dsh/`（live）：删除 `.agent-presets/`；`settings.yaml` 移除 `agent-presets` 段。
- `~/fff/config/dsh/`（配置基线）：删除 `agent-presets/`；`settings.yaml` 移除 `agent-presets` 段。
