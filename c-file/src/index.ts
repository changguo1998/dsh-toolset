/**
 * c-file 插件入口（DSH bundle 接入面）：配置归一、告警与三个模型工具的登记。
 *
 * 职责: `apply` 收宿主透传的配置并归一（非法值回缺省并各告警一次）, 再把
 *   `c_file_structure` / `c_file_search` / `c_file_refs` 三个只读查询工具登记进工具面,
 *   返回幂等的卸载函数。
 * 边界: 纯只读查询包 —— 不做 `read` / `edit` 包装（宿主同名工具保持原样）, 无服务面
 *   （不声明 `provide`）, 不落盘、不建索引、不调模型; 不 import 其它包源码, 三个依赖面
 *   （`cParse` / `cTool` / `cPath`）一律按结构类型经 `ctx.get` 取。
 * 口径: 缺 `cTool` 只告警一次且不登记工具, `apply` 仍返回可用的卸载函数; 缺 `cParse` 时
 *   工具照常登记, 执行回明确错误回执; 契约见 `docs/new-generation/IMPLEMENTATION.md`
 *   5.0.2 与 5.14, 计划与偏差见 `c-file/PLAN.md`。
 */

import { resolveConfig } from "./config.ts";
import { createWarnOnce, registerFileTools } from "./tools.ts";
import type { CFileConfig } from "./types.ts";

/** bundle 条目 id（与 cordis.patch.yml / profile 层一致）。 */
export const name = "c-file";

/**
 * 依赖声明（cordis `inject` = 服务名数组, 全部就绪才激活）: 三个工具登记进 `cTool`,
 * 解析面取自 `cParse`、路径面取自 `cPath`; 三者都是本包工具的必需前提, 故声明式等待。
 */
export const inject = ["cTool", "cParse", "cPath"];

/**
 * 挂载：归一配置后登记三个模型工具。
 *
 * @param ctx 插件上下文（服务面按 `ctx.get` 取）。
 * @param config profile 透传的配置（三个键都可选）。
 * @returns 幂等的卸载函数（重复调用只摘一次）。
 */
export function apply(ctx: unknown, config?: CFileConfig): () => void {
  const resolved = resolveConfig(config);
  const warn = createWarnOnce();
  for (const notice of resolved.notices) warn(`config:${notice}`, notice);
  return registerFileTools({ ctx, config: resolved, warn });
}

/** 公共类型面（消费方按 `import type` 取用）。 */
export type {
  CFileConfig,
  ErrorReceipt,
  Location,
  OutlineEntry,
  RefsReceipt,
  RefsTarget,
  RefGroup,
  RefHit,
  ResolvedConfig,
  SearchHit,
  SearchMode,
  SearchReceipt,
  StructureNodeView,
  StructureReceipt,
  StructureViewKind,
  ToolReceipt,
} from "./types.ts";
