/**
 * c-memory 公共类型面：等级、条目、检索命中、保持项与服务面签名。
 *
 * 职责：只定义跨包可见的数据形状与服务面接口；实现分在 layout / db / store / retain /
 * inject / context / tools / command，入口装配在 `c-memory/src/index.ts`。
 * 边界：不含路径推导（layout）、不含 SQL（db / store）、不含注入通道（context）。
 * 契约见 `docs/new-generation/IMPLEMENTATION.md` 5.0.1（c-memory 段）与 5.2。
 */

/** 记忆等级：G 全局 / P 项目 / S 会话；C 级是保持位，不经 read / write。 */
export type MemoryLevel = "G" | "P" | "S";

/** 全部等级（固定次序，用于缺省检索范围与稳定排序）。 */
export const MEMORY_LEVELS: readonly MemoryLevel[] = Object.freeze([
  "G",
  "P",
  "S",
] as const);

/** 记忆条目（落盘三级共用一种形状）。 */
export interface MemoryEntry {
  /** 所属等级。 */
  readonly level: MemoryLevel;
  /** 条目分类（删除按它成组）。 */
  readonly category: string;
  /** 条目键（等级 + 分类 + 键唯一）。 */
  readonly key: string;
  /** 条目正文。 */
  readonly text: string;
  /** 更新时间（毫秒）。 */
  readonly updatedAt: number;
  /** 附加标签；写入可选，读回给定时原样带回。 */
  readonly tags?: readonly string[];
}

/** 检索命中：条目加得分（降序排列的依据）。 */
export interface SearchHit extends MemoryEntry {
  /** 得分，公式见 `c-memory/DESIGN.md`。 */
  readonly score: number;
}

/** C 级保持项快照（`recall` 返回，供 TUI 展示）。 */
export interface RetainedMemory {
  /** 保持位归属，每个包一个位置。 */
  readonly owner: string;
  /** 注入正文。 */
  readonly text: string;
  /** 更新时间（毫秒）。 */
  readonly updatedAt: number;
}

/** 检索选项。 */
export interface MemorySearchOptions {
  /** 限定等级；缺省 G / P / S 全查。 */
  readonly levels?: readonly MemoryLevel[];
  /** 限定分类。 */
  readonly category?: string;
  /** 返回条数上限；缺省取配置 `limit`（20）。 */
  readonly limit?: number;
  /** 会话 id；S 级与 P 级按它定位会话目录与项目目录。 */
  readonly sessionId?: string;
}

/** 写入入参（等级 + 分类 + 键 + 正文必填，标签可选）。 */
export interface MemoryWriteInput {
  /** 等级。 */
  readonly level: MemoryLevel;
  /** 分类。 */
  readonly category: string;
  /** 键。 */
  readonly key: string;
  /** 正文。 */
  readonly text: string;
  /** 标签（可选）。 */
  readonly tags?: readonly string[];
  /** 会话 id；S 级与 P 级按它定位。 */
  readonly sessionId?: string;
}

/** 删除入参（给键删单条，缺键删整个分类）。 */
export interface MemoryDeleteInput {
  /** 等级。 */
  readonly level: MemoryLevel;
  /** 分类。 */
  readonly category: string;
  /** 键（可选）。 */
  readonly key?: string;
  /** 会话 id；S 级与 P 级按它定位。 */
  readonly sessionId?: string;
}

/** 服务面；语义见 5.2 与 `c-memory/PLAN.md` 第 1 节。 */
export interface CMemory {
  /** 读 G / P / S 三级内容；等级列表必填，分类可选。 */
  read(
    levels: readonly MemoryLevel[],
    category?: string,
    sessionId?: string,
  ): Promise<readonly MemoryEntry[]>;
  /** 关键词检索，按得分降序返回命中。 */
  search(
    keyword: string,
    options?: MemorySearchOptions,
  ): Promise<readonly SearchHit[]>;
  /** 取 C 级保持项快照。 */
  recall(): Promise<readonly RetainedMemory[]>;
  /** 按（等级, 分类, 键）覆盖写。 */
  write(input: MemoryWriteInput): Promise<MemoryEntry>;
  /** 删除条目或整个分类，返回删除数量。 */
  delete(input: MemoryDeleteInput): Promise<number>;
  /** 写 C 级保持位；正文写空即撤销。 */
  memorize(owner: string, text: string): Promise<void>;
}

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CMemoryConfig {
  /** G 库所在目录；缺省 `DSH_HOME/c-memory`（无该变量回落 `~/.dsh/c-memory`）。 */
  root?: string;
  /** 检索条数缺省上限；缺省 20。 */
  limit?: number;
  /** 单条保持项注入字符上限；缺省 4000。 */
  injectMaxChars?: number;
  /** 是否注入 C 级保持项；缺省开。 */
  enabled?: boolean;
}

/** 归一后的配置（非法值回退缺省，不抛错）。 */
export interface ResolvedCMemoryConfig {
  readonly root: string | undefined;
  readonly limit: number;
  readonly injectMaxChars: number;
  readonly enabled: boolean;
}
