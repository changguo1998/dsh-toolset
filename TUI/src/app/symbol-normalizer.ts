/**
 * 模型输出符号规范化（Symbol Normalizer；2026-12-24 自旧代 symbol-normalizer 并入 TUI）。
 *
 * 目标：把模型正文里的「不推荐符号」按规则治理——
 * 1. 有推荐替代（如变体叉 ✕/✖/✘/☒/❌ → 推荐 ✗）时，展示层替换为推荐符号；
 * 2. 无替代（白名单外的 emoji/特殊符号）时，记录待提醒集合；回合审查
 *    （本文件 `SymbolReviewer`）据此生成人类 notice 与模型反馈，经
 *    `agents.get(sessionId).followup` 注入。
 *
 * 判定顺序（每码点）：零宽跳过 → 正文内容性排版字符放行（表格框线/分隔线/
 * 方块元素/数学括号/键盘按键——信息载体而非治理对象，见 TEXTUAL_RANGES）→
 * 别名映射替换 → 治理区(符号/emoji 区)内查推荐白名单（命中放行 / 未命中记
 * 提醒）→ 文字与常用标点放行 → 其余默认放行。
 * 集合可用 TUI `symbolNormalizer` 配置段（recommended / aliases）扩展；内置推荐表与
 * `dev/standard/rules.mjs` 的 `SYMBOLS` 同源（39 个），内置别名表为旧代默认（含 `VARIANTS`
 * 全部映射）。
 */

/**
 * 治理区：只在这些符号/emoji 区段触发「白名单外」判定（文字/标点不算治理）。
 * 边界即行为：区外码点天然放行。已知有意放行者——TUI goal 状态行的 ∥（U+2225，
 * 箭头区与杂项技术符号区之间的空档）与 ⟳（U+27F3，高于 0x27bf）；扩张本表或改
 * 别名表时勿无声纳入（不扩白名单的理由见 TUI 符号规范测试「goal 状态符号不触发」）。
 * 2026-11-05 白名单调整：删除已无使用者的 ⟲ / ↺，新增 ◌（TUI 发送中 ◌/○ 两态指示）。
 */
const GOVERNED_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x2190, 0x21ff], // 箭头
  [0x2300, 0x23ff], // 杂项技术符号（⌚⏰⏳ 等）
  [0x2500, 0x27bf], // 框线/几何/杂项符号/Dingbats（✓✗⚠❤ 所在）
  [0x2b00, 0x2bff], // 杂项符号与箭头（⭐⬛ 等）
  [0x1f000, 0x1faff], // emoji 全集（区域指示符/表情/交通/补充象形/扩展-A）
  [0xffe0, 0xffe6], // 全角符号（￥｜ 等）
] as const;

/**
 * 治理域内的「正文内容性排版」区段：这些字符在模型输出里通常是信息载体
 * （贴表格/分隔线/进度条/数学表达式/快捷键说明），不是需要统一风格的
 * 装饰/状态/几何符号——一律原样放行：不别名替换、不进推荐判定、不记提醒。
 * 判定置于别名替换之前，故即使别名表误含此类字符也不会生效（× ⌫ 已清理）。
 */
const TEXTUAL_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x2500, 0x259f], // 框线绘制（─│┌┐└┘…）+ 方块元素（▀▄█▌▐…，文本图形/进度条）
  [0x2308, 0x230b], // 数学上/下取整括号（⌈⌉⌊⌋，math 排版）
] as const;

/**
 * 治理域内的单点排除：键盘修饰/按键符号（技术文档快捷键说明中的信息载体）。
 * ⇧⇪ 在箭头区；⌃⌘⌥⌦⌧⌨⌫ 在杂项技术符号区。
 */
const TEXTUAL_POINTS = new Set<number>([
  0x2303, // ⌃ CONTROL（上箭头标记）
  0x2318, // ⌘ PLACE OF INTEREST SIGN（Command 键）
  0x2325, // ⌥ OPTION KEY
  0x2326, // ⌦ ERASE TO THE RIGHT
  0x2327, // ⌧ X IN A RECTANGLE BOX（清除）
  0x2328, // ⌨ KEYBOARD
  0x232b, // ⌫ ERASE TO THE LEFT（Backspace）
  0x21e7, // ⇧ UPWARDS WHITE ARROW（Shift）
  0x21ea, // ⇪ UPWARDS WHITE ARROW FROM BAR（Caps Lock）
]);

/** 治理域内正文内容性字符判定（TEXTUAL_RANGES 区间 + TEXTUAL_POINTS 单点）。 */
function isTextualContent(cp: number): boolean {
  return inRanges(cp, TEXTUAL_RANGES) || TEXTUAL_POINTS.has(cp);
}

