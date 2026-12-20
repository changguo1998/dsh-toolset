# c-run 计划(脚本执行)

> 管什么: 命令与脚本执行的统一入口 —— 按语言与工作目录选对解释器, 执行前做语法检查, 审批方式由调用方指定, 单次执行不保状态, 回 stdout / stderr / 退出码, 超限输出只留尾部并落盘; 另向 c-boundary 注册「工具执行前」判别, 拦下在宿主 bash 里直调解释器的调用。不管什么: 会话状态、创建虚拟环境、改动项目环境、后台常驻进程(以上归调用方或宿主面)、沙箱围栏(走宿主面)、文件读写(归 c-file)。本包属轻量包, 只交 `PLAN.md` 与 `TASKS.md`, 不写 `DESIGN.md`。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: 把「跑一段脚本」收敛成确定性动作 —— 语言由调用方显式指定 → 解释器确定 → 语法检查通过 → 审批按调用方口径 → 回三样输出; 失败一律回以 `c-run:` 起头的明确错误, 不静默降级。

契约: `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-run 段、5.0.2 第 13 项与 5.19 节; 需求见 `docs/new-generation/PACKAGES.md` 第 19 节。类型已在骨架 `c-run/src/index.ts` 落定(`RunLanguage` / `RunExecInput` / `RunExecResult` / `CRun`), 本计划不改方法名与工具名, 只按下表定稿字段含义与回执口径。

| 编号 | 接口             | 入参                                                                                                                                                | 返回                                                                               |
| ---- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1    | `cRun.exec`      | 语言(必填, bash / python / node; 省略即回错, 不做自动识别)、脚本正文(必填)、工作目录(可选)、审批方式(可选, never / ask)、环境变量(可选)、超时(可选) | 标准输出、标准错误、退出码、可选截断标记与可选溢写路径; 失败抛 `c-run:` 起头的错误 |
| 2    | 模型面 `c_run`   | 同第 1 行六项(language 与 script 必填, 不做自动识别)                                                                                                | 同第 1 行; 工具层把抛出转成结构化回执, 不把异常抛给模型                            |
| 3    | `cBoundary` 判别 | 判别 id `c-run:interpreter`、用途判别、时机工具执行前、回调收 `BoundaryContext`                                                                     | 命中回 `{ verdict: "deny", reason }`; 未命中回 `undefined`(弃权)                   |
| 4    | `cTool` 登记     | 工具名 `c_run`、说明、参数说明、执行回调、短说明                                                                                                    | 工具句柄(名称与注销方法)                                                           |

回执口径(第 1、2 行的五个字段):

1. `stdout` / `stderr`: 单流各保留尾部至多 `maxOutputChars` 字符; 含非 UTF-8 字节时按可解码前缀保留, 不抛错。
2. `code`: 子进程退出码; 被信号杀死回 `128 + 信号号`; 超时回 `124`(与 GNU `timeout` 同口径)。
3. `truncated`: 任一流被截断时为 `true`, 否则省略(不写 `false`)。
4. `overflowPath`: 有截断时指向本次执行的溢写目录(详见第 2 节第 4 条), 无截断时省略。
5. `timedOut`: 超时时为 `true`, 否则省略; 批次 3 裁定只增这一个可选字段(第 7 节第 6 项), 不加 `interpreter` 等其他字段。

## 2. 内部结构

1. 文件划分:
   - `src/index.ts`: 入口(`name` / `provide` / `inject` / `apply`)、公共类型(沿用骨架并补 `CRunConfig`)与 `RunExecResult.timedOut`、装配与卸载。
   - `src/config.ts`: 配置归一与缺省、钳位(第 6 条表)。
   - `src/languages.ts`: 语言归一(别名 `sh` / `shell` / `py` / `js` / `nodejs`)、解释器参数与候选表。
   - `src/probe.ts`: 可执行判定、PATH 搜索、`.venv` / `uv` / 版本管理器探测(第 2 条)、解释器缓存。
   - `src/syntax.ts`: 语法检查(cParse 优先, 语言原生退化, 第 5 节第 1 条)。
   - `src/run.ts`: 子进程执行、stdin 传脚本正文、超时与进程组终止(第 3 条)。
   - `src/output.ts`: 流式累积、尾部保留、溢写落盘与清理(第 4 条)。
   - `src/approval.ts`: 审批分支(never / ask, 第 5 条)。
   - `src/guard.ts`: bash 直调识别口径与 c-boundary 判别注册(第 3 条口径)。
   - `src/tool.ts`: `c_run` 工具声明与执行体(经 `ctx.get("cTool")`)。
   - `src/service.ts`: `exec` 主链装配(审批 → 解释器 → 语法检查 → 执行 → 回执)。
   - `src/faces.ts`: 宿主面读取(`ctx.get` 容错)、告警出口与去重、`ctx.effect` 挂载。
   - 用例放 `tests/<同名>.test.ts`, 假宿主 ctx 放 `tests/fake-ctx.ts`(照 `c-boundary/tests/fake-ctx.ts` 与 `c-constrain/tests/fake-ctx.ts` 的样板写), 共用的前置检查与夹具放 `tests/helpers.ts`。
2. 解释器解析规则(逐级取首个命中, 命中即停; 前两级不可执行即判缺失, 不回落):
   1. 显式配置: `pythonPath` / `nodePath` / `bashPath`(不可执行即报缺失)。
   2. 环境变量覆盖: `C_RUN_PYTHON` / `C_RUN_NODE` / `C_RUN_BASH`(口径同上)。
   3. 工作目录探测(仅 python): `<cwd>/.venv/bin/python` → `<cwd>/.venv/bin/python3`。
   4. `uv`(仅 python): 工作目录有 `pyproject.toml` 或 `uv.lock`, 且 `PATH` 有 `uv` 时跑 `uv run -- python -c "import sys; print(sys.executable)"`, 取首行路径(上限 20 秒, 失败即回落; 本包不创建 `.venv`)。
   5. 版本管理器 shim: `<cwd>/.node-version` 或 `.python-version` 存在时优先取 `$MISE_DATA_DIR` / `~/.local/share/mise/shims`、`~/.asdf/shims`、`$PYENV_ROOT/shims` 或 `~/.pyenv/shims`、`$NVM_DIR/versions/node/*/bin`(取最高版本)、`~/.volta/bin` 下对应可执行。
   6. `PATH` 候选: python 取 `python3` → `python`; node 取 `node`; bash 取 `bash`(显式 `bash` 时不做第 2 至 5 级, 直接走本级)。
   7. 常见绝对路径: `/usr/bin/python3`、`/usr/local/bin/python3`、`/opt/homebrew/bin/python3`、`/usr/bin/node`、`/usr/local/bin/node`、`/opt/homebrew/bin/node`、`/bin/bash`、`/usr/bin/bash`。
   - 参数口径(脚本正文经 stdin, 不落临时脚本): bash `-s`; python `-u -`; node `-`。
   - 探测痕迹按级记录(`venv:<路径>(命中)` 这类), 缺失时原样写进错误文案。
3. bash 直调判定的识别口径:
   1. 只对 `toolName` 为 `bash` 的工具调用判(宿主 bash 工具; `pwsh` 不在本包范围)。
   2. 取原始参数: 字符串即命令正文; 对象取 `command` 字段(字符串); 其余形态不判, 弃权放行。
   3. 切词用 `cParse.structure({ text, language: "shell", kind: "commandline" })` 取 `nodes`(词段)与 `commands`(命令位); cParse 缺面或回 `reason` 时退化为按行首词扫描, 并告警一次。
   4. 只在命令位判: 取命令位首词的 basename; 前缀词为 `env` / `uv run` / `nohup` / `time` / `xargs` / `sudo` / `command` 时看其后第一个非选项词。
   5. 解释器集合: python 家族 `python` / `python3` / `python3.<数字>` / `py`; node 家族 `node` / `nodejs` / `ts-node` / `tsx`。`bash` / `sh` 自身不在此列(宿主 bash 就是 bash, 不构成直调他语言解释器)。
   6. 命中即回 `deny`, 理由一行: 「改用 `c_run` 执行(python / node): 需按工作目录选解释器并做语法检查」。`echo python3`、`ls python`、注释与字符串里的词不判; 直接执行脚本文件(`./x.py`)不判。
   7. 只注册「工具执行前」一个判别, 只回 `allow` / `deny`, 从不回 `review`(送审只许判别链末位的 c-flow, 见 5.3 第 6 条)。
4. 输出截断与溢写:
   1. 单流按块累积; 超过 `maxOutputChars` 后丢弃头部, 只留尾部窗口, 内存占用不随输出总量增长(字节窗按 `maxOutputChars × 4` 封顶, 解码按可解码前缀保留, 不抛错)。
   2. 溢写位置(第 7 节第 3 项定稿): 经 c-path 取会话目录, 每次执行在 `<会话目录>/c-run/tmp/` 下 `mkdtempSync(join(base, "run-"))` 建本次目录(权限 0700), 内放 `stdout.log` / `stderr.log`(权限 0600), 流式写入, 只在该流被截断时保留。会话 id 未知时静默降级到系统临时目录 `join(os.tmpdir(), "dsh-c-run")` 下同形目录; c-path 缺面或会话目录不可写时同样降级并告警一次。
   3. 目录清单进程内登记(路径 + 时间); 超 `spillKeep` 个按时间删最旧; 卸载时删本进程建过的全部目录; 不写项目 `tmp/`。
   4. `overflowPath` 指向那次执行的目录(两层文件都在时给目录而非单文件), 便于一次执行的两条流一起看; 无截断时整个目录丢弃, 回执省略该字段。
5. 审批分支:
   1. `never`: 不请求宿主审批, 直接执行; 不读审批面, 也不因审批面缺面而失败。
   2. `ask`: 经 `ctx.get("approval")` 调 `request({ toolName: "c_run", reason })`, 理由含语言与脚本正文首行(至多 120 字符); 只有 `allowed-once` 才继续。
   3. `ask` 的其余裁定(`rejected` / `cancelled` / `unavailable`)与审批面缺面一律抛 `c-run: 审批未通过(<裁定词>)`, fail-closed, 不执行、不建溢写目录。
   4. 缺省值取配置 `approval`(第 6 条表第 1 行), 定稿为 `never`, 配置可改 `ask`(第 7 节第 1 项); 调用方显式传值一律覆盖配置。
6. 配置项(profile 的 `c-run` 条目下 `config` 键; 括号内为钳位):

   | 编号 | 配置键           | 缺省   | 作用                                                 |
   | ---- | ---------------- | ------ | ---------------------------------------------------- |
   | 1    | `approval`       | never  | 审批缺省方式(never / ask; 缺省 never, 可改 ask)      |
   | 2    | `timeoutMs`      | 60000  | 缺省超时(1000 至 `maxTimeoutMs`; 第 7 节第 5 项定稿) |
   | 3    | `maxTimeoutMs`   | 600000 | 超时上限, 调用方传值按此钳位                         |
   | 4    | `timeoutGraceMs` | 3000   | SIGTERM 后等多久转 SIGKILL(第 7 节第 5 项定稿)       |
   | 5    | `maxOutputChars` | 100000 | 单流保留字符上限                                     |
   | 6    | `spillKeep`      | 20     | 溢写目录保留个数                                     |
   | 7    | `pythonPath`     | 空     | python 解释器覆盖(不可执行即判缺失, 不回落)          |
   | 8    | `nodePath`       | 空     | node 解释器覆盖                                      |
   | 9    | `bashPath`       | 空     | bash 解释器覆盖                                      |

7. 存续与缓存: 解释器解析结果按「语言 + 绝对工作目录」入进程内 `Map`(上限 32, 按最近最少用淘汰), 卸载清空; 溢写目录清单同上; 全进程内, 不落盘(除溢写文件本身); 单次执行不保状态(不写历史、不复用子进程)。
8. 执行环境: 宿主进程环境副本加调用方 `env`(键走 `^[A-Za-z_][A-Za-z0-9_]*$`, 值转字符串), 再覆盖 `PWD`; 调用方 `env` 可改 `PATH`, 但只影响脚本内的子命令, 不改本包已解析的解释器路径; 不注入额外变量, 不改项目环境。

## 3. 实现步骤与顺序

1. 依赖安装与环境前置: `c-run/package.json` 增 `@dsh-toolset/c-path` 的 `link:../c-path` 依赖并在包内安装; `bash` / `python3` / `node` 三个可执行文件就位(缺任一则依赖真解释器的用例记「未执行」)。
2. 服务面骨架: 公共类型(骨架四项加 `CRunConfig` 与 `RunExecResult.timedOut`)、`exec` 桩(抛 `c-run: exec 未实现`)、`apply` 空装配与卸载。
3. 配置归一: `src/config.ts` 按第 6 条表落实缺省与钳位。
4. 解释器探测与选择: `src/probe.ts` 加 `src/languages.ts` 落第 2 条七级规则, 带探测痕迹。
5. 子进程执行与回执: `src/run.ts` 起子进程、stdin 投脚本正文、收齐两条流、回三样输出。
6. 超时与进程组终止: 缺省 1 分钟、上限 10 分钟(第 7 节第 5 项), `detached` 起进程、先 SIGTERM, 3 秒后对整组 SIGKILL, 回 `code: 124` 并置 `timedOut`。
7. 输出截断与溢写: `src/output.ts` 落第 4 条, 尾窗累积、会话目录 `c-run/tmp/` 与降级临时目录、权限与清单清理。
8. 语法检查: `src/syntax.ts` 先走 `cParse.structure({ text, language, kind: "symbols" })` 看 `reason === "parse-error"`, 缺面退化到语言原生检查(第 5 节第 1 条), 不通过即抛错不执行; 两种检查都不可用时放过、告警一次并照常执行(第 7 节第 2 项)。
9. 审批分支: `src/approval.ts` 落第 5 条, never / ask 两路与 fail-closed。
10. bash 直调拦截判别: `src/guard.ts` 落第 3 条口径, 经 `ctx.get("cBoundary")` 注册 `c-run:interpreter`。
11. `c_run` 工具登记: `src/tool.ts` 经 `ctx.get("cTool")` 登记, 参数即第 1 节第 2 行, 异常转结构化回执。
12. 装配与卸载: `src/index.ts` 挂服务面、登记工具、注册判别, `ctx.effect` 或返回函数做卸载(注销、清缓存、删溢写目录)。
13. 联调用例: 以假 c-flow 调 `cRun.exec` 跑一条契约命令(审批传 `never`), 断言回执三样齐全且审批面零调用。
14. 收尾复检: 单包 `check` / `build` / `test` 三绿, 文档格式化与 `pnpm run check:docs` 0 错误 0 警告。

## 4. 同批接口与桩

1. 被消费: 批次 4 的 c-flow 的 command 执行后端与节点验收命令经 `cRun.exec` 跑, 且审批传 `never`(`IMPLEMENTATION.md` 5.15 第 1 条、5.19 第 4 条)。TUI 无消费面; c-file 的文件读写不走本包; c-group 只经 c-spawn 拉起会话, 不调本包。
2. 本包消费(全部经 `ctx.get` 取结构类型, 依赖包只 `import type` 公共类型, 不 import 实现): c-parse 的 `structure`(语法检查与命令位识别); c-boundary 的 `register`(执行前判别); c-path 的 `ensure`(取会话目录放溢写文件, 第 7 节第 3 项); c-tool 的 `register`(`c_run` 登记)。四面均为已冻结接口, 本包不要求增补。
3. 交桩: 本批不交桩。理由: 5.19 无同批消费者(c-flow 在批次 4), `exec` 签名已在骨架 `src/index.ts` 冻结, c-flow 侧按该类型写代码即可; 实现期第 2 项先交桩期 `exec`(抛 `c-run: exec 未实现`), 只作本包内部推进用, 不对外承诺。
4. 对依赖面的要求(只读, 不新增): `cParse.structure` 需支持显式 `language` 与 `kind: "symbols"` 组合并回 `reason`; `cBoundary.register` 的 `BoundaryRegistration` 四字段与 `BoundaryContext` 的 `toolName` / `arguments`; `cPath.ensure` 按会话 id 建目录并回路径; 已核 `c-parse/src/index.ts`、`c-boundary/src/types.ts` 与 `c-path/src/index.ts` 满足。

## 5. 风险与降级

| 编号 | 风险                              | 降级与应对                                                                                                                                                                                                                                                                                                   |
| ---- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | cParse 缺面(未挂载或语法包不可用) | 语法检查退化到语言原生: bash 走 `bash -n`(stdin)、python 走 `python -c "import ast,sys; ast.parse(sys.stdin.read())"`、node 写临时文件后走 `node --check`; 原生检查也不可用时放过并经宿主 logger 告警一次(缺面回落 stderr), 照常执行, 回执不加字段(第 7 节第 2 项)。直调识别同时退化为按行首词扫描, 告警一次 |
| 2    | cBoundary 缺面                    | 不注册判别, `exec` 与 `c_run` 照常可用, 告警一次; 直调拦截失效写进 `README.md` 的边界段                                                                                                                                                                                                                      |
| 3    | 解释器不存在                      | 抛 `c-run: 解释器缺失(<语言>)` 并附逐级探测痕迹与安装指引; 不静默换语言、不换到宿主 `bash`                                                                                                                                                                                                                   |
| 4    | 脚本长时间不退出                  | 超时钳位到 `maxTimeoutMs`; 超时按第 3 节第 6 步终止整个进程组(孙进程一并终止), 回 `code: 124`、置 `timedOut`, stderr 附一行说明                                                                                                                                                                              |
| 5    | 输出巨大                          | 流式计数, 超限即丢头部只留尾部窗口, 全文落盘; 内存占用与输出总量无关                                                                                                                                                                                                                                         |
| 6    | 环境变量注入                      | 调用方 `env` 只收 `KEY=VALUE` 形态, 键走白名单正则; 覆盖 `PATH` 只影响脚本内子命令; 不因环境变量改本包已解析的解释器路径                                                                                                                                                                                     |
| 7    | 审批被拒                          | 抛 `c-run: 审批未通过(<裁定词>)`, 不执行、不建溢写目录; 审批面缺面时同样 fail-closed(仅 `ask` 分支)                                                                                                                                                                                                          |
| 8    | Windows / 非 POSIX 平台           | `process.platform` 非 POSIX 时装配告警一次, 不注册工具与判别, `exec` 抛 `c-run: 不支持非 POSIX 平台`(进程组、信号、`bash -s` 语义都不成立), 不做降级                                                                                                                                                         |
| 9    | c-path 缺面 / 会话目录不可写      | 溢写降级到系统临时目录并告警一次; 会话 id 未知时静默降级; 其余能力不变(第 7 节第 3 项)                                                                                                                                                                                                                       |

## 6. 验收口径

逐条对应 5.19「完成判据」与批次 3 行(py / node 可执行回三样、显式 bash、语法错不执行、语法检查不可用放过、直调被拦、超限落盘、超时 124、审批按调用方指定):

1. 单包: `pnpm -C c-run run check`、`pnpm -C c-run run build` 退出码 0; `pnpm -C c-run run test` 输出含 `fail 0`。
2. py / node 脚本可执行并回三样输出: 用例断言回执含 `stdout` / `stderr` / `code` 三键; 故意非零退出的脚本回 `code` 等于脚本设定值且不抛错。
3. 显式 bash 入口可用: 传 `language: "bash"` 时不走探测(不读 `C_RUN_BASH` 与 `.venv`), 脚本 `echo hi` 回 `stdout` 为 `hi`。
4. 语法错不执行: py / node / bash 各一份带语法错的脚本, 断言抛 `c-run: 语法检查未通过` 且脚本本该创建的标记文件不存在(机械判据: 路径不存在)。
5. 语法检查不可用放过: 注入「cParse 回 `grammar-unavailable` 且原生检查不可用」的用例, 断言不抛错、照常执行、stderr 出一行告警, 回执不含新增字段。
6. bash 直调解释器被拦: 假 cBoundary 收到一次 `c-run:interpreter` 注册; 对 `bash` 工具派发 `python3 -c "print(1)"` / `node -e "1"` 回 `{ verdict: "deny" }` 且理由含 `c_run`; `echo python3` 与 `ls python` 放行。
7. 超限输出落盘且回执指路: 脚本输出超过 `maxOutputChars`, 断言 `truncated === true`、`overflowPath` 指向的目录存在且其中日志长度大于保留长度、`stdout` 是输出尾部后缀。
8. 超时回 `code: 124` 并置 `timedOut`: 超时脚本回 `code === 124`、`timedOut === true`, stderr 含一行说明。
9. `approval: never | ask` 按调用方指定生效: `never` 时假审批服务零调用; `ask` 时被调一次, 裁定非 `allowed-once` 时抛错且标记文件不存在; 配置为 `ask` 而调用方传 `never` 时仍零调用。
10. 外部依赖: 第 2、3、4、7、8、9 项中依赖真解释器的用例依赖本机 `bash` / `python3` / `node`; 缺任一则该用例记「未执行」(`node:test` 置 `skip`), 不算通过(`IMPLEMENTATION.md` 4.3 第 3 条)。
11. 语言必填: 省略或空串 `language` 时 `exec` 抛 `c-run: 必须指定 language(bash / python / node)` 且不执行; 工具面 `parseToolInput` 回结构化错误且不调用 `exec`; 非法写法仍回 `c-run: 不支持的语言「…」`(2026-12-17 取消自动识别后新增)。

本文件在实现期记录偏差(第 8 节); 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 7. 定稿口径(用户裁定, 照此实现)

1. 审批缺省值: 缺省 `never`, 配置可改 `ask`; `ask` 经 `ctx.get("approval").request`, 仅 `allowed-once` 放行, 其余裁定与缺面 fail-closed。
2. 语法检查不可用时: 放过并经宿主 logger 告警一次(缺面回落 stderr), 照常执行, 回执不加字段; 语法错仍回错不执行。检查手段为 cParse 或语言原生(`bash -n` / `node --check` / python 编译检查)。
3. 溢写位置: 写会话目录下 `c-run/tmp/`(经 c-path 取会话目录); 不可写时降级系统临时目录; `package.json` 增 `@dsh-toolset/c-path` 的 `link:../c-path` 依赖。
4. bash 直调拦截范围: 保留 c-boundary「工具执行前」判别; 命令位第一个词是解释器(python / node 家族)即拦, 回 `deny`。
5. 超时: 缺省 1 分钟、上限 10 分钟; 先 SIGTERM, 3 秒后对整组 SIGKILL(`detached`); 超时回 `code: 124`、置 `timedOut: true`, stderr 一行说明。
6. 回执字段: 只加可选 `timedOut`, 不加其他字段; 单次执行不保状态。

## 8. 实现偏差(实现期回填)

与 `TASKS.md` 执行结论列同步; 记录实现细节与后续裁定, 当前口径以本文件正文为准:

1. c-tool 登记面用本包内的结构类型(`ToolFaceLike` / `ToolRegistrationLike` / `ToolExecutionContextLike` / `ToolHandleLike`), 与 c-constrain、c-channel 的做法一致; `package.json` 只按第 7 节第 3 项新增 c-path, 未为 c-tool 单列依赖。
2. 文件划分比第 2 节第 1 条多出 `src/faces.ts`(宿主面读取、告警去重、`ctx.effect` 挂载)与 `tests/helpers.ts`(真解释器前置检查与临时目录), 已同步第 2 节第 1 条。
3. 会话 id 来源: `exec` 入参没有会话 id(接口冻结), 会话 id 由工具面 `execute` 的上下文经 `noteSession` 记在服务实例上; 服务面直调且未记会话时溢写降级系统临时目录。服务实例持一个字段属于「溢写路由」而非执行状态, 单次执行仍不保状态。
4. 语言必填(2026-12-17 用户裁定取消自动识别): `language` 必填, 省略回 `c-run: 必须指定 language(bash / python / node)`, 非法回 `c-run: 不支持的语言「…」`; 原 `scriptHint` / `detectLanguage` 自动识别已删除, cParse 仅用于语法检查与命令位识别。
5. node 原生语法检查要文件: 写系统临时区临时文件后 `node --check`, 按是否含顶层 `import` / `export` 选 `.mjs` 或 `.cjs`, 检查完删目录。
6. 超时说明行走 stderr 回执末尾(`[c-run] 超时: 超过 <n> ms, 已终止进程组`), 不写进溢写文件; 该行不计入 `maxOutputChars` 的截断判定。
7. 解释器缓存只存成功命中, 缺失结果不入缓存(装了新解释器后下一次执行即可命中)。
8. 语法检查判据用的是 `structure({ kind: "symbols" })` 的 `reason`; cParse 抛错按 `grammar-unavailable` 处理并退化到原生检查。
9. 溢写降级告警分两档: 会话 id 未知(服务面直调)时静默降级系统临时目录; c-path 缺面或会话目录不可写时降级并告警一次(第 2 节第 4 条已按此措辞)。
