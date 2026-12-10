# 新代运行时核查发现的四处小缺陷修复（接取条目：`docs/BACKLOG.md`「新代运行时核查发现的四处小缺陷：`c_run` 语言误判 / `c_log` 空态文案 / `c_tool_query` 初始工具提示 / `c_memory` 回执」）

状态：测试　　开启：2026-12-10　　关闭：（未关）
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。
工作树：`.worktree/new-gen`（分支 `next`）。

## 目标

修掉在新代 profile（`fnew`，21 包）逐包实测时发现的四处不一致，并各补守成用例：

1. `c_run` 省略 `language` 时语言误判（python / node 脚本按 bash 执行）。
2. `c_log` 的 shell 空态文案重复。
3. `c_tool_query` 查初始工具时回「catalog 里没有工具」，口径与「初始工具保留完整定义」不符。
4. `c_memory` 三个动作的回执不带 `ok`，与其余包的回执形态不一致。

完成判据：四处行为按下述口径修正；`c-run` / `c-tool` / `c-memory` / TUI 四包 `check` / `build` / `test` 全绿；`pnpm run check:docs` 0 错 0 警。

## 调研 （来源：实测 + 本仓源码）

1. 运行时环境：`DSH_PROFILE=fnew`，profile 的 21 个包指向 `.worktree/new-gen`，`dist` 与工作树构建产物 `diff -rq` 为 0，即运行时就是当前新代代码。
2. `c_run` 误判的实测：`c_run { script: 'import subprocess, json, collections\n…for line in raw.splitlines(): …' }` 回 `c-run: 语法检查未通过(bash): cParse 报语法错`；`c_run { script: 'print("…")' }` 与 `c_run { script: 'console.log(…)' }` 同样按 bash 执行（bash 报语法错、退出码 2）；只有 `def f():` 开头的脚本被识别为 python。
3. 根因（`detectLanguageFromInput` 实测）：`sniffPython` 只认 `def` / `from x import` / 单名 `import x`，`sniffShell` 把行首 `if` / `for` 当命令位，故 Python 脚本被嗅探成 `shell`（置信度 0.5）；`c-run/src/service.ts` 的 `detectLanguage` 收到 `shell` 即 `return "bash"`，不复核自身粗判；粗判正则也没有 `print(` / `console.log(`。
4. `c_log` 文案重复的根因：`TUI/src/app/adapter/c-log.ts` 的空态 `note` 已是整句「无 $ 命令记录（会话目录下没有 shell.log）」，`c-log-tool.ts` 又把它按补充说明拼在 `renderShellLog` 的「无 $ 命令记录」之后。
5. `c_tool_query` 的根因：`c-tool/src/reveal.ts` 只在 catalog 里找条目；初始工具（`initial: true`）按设计不进 catalog，故只能回通用失败文案。
6. `c_memory` 的根因：`c-memory/src/tools.ts` 三个动作直接回 `{ action, … }`，未带 `ok`。

## 决策

决策项 1：`c_run` 语言误判的修法

- (a) 改 `c-parse` 的内容嗅探（收紧 shell 判据）
- (b) 只改 `c-run`：cParse 给 `shell` 且置信度 < 0.6 时以上层粗判为准，并补 `print(` / `console.log(` 特征
- 选定 **(b)**。理由：`c-parse` 的嗅探是通用启发式，改它会影响 `c-file` / `c-command` 等所有消费方；低置信 `shell` 本来就表示「拿不准」，由使用方结合自身语义复核更稳。置信度 0.5 的 shell 只在 c-run 里被当作确定结论，问题出在消费侧。

决策项 2：`c_tool_query` 查初始工具的回执

- (a) 保持「catalog 里没有工具」，只在文档里说明
- (b) 在 `RevealDeps` 增 `isInitial` 判定，命中时回「初始工具保留完整定义，无需揭示」
- 选定 **(b)**。理由：模型看到的短说明写着「短说明 + 按需揭示」，查不到会误导它以为工具不存在。

决策项 3：`c_memory` 回执是否补 `ok`

- (a) 不动（三个动作一致地不回 `ok`）
- (b) 三个动作都补 `ok: true`，与 `c_channel` / `c_group` / `c_file_*` / `coagent` 一致
- 选定 **(b)**。理由：同一宿主里模型面工具的回执形态应当一致，避免模型按 `ok` 判成败时把成功当失败。

## 规划

计划改动文件清单：

1. `c-run/src/service.ts`：`detectLanguage` 复核低置信 `shell`，粗判补 `print(` / `console.log(`。
2. `c-run/tests/fake-ctx.ts`：`FakeParse` 增可调 `detectedConfidence`。
3. `c-run/tests/service.test.ts`：新增「低置信 shell 且脚本有 python / node 特征 → 按特征执行」与「置信 shell 且无特征 → 仍走 bash」两例。
4. `TUI/src/app/adapter/c-log.ts`：空态 `note` 改为补充说明「会话目录下没有 shell.log」。
5. `TUI/tests/c-log.test.ts`（若文件不存在则在同一目录既有用例文件内补）：断言空态文案不重复。
6. `c-tool/src/reveal.ts`：`RevealDeps` 增 `isInitial`，命中时回初始工具专属原因。
7. `c-tool/src/tool.ts`：失败回执的 `text` 带上 `reason`。
8. `c-tool/src/index.ts`：把 `state.declaredInitial` 接进 `revealDeps`。
9. `c-tool/tests/reveal.test.ts`、`c-tool/tests/tool.test.ts`：新增初始工具查询用例，守成既有「catalog 里没有工具」用例。
10. `c-memory/src/tools.ts`：三个动作回执补 `ok: true`。
11. `c-memory/tests/tools.test.ts`：补 `ok` 断言。
12. `docs/BACKLOG.md`、本文件：条目与追踪文档。

