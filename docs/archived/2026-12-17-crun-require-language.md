# c-run：取消语言默认自动识别，模型与服务面均须显式指定解释器（接取条目：`docs/BACKLOG.md`「c-run：以解释器命令开头的 shell 脚本被误判为 node / python 脚本，语法检查必失败」）

状态：关闭　　开启：2026-12-17　　关闭：2026-12-17
本文件是本任务唯一的追踪文档与文档改动位置；计划外的文件不改。

## 目标

1. 取消 c-run 的自动语言识别默认行为：模型工具 `c_run` 与服务面 `cRun.exec` 都必须显式指定 `language`（bash / python / node）；省略即回明确错误，不再按脚本内容猜测。
2. 删除 `scriptHint` / `detectLanguage` 及相关自动识别用例，避免 `node -e '…'`、`python3 - <<'PY'` 等 shell 命令被误判成 node / python 脚本。
3. 同步 c-run 包文档、`docs/new-generation/` 契约口径、测试与完成索引；保留显式 `language` 下的全部既有能力（解释器探测、语法检查、审批、溢写、超时、直调拦截）。

## 调研 （来源：代码 / 文档 / 实测，2026-12-17）

1. 自动识别链：`c-run/src/service.ts:62-69` 的 `scriptHint` 在全文匹配 python / node 特征；`:72-99` 的 `detectLanguage` 先问 `cParse.detectLanguage`，对低置信 `shell` 用 `scriptHint` 复核，最后落到 bash；`:199-207` 在 `input.language === undefined` 时走该链。
2. 实测（调用 `c_run` 省略 `language`）：`node -e 'console.log(1)'`、`node -e 'const x = () => console.log(1)'`、`bash -c 'console.log(1)'`、`for f in a b; do node -e 'console.log(1)'; done` 均回 `{"ok":false,"error":"c-run: 语法检查未通过(node): cParse 报语法错"}`；`python3 - <<'PY'\nimport os\nprint(os.getcwd())\nPY` 回 `语法检查未通过(python)`；`node --version`、`python3 -c 'print(1)'`、`bash -c 'echo hi'` 正常。
3. 调用面：`c-flow/src/accept.ts:231` 与 `c-flow/src/executor.ts:76` 调 `cRun.exec` 已显式传 `language: "bash"`；`e2e/new-gen.test.ts:98` 的审批用例已写 `language=bash`；`c-run/tests/integration-flow.test.ts:27` 的假 c-flow 与 `c-run/tests/service.test.ts` 的自动识别用例省略了 `language`；其余包不调用 `cRun.exec`。
4. 接口现状：`c-run/src/index.ts:52-53` 的 `RunExecInput.language` 可选；`c-run/src/tool.ts:96` 的 `TOOL_PARAMETERS.required` 只有 `["script"]`；`TOOL_DESCRIPTION` 写「显式指定 bash 时不自动探测」。
5. 文档现状：`c-run/README.md:13`、`c-run/PLAN.md:13-14,107,158`、`docs/new-generation/IMPLEMENTATION.md:364,486,895`、`docs/new-generation/PACKAGES.md:444-445` 描述 `language` 可选与自动识别；`docs/archived/2026-12-15-tool-initial-set.md:87` 记录 c-flow 显式传 `language: "bash"` 的规避背景。
6. 用户裁定（2026-12-17）：不采用「按首条命令位优先判 bash」的自动识别修补；直接取消默认值，模型必须指定使用哪个解释器；范围取「模型面与服务面都必填」，并同步 `docs/new-generation/`。

## 决策 （选项 → 选定 → 理由；决策项用数字、选项用 abcd，选定项写明字母）

1. 取消默认值的范围：
   - a 仅模型面 `c_run` 必填，服务面保留自动识别兜底；
   - b 模型面与服务面都必填，删除 `scriptHint` / `detectLanguage` 自动识别；
   - c 选定：**b**。
   - 理由：误判根因在服务面自动识别；服务面保留兜底仍会留误判面与两套口径。模型面显式选解释器后，`c_run` 调用不再依赖猜测；`c-flow` 现有调用均已显式传 `language: "bash"`，不受影响。