function inRanges(
  cp: number,
  ranges: ReadonlyArray<readonly [number, number]>,
): boolean {
  for (const [lo, hi] of ranges) if (cp >= lo && cp <= hi) return true;
  return false;
}

/**
 * 内置推荐白名单（治理区内的放行符号）。
 * 箭头家族（A→→、B→▶、C→⟸⟹⟺）按「域 × 家族」选型：族内其余候选走别名归一
 * （见 DEFAULT_ALIASES）；家族 D（虚线/波浪箭头）明确不纳入，使用即提醒。
 * 家族 E（成对箭头 ⇆，U+21C6）为单列族：形状身份独立（两支单线箭头上下叠置），
 * 只入白名单、不建别名（同上；TUI 回合号标记 `hh:mm:ss ⇆N` 使用）。
 * 注：箭头 A 的 ASCII 兜底（`->`）本就属放行的 ASCII；若终端把 → 渲染为 2 列
 * （Ambiguous 双呈现环境的宽渲染），建议在配置 recommended 里改用 `->`。
 */
export const DEFAULT_RECOMMENDED = [
  "✓",
  "✗",
  "△",
  "→",
  "←",
  "↑",
  "↓",
  "↔",
  "↕",
  "↖",
  "↗",
  "↘",
  "↙",
  "▶",
  "◀",
  "▲",
  "▼",
  "▷", // 空心三角族四向代表（对应 ▶◀▲▼，族内归一；与实心族不互相归一）
  "◁",
  "▽",
  "⟸",
  "⟹",
  "⟺",
  "⇆", // 成对箭头族（U+21C6）：单列族、无同族变体，不与 ↔ / ⟺ 归一
  "⟳", // 循环/旋转箭头族（家族 F）：⟳ ↻ 两态, 状态列 Goal 自动续轮开关与重试行在用
  "↻",
  "•",
  "◦",
  "○",
  "◌", // 虚线圆：TUI 发送中两态指示的一半（◌ → ○ 交替）
  "●",
  "◯",
  "■",
  "□",
  "◇",
  "◆",
  "ⓘ",
  "〜",
  "…",
] as const;

