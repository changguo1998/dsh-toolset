# 新代批次 4 的临时测试 profile（历史快照）

> 历史记录：本目录是批次 4 时期的临时联调 profile（当时仅 11 个包已建成），保留作对照；新代 21 包已全部完成，现行示例见 `profiles/example/`，全量人工验收 profile 见 `profiles/new-gen-batch7/`。

只装已建成的 11 个包（`c-sync` / `c-path` / `c-cascade` / `c-boundary` / `c-tool` / `c-command` / `c-guide` / `c-memory` / `c-push` / `c-run` / `c-flow`），并在用户层停挂宿主的 `goal` / `goal-round-driver` / `tool-goal` / `command-goal` / `tool-todo` 五个条目，让「任务树 + 推进 + 验收」只由 `c-flow` 提供（批次 4 决策 17 取 b）。

## 用法

1. 先构建：在仓库根执行 `pnpm run build`（`c-flow` 至少要有 `dist/`）。
2. 复制到宿主 profile 目录并装依赖（这一步在仓库外，属部署动作，需用户执行）：

```sh
cp -r profiles/new-gen-batch4 ~/.dsh/profiles/new-gen-batch4
cd ~/.dsh/profiles/new-gen-batch4 && pnpm install
```

3. 用该 profile 启动：`dsh --profile new-gen-batch4`。

## 边界

1. 这是历史临时测试 profile，不写在用 profile；在用 profile 的 `tool-goal` / `tool-todo` 停挂已随各 profile 的 `cordis.patch.yml` 落地（见 `profiles/example`），本 profile 另停 `goal` 服务 / 轮次驱动 / `/goal` 命令。
2. 本目录只承载批次 4 的联调最小集合；批次 5–7 完成后未再扩充，现行全量 profile 见 `profiles/new-gen-batch7/`。
3. `cordis.patch.yml` 带大量注释，不要用 `yq` 之类格式化（会吞注释）。
