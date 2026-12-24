/**
 * c-file 公共类型面：解析面 / 工具面 / 路径面的消费侧结构类型、三个工具的回执形状与配置形状。
 *
 * 职责: 一处定形本包对外的对象形状 —— 位置表示法、结构视图、大纲条目、搜索命中、引用分组、
 *   工具回执与配置键。消费方（`index.ts` / `tools.ts` / 各查询实现）只从这里取类型。
 * 边界: 只放类型声明, 不含实现; 不 import 其它包源码, 服务面一律按结构类型消费
 *   （`ctx.get("cParse")` / `ctx.get("cTool")` / `ctx.get("cPath")`）。
 * 口径: c-parse 的范围是 1 基行列的 `startLine / startCol / endLine / endCol`;
 *   本包对外一律换算成 `{ path, start: { line, column }, end: { line, column } }`,
 *   另给一条 `path:起行-止行` 的紧凑文本（见 `c-file/src/positions.ts`）。
 *   可选字段一律写 `?: T | undefined`（本仓开 `exactOptionalPropertyTypes`）。
 */

/** 1 基行列位置。 */
export interface Position {
  /** 行号（1 基）。 */
  readonly line: number;
  /** 列号（1 基）。 */
  readonly column: number;
}

/** 位置表示法：文件路径加起止位置（行号 1 基）。 */
export interface Location {
  /** 文件路径。 */
  readonly path: string;
  /** 起点。 */
  readonly start: Position;
  /** 终点（含该列, 与语法树口径差一列, 只用于展示与排序）。 */
  readonly end: Position;
}

/** c-parse 的范围形状（1 基行列；末列指向末字符之后）。 */
export interface SourceRange {
  readonly startLine: number;
  readonly startCol: number;
  readonly endLine: number;
  readonly endCol: number;
}

/** c-parse 结构节点的消费侧形状。 */
export interface ParseNode {
  /** 规范化种类名（function / class / method / section / code / link …）。 */
  readonly kind: string;
  /** 名字（符号名、标题、键名）；无名节点不出现。 */
  readonly name?: string | undefined;
  readonly range: SourceRange;
  readonly children: readonly ParseNode[];
  /** 节树标题层级（1 至 6）。 */
  readonly level?: number | undefined;
  /** 节树链接目标。 */
  readonly href?: string | undefined;
  /** 节树代码块语言标记。 */
  readonly lang?: string | undefined;
  /** 数据树键路径。 */
  readonly path?: string | undefined;
  /** 数据树标量值。 */
  readonly value?: string | undefined;
}

/** c-parse `detectLanguage` 的入参。 */
export interface ParseInputLike {
  readonly path?: string | undefined;
  readonly text?: string | undefined;
  readonly language?: string | undefined;
}

/** 本包用到的两种结构种类（`commandline` 不在本包能力面内）。 */
export type StructureKind = "symbols" | "sections";

/** c-parse `structure` 的入参。 */
export interface ParseStructureInputLike extends ParseInputLike {
  readonly kind?: StructureKind | undefined;
}

/** c-parse `structure` 的回执（本包只消费节点树与截断标记）。 */
export interface ParseStructureResultLike {
  readonly language?: string | undefined;
  readonly kind?: string | undefined;
  readonly nodes?: readonly ParseNode[] | undefined;
  readonly truncated?: boolean | undefined;
  readonly reason?: string | undefined;
}

/** c-parse 目标（调用点 / 引用点）。 */
export interface ParseTargetLike {
  readonly range: SourceRange;
  readonly role?: string | undefined;
  readonly path?: string | undefined;
}

/** c-parse `extractTargets` 的回执。 */
export interface ParseTargetsResultLike {
  readonly language?: string | undefined;
  readonly targets?: readonly ParseTargetLike[] | undefined;
  readonly truncated?: boolean | undefined;
  readonly reason?: string | undefined;
}

/** c-parse `detectLanguage` 的回执。 */
export interface ParseLanguageResultLike {
  readonly language?: string | undefined;
  readonly confidence?: number | undefined;
}