/** 内置别名：变体/不推荐符号 → 推荐符号（同域家族内归一）。 */
export const DEFAULT_ALIASES: Readonly<Record<string, string>> = {
  "✔": "✓",
  "✅": "✓", // 方框勾 emoji（绿底方框）→ 细线 ✓
  "☑": "✓", // 方框勾（U+2611）特例：带独立方框、并入未加框的勾
  "✕": "✗",
  "✖": "✗",
  "✘": "✗",
  "❌": "✗",
  "🗙": "✗",
  "☒": "✗", // 方框叉（U+2612）特例：并入未加框的叉
  "🗷": "✗", // 方框叉（U+1F5F7，追加符号区 emoji）特例：并入未加框的叉（同 ☒）
  "🗸": "✓", // 浅勾（U+1F5F8）→ 细线 ✓
  "🗹": "✓", // 方框勾（U+1F5F9，追加符号区 emoji）特例：并入未加框的勾（同 ☑）
  "⚠": "△", // 警告三角：emoji 呈现为填色，与 ✓/✗ 细线风格不一致 → 换空心三角 △
  // 箭头家族 A（线条）：各方向与其同向的其它箭头归一到该向推荐（参考右向）
  //   （U+2192 等；宽渲染环境用户可配置退 ASCII `->`）
  "➔": "→",
  "➜": "→",
  "➡": "→",
  "➠": "→", // 虚线三角头右箭头（U+27A0，方向一致）
  "➢": "→", // 立体上光右箭头（U+27A2，方向一致）
  "➣": "→", // 立体下光右箭头（U+27A3，方向一致）
  "⬅": "←",
  "⬆": "↑",
  "⬇": "↓",
  // 箭头家族 B（三角）：各方向与其同向的其它三角归一到该向代表（参考右向 ▶ U+25B6）
  "▸": "▶",
  "►": "▶",
  "⏵": "▶",
  "⏩": "▶",
  "➤": "▶",
  "◂": "◀",
  "◄": "◀",
  "⏴": "◀",
  "⏪": "◀",
  "▴": "▲",
  "⏶": "▲",
  "▾": "▼",
  "⏷": "▼",
  "⏫": "▲", // 黑双上三角（U+23EB，双三角=数量修饰，同 ⏩→▶）
  "⏬": "▼", // 黑双下三角（U+23EC，同 ⏪→◀）
  // 箭头家族 C（双线/推导）：各方向双线归一到该向长双线代表（参考右向
  //   ⟹ U+27F9）：⇒→⟹、⇐→⟸（U+27F8）、⇔→⟺（U+27FA，双向）
  "⇒": "⟹",
  "⇐": "⟸",
  "⇔": "⟺",
  // 信息域：圈 i 族归一到 ⓘ（U+24D8）；感叹/问号族 emoji 归一到 ASCII `!`/`?`；图形族（💡）不纳入
  ℹ: "ⓘ",
  "❗": "!",
  "❕": "!",
  "❓": "?", // 问号 emoji（U+2753）→ ASCII ?（同 ❗❕→!）
  "❔": "?", // 问号 emoji（U+2754）→ ASCII ?
  // 加减符号：归一到 ASCII `+` / `-`（优先推荐 ASCII；带圈数字用 `1)` 等文字序号，非归一）
  "➕": "+",
  "➖": "-",
  // 金额：全角 ￥/￠/￡/￦ 归一到半角 ¥/¢/£/₩（半角治理区外天然放行，无渲染异构）
  "￥": "¥",
  "￠": "¢", // 全角分（U+FFE0）→ 半角 ¢
  "￡": "£", // 全角镑（U+FFE1）→ 半角 £
  "￦": "₩", // 全角韩元（U+FFE6）→ 半角 ₩（同系列）
  // 波浪：全角 ～（FF5E）归一到 U+301C 〜（2 列推荐）；1 列用 ASCII `~`（治理区外天然放行）
  "～": "〜",
  // 圆族 emoji 归一（emoji 按「设计含色数」归类——单色填充一律实心，
  // 只有含内空腔/双色的算空心，如 ⭕ 圆环）：
  // 实心圆 emoji（⚪⚫🔴🔵🟠🟡🟢🟣🟤 均为纯色）→ ●；空心仅 ⭕（圆环）→ ○
  "⚪": "●",
  "⭕": "○",
  "⚫": "●",
  "🔴": "●",
  "🔵": "●",
  "🟠": "●",
  "🟡": "●",
  "🟢": "●",
  "🟣": "●",
  "🟤": "●",
  "⬤": "●", // 黑色大圆（U+2B24，文本几何：同 ● 仅大小=修饰）
  // 方块族（空心代表 □ U+25A1 / 实心代表 ■ U+25FC）：尺寸/填充变体归一到代表
  //   emoji 中纯色 → ■（含 ⬜ 白大方、⬛ 黑大方、各色大方）；🔳🔲（方块按钮=带边框双色）→ □
  "▫": "□",
  "◻": "□",
  "🔳": "□", // 白底+深色边框（双色设计）→ 空心
  "🔲": "□", // 黑方块按钮（黑底+浅色边框，双色设计）→ 空心（同 🔳）
  "◽": "■", // 观感/渲染为实心 → 实心
  "⬜": "■", // 纯白大方（单色）→ 实心
  "▪": "■",
  "◼": "■",
  "⬛": "■",
  "🟥": "■",
  "🟦": "■",
  "🟧": "■",
  "🟨": "■",
  "🟩": "■",
  "🟪": "■",
  "🟫": "■",
  // 菱形族（◆ 实心 / ◇ 空心 为代表）：菱形 emoji + 文本尺寸变体归一到对应推荐符
  //   emoji 纯色（🔶🔸 橙、🔷🔹 蓝）→ ◆；文本空心变体 ⬦⬨ → ◇
  "🔷": "◆", // 大蓝实心菱形
  "🔹": "◆", // 小蓝实心菱形
  "🔶": "◆", // 大橙菱形（纯色 → 实心）
  "🔸": "◆", // 小橙菱形（纯色 → 实心）
  "⬥": "◆", // 中等实心菱形（U+2B25，文本变体）
  "⬧": "◆", // 中小实心菱形（U+2B27）
  "⬦": "◇", // 中等空心菱形（U+2B26，文本变体）
  "⬨": "◇", // 中小空心菱形（U+2B28）
  // 三角族（▲▼ 为代表）：红色三角 emoji 归一到细线 ▲▼
  "🔺": "▲",
  "🔼": "▲",
  "🔻": "▼",
  "🔽": "▼",
  // 空心三角族：空心为独立一族（与实心 ▶◀▲▼ 不互相归一），
  //   族内尺寸/指针变体归一到该向代表：▷(25B7 右)/◁(25C1 左)/△(25B3 上)/▽(25BD 下)
  "▹": "▷",
  "▻": "▷",
  "◃": "◁",
  "◅": "◁",
  "▵": "△",
  "▿": "▽",
};
/**
 * 已按「只看几何」拆分的别名（几何独立、不再归一 → 各自独立）：
 * - √（221A 根号，非勾形）：治理区外，自然放行
 * - 双线族（C）按方向归一：⇒→⟹、⇐→⟸、⇔→⟺（短双线 → 同向长双线代表）
 * - 空心三角族：▷◁△▽ 四向代表，族内变体（▹▻◃◅▵▿）归一到该向代表；
 *   空心/实心（▲▼◀▶）各成一族、不互相归一
 * - ◦（25E6 空心圆点）：空心/实心各成一族，◦ 为空心圆点族代表、已入默认白名单 → 放行
 * 特例：☑/☒（方框勾/方框叉）与 🗹/🗷（追加符号区方框勾/叉）虽带独立方框，
 *   不各自成族，而是并入对应的细线符号——✅☑🗹→✓、❌☒🗷→✗（「特殊情况，对应没有框的勾和叉」）。
 * 原则：空心/实心 = 不同形状身份，各成一族、不互相归一；
 *   只归一修饰性差异（emoji 上色、粗细、大小、重复数量、内缀）。
 * emoji 形状按「设计含色数」归类：单色填充一律实心（含白/黑）；
 *   只有含内空腔或双色设计的算空心：
 *   圆族 ⚪⚫🔴…🟤→●、⬤（U+2B24 黑大圆，文本几何同 ● 仅大小）→●、⭕（圆环）→○；方块族 ▫◻🔳🔲→□、◽/⬜/▪◼⬛/各色大方→■；
 *   菱形族 🔶🔸🔷🔹⬥⬧→◆、⬦⬨（文本空心）→◇；三角族 🔺🔼→▲、🔻🔽→▼；
 *   空心三角族（文本几何 ▷◁△▽）四向代表入白名单、族内变体归一到代表。
 * 星标域（含 emoji ⭐）：无推荐代表，一律按警告处理、不归一。
 * 保留归一：⏩⏫⏬（双三角=数量/速度修饰，⏫⏬ 归 ▲▼）、
 *           ⚠（警告三角 → 三角几何 △，空心↔空心同族）。
 * 不再归一：×（U+00D7 数学乘号，治理区外、数学/计量场景误伤——已从别名移除）、
 *           ⌫（U+232B 退格键，键盘按键属正文内容性字符，见 TEXTUAL_POINTS）。
 */

