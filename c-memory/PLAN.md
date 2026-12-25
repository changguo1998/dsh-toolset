# c-memory 实现计划

> 职责: 单包文件划分、数据结构、存续与缓存、实现步骤、同批接口与桩、风险与降级、验收口径
> 不负责: 接口与参数(见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-memory 段、5.0.2 第 1 与第 2 条、5.0.3 第 2 条、5.2 节)、逐项验证命令(见 `TASKS.md`)
> 口径: 本包属重包, `DESIGN.md` 在实现期另写, 承载三级库 schema 与库指纹、检索评分公式、快照注册与降级时序、并发重试退避、工具与命令字段级 I/O、配置键表; 本阶段只定计划。

> 历史记录：本文为批次实现期的计划/任务记录（后续实现与口径可能已变化）；现状以各包 README、DESIGN 与源码为准。
> 测试命令为当时口径；Node 26 已移除 `--experimental-transform-types`，现行包脚本为 `node --test 'tests/*.test.ts'`（见 `docs/DEVELOPMENT.md`）。

## 1. 目标与接口引用

一句话目标: G / P / S 三级落盘(SQLite, 重启不丢)加 C 级进程内保持位(跨轮、跨压缩), 并按 5.2 第 3 条经宿主运行时上下文快照注入。

服务面六条(5.0.1 的 c-memory 段; 不新增接口, 只按 5.0.5 第 4 条增补可选参数):

1. `read(levels, category?)`: 等级列表必填(G / P / S)、分类可选; 返回条目列表, 每项含等级、分类、键、正文与更新时间。
2. `search(keyword, options?)`: 关键词必填; `levels` / `category` / `limit` 可选; 返回命中条目与得分, 按得分降序。
3. `recall()`: 无参数; 返回 C 级保持项快照(所有者、正文、更新时间), 供 TUI 展示。
4. `write(entry)`: 等级、分类、键、正文必填, 标签可选; 按(等级, 分类, 键)覆盖写, 返回写入条目与更新时间。
5. `delete({ level, category, key? })`: 给键删单条, 缺键删整个分类; 返回删除数量。
6. `memorize(owner, text)`: 所有者与正文必填; 正文写空即撤销该保持位; 返回无。

参数增补(5.0.5 第 4 条允许, 需同步 5.0.1): 上述 1 至 5 各增可选 `sessionId`; S 级未给时按本进程唯一活跃会话兜底, 多会话且未给时 S 级抛明示例外。

模型面与命令面是薄壳(5.0.2 第 1 与第 2 条、5.0.3 第 2 条): `c_memory`(action 取 query / note / delete)与 `c_memory_retain`(action 取 hold / release)只调本包服务面; `memory` 命令含 `search` / `show` / `delete` 三个子命令, 与工具面同源。

## 2. 内部结构

