// TUI/src/app/config.ts — TUI 用户配置文件（tui.config.json）
//
// 布局尺寸配置（语义「总：目标」——比例类配置项为分母 divisor，目标=总数/divisor）：
//   - footerHeight:          底部两行（输入区 + 提示行）绝对行数（缺省自动：min(4,max(2,rows/5))）
//   - activityHeightDivisor: 回合区高 = floor(contentTopH / divisor)（缺省 2 ≈ 1/2）
//   - activityTopRow:        回合区分隔行锚定（"half" = 屏幕中线行 floor(rows/2)，或绝对行号；
//                            配置后替代 activityHeightDivisor 的比例分配，缺省 null = 走 divisor）
//   - statusColumnDivisor:   状态列宽 = floor(cols / divisor)（缺省 3 ≈ 1/3，会话区仍保底 10 列）
//   - activityPlacement:     回合区排列方式（缺省 "vertical" 恒上下）：
//                             "auto" = 按黄金分割比自动在上下/左右间选择，使分割后各 pane
//                             的**视觉**宽高比尽量接近 φ（列数先按字符格高宽比 2 折成等效
//                             高度再比，见 layout.ts 的 CELL_ASPECT）；"horizontal" = 固定左右并排。
//                             左右排列时回合区宽 = floor(左列正文宽 / activityHeightDivisor)，
//                             两侧各保底 20 列（不足则回落上下），activityTopRow 不再生效。
// 会话维护段：
//   - session.autoCleanEmpty: 自动清理空会话（持久化+非 live+非当前+无用户消息），
//                             缺省 true（开启，main.ts 接线默认；可显式 false 关闭）；
//                             开启后启动时后台删除并 notice 汇报，
//                             优雅退出时（/quit、Ctrl+D、双击 Ctrl+C、插件 unload）先打印
//                             提示并等待清理完成再退出；信号强退路径不保证清理。
// 配置文件缺失/非法 → 全部回落默认（fail-safe，不崩溃）。

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  resolveSymbolRules,
  type ResolvedSymbolRules,
  type SymbolRulesConfig,
} from "./symbol-normalizer.ts";

export interface TuiLayoutConfig {
  /** 底部两行绝对行数（输入区 + 按键提示行；缺省自动 1/5 上限 4） */
  footerHeight?: number | undefined;
  /** 回合区高分母（contentTopH / divisor；1/2 → 2） */
  activityHeightDivisor?: number | undefined;
  /** 回合区分隔行锚定（"half" = floor(rows/2)，或绝对行号；配置后替代 divisor 比例，缺省走 divisor） */
  activityTopRow?: "half" | number | undefined;
  /** 回合区排列方式（缺省 "vertical"）："auto" 按视觉宽高比与黄金分割比自动选上下/左右，"horizontal" 固定左右 */
  activityPlacement?: ActivityPlacement | undefined;
  /** 状态列宽分母（cols / divisor；1/3 → 3） */
  statusColumnDivisor?: number | undefined;
}

/** 回合区排列方式（layout.activityPlacement）：auto = 按黄金比自动选；其余固定 */
export type ActivityPlacement = "auto" | "vertical" | "horizontal";

export interface TuiNotifyConfig {
  /** 声音提醒总开关（任务结束 / 等待输入超阈值 → 终端 BEL）；缺省 true（即可用） */
  enabled?: boolean | undefined;
  /** 等待用户输入超过该阈值(ms)触发 bell；缺省 8000（8s） */
  idleThresholdMs?: number | undefined;
}

export interface TuiThemePaletteConfig {
  /** 调色板 JSON 文件名（paletteDir 目录内；缺省 fffdark.json/ffflight.json） */
  file?: string;
  /** 内联 8 槽位 ANSI 色（#RRGGBB；覆盖/替代文件读取） */
  ansi?: string[];
  /** 内联 8 槽位亮色（#RRGGBB） */
  bright?: string[];
  background?: string;
  foreground?: string;
  /** 语义色槽位覆盖：字面 #RRGGBB 或 "ansi.N"/"bright.N" 引用（合法性由 theme-config 校验） */
  semantics?: Record<string, string>;
}

