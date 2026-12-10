# 端到端用例

子进程形态的真宿主用例（`e2e/*.test.ts`）：在临时 `DSH_HOME` 里装配仓内 profile，用伪终端（`script -qec`）跑起 TUI，按时间点向 stdin 投递提示与按键，再从**捕获的屏幕文本**里断言。

## 为什么不是进程内形态

`e2e` 原设想经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile()` 在进程内装配真宿主，而宿主 `0.2.2-rc.5` 的安装目录里没有这个包（只有 `dsh-app-boot`）。2026-12-13 用户裁定走**子进程形态**（等价于把人工验收的 `scripts/run-new-gen.sh` 固化成断言），不等待 `profile-boot`。

## 现状（2026-12-13）

| 编号 | 用例                                       | 状态                                                                                    |
| ---- | ------------------------------------------ | --------------------------------------------------------------------------------------- |
| 1    | 首帧：输入区占位与模型段按配置回填         | ✓ 通过                                                                                  |
| 2    | 一轮对话：提交一句后回合起来并收到回复     | ✓ 通过                                                                                  |
| 3    | 模型面工具：`c_log` 揭示后调用回结构化回执 | ✗ 待修（需 `E2E_TOOLS=1` 才跑）：真宿主里该回合末态是 `✗`，模型没走到工具调用，原因待查 |

夹具在 `e2e/harness.ts`：`prepareHome`（幂等复制 profile + 用独立 pnpm store 装依赖）、`writeModelPatch`（模型路由 tg/ds41f + provider 段 + `c-run` 审批 ask）、`runTui`（PTY 起停 + 按 `steps` 投递输入 + 去 ANSI 的纯文本）。

## 运行

```sh
TOLLGATE_API_KEY=<任意非空> pnpm run test:e2e        # 走两条稳定用例，约 2 分钟
TOLLGATE_API_KEY=<任意非空> E2E_TOOLS=1 pnpm run test:e2e   # 追加工具用例（当前红）
```

## 前置

1. `dsh` 在 PATH 上（宿主 `0.2.2-rc.5`）；`script`（util-linux）提供 PTY。
2. 本地模型网关：`http://127.0.0.1:8787/v1`（`tg` provider，`apiKeyEnv: TOLLGATE_API_KEY`，值任意非空即可）。
3. `redis-server`（c-sync / c-channel）与 `herdr`（c-spawn）——当前两条用例不需要，工具与跨会话用例需要。
4. 代理变量由夹具清空（`ALL_PROXY` 等）并设 `NO_PROXY=127.0.0.1`：宿主把 SOCKS 型 `all_proxy` 判为不支持，请求会发不出去。
5. 夹具落 `tmp/e2e/`（临时 `DSH_HOME`、pnpm store、模型覆盖层），已在 `.gitignore`；首次运行装依赖约 1 分钟，之后复用。

`test:e2e` 不进 `pnpm run test`。
