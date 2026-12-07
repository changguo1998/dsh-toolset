# @dsh-toolset/tui

## 定位

DSH（DeepSeek Harness）进程内集成终端界面包，按 7a / 7b / 7c 分段重建中。

## 怎么起

本包是 cordis 插件（导出 `name` / `inject` / `apply`），不声明 `bin`；由宿主加载后接管终端：

```sh
dsh --profile <profile>            # profile 里已挂载本包条目
dsh --profile <profile> --resume <会话 id>   # 启动即恢复指定会话
dsh --profile <profile> -c                   # 启动即加载最近会话（会话列举留 7c）
```

宿主能力一律经 `ctx.get(名字)` 读取（`agents` / `cmdlineArgs` / `cBoundary` / `sessionQuery` 等），
本包不 import 任何 `@deepseek-ai/*`、`@dsh-toolset/*` 包。

## 参数

插件 config（profile patch 的 `config` 段）与启动参数同义，命令行优先：

| 编号 | 参数                                          | 说明                                   |
| ---- | --------------------------------------------- | -------------------------------------- |
| 1    | `--resume <id>` / `config.resume`             | 恢复指定会话；失败告警后改为新建       |
| 2    | `-c` / `--continue` / `config.continueLatest` | 恢复最近会话；拿不到会话列表时改为新建 |
| 3    | `config.cwd`                                  | 新建会话的 cwd（缺省 `process.cwd()`） |
| 4    | `config.approvalTimeoutMs`                    | 审批超时（缺省 60s，到点按拒绝裁定）   |
| 5    | `config.frameIntervalMs`                      | 跨帧帧率上限（0/缺省 = 立即出帧）      |

## 当前能力（7a）

- 界面：起界面（备用屏 + raw mode）、输入编辑与提交、流式上屏、工具行、审批面板、状态行。
- 事件：`session/event` 的 turn / step / tool / assistant/message / user/message / session-title /
  goal / todo / sandbox / compaction 子集，另有 `agent/assistant-stream`（流式增量）、
  `agent/status`、`approval/request`（应答链）。
- 键位：可打印字符、Backspace、Delete、←/→、Home/End、Enter 提交、↑/↓/PgUp/PgDn 滚动、
  Ctrl+L 全帧重绘、Esc 关审批或清空输入、Ctrl+C 连按两次退出。
- 提交：agent 空闲时把输入作为一轮消息 `followup` 发出；繁忙排队留 7b。

未做（后续段）：slash 命令与面板族、主题切换、状态列 / 提示行、会话恢复快照、用量统计。

## 目录

```text
src/main.ts              插件入口（取宿主服务 → 建 App → 接事件 → 挂卸载）
src/app/index.ts         App 控制器（状态 + renderer + 四块运行时）
src/app/runtime/         绘制节律 / 按键 / 事件桥 / 生命周期 / ctx 读取面
src/app/adapter/         宿主事件归一化、审批应答链、提交通道（7a 子集）
src/app/state/           纯状态层（types / actions / reducer / updates）
src/app/layout/          排版与帧组装（复制体，本段不改）
src/renderer/            终端渲染基座（复制体，本段不改）
```
