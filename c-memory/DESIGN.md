# c-memory 架构设计

> 职责: 三级库 schema 与库指纹、检索评分公式、快照注册与降级时序、并发重试退避、工具与命令字段级 I/O、配置键表。
> 不负责: 服务接口参数清单（见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 的 c-memory 段与 5.2）、逐项验证命令（见 `TASKS.md`）、实现计划与偏差（见 `PLAN.md`）。
> 本文件是重包必写的实现期文档，口径与 `PLAN.md` 六节一致；两者冲突时以 `PLAN.md` 的契约结论为准，并在其末节记偏差。

## 1. 目标与边界

一句话目标: G / P / S 三级落盘（SQLite，重启不丢）加 C 级进程内保持位（跨轮、跨压缩），C 级按 5.2 第 3 条经宿主运行时上下文快照注入。

边界:

1. 本包不投递会话消息、不调 `session.append` / `flush`；快照与「取代旧版」交宿主。
2. 本包不 import c-path / c-tool / c-command / c-cascade 源码，一律 `ctx.get` 加结构类型。
3. SQLite 只用内置 `node:sqlite`，不加第三方原生包。
4. 只改 `c-memory/` 目录内的文件。

## 2. 文件划分

| 编号 | 文件                      | 职责                                                     |
| ---- | ------------------------- | -------------------------------------------------------- |
| 1    | `c-memory/src/types.ts`   | 公共类型: 等级、条目、命中、保持项、服务面与配置         |
| 2    | `c-memory/src/layout.ts`  | 三库路径解析（只算不建）与 `DSH_HOME` 归一               |
| 3    | `c-memory/src/db.ts`      | `node:sqlite` 打开面、指纹与版本守卫、PRAGMA、忙等重试   |
| 4    | `c-memory/src/store.ts`   | 三级库集合: 惰性打开、句柄缓存、读写删、跨级检索         |
| 5    | `c-memory/src/retain.ts`  | C 级保持位进程内表（写空撤销、按所有者排序）             |
| 6    | `c-memory/src/inject.ts`  | 段名 / 段序 / 截断上限、快照正文渲染、降级消息构造       |
| 7    | `c-memory/src/context.ts` | 注入通道: 快照注册（主）与 `cCascade` 订阅（降级）       |
| 8    | `c-memory/src/tools.ts`   | 两个模型工具的声明、参数分派与登记                       |
| 9    | `c-memory/src/command.ts` | `memory` 命令树、三子命令回执与登记                      |
| 10   | `c-memory/src/faces.ts`   | 宿主服务面防御读取、告警去重、异常文本（装配期公共小件） |
| 11   | `c-memory/src/index.ts`   | 服务面实现、`apply` 四段装配与卸载函数登记               |

依赖姿态: 运行时依赖只有 `c-path`（经 `ctx.get("cPath")`，只声明结构类型）；工具与命令是登记类引用，不 import 对方包。

## 3. 三级库位置与 schema

### 3.1 路径

| 编号 | 等级 | 路径                                         | 谁能覆盖                                    |
| ---- | ---- | -------------------------------------------- | ------------------------------------------- |
| 1    | G    | `<root>/global.db`，缺省 `DSH_HOME/c-memory` | 配置 `root`；`DSH_HOME` 环境变量            |
| 2    | P    | `<项目工作目录>/.dsh/memory/project.db`      | 项目工作目录经 `cPath.projectCwd` 取        |
| 3    | S    | `<会话目录>/c-memory/session.db`             | 会话目录经 `cPath.resolve` / `cPath.ensure` |

口径（用户 2026-12-05 裁定，见 `PLAN.md` 第 5 节第 6 条）:

1. G 随 `DSH_HOME` 备份与迁移，换机器整棵带走。
2. P 跟仓库走，代价是要在用户仓库里写 `.dsh/memory`；该目录可加进项目 `.gitignore`（`README.md` 配置段同写）。
3. S 在会话目录里，随会话生命周期存在；会话无 `header.cwd` 时 `projectCwd` 抛明示例外，只影响 P，G 与 S 照常（S 落在宿主 `_no-cwd` 桶也成立）。
4. 写路径经 `cPath.ensure` 建会话目录（0700），子目录 `c-memory/` 由本包 `mkdir` 0700；读与删只经 `cPath.resolve`，不建目录。