/** 用户可配置项（TUI `symbolNormalizer` 配置段；自旧代 symbol-normalizer 插件 config 迁入）。 */
export interface SymbolRulesConfig {
  /** 追加推荐字符（内置白名单之外的治理区放行符）。 */
  recommended?: string[];
  /** 别名映射追加（覆盖同键内置）。 */
  aliases?: Record<string, string>;
  /** 是否向模型发提醒（缺省 true；false = 只提示人、不提醒模型）。 */
  warnModel?: boolean;
  /** 是否在会话开局注入「推荐白名单 + 使用标准」指南（缺省 true；经宿主 systemPrompt.section 注册静态段）。 */
  injectGuide?: boolean;
  /**
   * 同符号冷却时间窗（毫秒，缺省 10 分钟；显式 0 = 关闭时间维度）。
   * 某符号被反馈过一次后进入冷却，冷却期内不再对该符号反馈（打破循环）。
   */
  cooldownMs?: number;
  /**
   * 同符号冷却 run 次数（缺省 3；显式 0 = 关闭次数维度）。
   * 反馈后的若干次模型 run 内不再反馈同一符号；与 cooldownMs 并存时两个维度都过期才解冻。
   */
  cooldownRuns?: number;
}

/** 内置默认冷却：时间 10 分钟 / run 次数 3（均可配置覆盖，传 0 关闭对应维度）。 */
export const DEFAULT_SYMBOL_COOLDOWN_MS = 10 * 60 * 1000;
export const DEFAULT_SYMBOL_COOLDOWN_RUNS = 3;

/** 解析后的完整规则（内置 + 配置合并）。 */
export interface ResolvedSymbolRules {
  recommendedSet: ReadonlySet<string>;
  aliases: Readonly<Record<string, string>>;
  warnModel: boolean;
  injectGuide: boolean;
  cooldownMs: number;
  cooldownRuns: number;
}

/** 把配置合并到内置默认，产出最终规则。 */
export function resolveSymbolRules(
  cfg?: SymbolRulesConfig,
): ResolvedSymbolRules {
  const extra = cfg?.recommended ?? [];
  const recommended = new Set<string>([...DEFAULT_RECOMMENDED, ...extra]);
  const aliases = { ...DEFAULT_ALIASES, ...(cfg?.aliases ?? {}) };
  return {
    recommendedSet: recommended,
    aliases,
    warnModel: cfg?.warnModel ?? true,
    injectGuide: cfg?.injectGuide ?? true,
    cooldownMs: cfg?.cooldownMs ?? DEFAULT_SYMBOL_COOLDOWN_MS,
    cooldownRuns: cfg?.cooldownRuns ?? DEFAULT_SYMBOL_COOLDOWN_RUNS,
  };
}