1. `src/types.ts`: 公共类型 `MemoryLevel` / `MemoryEntry` / `SearchHit` / `CMemory` / `CMemoryConfig`; `src/index.ts` 转发导出, 消费方只 `import type`。
2. `src/layout.ts`: 三个库的存放位置解析(只算不建)。G 库 `DSH_HOME/c-memory/global.db`(`root` 可覆盖, 无该变量回落 `~/.dsh/c-memory`); P 库 `join(await cPath.projectCwd(id), ".dsh/memory/project.db")`, 即项目工作目录下的 `.dsh/memory`; S 库 `cPath.resolve(id)` 下 `c-memory/session.db`, 会话目录经 `cPath.ensure(id)` 建, 子目录由本包 `mkdir` 0700。会话无 `header.cwd` 时 `projectCwd` 抛明示例外, 只影响 P 级, G 与 S 不受影响。
3. `src/db.ts`: `node:sqlite` 打开面 —— 一库一指纹(`application_id` 按等级取值加 `user_version` 1)、`journal_mode=WAL`、`busy_timeout=5000`、文件 0600; 指纹或版本不符拒绝打开, 不重置。表一张 `entries(category TEXT, key TEXT, text TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(category, key))`。
4. `src/store.ts`: 三层库集合 —— 惰性打开(键为等级加会话 id)、`read` / `search` / `write` / `delete`。检索用 `LIKE` 匹配分类、键与正文; 得分取键命中 3、分类命中 2、正文命中 1 与正文内出现次数之和; 排序按得分降序、更新时间降序, 条数缺省 20(配置可改)。
5. `src/retain.ts`: C 级保持位进程内表 `Map<owner, { text, updatedAt }>`, 写空即删; 不落盘。
6. `src/inject.ts`: 渲染纯函数 —— 保持位渲染成快照正文(按所有者字典序, 单条正文超 4000 字符截断); 无保持位时渲染空串, 不贡献该段。
7. `src/context.ts`: 注入主通道 —— 运行时上下文快照注册。经 `ctx.get("systemPrompt")` 的 `context()` 注册 `{ name: "c-memory:retain", order: 130, text: () => 渲染正文, required: true }`, `order` 取内置 `SUBAGENT_DELEGATION`(120) 与 `HARNESS_SOURCE`(200) 之间, `required: true` 保证 `includeRuntimeContext` 关闭时该段仍投; 去重(与上一份快照深比较, 不变不重投)、变更时发新快照并声明取代旧版(含压缩摘要里的旧版)由宿主 `RuntimeContextProjection` 负责, 本包不自行投递、不调 `session.append` / `flush`。`systemPrompt` 面缺失时降级: 经 `cCascade.subscribe("agent/pre-step", "hook", …)` 折叠决策加 `subscribe("compaction/end", "notify", …)` 清「本步已投」标记, 并告警一次。
8. `src/tools.ts` 与 `src/command.ts`: 工具与命令的声明与登记面, 自持结构类型, 不 `import` c-tool 与 c-command。
9. `src/index.ts`: 服务面实现与 `apply`(注册服务面、快照注册或降级订阅、工具与命令登记, 记录全部卸载函数)。配置键四个: `root`(库根, 缺省 `DSH_HOME/c-memory`)、`limit`(检索条数, 缺省 20)、`injectMaxChars`(单条注入上限, 缺省 4000)、`enabled`(是否注入, 缺省开)。
10. 依赖增补: 无。SQLite 用内置 `node:sqlite`(当时根 `engines` 为 Node >= 24.9.0; rc.4 起统一为 `^24.22.3 || >=26.13.1`; 2026-12-25 起统一为 `>=26.13.1`, 仍内置 `node:sqlite`; 旧代 `memory-base` 同为无第三方依赖实现), 不引入 better-sqlite3 这类原生包, 故无安装任务。
11. 存续与缓存: 库句柄进程内缓存、随 ctx 释放关闭; 保持位只在内存, 降级路径的「本步已投」标记同样只在内存, 重启即空。

## 3. 实现步骤与顺序

1. `src/types.ts` 与 `src/index.ts`: 类型面定稿, 骨架方法体改为调 `store` / `retain`, `apply` 结构保留。
2. `src/layout.ts` 与 `tests/layout.test.ts`: 三库路径解析(含 `cPath.projectCwd` 取项目目录)与 `DSH_HOME` 归一, 只算不建。
3. `src/db.ts` 与 `tests/db.test.ts`: 打开、指纹、三条 PRAGMA、版本不符拒绝。
4. `src/store.ts` 与 `tests/store.test.ts`: 读写删、覆盖写、重开库读回。
5. `src/store.ts`(检索)与 `tests/search.test.ts`: 检索评分、等级 / 分类 / 条数限制。
6. `src/retain.ts`、`src/inject.ts` 与 `tests/retain.test.ts`: 保持位、渲染(写空回空串)、按所有者排序与截断。
7. `src/context.ts` 与 `tests/context.test.ts`: 快照注册(段名 / order / required / `text()` 渲染)、写空与全空、`systemPrompt` 缺面时降级为 `cCascade` 订阅并告警一次。
8. `src/tools.ts` 与 `tests/tools.test.ts`: 两个工具登记与 action 分派。
9. `src/command.ts` 与 `tests/command.test.ts`: `memory` 三子命令。
10. `src/index.ts` 与 `tests/service.test.ts`: 装配、释放、库句柄关闭。
11. 实现期同步 `DESIGN.md` 与 `README.md` 状态段, 并回写本文件偏差与 `TASKS.md` 验证结论。

## 4. 同批接口与桩