export interface TuiThemeConfig {
  /** 启动默认主题（dark/light，非法回落 dark） */
  active: "dark" | "light";
  /** 调色板目录；"" 禁用文件查找；缺省走 $FFF_HOME → ~/fff 默认链 */
  paletteDir?: string;
  /** 各主题的调色板覆盖（内联 > paletteDir 文件 > 内置兜底） */
  palettes?: Partial<Record<"dark" | "light", TuiThemePaletteConfig>>;
}

export interface TuiSessionConfig {
  /** 自动清理空会话（持久化 + 非 live + 非当前 + 无用户消息）；缺省 true（开启，
   *  main.ts 接线默认，可显式 false 关闭）。
   *  开启后启动时后台清理并 notice 汇报，优雅退出时打印提示并等待清理完成再退出。 */
  autoCleanEmpty?: boolean | undefined;
}

/** 符号规范段（旧代 symbol-normalizer 插件配置迁入；六个键均可选）。 */
export type TuiSymbolNormalizerConfig = SymbolRulesConfig;

export interface TuiConfig {
  layout?: TuiLayoutConfig | undefined;
  notify?: TuiNotifyConfig | undefined;
  /** 主题段（调色板解析见 renderer/theme-config.ts） */
  theme?: TuiThemeConfig | undefined;
  /** 会话维护段（启动自动清理空会话等） */
  session?: TuiSessionConfig | undefined;
  /** 审批交互段（BACKLOG 3.3.7）：超时等参数；缺省见 main.ts 的回落值 */
  approval?: TuiApprovalConfig | undefined;
  /** 符号规范段（推荐 / 别名 / 审查 / 指南 / 冷却；见 symbol-normalizer.ts） */
  symbolNormalizer?: TuiSymbolNormalizerConfig | undefined;
}

/** 展示类配置（插件 config 顶层 `messageGutter`）：0..20，缺省 4。 */
export interface TuiDisplayConfig {
  /** 用户块左缘/回复右缘对称留空列数（0..20，缺省 4）。 */
  messageGutter: number;
}

/**
 * 归一化展示类配置：非法值（非有限数/越界）回退默认并发出一次性告警。
 * 纯函数，便于单测；在配置边界集中处理，App 内不再判断合法性。
 */
export function normalizeTuiDisplayConfig(
  raw: { messageGutter?: unknown } | undefined,
  warn: (msg: string) => void = (m) =>
    process.stderr.write("[tui] config warning: " + m + "\n"),
): TuiDisplayConfig {
  const v = raw?.messageGutter;
  if (v === undefined) return { messageGutter: 4 };
  if (typeof v !== "number" || !Number.isFinite(v)) {
    warn(`messageGutter=${String(v)} 非法（合法域 0..20），回退默认 4`);
    return { messageGutter: 4 };
  }
  const n = Math.round(v);
  if (n < 0 || n > 20) {
    warn(`messageGutter=${String(v)} 非法（合法域 0..20），回退默认 4`);
    return { messageGutter: 4 };
  }
  return { messageGutter: n };
}

/**
 * 归一符号规范配置（`symbolNormalizer` 段）：六个键逐项校验并合并内置默认
 * （`symbol-normalizer.ts` 的 `resolveSymbolRules`）；非法值回退缺省并各告警一次。
 *
 * 口径：`recommended` 逐项保留非空字符串、非法项忽略；`aliases` 保留「非空键 + 字符串值」
 * （空串值表示删除该符号）；`warnModel` / `injectGuide` 须布尔；`cooldownMs` / `cooldownRuns`
 * 须非负有限数（向下取整，0 关闭对应冷却维度）。
 */