/** 单向替换记录（展示层已替换的符号）。 */
export interface SymbolRemap {
  from: string;
  to: string;
}

/**
 * emoji 呈现起源的别名来源：展示层照常替换，但模型反馈按「先要求更换、再说明已替换」
 * 处理。勾/叉/警示/圆/方块等带色或 emoji 呈现的符号归入，细线变体不归入。
 */
const EMOJI_ORIGIN: ReadonlySet<string> = new Set([
  "✅",
  "❌",
  "🗸",
  "🗹",
  "🗷",
  "⚠",
  "⭕",
  "⚪",
  "⚫",
  "🔴",
  "🔵",
  "🟠",
  "🟡",
  "🟢",
  "🟣",
  "🟤",
  "🔳",
  "🔲",
  "⬛",
  "⬜",
  "🟥",
  "🟦",
  "🟧",
  "🟨",
  "🟩",
  "🟪",
  "🟫",
  "🔷",
  "🔹",
  "🔶",
  "🔸",
  "🔺",
  "🔼",
  "🔻",
  "🔽",
  "❗",
  "❕",
  "❓",
  "❔",
  "➕",
  "➖",
  "ℹ",
  "⏩",
  "⏵",
  "⏴",
  "⏪",
  "⏶",
  "⏷",
  "⏫",
  "⏬",
]);

/** 单次规范化的产出。 */
export interface NormalizeResult {
  /** 替换后的展示文本（无替代的符号保留原样）。 */
  text: string;
  /** 已替换次数（别名命中）。 */
  replacedCount: number;
  /** 替换明细（from → to，全部别名命中）。 */
  remaps: SymbolRemap[];
  /** 仅 emoji 起源的替换明细（模型反馈按「要求更换」列出）。 */
  emojiRemaps: SymbolRemap[];
  /** 治理区内无推荐替代、且无别名的符号（去重，按出现顺序；展示层保留原文）。 */
  unrecommended: string[];
}

/** 文字/常用标点放行判定（汉字/假名/谚文/全角标点与英文拉丁字母等非治理对象）。 */
function isPassable(cp: number): boolean {
  if (cp < 0x2000) return true; // ASCII + Latin-1 补充/希腊/西里尔等字母制
  if (cp >= 0x2000 && cp <= 0x206f) return true; // 通用标点（含 …）
  if (cp >= 0x2e80 && cp <= 0xa4cf) return true; // 部首/汉字/假名/谚文/注音
  if (cp >= 0xac00 && cp <= 0xd7a3) return true; // Hangul 音节
  if (cp >= 0xf900 && cp <= 0xfaff) return true; // CJK 兼容表意
  if (cp >= 0x20000 && cp <= 0x2fffd) return true; // CJK 扩展 B+
  if (cp >= 0xfe10 && cp <= 0xfe4f) return true; // 竖排/兼容形式
  if (cp >= 0xff00 && cp <= 0xff60) return true; // 全角 ASCII/标点
  return false;
}

/** 是否为零宽/组合字符（不参与治理，原样透传）。 */
function isZeroWidth(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    cp === 0xfeff
  );
}

/**
 * 掩码围栏代码块与内联代码：以**等长空格**替换，供回合审查跳过其中的符号引用示例
 * （如正文写「别名替换（`✔→✓`、`❌→✗`）」不该被当成违规）。
 *
 * 处理顺序：闭合围栏（```…``` / ~~~…~~~）→ 未闭合围栏（掩到文末）→ 内联代码（`…`）。
 * 只用码点等长替换，保证下游按码点扫描时的偏移口径不错位。
 */
export function maskCodeSpans(text: string): string {
  const blank = (matched: string): string => " ".repeat([...matched].length);
  return text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, blank)
    .replace(/```[\s\S]*$|~~~[\s\S]*$/g, blank)
    .replace(/`+[^`\n]*`+/g, blank);
}