2. 缺失 `language` 的报错口径：
   - 选定：服务面抛 `c-run: 必须指定 language(bash / python / node)`；工具面 `parseToolInput` 回 `c-run: 参数 language 必须指定(bash / python / node)`，不调用 `exec`；非法语言沿用 `c-run: 不支持的语言「…」(取 bash / python / node)`。
   - 理由：两条入口都直接告诉调用方补 `language` 与可选值；与现有 `参数 script 必须是非空字符串` 的句式一致。
3. 兼容与调用方：
   - 选定：不保留省略 `language` 的自动识别；`c-flow` 源码与测试不动（已传 `language: "bash"`）；`c-run` 的假 c-flow 联调用例补 `language: "bash"`。
4. 文档同步范围：
   - a 只同步 `c-run` 包文档；
   - b 同步 `c-run` 包文档 + `docs/new-generation/` 相关契约口径；
   - c 选定：**b**。
   - 理由：`language` 由可选改必填属于跨包服务接口口径变化，方案文档的 5.0.1 / 5.0.2 / 5.19 与 PACKAGES 第 19 节需与实现一致。
5. 自动识别相关测试与代码处置：
   - 选定：删除 `c-run/tests/service.test.ts` 的 4 条自动识别用例，替换为「省略 language 报错」用例；删除 `service.ts` 的 `scriptHint` / `detectLanguage` 及不再使用的导入；保留 `FakeParse` 的 `detectLanguage` 假方法以维持 `CParse` 结构面完整（无调用方）。

## 规划 （任务拆分 + 计划改动文件清单 + 明确不做的部分）

1. 任务拆分：
   1. 登记：`docs/BACKLOG.md` 条目标〔进行中〕，建本追踪文档；
   2. 代码：`c-run/src/index.ts` 的 `RunExecInput.language` 改必填并同步注释；`c-run/src/service.ts` 删除 `scriptHint` / `detectLanguage`，缺 `language` 回错；`c-run/src/tool.ts` 参数面 `required` 加 `language`、说明改为必填、入参归一缺 `language` 回错；
   3. 测试：更新 `c-run/tests/service.test.ts`（删自动识别、补缺语言报错、其余调用补显式语言）、`c-run/tests/tool.test.ts`（required、缺语言、归一与执行体）、`c-run/tests/integration-flow.test.ts`（FakeFlow 传 `language: "bash"`）；视需要更新 `c-run/TASKS.md` 的测试计数；
   4. 文档：同步 `c-run/README.md`、`c-run/PLAN.md`、`c-run/TASKS.md` 与 `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；
   5. 验证与收尾：跑 c-run 与消费者 c-flow 检查/测试、全仓 `check` / `build` / `test` 与 `check:docs`；归档追踪文档、清理 BACKLOG 条目并追加完成索引。
2. 计划改动文件清单：
   1. `docs/BACKLOG.md`、`docs/implementation/2026-12-17-crun-require-language.md`；
   2. `c-run/src/index.ts`、`c-run/src/service.ts`、`c-run/src/tool.ts`；
   3. `c-run/tests/service.test.ts`、`c-run/tests/tool.test.ts`、`c-run/tests/integration-flow.test.ts`；
   4. `c-run/README.md`、`c-run/PLAN.md`、`c-run/TASKS.md`；
   5. `docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；
   6. `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`（收尾追加完成条目）。
3. 明确不做：
   1. 不实现任何自动语言猜测（包括首条命令位判 bash）；不保留缺省兜底；
   2. 不改 `c-parse` 的 `detectLanguage` / `structure` 实现，不改 `c-run/src/guard.ts` 的 bash 直调拦截；
   3. 不改 `c-flow` 源码、测试与文档（其调用均已显式传 `language: "bash"`）；
   4. 不改 `e2e/new-gen.test.ts` 的提示语（已写 `language=bash`）；
   5. 不新增接口字段、配置键或工具；不做真机确认（待用户重装重启后观察）；不提交、不推送（按检查点询问）。

## 实现记录