export function normalizeSymbolNormalizerConfig(
  raw: unknown,
  warn: (message: string) => void = (message) =>
    process.stderr.write("[tui] config warning: " + message + "\n"),
): ResolvedSymbolRules {
  const out: SymbolRulesConfig = {};
  if (raw === undefined) return resolveSymbolRules(out);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    warn(`symbolNormalizer=${String(raw)} 非法（应为对象），整段回退默认`);
    return resolveSymbolRules(out);
  }
  const record = raw as Record<string, unknown>;
  const recommendedRaw = record["recommended"];
  if (recommendedRaw !== undefined) {
    if (!Array.isArray(recommendedRaw)) {
      warn("symbolNormalizer.recommended 非法（应为字符串数组），回退默认");
    } else {
      const items: string[] = [];
      for (const [index, item] of recommendedRaw.entries()) {
        if (typeof item === "string" && item.length > 0) items.push(item);
        else
          warn(
            `symbolNormalizer.recommended[${index}]=${String(item)} 非法（应为非空字符串），已忽略`,
          );
      }
      out.recommended = items;
    }
  }
  const aliasesRaw = record["aliases"];
  if (aliasesRaw !== undefined) {
    if (
      typeof aliasesRaw !== "object" ||
      aliasesRaw === null ||
      Array.isArray(aliasesRaw)
    ) {
      warn("symbolNormalizer.aliases 非法（应为对象），回退默认");
    } else {
      const aliases: Record<string, string> = {};
      for (const [key, value] of Object.entries(aliasesRaw)) {
        if (key !== "" && typeof value === "string") aliases[key] = value;
        else
          warn(
            `symbolNormalizer.aliases.${key === "" ? "(空键)" : key}=${String(value)} 非法（键须非空、值须为字符串），已忽略`,
          );
      }
      out.aliases = aliases;
    }
  }
  const warnModel = record["warnModel"];
  if (warnModel !== undefined) {
    if (typeof warnModel === "boolean") out.warnModel = warnModel;
    else
      warn(
        `symbolNormalizer.warnModel=${String(warnModel)} 非法（应为布尔值），回退默认 true`,
      );
  }
  const injectGuide = record["injectGuide"];
  if (injectGuide !== undefined) {
    if (typeof injectGuide === "boolean") out.injectGuide = injectGuide;
    else
      warn(
        `symbolNormalizer.injectGuide=${String(injectGuide)} 非法（应为布尔值），回退默认 true`,
      );
  }
  const cooldownMs = record["cooldownMs"];
  if (cooldownMs !== undefined) {
    if (
      typeof cooldownMs === "number" &&
      Number.isFinite(cooldownMs) &&
      cooldownMs >= 0
    ) {
      out.cooldownMs = Math.floor(cooldownMs);
    } else {
      warn(
        `symbolNormalizer.cooldownMs=${String(cooldownMs)} 非法（应为非负有限数），回退默认 600000`,
      );
    }
  }
  const cooldownRuns = record["cooldownRuns"];
  if (cooldownRuns !== undefined) {
    if (
      typeof cooldownRuns === "number" &&
      Number.isFinite(cooldownRuns) &&
      cooldownRuns >= 0
    ) {
      out.cooldownRuns = Math.floor(cooldownRuns);
    } else {
      warn(
        `symbolNormalizer.cooldownRuns=${String(cooldownRuns)} 非法（应为非负有限数），回退默认 3`,
      );
    }
  }
  return resolveSymbolRules(out);
}

/** 审批交互段：`timeoutMs` = 无操作超时（ms，≥ 1000）；缺省 1 min（取用链见 main.ts 的
 *  `resolveApprovalTimeoutMs`：本文件 > 宿主插件 config > `60_000`）；面板内按过任意键后不再超时（3.3.5） */
export interface TuiApprovalConfig {
  timeoutMs?: number;
}

const CFG_FILE = "tui.config.json";

/** 从当前模块目录向上逐级定位 tui.config.json（src/app 与 dist/src/app 层级不同，逐级兜底） */
function resolveConfigPath(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6 && dir !== dirname(dir); i++) {
    const candidate = join(dir, CFG_FILE);
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  return join(dir, CFG_FILE);
}
const DEFAULT_CFG_PATH = resolveConfigPath();

