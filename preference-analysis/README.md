# preference-analysis（偏好分析，骨架）

DSH（DeepSeek Harness）进程内集成插件。目标态是从用户输入里提取偏好提案、落 c-memory 候选待审、确认后接入注入路径；本分支只建骨架，不订阅事件、不注册 `preference` 命令。

> 状态：批次 7 骨架（目录与最小入口已落地；行为与命令留待后续补）。

## 用途

1. 装配期只声明 bundle 条目，`apply` 返回可调用的幂等卸载函数。
2. 目标态（未实现）：订阅 `user/message`，输入到达时在后台用一次性子代理分析，结果落 c-memory 候选待审；用户经 `preference` 命令确认接入或删除。
3. 不在主循环里做分析，不直接改模型行为。

## 依赖

计划依赖 `@dsh-toolset/c-cascade`（事件）与 `@dsh-toolset/c-memory`（候选存储），均经 `ctx.get` 结构化引用，不 import 源码。骨架期不使用。

## 文档

`PLAN.md` 暂缓清单、`TASKS.md` 收尾任务；契约见 `docs/new-generation/IMPLEMENTATION.md` 5.20 与 `PACKAGES.md` 第 20 节。