### 3.2 库指纹与版本

一库一指纹，拿错等级即拒绝打开（`c-memory/PLAN.md` 第 2 节第 3 条）:

| 编号 | 等级 | `application_id` | ASCII 释义 | `user_version` |
| ---- | ---- | ---------------- | ---------- | -------------- |
| 1    | G    | `0x434d4d47`     | `CMMG`     | 1              |
| 2    | P    | `0x434d4d50`     | `CMMP`     | 1              |
| 3    | S    | `0x434d4d53`     | `CMMS`     | 1              |

打开判定:

1. `application_id` 为 0 且无用户表 → 空库，写路径初始化（写指纹、版本与表）；读路径视为「非本包库」拒绝。
2. `application_id` 为 0 但有用户表 → 拒绝打开，不重置、不清空，处置交用户。
3. `application_id` 与等级不符 → 拒绝打开。
4. 指纹对但 `user_version` 不为 1 → 拒绝打开（无迁移链）。
5. 拒绝路径一律 `db.close()` 后抛明示例外，不改写文件。

### 3.3 表

三级共用一张 `entries`（`STRICT`）:

```sql
CREATE TABLE IF NOT EXISTS entries (
  category   TEXT NOT NULL,
  key        TEXT NOT NULL,
  text       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  tags       TEXT,
  PRIMARY KEY (category, key)
) STRICT
```

1. 主键 `(category, key)` 承载「按（等级, 分类, 键）覆盖写」。
2. `tags` 存 JSON 字符串数组，可空；读回时坏 JSON 视为无标签（不让历史脏数据中断读）。该列是对 `PLAN.md` 第 2 节第 3 条四列 schema 的**增列**（实现 `write` 的可选标签参数），记在 `PLAN.md` 偏差记录里。
3. 不加索引: 主键覆盖按分类查；更新序排序在条目量级（单包 / 单会话记忆）内可接受。

### 3.4 打开面 PRAGMA

| 编号 | PRAGMA           | 取值   | 作用                   |
| ---- | ---------------- | ------ | ---------------------- |
| 1    | `journal_mode`   | `WAL`  | 读写并发，跨进程可共享 |
| 2    | `busy_timeout`   | `5000` | 锁等待上限（毫秒）     |
| 3    | `application_id` | 见 3.2 | 一库一指纹             |
| 4    | `user_version`   | 1      | schema 版本            |

库文件权限 0600（建库时 `open(path, "wx", 0o600)` 加 `chmod`），父目录 0700。

## 4. 读写路径与惰性打开

1. 库在首次真正用时打开，句柄按「等级 + 会话 id」缓存；G 库的键不带会话（同一文件只开一次）。
2. 读（`read` / `search`）与删（`delete`）只打开**已存在**的库文件；文件不存在即视为无条目 / 删除 0 条，不留新文件。写的路径先建目录与库文件。
3. `closeAll()` 关闭全部句柄并清缓存；插件卸载经该路径收尾。
4. 会话 id 归一: 显式 `sessionId` 优先并登记为已知会话；未给时按本进程唯一已知会话兜底；零个或多个已知会话抛明示例外，不退化为写错会话（`PLAN.md` 第 5 节第 2 条）。
5. 命令面拿不到会话 id，故 `/memory` 的 S 级调用同样走第 4 条的兜底；本进程还没有已知会话时抛明示例外（提示显式传 `sessionId`）。

## 5. 检索评分公式

`LIKE` 负责过滤（三列任一命中），得分在进程内计算:

```text
score = 3 * [键命中] + 2 * [分类命中] + (正文命中 ? 1 + 正文内出现次数 : 0)
```

