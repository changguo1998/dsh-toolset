# 端到端用例

子进程形态的真宿主用例（`e2e/*.test.ts`）：在临时 `DSH_HOME` 里装配仓内 profile，用伪终端（`script -qec`）跑起 TUI，按时间点向 stdin 投递提示与按键，再从**捕获的屏幕文本**里断言。

## 为什么不是进程内形态

`e2e` 原设想经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile()` 在进程内装配真宿主，而当时宿主 `0.2.2-rc.5` 的安装树没有独立 `dsh-profile-boot` 包（只有 `dsh-app-boot`）。2026-12-13 用户裁定走**子进程形态**（等价于把人工验收的 `scripts/run-new-gen.sh` 固化成断言），不等待 `profile-boot`。后续 rc.4 提供 `@deepseek-ai/dsh/profile-boot` 子路径（`c-path/tests/host-parity.test.ts` 已在用），但 e2e 维持子进程形态。

## 现状（2026-12-19 实测，rc.4 时期；四条全过）

| 编号 | 用例                                            | 状态                       |
| ---- | ----------------------------------------------- | -------------------------- |
| 1    | 首帧：输入区占位与模型段按配置回填              | ✓ 通过                     |
| 2    | 一轮对话：提交一句后回合起来并收到回复          | ✓ 通过                     |
| 3    | 模型面工具：`c_log` 揭示后调用回结构化回执      | ✓ 通过（需 `E2E_TOOLS=1`） |
| 4    | 审批面板：`c_run` 等审批，按 `1` 放行后回执成功 | ✓ 通过（需 `E2E_TOOLS=1`） |

跨会话（`coagent` 就绪）用例按 2026-12-11 用户裁定不做。

> 2026-12-19 rc.4 全量重跑：`TOLLGATE_API_KEY=verify-e2e E2E_TOOLS=1 pnpm run test:e2e` → `tests 4 / pass 4 / fail 0`（耗时约 7 分 18 秒；`dsh 0.3.0-rc.4` + 本机网关 `127.0.0.1:8787`）。用例 3 的回执断言已按 TUI 工具结果最多 5 行（长 JSON 中间行以 `…` 折叠）改为可见首尾片段匹配（`"ok":true` / `"source":"shell"` / `命令记录|shell.log`），不再依赖完整 JSON 文本出现在屏幕。

夹具在 `e2e/harness.ts`：`prepareHome`（幂等复制 profile + 用独立 pnpm store 装依赖）、`writeModelPatch`（模型路由 tg/ds41f + provider 段含 `models` 声明 + `c-run` 审批 ask）、`runTui`（PTY 起停 + 按 `steps` 投递输入与按键 + 去 ANSI 的纯文本 + 失败现场落盘）。

## 运行

```sh
TOLLGATE_API_KEY=<任意非空> pnpm run test:e2e              # 两条稳定用例，约 2 分钟
TOLLGATE_API_KEY=<任意非空> E2E_TOOLS=1 pnpm run test:e2e  # 追加工具与审批用例，约 5 分钟（含一次 profile 安装与四次真宿主起停）
```

每次运行把去 ANSI 的屏幕文本落到 `tmp/e2e/<用例名>.log`（原始 ANSI 流另存 `.ansi.log`），失败复盘直接看现场。

> 文件沙箱会话内 `/run/user/<uid>` 可能只读，pnpm 12 安装依赖会报 `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`（`Read-only file system`）；先把 `XDG_RUNTIME_DIR` 指到可写临时目录（如 `export XDG_RUNTIME_DIR=/tmp/xdg-runtime`）再运行，用例逻辑不变。

## 前置

1. `dsh` 在 PATH 上（宿主 `0.3.0-rc.4`）；`script`（util-linux）提供 PTY。
2. 本地模型网关：`http://127.0.0.1:8787/v1`（`tg` provider，`apiKeyEnv: TOLLGATE_API_KEY`，值任意非空即可）。
3. 宿主 `0.2.2` 起（当前 `0.3.0-rc.4` 同）provider 的模型必须显式声明（catalog 不描述私有路由），故覆盖层写了 `models: [ds41f]` 与 `reasoningEfforts`；缺这段时请求以 `INVALID_CONFIG`（`provider "tg" resolves no models`）失败，而回合末态只是 `✗`，很容易误判成模型没调工具。
4. `redis-server`（c-sync / c-channel）与 `herdr`（c-spawn）——当前四条用例不需要。
5. 代理变量由夹具清空（`ALL_PROXY` 等）并设 `NO_PROXY=127.0.0.1`：宿主把 SOCKS 型 `all_proxy` 判为不支持，请求会发不出去。
6. 夹具落 `tmp/e2e/`（临时 `DSH_HOME`、pnpm store、模型覆盖层、屏幕转存），已在 `.gitignore`；首次运行装依赖约 1 分钟，之后复用。
7. 可写的 `XDG_RUNTIME_DIR`（pnpm 12 store 操作锁位置；沙箱只读时按上文改指临时目录）。

`test:e2e` 不进 `pnpm run test`。