1. 消费批次 1: `cPath.resolve` / `cPath.ensure` / `cPath.projectCwd`(均 `Promise<string>`; 第三条返回宿主 `header.cwd`, 会话无 cwd 时抛明示例外、不回落 `_no-cwd`, 属批次 1 接口增补, 已在 `c-path/src/index.ts` 落地并在本批重验); `cCommand.register(spec)`(`CommandSpec` 含 `name` / `description` / `params` / `subcommands` / `execute`, 返回注销函数); 降级通道 `cCascade.subscribe(event, kind, callback, options?)`(hook 回调收 `(payload, next)` 并原样交回宿主判定)。
2. 消费同批: `cTool.register(registration)`(`name` / `description` / `parameters` / `execute`, 返回 `{ name, dispose }`); 工具 `execute` 收工具参数与 callId / agent / 会话 id, 本包用它填 S 级的 `sessionId`。
3. 被消费: 批次 3 的 c-channel 与 c-guide、批次 4 的 c-flow(S 级键前缀 `flow/`)、批次 6 的 c-group、批次 7 的 TUI(`recall` 展示)与 preference-analysis; 各方只 `import type` 加 `ctx.get("cMemory")`。
4. 对同批 c-tool 的要求: 调用期若要写记忆, 经 `cMemory.write` 且 S 级条目带 `sessionId`; 本包不 `import` 对方包, 只按 duck type 取 `ctx.get("cTool")`。
5. 桩与失败语义: 注入主通道是宿主 `systemPrompt` 的 `context()`(经 `ctx.get("systemPrompt")` 取, 不进 `inject`), 该面缺失时降级为上述 `cCascade` 订阅并告警一次, 两层都不可用时只告警且保持位仍可经 `recall` 读; cTool 现为骨架(方法体抛「未实现」), 登记抛错时只告警一次并记未登记, 服务面与 C 级保持照常; cPath 缺面时 G 级仍可用, P 与 S 级抛明示例外; P 级另受 `header.cwd` 缺失影响(抛错), G 与 S 不受影响。

## 5. 风险与降级

1. 宿主契约漂移: 主通道的 `systemPrompt.context()` 段声明字段与降级路径的 `agent/pre-step` 载荷与决策形状都以 `docs/host/DSH-CTX-API.md` 为准, 开工与批次验收各对照一次; 载荷缺 `agent.session` 时跳过正文比对, 按「本步已投」标记去重。
2. 会话 id 缺省: 单活跃会话兜底; 多会话且未给 `sessionId` 时 S 级抛错, 不退化为写错会话。
3. SQLite 并发: WAL 加 `busy_timeout=5000`, 失败重试 2 次后抛明示例外, 不阻塞其它级。
4. 库损坏或版本不符: 拒绝打开并抛明示例外, 不自动重建、不清空, 处置交用户。
5. 注入失败: 快照 `text()` 渲染异常时只记日志并返回空串(该段不贡献), 降级路径的 hook 回调异常只记日志并原样返回 `next()` 结果, 两者都不影响回合; 保持位仍可经 `recall` 读取。
6. 已定口径(用户 2026-12-05 裁定, 三级库位置取混合方案): G 库放 `DSH_HOME/c-memory/global.db`(`root` 可覆盖), P 库放项目工作目录下的 `.dsh/memory/project.db`, S 库放 `cPath.ensure` 给出的会话目录下 `c-memory/session.db`; 项目工作目录经 `cPath.projectCwd` 取。得失两句: G 随 DSH_HOME 备份与迁移, 换机器可整棵带走; P 跟仓库走, 代价是要在用户仓库里写 `.dsh/memory`, 故实现期要在 `README.md` 配置段与本节都写明该目录可加进项目 `.gitignore`。会话无 `header.cwd` 时 P 级抛明示例外, G 与 S 照常。
7. 已定口径(用户 2026-12-05 裁定, C 级注入用宿主运行时上下文快照, 即 `IMPLEMENTATION.md` 5.2 第 3 条): 经 `ctx.systemPrompt.context()` 注册段 `c-memory:retain`, 去重(与上一份快照深比较, 不变不重投)、变更时发新快照并声明取代旧版(含压缩摘要里的旧版)由宿主负责, 故跨压缩天然成立; 代价是内容落在 `<system-reminder>` 快照里而非 user 消息尾部, 且依赖宿主 `systemPrompt` 面, 缺面时按第 4 节第 5 条降级为 `cCascade` 订阅并告警一次。

## 6. 验收口径