1. 匹配大小写不敏感（SQLite `LIKE` 对 ASCII 不敏感；进程内计分先小写后比较，口径一致）。
2. `%`、`_`、`\` 按字面匹配: 关键词转义后配 `LIKE ? ESCAPE '\'`。
3. 排序: 得分降序 → 更新时间降序 → 等级次序（G、P、S）→ 分类 → 键。
4. 条数: `options.limit` 优先，缺省取配置 `limit`（20），非正或非有限数回退缺省。
5. 等级范围: `options.levels` 缺省为 G / P / S 全查；未给 `sessionId` 且本进程无唯一会话时，跨级检索因 S / P 无法定位而抛明示例外（可用 `levels: ["G"]` 限定）。

例（关键词 `alpha`，同一 G 库）:

| 编号 | 分类        | 键           | 正文          | 得分 | 依据               |
| ---- | ----------- | ------------ | ------------- | ---- | ------------------ |
| 1    | `c`         | `alpha-both` | `alpha`       | 5    | 键 3 + 正文 1+1    |
| 2    | `c`         | `alpha-key`  | `无`          | 3    | 键 3               |
| 3    | `c`         | `k-text`     | `alpha alpha` | 3    | 正文 1 + 出现 2 次 |
| 4    | `alpha-cat` | `k-cat`      | `无`          | 2    | 分类 2             |

第 2 与第 3 条同分，按更新时间降序排: 后写的 `k-text` 在前；同一毫秒内按等级 / 分类 / 键兜底，排序稳定。

## 6. 快照注册与降级时序

### 6.1 主通道（正常路径）

段声明（`ctx.get("systemPrompt").context()`）:

| 字段       | 取值                                                               |
| ---------- | ------------------------------------------------------------------ |
| `name`     | `c-memory:retain`                                                  |
| `order`    | 130（内置 `SUBAGENT_DELEGATION` 120 与 `HARNESS_SOURCE` 200 之间） |
| `text`     | `() => 渲染正文`，每次装配现渲染                                   |
| `required` | `true`（`includeRuntimeContext` 关闭时该段仍投）                   |

时序:

1. 装配期注册段，拿到宿主给的回调并记入卸载函数。
2. 宿主每次装配（含准入刷新）调用 `text()`；保持位按所有者字典序渲染，单条正文超 `injectMaxChars`（缺省 4000）截断加省略号。
3. 宿主按内容比较: 快照不变不重发；变更时发新快照并在正文声明取代旧版与压缩摘要里的旧版，故跨压缩天然成立。
4. 保持位写空时 `text()` 渲染为空串，该段不贡献；全部段为空时清场消息由宿主投。
5. 本包不写会话日志、不做去重与取代判定。

### 6.2 降级路径（`systemPrompt` 面缺失或注册抛错）

1. 经 `ctx.get("cCascade")` 订阅 `agent/pre-step`（hook）与 `compaction/end`（notify），并告警一次。
2. `agent/pre-step` 回调: 先 `await next()` 拿宿主判定，再在 `kind === "enter"` 且带 `messages` 的判定上折叠一条 user 消息（`source.kind = "c-memory"`，正文为渲染结果）。
3. 去重: 判定消息或会话 `deriveMessages()` 里已有同正文时只记「本步已投」不插入；载荷缺 `agent.session` 时跳过正文比对，按「本步已投」标记去重。
4. `compaction/end` 回调清「本步已投」标记，故压缩后下一步可再投。
5. 渲染异常与回调异常只告警并原样交回判定，不影响回合。
6. 两层都不可用（无 `systemPrompt` 且无 `cCascade`）时只告警，保持位仍可经 `recall` 读。
7. 配置 `enabled: false` 时两条路都不注册。

### 6.3 降级判据表

| 编号 | `systemPrompt` | 注册结果 | `cCascade` | 结果                            |
| ---- | -------------- | -------- | ---------- | ------------------------------- |
| 1    | 有             | 成功     | 不求       | 快照通道                        |
| 2    | 有             | 抛错     | 有         | 降级订阅 + 告警一次             |
| 3    | 无             | 不求     | 有         | 降级订阅 + 告警一次             |
| 4    | 无 / 失败      | 失败     | 无         | 不注入 + 告警一次（保持位可读） |
| 5    | 任意           | 任意     | 任意       | `enabled: false` 时 disabled    |

## 7. 并发重试退避