const intGe = (v: unknown, min: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.max(min, Math.floor(v))
    : undefined;

const boolOr = (v: unknown): boolean | undefined =>
  typeof v === "boolean" ? v : undefined;

const isNonEmptyStr = (v: unknown): v is string =>
  typeof v === "string" && v !== "";

const objectOrUndefined = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

/** activityTopRow 归一化："half" 字面量 → "half"；非负有限数向下取整；其余（负数/非法）→ undefined */
const normalizeTopRow = (v: unknown): "half" | number | undefined => {
  if (v === "half") return "half";
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
    return Math.floor(v);
  }
  return undefined;
};

/** activityPlacement 归一化：仅接受三个字面量；其余（非法）→ undefined（回落 vertical） */
const normalizePlacement = (v: unknown): ActivityPlacement | undefined =>
  v === "auto" || v === "vertical" || v === "horizontal" ? v : undefined;

/** theme 段形状归一化（色值合法性校验由 renderer/theme-config.ts 承担） */
function normalizeThemeSection(raw: unknown): TuiThemeConfig {
  const r = (raw ?? {}) as {
    active?: unknown;
    paletteDir?: unknown;
    palettes?: unknown;
  };
  const out: TuiThemeConfig = {
    active: r.active === "light" ? "light" : "dark",
    palettes: {},
  };
  if (typeof r.paletteDir === "string") out.paletteDir = r.paletteDir;
  const pals = (r.palettes ?? {}) as Record<string, unknown>;
  for (const id of ["dark", "light"] as const) {
    const p = pals[id];
    if (p === null || typeof p !== "object" || Array.isArray(p)) continue;
    const po = p as Record<string, unknown>;
    const entry: TuiThemePaletteConfig = {};
    if (isNonEmptyStr(po.file)) entry.file = po.file;
    if (Array.isArray(po.ansi) && po.ansi.every((x) => typeof x === "string"))
      entry.ansi = po.ansi as string[];
    if (
      Array.isArray(po.bright) &&
      po.bright.every((x) => typeof x === "string")
    )
      entry.bright = po.bright as string[];
    if (isNonEmptyStr(po.background)) entry.background = po.background;
    if (isNonEmptyStr(po.foreground)) entry.foreground = po.foreground;
    if (
      po.semantics !== null &&
      typeof po.semantics === "object" &&
      !Array.isArray(po.semantics)
    ) {
      const sem: Record<string, string> = {};
      for (const [k, v] of Object.entries(
        po.semantics as Record<string, unknown>,
      )) {
        if (isNonEmptyStr(v)) sem[k] = v;
      }
      entry.semantics = sem;
    }
    out.palettes![id] = entry;
  }
  return out;
}

/** 归一化用户配置：非法/越界字段回落默认（undefined=未配置） */
export function normalizeConfig(raw: unknown): TuiConfig {
  const r = (raw ?? {}) as {
    layout?: Record<string, unknown>;
    notify?: Record<string, unknown>;
    theme?: unknown;
    session?: Record<string, unknown>;
    approval?: unknown;
    symbolNormalizer?: unknown;
  };
  const l = r.layout ?? {};
  const n = r.notify ?? {};
  const s = r.session ?? {};
  const symbolNormalizer = objectOrUndefined(r.symbolNormalizer);
  return {
    layout: {
      ...(intGe(l.footerHeight, 1) === undefined
        ? {}
        : { footerHeight: intGe(l.footerHeight, 1) }),
      ...(intGe(l.activityHeightDivisor, 1) === undefined
        ? {}
        : { activityHeightDivisor: intGe(l.activityHeightDivisor, 1) }),
      ...(normalizeTopRow(l.activityTopRow) === undefined
        ? {}
        : { activityTopRow: normalizeTopRow(l.activityTopRow) }),
      ...(normalizePlacement(l.activityPlacement) === undefined
        ? {}
        : { activityPlacement: normalizePlacement(l.activityPlacement) }),
      ...(intGe(l.statusColumnDivisor, 1) === undefined
        ? {}
        : { statusColumnDivisor: intGe(l.statusColumnDivisor, 1) }),
    },
    // notify：非法值回落 undefined（各自回落默认行为）；idleThresholdMs 最小 1000
    notify: {
      ...(boolOr(n.enabled) === undefined
        ? {}
        : { enabled: boolOr(n.enabled) }),
      ...(intGe(n.idleThresholdMs, 1_000) === undefined
        ? {}
        : { idleThresholdMs: intGe(n.idleThresholdMs, 1_000) }),
    },
    theme: normalizeThemeSection(r.theme),
    // 会话维护段（normalizeConfig 只回落非法值到 undefined；缺省由消费方 main.ts 应用：
    // autoCleanEmpty 未配置/非法 → 默认开启 true，可显式 false 关闭）
    session: {
      ...(boolOr(s.autoCleanEmpty) === undefined
        ? {}
        : { autoCleanEmpty: boolOr(s.autoCleanEmpty) }),
    },
    approval: normalizeApprovalSection(r.approval),
    ...(symbolNormalizer === undefined
      ? {}
      : { symbolNormalizer: symbolNormalizer as TuiSymbolNormalizerConfig }),
  };
}

