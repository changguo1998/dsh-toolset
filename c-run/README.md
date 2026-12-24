# @dsh-toolset/c-run

## 定位

DSH（DeepSeek Harness）进程内插件: 脚本执行 —— 命令与脚本的统一执行入口。按语言与工作目录选对解释器, 执行前做语法检查, 审批方式由调用方指定, 单次执行不保状态, 回 stdout / stderr / 退出码; 超限输出只留尾部并落盘; 另向 c-boundary 注册「工具执行前」判别, 拦下在宿主 bash 里直调解释器的调用。

不管什么: 会话状态、创建虚拟环境、改动项目环境、后台常驻进程（以上归调用方或宿主面）、沙箱围栏（走宿主面）、文件读写（归 c-file）。

## 接口

1. 服务面 `ctx.get("cRun")`:
   - `exec({ language, script, cwd?, approval?, env?, timeoutMs?, agent?, callId? })`: 统一执行入口, 返回 `{ stdout, stderr, code, truncated?, overflowPath?, timedOut? }`, 失败抛 `c-run:` 起头的明示例外; `agent` 与 `callId` 由工具执行上下文透传（可选; 服务直调可不传, `callId` 供自动审批按调用对齐）。
   - `language` 必填, 取 `bash` / `python` / `node`（别名 `sh` / `py` / `js` 可写）; 省略或空串回 `c-run: 必须指定 language(bash / python / node)`, 不做自动识别; 写法不认识回 `c-run: 不支持的语言「…」`。
2. 模型工具 `c_run`: 薄壳, 参数面与服务面六项一致（`language` 与 `script` 必填; `agent` / `callId` 仅经执行上下文透传, 不在模型参数面）; 以 `initial: true` 登记（保留完整定义、不走短说明与揭示）；执行体把抛出转成 `{ ok: false, error }` 结构化回执, 不把异常抛给模型。
3. c-boundary 判别 `c-run:interpreter`（时机工具执行前, 用途判别）: 只判宿主 `bash` 工具, 命令位第一个词是 python / node 家族解释器时回 `deny`, 否则弃权; 从不回 `review`。
4. 溢出输出经 c-path 取会话目录, 本次执行目录在 `<会话目录>/c-run/tmp/run-*`（0700, 内含 0600 的 `stdout.log` / `stderr.log`）; 会话目录不可写或会话 id 未知时降级系统临时目录 `$TMPDIR/dsh-c-run/run-*`。

判据口径: 语法错抛 `c-run: 语法检查未通过(<语言>)` 且不执行; 语法检查两种手段都不可用时放过并告警一次（经宿主 logger, 缺面回落 stderr）, 照常执行; 超时回 `code: 124` 并置 `timedOut: true`, stderr 附一行说明; 被信号杀死回 `128 + 信号号`。

## 配置

写在 profile 的 `c-run` 条目下 `config` 键（见 `cordis.patch.yml`）:

| 编号 | 配置键           | 缺省   | 作用                                  |
| ---- | ---------------- | ------ | ------------------------------------- |
| 1    | `approval`       | never  | 审批缺省方式; 可改 `ask`              |
| 2    | `timeoutMs`      | 60000  | 缺省超时（1000 至 `maxTimeoutMs`）    |
| 3    | `maxTimeoutMs`   | 600000 | 超时上限                              |
| 4    | `timeoutGraceMs` | 3000   | SIGTERM 后等多久对整组 SIGKILL        |
| 5    | `maxOutputChars` | 100000 | 单流保留字符上限                      |
| 6    | `spillKeep`      | 20     | 溢写目录保留个数（删最旧）            |
| 7    | `pythonPath`     | 空     | python 解释器覆盖（不可执行即判缺失） |
| 8    | `nodePath`       | 空     | node 解释器覆盖                       |
| 9    | `bashPath`       | 空     | bash 解释器覆盖                       |

非法值回退缺省并告警一次, 不阻断装配。

## 审批