1. 2026-12-17：登记 `docs/BACKLOG.md` 条目为〔进行中〕；建本追踪文档；完成调研与决策；用户回复「开始修复吧」后进入实现。
2. `c-run/src/index.ts:52-53`：`RunExecInput.language` 由可选改必填，注释改为「不做自动识别」。
3. `c-run/src/service.ts`：删除 `scriptHint` / `detectLanguage` 与 `RunLanguage` 导入；`exec` 入参校验改为脚本后校验 `language` 非空，省略或空串抛 `c-run: 必须指定 language(bash / python / node)`（`:155`），非法写法仍抛 `c-run: 不支持的语言「…」`；`getParse` 仅保留给语法检查。
4. `c-run/src/tool.ts`：`TOOL_PARAMETERS.required` 改 `["language", "script"]`（`:96`）；`TOOL_DESCRIPTION` / `TOOL_SHORT_DESCRIPTION` / `language` 参数描述改为必填、不自动识别；`parseToolInput` 缺 `language` 回 `c-run: 参数 language 必须指定(bash / python / node)`（`:169`），归一后 `input.language` 必填；工具边界注释同步。
5. 测试：
   - `c-run/tests/service.test.ts`：`空脚本回错`、`工作目录不存在回错` 补显式 `language: "bash"`；新增「省略语言回错且不执行」（空串亦报错、标记文件未建、审批面零调用，`:35`）；删除 4 条自动识别用例（省略识别、低置信 python/node 特征、无特征仍走 bash）；服务用例 27 → 24。
   - `c-run/tests/tool.test.ts`：`required` 断言改 `["language", "script"]`；成功回执 / 抛错 / 非法值 / noteSession 用例补 language；新增「缺 language 时不调用 exec, 回结构化错误」（`:109`）；缺参数用例补缺语言与空白语言断言；工具用例 11 → 12。
   - `c-run/tests/integration-flow.test.ts`：FakeFlow 显式传 `language: "bash"`（`:25-29`，与真实 c-flow 调用一致），注释同步；联调用例 4 条不变。
   - 保留 `c-run/tests/fake-ctx.ts` 的 `FakeParse.detectLanguage` 以维持 `CParse` 假面完整，生产代码不再调用。
6. 文档同步：
   - `c-run/README.md`：`exec` 签名去 `?`、`language` 必填与错误口径、模型工具参数面；
   - `c-run/PLAN.md`：目标、接口表第 1/2 行、§4.2 依赖面去 `detectLanguage`、§6 新增第 11 条、§8.4 改为语言必填说明与 §8 头部口径；
   - `c-run/TASKS.md`：第 11/13/14 行同步，新增「2026-12-17 变更：取消语言默认自动识别」节，真机验证节测试数 130 → 128；
   - `docs/new-generation/IMPLEMENTATION.md`：5.0.1 `cRun.exec` 语言必填、5.0.2 `c_run` 语言必填、5.15 验收样例补 `language: "bash"`、5.19 解释器条改为必填不自动识别；
   - `docs/new-generation/PACKAGES.md`：取向段补 `c_run` 例外、第 19 节做什么 / 服务面 / 接口工具同步；
   - `docs/BACKLOG.md` 条目标〔进行中〕；`format` 已执行（`c-run/PLAN.md`、`c-run/TASKS.md` 仅表格对齐变化，其余文件无变化）。

## 偏差

1. 按用户 2026-12-17 裁定未保留自动识别兜底，也未按首条命令位补判 bash；省略 `language` 直接报错。
2. 未改 `c-flow` 源码、测试与文档（计划内明确不做）；其 `c-flow/PLAN.md:147,235,242`、`c-flow/TASKS.md:14` 与 `c-flow/src/executor.ts:21` 的旧调用示例 / `RunFace.language` 仍省略或可选 `language`（前次任务遗留，实际调用均显式传 `language: "bash"`，`c-flow/README.md:42` 与 `c-flow/DESIGN.md:179,185` 已注明）。
3. 未做真实宿主确认：本改动影响模型面 `c_run` 参数面与服务面契约，需重装 c-run 并重启宿主后观察；当前用构建产物探针与单测覆盖。
4. `c-run/tests/fake-ctx.ts` 的 `FakeParse.detectLanguage` 保留未删（仅假面完整性，无生产调用）；`c-parse` 的 `detectLanguage` 未改，继续供 c-file 等包使用。
5. `docs/new-generation/PACKAGES.md:12` 的「语言由工具内部自动识别」总则补了 `c_run` 例外；`IMPLEMENTATION.md:442` 的「语言(可选)」属 c-file，不在本任务范围。

## 测试与证据