/**
 * 审批段归一（BACKLOG 3.3.7）：`timeoutMs` 取整；非数字或低于 1000ms（1s）视为非法并忽略
 * （回落 `main.ts` 的缺省值）——与其它段的「非法即忽略」口径一致，不做静默钳位。
 */
function normalizeApprovalSection(v: unknown): TuiApprovalConfig | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const raw = (v as Record<string, unknown>).timeoutMs;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1000) {
    return undefined;
  }
  return { timeoutMs: Math.floor(raw) };
}

/**
 * 载入配置文件：缺失/读取失败/JSON 非法 → 默认（空配置）
 */

/** patch 侧（cordis.patch.yml 的 `- id: tui` config）可覆盖的段：与 `TuiConfig` 同构，
 *  但主题段叫 `colorschema`（避免与 `DshTuiConfig.theme`(ThemeId) 撞名）。 */
export type TuiConfigPatch = Partial<{
  layout: TuiLayoutConfig;
  notify: TuiNotifyConfig;
  session: TuiSessionConfig;
  approval: TuiApprovalConfig;
  colorschema: TuiThemeConfig;
  symbolNormalizer: TuiSymbolNormalizerConfig;
}>;

/**
 * 合并配置：**patch > 配置文件 > 内置默认**（段内逐键浅合并）。
 * 配置文件只作开发期兜底（link: 安装时读仓库那份）；正式口径写进 profile patch。
 */
export function mergeTuiConfig(
  file: TuiConfig,
  patch?: TuiConfigPatch | undefined,
): TuiConfig {
  const merge = <T extends object>(
    a: T | undefined,
    b: unknown,
  ): T | undefined => {
    if (b === undefined) return a;
    if (b === null || typeof b !== "object") return a;
    return { ...(a ?? ({} as T)), ...(b as T) } as T;
  };
  // 主题段同口径合并：patch 的 colorschema 只覆盖它重述的键（如 active），
  // 文件里的 paletteDir / palettes 继续生效，直到 patch 也给出同名键。
  const colorschema = merge(file.theme, patch?.colorschema);
  return {
    ...(merge(file.layout, patch?.layout) === undefined
      ? {}
      : { layout: merge(file.layout, patch?.layout)! }),
    ...(merge(file.notify, patch?.notify) === undefined
      ? {}
      : { notify: merge(file.notify, patch?.notify)! }),
    ...(merge(file.session, patch?.session) === undefined
      ? {}
      : { session: merge(file.session, patch?.session)! }),
    ...(merge(file.approval, patch?.approval) === undefined
      ? {}
      : { approval: merge(file.approval, patch?.approval)! }),
    ...(merge(file.symbolNormalizer, patch?.symbolNormalizer) === undefined
      ? {}
      : {
          symbolNormalizer: merge(
            file.symbolNormalizer,
            patch?.symbolNormalizer,
          )!,
        }),
    ...(colorschema === undefined ? {} : { theme: colorschema }),
  };
}

export function loadTuiConfig(path = DEFAULT_CFG_PATH): TuiConfig {
  try {
    return normalizeConfig(JSON.parse(readFileSync(path, "utf8")) as unknown);
  } catch {
    return { layout: {} };
  }
}
