# @dsh-toolset/c-memory

## 定位

DSH（DeepSeek Harness）进程内插件：多级记忆 —— G（全局）/ P（项目）/ S（会话）三级落盘（SQLite，重启不丢），加 C 级保持位（进程内，跨轮、跨压缩）。

C 级按宿主运行时上下文快照注入：本包经 `ctx.get("systemPrompt").context()` 注册段 `c-memory:retain`（段序 130、`required: true`），去重与「新快照取代旧版」由宿主负责；本包不调 `session.append` / `flush`，不自行投递会话消息。

## 状态

批次 2（底座乙）已实现，待批次验收与真宿主联调。实现计划见 `PLAN.md`，架构设计见 `DESIGN.md`，验收任务见 `TASKS.md`。

## 服务面

`ctx.get("cMemory")`；方法如下（参数级定义见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1 与 5.2）:

1. `read(levels, category?, sessionId?)`: 读 G / P / S 内容，等级列表必填。
2. `search(keyword, { levels?, category?, limit?, sessionId? })`: 跨级检索，按得分降序返回命中与得分。
3. `recall()`: 取 C 级保持项快照（所有者、正文、更新时间），供界面展示。
4. `write({ level, category, key, text, tags?, sessionId? })`: 按（等级, 分类, 键）覆盖写。
5. `delete({ level, category, key?, sessionId? })`: 给键删单条，缺键删整个分类，返回删除数量。
6. `memorize(owner, text)`: 写 C 级保持位；正文写空即撤销。

`sessionId` 未给时按本进程唯一已知会话兜底；零个或多个已知会话且涉及 S / P 级时抛明示例外（不猜会话）。

## 模型工具

经 `ctx.get("cTool").register` 登记（缺面只告警一次）:

1. `c_memory`: `action` 取 `query`（检索）/ `note`（写入）/ `delete`（删除）；回执固定带 `ok: true` 与 `action`，其余字段按动作取（`keyword` / `hits`、`entry`、`deleted`）。
2. `c_memory_retain`: `action` 取 `hold`（登记保持位）/ `release`（撤销）；返回 `{ ok: true, action, state: { owner, held, updatedAt } }`。

## 命令

经 `ctx.get("cCommand").register` 登记（缺面只告警一次）:

1. `/memory search <keyword> [--level G|P|S] [--category <name>] [--limit <n>]`
2. `/memory show <G|P|S> [--category <name>]`
3. `/memory delete <G|P|S> <category> [--key <key>]`

命令面拿不到会话 id，S 级调用同样走唯一会话兜底。

## 配置

profile 的 `cordis.patch.yml` 在条目 `c-memory` 下追加 `config`:

| 键               | 类型      | 缺省                | 作用                   |
| ---------------- | --------- | ------------------- | ---------------------- |
| `root`           | `string`  | `DSH_HOME/c-memory` | G 库所在目录           |
| `limit`          | `number`  | 20                  | 检索条数缺省上限       |
| `injectMaxChars` | `number`  | 4000                | 单条保持项注入字符上限 |
| `enabled`        | `boolean` | `true`              | 是否注册 C 级注入通道  |

三级库路径:

| 等级 | 路径                                    | 说明                                               |
| ---- | --------------------------------------- | -------------------------------------------------- |
| G    | `<root>/global.db`                      | 随 `DSH_HOME` 备份与迁移                           |
| P    | `<项目工作目录>/.dsh/memory/project.db` | 跟仓库走；该目录可加进项目 `.gitignore`            |
| S    | `<会话目录>/c-memory/session.db`        | 随会话目录存在（`cPath.resolve` / `cPath.ensure`） |

P 级要在用户仓库里写 `.dsh/memory`，建议项目 `.gitignore` 加一行 `.dsh/memory/`。

## 注入降级

`systemPrompt` 面缺失或段注册失败时，经 `ctx.get("cCascade").subscribe` 订阅 `agent/pre-step`（hook，折叠进判定消息）与 `compaction/end`（notify，清本步已投标记），并告警一次；两层都不可用时只告警，保持位仍可经 `recall` 读。

## 依赖与边界

1. 运行时依赖 `c-path`（经 `ctx.get("cPath")`，只声明结构类型）。
2. SQLite 用内置 `node:sqlite`，无第三方原生包；库文件 0600、父目录 0700。
3. 库指纹不符或版本不符拒绝打开，不重置、不清空；忙等按 `busy_timeout=5000` 加 2 次退避重试。
4. 只写 `<DSH_HOME>/c-memory`、`<项目>/.dsh/memory`、会话目录下的 `c-memory/` 三处，不碰其它路径。

## 测试

```sh
cd c-memory && npm run check     # 类型检查
cd c-memory && npm test          # 用例（node --test，假 ctx 与临时库）
cd c-memory && npm run build     # 编译到 dist/
```

用例覆盖三库路径、库指纹与版本守卫、三级读写删与重启读回、跨级检索评分、保持位与渲染、快照段声明与降级订阅、两个工具与 `memory` 三子命令、装配与释放。真宿主集成用例（快照去重与跨压缩）本批未执行。

## 文档

1. `PLAN.md`: 目标、内部结构、实现步骤、同批接口与桩、风险与降级、验收口径、实现偏差记录。
2. `DESIGN.md`: 三级库 schema 与指纹、检索评分公式、快照注册与降级时序、并发重试退避、工具与命令字段级 I/O、配置键表。
3. `TASKS.md`: 可机械验收的任务清单、验证命令与执行结论。