/** `cParse` 服务面的消费侧结构类型。 */
export interface CParseLike {
  detectLanguage(input: ParseInputLike): Promise<ParseLanguageResultLike>;
  structure(input: ParseStructureInputLike): Promise<ParseStructureResultLike>;
  extractTargets(
    input: ParseInputLike & { readonly symbol: string },
  ): Promise<ParseTargetsResultLike>;
}

/** `cPath` 服务面的消费侧结构类型（只用到项目目录）。 */
export interface CPathLike {
  projectCwd(sessionId: string): Promise<string>;
}

/** 工具执行上下文（c-tool 透传）。 */
export interface ToolExecutionContextLike {
  readonly callId?: string | undefined;
  readonly agent?: unknown;
  readonly sessionId?: string | undefined;
}

/** 工具登记声明（`cTool.register` 的入参）。 */
export interface ToolRegistrationLike {
  /** 模型面名称。 */
  readonly name: string;
  /** 完整说明。 */
  readonly description: string;
  /** 完整参数说明（JSON Schema 子集）。 */
  readonly parameters: unknown;
  /** 执行回调: 收工具参数与执行上下文。 */
  readonly execute: (
    input: unknown,
    context?: ToolExecutionContextLike,
  ) => Promise<unknown>;
  /** 模型面首屏短说明。 */
  readonly shortDescription?: string | undefined;
  /** 是否初始工具（保留完整定义、不走短说明与揭示）；缺省非初始。 */
  readonly initial?: boolean | undefined;
}

/** 工具句柄（`cTool.register` 的返回）。 */
export interface ToolHandleLike {
  readonly name: string;
  dispose(): void;
}