1. `pnpm -C c-run run check` → 退出码 0；`pnpm -C c-run run build` → 退出码 0；`pnpm -C c-run run test` → `tests 128 / pass 128 / fail 0`（原 130；删 4 条自动识别、服务 +1 条、工具 +1 条）。
2. `pnpm -C c-flow run check` → 退出码 0；`pnpm -C c-flow run test` → `tests 202 / pass 202 / fail 0`（消费者显式 `language: "bash"` 不受影响）。
3. `pnpm run check` → 21 包全部 `OK`；`pnpm run build` → 21 包全部 `OK`；`pnpm run test` → 21 包全部 `OK`（c-run `pass 128 fail 0`、c-flow `pass 202 fail 0`、TUI `pass 1335 fail 0`、c-spawn `pass 98 fail 0`，其余各包均 `fail 0`）。
4. `pnpm run check:docs` → `✓ check:docs 通过: 96 篇现行 Markdown / 706 个 .ts, 规则 0 项, 错误 0 / 警告 0`；`git diff --check` 退出码 0；`grep -rn "scriptHint\|detectLanguage" c-run/src` 无命中（生产代码已无自动识别）。
5. 构建产物行为探针（`node` 直接加载 `c-run/dist/src/index.js`，2026-12-17）：
   ```text
   required: ["language","script"]
   tool missing language: {"ok":false,"error":"c-run: 参数 language 必须指定(bash / python / node)"}
   service missing: c-run: 必须指定 language(bash / python / node)
   bash node -e: {"stdout":"1\n","stderr":"","code":0}
   node explicit: {"stdout":"node-ok\n","stderr":"","code":0}
   python explicit: {"stdout":"py-ok\n","stderr":"","code":0}
   tool execute missing: {"ok":false,"error":"c-run: 参数 language 必须指定(bash / python / node)"}
   ```
6. 真机确认（2026-12-17 用户重装并重启后，经会话内 `c_run` 实测）：
   - 省略 `language`：`echo probe-without-language` 与 `node -e 'console.log(1)'` 均被宿主参数 schema 拒绝，回 `Error: 参数不符合完整 schema: 参数 language 是必填项, 未给`；
   - 显式 `language: "bash"`：`node -e 'console.log(1)'` → `{"ok":true,"stdout":"1\n","stderr":"","code":0}`；`node -e 'const x = () => console.log(1)'` → `{"ok":true,"stdout":"","stderr":"","code":0}`；`python3 - <<'PY'\nprint(1)\nPY` → `{"ok":true,"stdout":"1\n","stderr":"","code":0}`；
   - 显式 `language: "node"`：`console.log('node-live')` → `{"ok":true,"stdout":"node-live\n","stderr":"","code":0}`；显式 `language: "python"`：`print('py-live')` → `{"ok":true,"stdout":"py-live\n","stderr":"","code":0}`。
   - 结论：模型面参数 schema 已在宿主侧生效，原误判命令在显式 `bash` 下正常执行；显式 node / python 不受影响。

## 收尾

1. 已回写：`c-run/README.md`、`c-run/PLAN.md`、`c-run/TASKS.md`、`docs/new-generation/IMPLEMENTATION.md`、`docs/new-generation/PACKAGES.md`；按计划未改 `c-flow` 源码 / 测试 / 文档与 `c-parse` 实现（见偏差 2、4）。
2. 已归档：本追踪文档移入 `docs/archived/2026-12-17-crun-require-language.md`；`docs/BACKLOG.md` 移除已完成条目，完成索引追加第 75 条（第 94 行），完成范围更新为第 61–94 行。
3. 已提交：本次提交 `fix(c-run): 取消语言自动识别，要求显式指定 language`（含源码、测试、包文档、新代方案文档、追踪文档、BACKLOG 与完成索引）。
4. 真机确认：2026-12-17 用户重装并重启后实测通过（见「测试与证据」第 6 条）；`c-flow` 既有显式 `language: "bash"` 调用与 `e2e` 提示不受影响。
5. 遗留：`c-flow/PLAN.md:147,235,242`、`c-flow/TASKS.md:14` 与 `c-flow/src/executor.ts:21` 的旧调用示例 / `RunFace.language` 仍省略或可选 `language`（前次任务遗留，不在本任务计划清单）；`c-run/tests/fake-ctx.ts` 的 `FakeParse.detectLanguage` 保留（无生产调用）；`docs/archived/` 历史文档不改。