/** 逐字符规范化（对外主入口；纯函数、可按段调用）。 */
export function normalizeSymbols(
  text: string,
  rules: ResolvedSymbolRules,
): NormalizeResult {
  let out = "";
  let replacedCount = 0;
  const remaps: SymbolRemap[] = [];
  const emojiRemaps: SymbolRemap[] = [];
  const unrecommended: string[] = [];
  const seen = new Set<string>();
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    // 孤立代理项（跨段断裂）原样透传，不参与治理
    if (cp >= 0xd800 && cp <= 0xdfff) {
      out += ch;
      continue;
    }
    if (isZeroWidth(cp)) {
      out += ch;
      continue;
    }
    // 正文内容性排版字符（框线/方块元素/数学括号/键盘按键等）：信息载体，
    // 不参与任何治理——置于别名替换之前，别名表即使误含此类也不会命中
    if (isTextualContent(cp)) {
      out += ch;
      continue;
    }
    const alias = rules.aliases[ch];
    if (alias !== undefined) {
      out += alias;
      replacedCount++;
      remaps.push({ from: ch, to: alias });
      if (EMOJI_ORIGIN.has(ch)) emojiRemaps.push({ from: ch, to: alias });
      continue;
    }
    if (inRanges(cp, GOVERNED_RANGES)) {
      if (rules.recommendedSet.has(ch)) {
        out += ch;
      } else {
        out += ch; // 展示层保留原文，仅记提醒
        if (!seen.has(ch)) {
          seen.add(ch);
          unrecommended.push(ch);
        }
      }
      continue;
    }
    if (isPassable(cp)) {
      out += ch;
      continue;
    }
    out += ch; // 其他（默认放行）
  }
  return { text: out, replacedCount, remaps, emojiRemaps, unrecommended };
}

// ---------------- 服务面（normalize / onReview / status） ----------------

/** 一次回合审查的结果（冷却过滤后）。 */
export interface ReviewResult {
  /** 人类 notice 文案（一行）。 */
  notice: string;
  /** 模型反馈文案；`warnModel` 关闭时为 null（只提示人、不提醒模型）。 */
  feedback: string | null;
}

/** 审查事件（经服务 `onReview` 推给展示层）。 */
export interface ReviewEvent extends ReviewResult {
  sessionId: string;
}

/** `symbolNormalizer` 服务面的只读状态。 */
export interface SymbolNormalizerStatus {
  /** 推荐白名单条数（内置 + 配置）。 */
  recommended: number;
  /** 别名表条数（内置 + 配置）。 */
  aliases: number;
  warnModel: boolean;
  cooldownMs: number;
  cooldownRuns: number;
  /** 当前有冷却记账的会话数。 */
  sessions: number;
}

/** `provide("symbolNormalizer")` 服务面（TUI 展示层与外部消费者共用）。 */
export interface SymbolNormalizerService {
  /** 展示层归一：别名替换 + 报告（无副作用）。 */
  normalize(text: string): NormalizeResult;
  /** 订阅审查事件（notice 展示用）；返回注销函数。 */
  onReview(listener: (event: ReviewEvent) => void): () => void;
  /** 只读状态。 */
  status(): SymbolNormalizerStatus;
}

/** 服务面守卫：至少带 `normalize`（`onReview` / `status` 缺失时消费侧按能力降级）。 */
export function isSymbolNormalizerService(
  value: unknown,
): value is SymbolNormalizerService {
  if (value === null || typeof value !== "object") return false;
  const raw = value as Record<string, unknown>;
  return typeof raw["normalize"] === "function";
}

/** 服务面运行体：服务对象 + 审查事件推送口。 */
export interface SymbolNormalizerRuntime {
  readonly service: SymbolNormalizerService;
  /** 把一条审查事件推给所有 `onReview` 监听器（监听器抛错不影响其余监听器与主流程）。 */
  emitReview(event: ReviewEvent): void;
}

/**
 * 造服务面运行体：`normalize` / `onReview` / `status`（旧代服务面三方法）。
 *
 * @param rules 归一后的符号规则（内置 + 配置）。
 * @param options `sessions`：冷却记账会话数读取口（缺省 0）；`warn`：监听器抛错告警口。
 */
export function createSymbolNormalizerRuntime(
  rules: ResolvedSymbolRules,
  options: {
    readonly sessions?: (() => number) | undefined;
    readonly warn?: ((message: string) => void) | undefined;
  } = {},
): SymbolNormalizerRuntime {
  const listeners = new Set<(event: ReviewEvent) => void>();
  const warn = options.warn ?? ((): void => {});
  return {
    service: {
      normalize: (text: string): NormalizeResult =>
        normalizeSymbols(text, rules),
      onReview: (listener: (event: ReviewEvent) => void): (() => void) => {
        listeners.add(listener);
        return (): void => {
          listeners.delete(listener);
        };
      },
      status: (): SymbolNormalizerStatus => ({
        recommended: rules.recommendedSet.size,
        aliases: Object.keys(rules.aliases).length,
        warnModel: rules.warnModel,
        cooldownMs: rules.cooldownMs,
        cooldownRuns: rules.cooldownRuns,
        sessions: options.sessions?.() ?? 0,
      }),
    },
    emitReview: (event: ReviewEvent): void => {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch (error) {
          warn(`onReview 监听器抛错：${String(error)}`);
        }
      }
    },
  };
}

// ---------------- 回合审查（SymbolReviewer） ----------------