明确不做：不改 `c-parse` 的嗅探规则；不改 `c_log` 的其余文案；不改 `c_run` 的语法检查顺序。

## 实现记录

1. 2026-12-10 `c-run/src/service.ts`：抽出 `scriptHint(script)` 只认 python / node 强特征（`import|from|def|class`、`print(`、`const|let|var|require(`、`console.log|error|warn|info(`、`function|export`）；`detectLanguage` 改为先算 hint，cParse 回 `shell` 且 `confidence < 0.6` 时用 hint 复核，hint 为空才落 bash。
2. 2026-12-10 `c-run/tests/fake-ctx.ts`：`FakeParse` 增 `detectedConfidence`（缺省 1，守成用例行为不变）。
3. 2026-12-10 `c-run/tests/service.test.ts`：新增三例 —— 低置信 shell + python 特征按 python 执行（`print('hint-python')`）、低置信 shell + node 特征按 node 执行（`console.log('hint-node')`）、低置信 shell 且无特征仍走 bash（`echo still-bash`）。
4. 2026-12-10 `TUI/src/app/adapter/c-log.ts`：空态 `note` 由「无 $ 命令记录（会话目录下没有 shell.log）」改为补充说明「会话目录下没有 shell.log」，与 `renderShellLog` 的整句拼起来不再重复。
5. 2026-12-10 `TUI/tests/c-log.test.ts`：新增一例断言空态 `receipt.text` 恰为 `会话 <id>: 无 $ 命令记录（会话目录下没有 shell.log）`。
6. 2026-12-10 `c-tool/src/reveal.ts`：`RevealDeps` 增可选 `isInitial`；catalog 未命中且命中初始工具时回 `c-tool: <名> 是初始工具（保留完整定义, 无需揭示即可调用）`。
7. 2026-12-10 `c-tool/src/index.ts`：`declaredInitial` 集合提到 `revealDeps` 之前创建，`isInitial` 直接读它，`ServiceState.declaredInitial` 复用同一集合。
8. 2026-12-10 `c-tool/src/tool.ts`：查询失败回执的 `text` 由固定文案改为带上 `reason`。
9. 2026-12-10 `c-tool/tests/reveal.test.ts` 增「查初始工具回无需揭示」一例；`c-tool/tests/tool.test.ts` 的未命中用例补 `text` 断言。
10. 2026-12-10 `c-memory/src/tools.ts`：`c_memory` 三动作与 `c_memory_retain` 两动作的回执都补 `ok: true`；`c-memory/tests/tools.test.ts` 补四处 `ok` 断言。
11. 2026-12-10 回写 `c-run/README.md`（低置信 shell 复核口径）、`c-tool/README.md`（初始工具查询回执）、`c-memory/README.md`（回执带 `ok`）。
12. 2026-12-10 格式化本次改动文件（`format`），全仓 `check` / `build` / `test` / `check:docs` 全绿（见「测试与证据」）。

## 偏差

1. 计划只改 `c_memory` 的三个动作，实际把 `c_memory_retain` 的 hold / release 也补了 `ok`：同一包同形态回执，只补一半会留下新的不一致（文件清单第 10 项已按此执行）。
2. 计划未写 README 回写，实际回写了三包 README：口径变更会影响使用者判断（`language` 省略行为、初始工具查询、回执字段），按「改动影响使用方式时同步文档」补上。
3. 未改 `c-parse` 的嗅探规则（决策项 1 的选项 a 落选），故 `c-parse` 单测无改动；其内容嗅探对 python 行首 `if` / `for` 仍回 `shell`（置信度 0.5），只由消费方复核。

## 测试与证据

1. `TEST_SCRIPT=check sh scripts/test-parallel.sh c-run c-tool c-memory` → 三包 `OK`；全仓 `TEST_SCRIPT=check sh scripts/test-parallel.sh` → 21 包全 `OK`。
2. `sh scripts/test-parallel.sh c-run c-tool c-memory` → `c-run pass 130 fail 0`（改前 127）、`c-tool pass 76 fail 0`（改前 75）、`c-memory pass 90 fail 0`。
3. `sh scripts/test-parallel.sh` → 21 包全绿，`TUI pass 1117 fail 0`（改前 1116）。
4. `TEST_SCRIPT=build sh scripts/test-parallel.sh` → 退出码 0，21 包产物重建。
5. `pnpm run check:docs` → `✓ check:docs 通过: 97 篇现行 Markdown / 643 个 .ts, 规则 0 项, 错误 0 / 警告 0`。
6. 反向验证：`c-run` 三例中，若不看置信度（直接采信 `shell`），`print('hint-python')` 会被 bash 执行并回 `code 2`；`c_log` 一例若保留旧 `note` 文案，`text` 会变成重复的「无 $ 命令记录（无 $ 命令记录（…））」；两处均是本次改动前的实测现象。

## 收尾

1. 已回写：`c-run/README.md`、`c-tool/README.md`、`c-memory/README.md`；`TUI/README.md` 与 `TUI/docs/DESIGN.md` 只描述日志来源与落盘，不含该文案，未改。
2. 待办：真宿主复核。当前在用 profile `fnew` 是 `file:` 快照（`.worktree/new-gen/dist` 的复制），改动要生效需重跑 `scripts/install.sh --profile fnew --sync`；该动作写 `~/.dsh`，需用户批准后再做。
3. 待办：人工确认通过后，把 `docs/BACKLOG.md` 的条目从 §2 清理、本文件移入 `docs/archived/`、`STATUS.md` 由用户择时更新。
