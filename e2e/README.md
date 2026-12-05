# 端到端用例

真实宿主装配的进程内用例（`e2e/*.test.ts`）：经 `@deepseek-ai/dsh/profile-boot` 的 `runProfile()` 装配 `@deepseek-ai/dsh-base` + 被测包（服务依赖按需追加），在临时 `DSH_HOME` 与独立 profile 里执行工具、注入会话事件并断言落盘结果。

## 状态（新代批次 0）

旧代 41 包的逐包用例与夹具（`e2e/harness.ts` 等）已随旧包删除；新代用例按 `docs/new-generation/IMPLEMENTATION.md` 第 9 节第 5 条的场景随相关批次重建（最晚批次 7），覆盖：一轮完整对话、一条流程从建树到验收、一次跨会话消息、一次常驻会话拉起与退出、TUI 最小交互、c-file 结构与引用、c-group 编组与回报。

## 运行

```sh
pnpm run test:e2e          # 经 scripts/test-e2e.sh：无用例时给明示并退出 0
pnpm run test:e2e:tui      # TUI 包内的 demo:build -- --smoke + smoke:pty（批次 7 后可用）
```

`test:e2e` 不进 `pnpm run test`；包内用例面不变。

## 前置

- 根 `devDependencies` 的 `@deepseek-ai/dsh` 钉在 `0.2.2-rc.5`，`dsh-base` 随之固定（宿主版本不随本机全局安装漂移）。
- 外部命令按用例需要：`redis-server` / `redis-cli`（c-sync / c-channel）、`herdr`（c-spawn）、tree-sitter 语法包（c-parse）。
- 夹具一律写 `tmp/e2e/<随机>/`，用例结束删除；`tmp/` 已在 `.gitignore`。