/** 单个符号的冷却记录。 */
interface CooldownRecord {
  /** 冷却截止时刻（ms epoch；`cooldownMs` 维度）。 */
  dueAtMs: number;
  /** 剩余 run 次数（`cooldownRuns` 维度）。 */
  remainingRuns: number;
}

/** 审查器构造参数。 */
export interface ReviewerOptions {
  rules: ResolvedSymbolRules;
  /** 时钟（测试缝），缺省 `Date.now`。 */
  now?: () => number;
}

/**
 * 符号回合审查器（按会话记账）。
 *
 * 冷却语义与旧代一致：默认 10 分钟 / 3 run，双维度任一未过期即冷却，配置 0 关闭对应维度；
 * 每次审查推进一次 run 计数；代码段与内联代码经 `maskCodeSpans` 豁免。
 */
export class SymbolReviewer {
  readonly #rules: ResolvedSymbolRules;
  readonly #now: () => number;
  /** 警示文案里的白名单串：取自 rules（与指南同源，不硬编码符号表）；规则构造后不变，故算一次。 */
  readonly #recommendedText: string;
  readonly #bySession = new Map<string, Map<string, CooldownRecord>>();

  constructor(options: ReviewerOptions) {
    this.#rules = options.rules;
    this.#now = options.now ?? Date.now;
    this.#recommendedText = [...options.rules.recommendedSet].join(" ");
  }