1. 每个库 `journal_mode=WAL` 加 `busy_timeout=5000`，SQLite 自身先等 5 秒。
2. 仍报 `SQLITE_BUSY` / `SQLITE_LOCKED`（按错误码 5 / 6 或消息文本识别）时按 10ms、20ms 退避重试 2 次；第 3 次仍失败抛明示例外 `c-memory: <操作> 重试 2 次后仍被占用（原因）`。
3. 非忙异常原样抛出，不掩盖真实原因（如磁盘只读）。
4. 重试只包单条写的 `run()`，不包开库与建库；某一级失败不阻塞其它级。

## 8. 工具与命令字段级 I/O

### 8.1 `c_memory`

| 编号 | 参数       | 类型                                    | 必填               | 对应服务面                  |
| ---- | ---------- | --------------------------------------- | ------------------ | --------------------------- |
| 1    | `action`   | `string`（`query` / `note` / `delete`） | 是                 | 分派依据                    |
| 2    | `keyword`  | `string`                                | query 时是         | `search(keyword)`           |
| 3    | `levels`   | `string[]`（`G` / `P` / `S`）           | 否                 | `search` 的 `levels`        |
| 4    | `level`    | `string`（`G` / `P` / `S`）             | note / delete 时是 | `write` / `delete` 的等级   |
| 5    | `category` | `string`                                | note / delete 时是 | 分类                        |
| 6    | `key`      | `string`                                | note 时是          | 键（delete 缺省删整个分类） |
| 7    | `text`     | `string`                                | note 时是          | 正文                        |
| 8    | `limit`    | `number`                                | 否                 | `search` 的条数             |

返回: query 为 `{ action, keyword, hits }`（命中条目与得分），note 为 `{ action, entry }`（写入条目），delete 为 `{ action, deleted }`（删除数量）。

### 8.2 `c_memory_retain`

| 编号 | 参数     | 类型                           | 必填        | 对应服务面              |
| ---- | -------- | ------------------------------ | ----------- | ----------------------- |
| 1    | `action` | `string`（`hold` / `release`） | 是          | 分派依据                |
| 2    | `owner`  | `string`                       | 是          | `memorize` 的归属       |
| 3    | `text`   | `string`                       | hold 时可空 | `memorize(owner, text)` |

返回: `{ action, state }`，`state = { owner, held, updatedAt }`（取自 `recall` 快照；撤销后 `held: false`、`updatedAt: 0`）。

### 8.3 工具执行入参

`cTool.register` 的 `execute(input)` 形状已由 c-tool 定稿为单对象 `{ arguments, callId, agent, sessionId }`（`c-tool/DESIGN.md` 第 8 节；2026-12-18 适配 rc.4 后该形状不变），本包按以下口径防御读取:

1. 参数对象: `input.arguments` → `input.params` → `input.input` → `input` 本身，取第一个对象。
2. 会话 id: `input.sessionId`（c-tool 透传），填给服务面的 S / P 级。
3. `callId` / `agent` 本包不读，原样忽略。
4. 非法 action、缺必填参数、非法等级抛明示例外；服务面异常原样上抛，交 c-tool 转工具错误。

### 8.4 `memory` 命令

命令树（与工具面同源，声明交 `cCommand.register`，`definitionId` 为 `c-memory:memory`）:

| 编号 | 子命令   | 参数                                                     | 回执                                                                                                 |
| ---- | -------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1    | `search` | `keyword` 位置必填；`--level` / `--category` / `--limit` | `找到 n 条（按得分降序）：` 逐条 `[等级] 分类/键 得分 s` 加正文首行；零命中 `没有命中「word」的条目` |
| 2    | `show`   | `level` 位置必填（枚举）；`--category`                   | `X 级全部条目：n 条` 或 `X 级分类「c」：n 条`，逐条 `[等级] 分类/键` 加正文首行                      |
| 3    | `delete` | `level` / `category` 位置必填；`--key`                   | `已删除 n 条（X 级，分类「c」，键 k / 整个分类）`                                                    |

正文预览取首行、去首尾空白、超 100 字符截断加省略号。命令面缺省走唯一会话兜底（见第 4 节第 5 条）。

## 9. 配置键表