1. 三级写入后重启可读回: 新建服务实例读同一库, `read` 结果与写入逐条相等。
2. 检索跨级: 同一关键词在 G / P / S 各写一条后, 不带 `levels` 的 `search` 返回三条且按得分降序。
3. C 级跨轮与跨压缩: 假 `systemPrompt` 服务收集 `context()` 声明, 断言段名 `c-memory:retain`、`order` 130、`required: true` 与 `text()` 渲染结果; 「不变不重投 / 变更发新快照并取代旧版」由宿主负责, 集成用例能起真宿主时断言一次, 跑不了记「未执行」。
4. 写空语义: `memorize(owner, "")` 后该段 `text()` 渲染为空串(不贡献), 全部段为空时清场消息由宿主投, 本包不自行投递。
5. 工具与命令: `c_memory` 三个 action 与 `c_memory_retain` 两个 action 分派到服务面; `memory` 三个子命令可执行并回执。
6. 失败语义: 空等级列表、空关键词、库不可打开、缺 cPath、会话无 `header.cwd` 均抛明示例外, 不静默返回空数组(最后一条只影响 P 级)。
7. 单包 `check` / `build` / `test` 与 `pnpm run check:docs` 通过。

本文件在实现期记录偏差; 接口增补同步 `IMPLEMENTATION.md` 5.0 与本节。

## 偏差记录（实现期, 2026-12-06）

1. 第 2 节第 3 条的表 schema 增列 `tags TEXT`(存 JSON 字符串数组, 可空): 承接第 1 节第 4 条 `write` 的可选标签参数; 读回坏 JSON 视为无标签。指纹与版本不变。
2. 第 2 节文件清单增补 `c-memory/src/faces.ts`: 宿主服务面防御读取(`ctx.get` + 直接属性读兜底)、告警去重与异常文本属装配期公共小件, 放进任一业务文件都会造成 tools / command / context 反向依赖。
3. 第 4 节第 1 条要求消费 `cPath` 三方法: 实现改为结构类型(`CPathLike`, 见 `c-memory/src/layout.ts`), 不 `import type` c-path; 理由是本包只需要方法形状, 结构类型可避免依赖 c-path 的 `dist` 构建产物。
4. 第 4 节第 2 条的 cTool 执行入参形状未定稿(批次 2 骨架): 实现按 `input.arguments` → `input.params` → `input.input` → `input` 防御读取参数, 会话 id 取 `input.sessionId`; 待 c-tool 定稿后对照一次(记批次 3 联调复核项)。
5. 第 5 节第 2 条的「本进程唯一活跃会话」判定面取本进程已知会话集合(显式 `sessionId` 调用登记), 不读宿主 `sessions` 列表; 宿主若后续提供活跃会话枚举, 只替换判定面, 服务面不变。
6. 检索缺省跨三级(G / P / S): 未给 `sessionId` 且本进程没有唯一已知会话时, 因 S / P 无法定位而抛明示例外(不静默只查 G); 调用方可用 `levels: ["G"]` 限定。该行为写进 `c-memory/DESIGN.md` 第 5 节与 `README.md` 服务面段。
7. 实现期观测面增补(不影响服务面接口): `CMemoryService.openCount`(打开的库连接数)与 `CMemoryService.renderRetain()`(快照正文渲染), 供用例与日志用。
8. 真宿主集成用例未执行: 「快照不变不重投 / 变更发新快照并取代旧版」的宿主侧断言需要起真宿主进程, 本批用例只断言本包注册的段声明(名称 / 段序 / `required` / `text()` 渲染), 宿主侧行为记「未执行」。
9. 依赖增补: 无(`package.json` 未改, SQLite 用内置 `node:sqlite`)。
10. `IMPLEMENTATION.md` 无需再回写: 批次 2 增补的 `sessionId` 已在 5.0.1 落地; 工具返回形状(`c_memory` 的 `{ action, hits/entry/deleted }` 与 `c_memory_retain` 的 `{ action, state }`)属字段级细节, 按 5.0.5 第 1 条留本包, 交主线判断是否补进 5.0.2。

## 10. 后续变更追记（2026-12-14 / 2026-12-18）

1. 2026-12-14：G / P / S 三级库建目录改经 `cPath.ensureDir`（0700、幂等；旧版 cPath 缺该方法时回落本包 `mkdir` 并告警一次）；新增 `tests/cpath-dirs.test.ts`（三级目录各调一次 / 旧版回落 / 读路径不建目录）；全包 93 例。
2. 2026-12-14 真机复核（见 `docs/archived/2026-12-14-audit-gap-fixes.md` §5 第 7 行）：✓ 已确认——重启后 S 级分类原样读回、c-flow 任务树恢复；多轮 `/compact` 后保持位仍随装配重现，已揭示工具无需重新揭示。
3. 2026-12-18 rc.4 复核：真实 `fff` / `fff-test` 重启后 `c-tool` 的 S 级 `revealed-tools` 读回通过（与 c-tool 联调）；`c-memory` 源码未改。