  /**
   * 审查一段正文：应用冷却过滤后返回 notice 与反馈文案；
   * 无新内容（全部处于冷却 / 无违规）时返回 null。
   */
  review(sessionId: string, text: string): ReviewResult | null {
    const state = this.#state(sessionId);
    this.#tick(state);
    // 掩码代码段 / 内联代码：其中的符号是「引用示例」，不参与违规判定（豁免代码段）
    const report = normalizeSymbols(maskCodeSpans(text), this.#rules);
    // emoji 起源替换：罗列「X→Y」，要求更换
    const emojiSeen = new Set<string>();
    const emojiInstrs: string[] = [];
    for (const { from, to } of report.emojiRemaps) {
      if (emojiSeen.has(from)) continue;
      emojiSeen.add(from);
      if (this.#isCooling(state, from)) continue;
      emojiInstrs.push(
        to === "" ? `请删除「${from}」` : `请将「${from}」改为「${to}」`,
      );
      this.#enter(state, from);
    }
    // 普通变体替换：只报计数
    const emojiFroms = new Set(report.emojiRemaps.map((item) => item.from));
    let variantCount = 0;
    const variantSeen = new Set<string>();
    for (const { from } of report.remaps) {
      if (emojiFroms.has(from) || variantSeen.has(from)) continue;
      variantSeen.add(from);
      if (this.#isCooling(state, from)) continue;
      variantCount++;
      this.#enter(state, from);
    }
    // 无推荐替代：列入警示
    const warnList: string[] = [];
    for (const ch of report.unrecommended) {
      if (this.#isCooling(state, ch)) continue;
      warnList.push(ch);
      this.#enter(state, ch);
    }
    const hasEmoji = emojiInstrs.length > 0;
    const hasVariant = variantCount > 0;
    const hasWarn = warnList.length > 0;
    if (!hasEmoji && !hasVariant && !hasWarn) return null;
    // 人类 notice：替换只报计数；警示列未推荐符号
    let notice = "";
    if (hasEmoji || hasVariant) {
      notice += `符号已替换 ${emojiInstrs.length + variantCount} 处为推荐符号`;
    }
    if (hasWarn) {
      notice +=
        (notice !== "" ? "；" : "") + `未推荐符号：${warnList.join("")}`;
    }
    notice += "（建议用推荐符号或文字）";
    // 模型反馈：合并一条（emoji 罗列 / 变体计数 / 警示复述规则）
    let feedback: string | null = null;
    if (this.#rules.warnModel) {
      const parts: string[] = [];
      if (hasEmoji) {
        parts.push(
          `你使用了 emoji 符号，展示层已替换为推荐符号——请更换为推荐符号或文字：${emojiInstrs.join("；")}。`,
        );
      }
      if (hasVariant) {
        parts.push(
          `另有 ${variantCount} 处变体符号已按推荐替换（不逐一列示，请直接用推荐符号）。`,
        );
      }
      if (hasWarn) {
        parts.push(
          `你使用的符号「${warnList.join("」 「")}」无推荐替代，请按符号选择规则重新选择：` +
            `1）状态/方向/几何类符号用推荐符号（${this.#recommendedText}）或文字；` +
            `2）有推荐对应关系的变体符号必须使用推荐对应符；` +
            `3）避免 emoji、带颜色/填色符号及终端宽度不确定的字符。`,
        );
      }
      feedback = `[符号规范] ${parts.join(" ")}`;
    }
    return { notice, feedback };
  }

  /** 清空某会话的冷却记账（会话结束 / 测试用）。 */
  clearSession(sessionId: string): void {
    this.#bySession.delete(sessionId);
  }

  /** 当前有冷却记账的会话数（`status()` 用）。 */
  sessionCount(): number {
    return this.#bySession.size;
  }

  /** 取 / 建会话冷却表。 */
  #state(sessionId: string): Map<string, CooldownRecord> {
    const existing = this.#bySession.get(sessionId);
    if (existing !== undefined) return existing;
    const state = new Map<string, CooldownRecord>();
    this.#bySession.set(sessionId, state);
    return state;
  }

  /** 是否处于冷却（双维度任一未过期即冷却）。 */
  #isCooling(state: Map<string, CooldownRecord>, ch: string): boolean {
    const rec = state.get(ch);
    if (rec === undefined) return false;
    const inTime = this.#rules.cooldownMs > 0 && this.#now() < rec.dueAtMs;
    const inRuns = this.#rules.cooldownRuns > 0 && rec.remainingRuns > 0;
    return inTime || inRuns;
  }

  /** 对已列入本次提醒的符号登记或重置冷却。 */
  #enter(state: Map<string, CooldownRecord>, ch: string): void {
    if (this.#rules.cooldownMs <= 0 && this.#rules.cooldownRuns <= 0) return;
    const rec = state.get(ch) ?? { dueAtMs: 0, remainingRuns: 0 };
    rec.dueAtMs = this.#now() + Math.max(this.#rules.cooldownMs, 0);
    rec.remainingRuns = Math.max(this.#rules.cooldownRuns, 0);
    state.set(ch, rec);
  }

  /** 每次审查推进 run 计数；两个维度都过期后清出记录（解冻）。 */
  #tick(state: Map<string, CooldownRecord>): void {
    if (this.#rules.cooldownRuns > 0) {
      for (const rec of state.values()) {
        if (rec.remainingRuns > 0) rec.remainingRuns -= 1;
      }
    }
    for (const [ch, rec] of state) {
      const inTime = this.#rules.cooldownMs > 0 && this.#now() < rec.dueAtMs;
      if (!inTime && rec.remainingRuns <= 0) state.delete(ch);
    }
  }
}

// ---------------- 会话开局指南（buildSymbolGuide） ----------------

/** 静态指南段的宿主 section 名（`ctx.systemPrompt.section`）。 */
export const SYMBOL_GUIDE_SECTION_NAME = "symbol-normalizer/guide";

/** 静态指南段的排序权重（旧代同值：泛化规则段之后、具体任务段之前）。 */
export const SYMBOL_GUIDE_SECTION_ORDER = 4000;

/** 别名映射最多列出的条数（正文长度可控）。 */
const MAX_ALIAS_ENTRIES = 20;

/**
 * 生成会话开局指南正文：**只有命令与要求**（无标题、除示例外无解释性括注），且**泛化规则在前、
 * 具体清单在后**（禁止项 / 使用场景 / 标点与间距 → 白名单 → 变体映射 → 代码段豁免）。
 * 变体映射与示例写成行内代码（`` `❌→✗` ``），避免指南自身触发符号审查。
 *
 * 注入路径：静态保持——经宿主 `ctx.systemPrompt.section` 注册（name `symbol-normalizer/guide`、
 * order 4000、`interpolate: false`），压缩豁免、每步恒在；内容随配置只在重启后生效，
 * `injectGuide: false` 时不注册。
 */
export function buildSymbolGuide(rules: ResolvedSymbolRules): string {
  const recommended = [...rules.recommendedSet].join(" ");
  const pairs = Object.entries(rules.aliases).slice(0, MAX_ALIAS_ENTRIES);
  const aliasText = pairs.map(([from, to]) => `\`${from}→${to}\``).join("、");
  return [
    "[符号规范]",
    "1. 禁止 emoji 与列宽不定 / 带填色的图形字符；不要自造符号。",
    "2. 状态 / 方向 / 几何类用推荐符号或文字；装饰性强调用文字。",
    "3. 中文标点（`，。；：！？`）改用英文标点，且标点后留一个空格（`，好` 写 `, 好`）。",
    "4. 非 ASCII 符号（几何 / 状态 / 圈点 / 箭头等）后留一个空格，不紧贴文字（`✓完成` 写 `✓ 完成`）。",
    `5. 推荐符号白名单：${recommended}`,
    `6. 下列变体必须改用推荐符：${aliasText}`,
    "7. 行内代码与围栏代码块内的符号不参与审查；其余正文仍须写推荐符号。",
    "",
    "若本会话有正在进行的工作, 了解后继续原任务; 否则停下等待指令, 不要自行去工作区找任务.",
  ].join("\n");
}