| 编号 | 键               | 类型      | 缺省                                                  | 作用                                 |
| ---- | ---------------- | --------- | ----------------------------------------------------- | ------------------------------------ |
| 1    | `root`           | `string`  | `DSH_HOME/c-memory`（无该变量回落 `~/.dsh/c-memory`） | G 库所在目录，空串与缺省同义         |
| 2    | `limit`          | `number`  | 20                                                    | 检索条数缺省上限，非正或非有限数回退 |
| 3    | `injectMaxChars` | `number`  | 4000                                                  | 单条保持项注入字符上限               |
| 4    | `enabled`        | `boolean` | `true`                                                | 是否注册 C 级注入通道                |

配置只影响本包行为，不改宿主装配；非法值一律回退缺省，不抛错。

## 10. 失败语义总表

| 编号 | 场景                            | 行为                                 |
| ---- | ------------------------------- | ------------------------------------ |
| 1    | 空等级列表                      | 抛明示例外                           |
| 2    | 非法等级取值                    | 抛明示例外                           |
| 3    | 空关键词                        | 抛明示例外                           |
| 4    | 空分类 / 空键 / 空正文          | 抛明示例外                           |
| 5    | 库指纹或版本不符、非空非本包库  | 拒绝打开并抛明示例外，不重置         |
| 6    | 缺 `cPath` 面                   | G 级可用；P / S 级抛明示例外         |
| 7    | 会话无 `header.cwd`             | `projectCwd` 抛明示例外，只影响 P 级 |
| 8    | 多会话且未给 `sessionId`        | S / P 级抛明示例外，不猜会话         |
| 9    | 忙等超限                        | 重试 2 次后抛明示例外                |
| 10   | 缺 `cTool` / `cCommand` 面      | 只告警一次，服务面与保持位照常       |
| 11   | 缺 `systemPrompt` 与 `cCascade` | 只告警一次，保持位仍可 `recall`      |
| 12   | 渲染 / hook 异常                | 只告警，快照返回空串或原样交回判定   |

## 11. 验收对照

| 编号 | 判据（`PLAN.md` 第 6 节）                          | 覆盖用例                                                           |
| ---- | -------------------------------------------------- | ------------------------------------------------------------------ |
| 1    | 三级写入后重启可读回                               | `c-memory/tests/store.test.ts`                                     |
| 2    | 检索跨级且按得分降序                               | `c-memory/tests/search.test.ts`                                    |
| 3    | C 级跨轮与跨压缩（段名 / order / required / text） | `c-memory/tests/context.test.ts`、`c-memory/tests/service.test.ts` |
| 4    | 写空语义                                           | `c-memory/tests/retain.test.ts`、`c-memory/tests/context.test.ts`  |
| 5    | 工具与命令分派                                     | `c-memory/tests/tools.test.ts`、`c-memory/tests/command.test.ts`   |
| 6    | 失败语义                                           | 各用例的失败分支                                                   |
| 7    | 单包 check / build / test 与 check:docs            | `c-memory/TASKS.md` 的收尾命令                                     |

真宿主集成用例（起宿主进程断言「不变不重投 / 变更发新快照并取代旧版」）本批未执行，记「未执行」，见 `TASKS.md` 与 `PLAN.md` 偏差记录。

## 12. 偏差与待定

1. 三级库 schema 增列 `tags`（第 3.3 节第 2 条）: 承接 `PLAN.md` 第 1 节第 4 条的「标签可选」参数，记在 `PLAN.md` 偏差记录。
2. 新增 `c-memory/src/faces.ts`（第 2 节第 10 行）: 宿主服务面防御读取与告警去重属装配期公共小件，放进任一业务文件都会造成反向依赖，故独立成文件。
3. 工具执行入参形状（第 8.3 节）已按 c-tool 定稿的 `{ arguments, callId, agent, sessionId }` 对齐；本包仍保留防御性多形态读取，以兼容桩与旧版调用方。
4. 「唯一活跃会话」的判定面取「本进程已知会话集合」（显式 `sessionId` 调用登记），不读宿主 `sessions` 列表；宿主若后续提供活跃会话枚举，可替换该判定而不改服务面。