1. `never`（缺省）: 不读宿主审批面, 直接执行; 审批面缺面也不影响。
2. `ask`: 经 `ctx.get("approval").request({ agent, toolName: "c_run", reason, callId? })` 请求一次, 仅 `allowed-once` 放行; `agent` 与 `callId` 由工具执行上下文透传（缺 `agent` 直接 fail-closed, `callId` 供自动审批按调用对齐）; 其余裁定（`rejected` / `cancelled` / `unavailable`）与审批面缺面一律 fail-closed, 不执行、不建溢写目录。
3. 调用方显式传值覆盖配置; c-flow 的契约命令固定传 `never`。

## 解释器探测

逐级取首个命中, 命中即停:

1. 显式配置 `pythonPath` / `nodePath` / `bashPath`（给了却不可执行即判缺失, 不回落）。
2. 环境变量 `C_RUN_PYTHON` / `C_RUN_NODE` / `C_RUN_BASH`（同上; 显式 bash 入口不走本级）。
3. 工作目录 `.venv/bin/python` / `python3`（仅 python）。
4. `uv run -- python`（仅 python; 工作目录有 `pyproject.toml` / `uv.lock` 且 PATH 有 `uv` 时; 本包不创建 `.venv`）。
5. 版本管理器 shim（工作目录有 `.python-version` / `.node-version` / `.nvmrc` 时）: mise / asdf / pyenv / nvm / volta。
6. PATH 候选: python 取 `python3` → `python`; node 取 `node`; bash 取 `bash`。
7. 常见绝对路径（`/usr/bin`、`/usr/local/bin`、`/opt/homebrew/bin`）。

缺失时抛 `c-run: 解释器缺失(<语言>)` 并附逐级探测痕迹; 结果按「语言 + 工作目录」缓存（上限 32, 卸载清空）。脚本正文一律经 stdin 投递（`bash -s` / `python -u -` / `node -`）, 不落临时脚本。

## 语法检查

先走 c-parse 的 `structure({ text, language, kind: "symbols" })`: 回 `parse-error` 即判语法错; 语法包缺失等原因退化到语言原生检查: `bash -n`（stdin）、python `ast.parse`（stdin）、`node --check`（临时文件, 用完即删）。两种手段都不可用时放过、经宿主 logger 告警一次（缺面回落 stderr）并照常执行。

## 边界

1. c-boundary 缺面时不注册判别, `exec` 与 `c_run` 照常可用（bash 直调拦截失效, 告警一次）。
2. c-parse 缺面时语法检查退化到原生检查; 命令位识别退化为按行首词扫描（告警一次）。
3. c-path 缺面或会话目录不可写时溢写降级系统临时目录（告警一次）; 会话 id 未知时静默降级。
4. 非 POSIX 平台只挂服务面, `exec` 抛 `c-run: 不支持非 POSIX 平台`, 不登记工具与判别。
5. 沙箱围栏走宿主面; 本包不做文件读写工具。

## 目录结构

```text
c-run/
  src/
    index.ts      入口、公共类型、装配与卸载
    config.ts     配置归一、缺省与钳位
    languages.ts  语言别名、解释器参数与候选表
    probe.ts      解释器七级探测与缓存
    syntax.ts     语法检查（c-parse 优先, 原生退化）
    run.ts        子进程执行、超时与进程组终止
    output.ts     尾部窗口与溢写目录
    approval.ts   never / ask 审批分支
    guard.ts      bash 直调判别注册
    tool.ts       c_run 工具声明与执行体
    service.ts    exec 主链
    faces.ts      宿主面读取、告警与 ctx.effect
  tests/          用例（含 integration-flow 联调）
  PLAN.md         实现计划与定稿口径
  TASKS.md        可执行任务与执行结论
```

## 验证

```sh
pnpm -C c-run run check
pnpm -C c-run run build
pnpm -C c-run run test
```

依赖真解释器的用例以本机 `bash` / `python3` / `node` 就位为前提, 缺任一则该用例记「未执行」（`node:test` 置 `skip`）。

## 契约

1. 功能边界 / 技术方案 / 接口工具: `docs/new-generation/PACKAGES.md` 第 19 节。
2. 服务接口与批次口径: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 c-run 段、5.0.2 第 13 条、5.19 与「批次 3 参数增补与口径收窄」第 5 条。
3. 本包实现计划、定稿口径与偏差: `PLAN.md`; 任务与执行结论: `TASKS.md`。