/** `cTool` 服务面的消费侧结构类型。 */
export interface ToolFaceLike {
  register(registration: ToolRegistrationLike): ToolHandleLike;
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CFileConfig {
  /** 遍历时跳过的目录名（按名字精确匹配, 不看层级）。 */
  readonly ignoreDirs?: readonly string[] | undefined;
  /** 单次遍历的文件数上限。 */
  readonly maxFiles?: number | undefined;
  /** 单次查询的命中数上限。 */
  readonly maxHits?: number | undefined;
}

/** 归一化后的配置（字段必有值, `notices` 收被回退的配置项）。 */
export interface ResolvedConfig {
  readonly ignoreDirs: readonly string[];
  readonly maxFiles: number;
  readonly maxHits: number;
  /** 回退过缺省的配置项说明（每项一条, 供告警）。 */
  readonly notices: readonly string[];
}

/** `c_file_structure` 的 `kind` 取值（`outline` 由本包组合）。 */
export type StructureViewKind = "symbols" | "sections" | "outline";

/** 结构视图节点：c-parse 节点加位置表示法与紧凑文本。 */
export interface StructureNodeView {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly level?: number | undefined;
  readonly lang?: string | undefined;
  readonly href?: string | undefined;
  readonly value?: string | undefined;
  readonly location: Location;
  /** 位置紧凑文本（`path:起行-止行`）。 */
  readonly text: string;
  readonly children?: readonly StructureNodeView[] | undefined;
}

/** 大纲条目（两层; 超过两层的节点折叠为省略标记）。 */
export interface OutlineEntry {
  /** 条目种类（`section` / `function` / `omitted` …）。 */
  readonly kind: string;
  /** 名字; 省略标记与无名节点不出现。 */
  readonly name?: string | undefined;
  /** 层级: 1 第一层、2 第二层、3 省略标记。 */
  readonly level: number;
  /** 位置; 省略标记不出现。 */
  readonly location?: Location | undefined;
  /** 一条可直接读的大纲行（含缩进与行号）。 */
  readonly text: string;
  /** 折叠掉的节点数; 只有省略标记出现。 */
  readonly count?: number | undefined;
  readonly children?: readonly OutlineEntry[] | undefined;
}

/** `c_file_structure` 的回执。 */
export interface StructureReceipt {
  readonly ok: true;
  readonly path: string;
  readonly kind: StructureViewKind;
  readonly language: string;
  /** 结构视图节点（`outline` 时为空）。 */
  readonly nodes: readonly StructureNodeView[];
  /** 大纲条目（只有 `outline` 时有值）。 */
  readonly entries?: readonly OutlineEntry[] | undefined;
  /** 已展开的节点 / 条目数（不含折叠节点）。 */
  readonly count: number;
  readonly truncated: boolean;
  /** 截断或降级原因。 */
  readonly reason?: string | undefined;
}

/** 搜索模式: 文本逐行 / 符号树 / 节树。 */
export type SearchMode = "text" | "symbols" | "sections";

/** 一条搜索命中。 */
export interface SearchHit {
  readonly path: string;
  readonly location: Location;
  /** 位置紧凑文本（`path:起行-止行`）。 */
  readonly text: string;
  /** 命中的一行原文（文本模式）或节点摘要（结构模式）。 */
  readonly preview: string;
  /** 结构模式下的节点种类。 */
  readonly kind?: string | undefined;
  /** 结构模式下的节点名。 */
  readonly name?: string | undefined;
}

/** `c_file_search` 的回执。 */
export interface SearchReceipt {
  readonly ok: true;
  readonly mode: SearchMode;
  readonly pattern: string;
  readonly root: string;
  readonly language?: string | undefined;
  readonly hits: readonly SearchHit[];
  readonly count: number;
  /** 扫过的文件数。 */
  readonly filesScanned: number;
  /** 跳过未读的文件数（二进制、超大、语言不符、读失败）。 */
  readonly skipped: number;
  readonly truncated: boolean;
  readonly reason?: string | undefined;
}

/** 引用目标种类。 */
export type RefsTarget = "symbol" | "doc" | "anchor";

/** 一条引用命中。 */
export interface RefHit {
  readonly location: Location;
  /** 位置紧凑文本（`path:起行-止行`）。 */
  readonly text: string;
  /** 命中角色: 符号分支为 `call` / `reference`；文档分支为 `link`（标准链接与 wiki 链接）/ `reference`（行内代码路径）。 */
  readonly role: string;
  /** 展开层数（直接命中为 1）。 */
  readonly depth: number;
  /** 传递闭包中由哪个符号展开而来; 第一层不出现。 */
  readonly via?: string | undefined;
}

/** 按文件分组的引用命中。 */
export interface RefGroup {
  readonly path: string;
  /** 分组标题（文件路径）。 */
  readonly text: string;
  readonly count: number;
  readonly hits: readonly RefHit[];
}

/** `c_file_refs` 的回执。 */
export interface RefsReceipt {
  readonly ok: true;
  readonly target: RefsTarget;
  /** 目标符号名（只有 `target=symbol` 时出现）。 */
  readonly symbol?: string | undefined;
  /** 目标文档绝对路径（只有 `target=doc` / `anchor` 时出现）。 */
  readonly doc?: string | undefined;
  /** 锚点文本（只有 `target=anchor` 时出现；不含前导 `#`）。 */
  readonly anchor?: string | undefined;
  readonly transitive: boolean;
  readonly groups: readonly RefGroup[];
  readonly count: number;
  /** 扫过的文件数（文档分支只计实际读取的 Markdown 文件）。 */
  readonly filesScanned: number;
  readonly truncated: boolean;
  readonly reason?: string | undefined;
}

/** 错误回执: 三个工具失败时不抛错, 统一回这个形状。 */
export interface ErrorReceipt {
  readonly ok: false;
  /** 固定原因键（`invalid-arguments` / `c-parse-unavailable` / `path-missing` …）。 */
  readonly reason: string;
  /** 给模型看的说明。 */
  readonly error: string;
}

/** 三个工具的回执联合。 */
export type ToolReceipt =
  StructureReceipt | SearchReceipt | RefsReceipt | ErrorReceipt;
