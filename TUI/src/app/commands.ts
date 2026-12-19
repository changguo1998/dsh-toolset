// TUI/src/app/commands.ts — slash 命令纯逻辑（解析/决策，无副作用）
//
// 只处理「输入文本/状态 → 决策结果」的纯函数；副作用编排
// （adapter 调用、paint、notice）留在 App 执行。

import { localTitleFromText } from "./adapter/normalize.ts";
import { isUserMessage, sanitizeText, TURN_SEPARATOR } from "./state.ts";
import type { ActivityCategory, HistoryRow } from "./state.ts";
import type { ModelCatalog, ModelSelection } from "./adapter/types.ts";
import type { ThemeId } from "../renderer/theme.ts";

/**
 * 会话标题：剥空白，超过 30 显示字符截断并加 `...`；空文本 →（新会话）。
 * 为 resume 后从 surface 首条用户消息生成标题的本地兜底（无官方 title 服务依赖时）；
 * 标题核心逻辑与 adapter 列表行共享（normalize.localTitleFromText）。
 */
export function deriveTitle(text: string | undefined): string {
  return localTitleFromText(text) ?? "（新会话）";
}

/** ANSI 转义序列（CSI/OSC/单字符 ESC）正则。OSC 支持 BEL（\x07）与 ST（ESC\）
 *  两种结尾（OSC 8 超链接等 ST 结尾序列不再泄漏载荷文本）。 */
const ANSI_ESCAPE_RE =
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;

/** 剥离 ANSI 转义序列 → 纯文本（/copy 编码前必须剥离控制序列） */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

/** OSC52 剪贴板序列：ESC ]52;c;<base64 utf8> BEL（终端识别后写入系统剪贴板）；
 *  编码前剥离 ANSI 控制序列，保证剪贴板内容为纯文本 */
export function buildOsc52(text: string): string {
  const b64 = Buffer.from(stripAnsi(text), "utf8").toString("base64");
  return `\x1b]52;c;${b64}\x07`;
}

/** 历史会话表面消息 → buffer 行（回合分隔线 + user/assistant 正文 + P9 的 step 概要行 +
 *  TUI#17 的 notice 摘要行）；历史 assistant 均为已完成回合的最终总结 → final: true（会话区展示）。
 *  P9：整条为空的消息不再产出行（恢复后成片空行的来源），step 行原样成行。
 *  宿主回合索引逐层保留：消息带 turn 且变化 → 产分隔线行（带真回合号），重放器据此
 *  还原真回合（不按序数重数），续接后的回合预测才与宿主一致。 */
export function surfaceToBuffer(
  messages: readonly {
    role: "user" | "assistant" | "step" | "notice" | "tool";
    text: string;
    turn?: number;
    status?: "success" | "failure" | "aborted";
    steerContinued?: boolean;
  }[],
): HistoryRow[] {
  const out: HistoryRow[] = [];
  let lastTurn: number | undefined;
  for (const m of messages) {
    // 回合变化 → 分隔线行（真回合号；无号的消息保持上一个已知回合）
    if (
      typeof m.turn === "number" &&
      (lastTurn === undefined || m.turn !== lastTurn)
    ) {
      out.push({ text: TURN_SEPARATOR, kind: "separator", turn: m.turn });
      lastTurn = m.turn;
    }
    if (m.role === "notice") {
      // TUI#17：注入 notice 的一行摘要 → 单行提示行（log 灰；空白行不产出）
      const text = sanitizeText(m.text).text.trim();
      if (text !== "") out.push({ text, kind: "notice", tone: "log" });
      continue;
    }
    if (m.role === "step") {
      if (m.text.trim() !== "") out.push({ text: m.text, kind: "step" });
      continue;
    }
    if (m.role === "tool") {
      // 工具批逐行（调用行 / 结果行；辅助行同 kind）——重放器据此还原成批交付
      if (m.text.trim() !== "") out.push({ text: m.text, kind: "tool" });
      continue;
    }
    // assistant 多段文本（extractTextBlocks 以 \n join）拆成独立 buffer 行：
    // 逐行结构是 fence 识别/段落归并的前提。user 消息则整段保留（一次输入 =
    // 一个用户块，显式换行由布局层按物理行渲染，块内行首左对齐）。
    const text = sanitizeText(m.text).text;
    if (text.trim() === "") continue; // P9：空文本不产行
    const parts = isUserMessage(m.role) ? [text] : text.split("\n");
    for (const line of parts)
      out.push({
        text: line,
        kind: m.role,
        final: m.role === "assistant" ? true : undefined,
        // 恢复的终态随用户行透传 → 重放器据此还原用户块符号（不再一律 `?`）
        ...(isUserMessage(m.role) && m.status !== undefined
          ? { status: m.status }
          : {}),
        // steer 续接标记（BACKLOG #23②）：随用户行透传 → 重放补 user-flag → 永久 `←`
        ...(isUserMessage(m.role) && m.steerContinued === true
          ? { steerContinued: true }
          : {}),
      });
  }
  return out;
}

/** 格式化模型目录为多行文本（/model 无参输出）：纯 ASCII，当前模型前 ->、其余空格缩进 */
export function formatModelCatalog(catalog: ModelCatalog): string {
  const current = catalog.current;
  const lines: string[] = [];
  // listModels 为 advisory 目录，当前默认模型可能不在其中——始终渲染为首行并带 -> 标记
  if (current?.provider && current?.model) {
    lines.push(`  -> ${current.provider}/${current.model}`);
  }
  for (const m of catalog.models) {
    const key = `${m.provider}/${m.id}`;
    const isCurrent =
      current?.provider === m.provider && current?.model === m.id;
    if (isCurrent) continue;
    lines.push(`     ${key}`);
  }
  if (lines.length === 0) {
    return "no available models (llm service missing or no adapter registered)";
  }
  return lines.join("\n");
}

/** 目录里是否存在某 provider（providers 列表或 models 列表任一命中；两者可能不同步）。 */
function catalogHasProvider(catalog: ModelCatalog, provider: string): boolean {
  return (
    catalog.providers.some((p) => p.provider === provider) ||
    catalog.models.some((m) => m.provider === provider)
  );
}

/**
 * 组合校验：provider 存在、且该 provider 下存在该 model。
 * 命中返回 undefined，否则返回可直接展示的未命中原因（不列候选、不指路）。
 */
export function modelRouteError(
  catalog: ModelCatalog,
  provider: string,
  model: string,
): string | undefined {
  if (!catalogHasProvider(catalog, provider)) {
    return `provider "${provider}" not found`;
  }
  if (!catalog.models.some((m) => m.provider === provider && m.id === model)) {
    return `model "${model}" not found for provider "${provider}"`;
  }
  return undefined;
}

/**
 * 思考等级匹配：id 精确优先，其次显示名（不区分大小写）；未命中返回 undefined。
 * 只做匹配，不读目录（调用方按 `adapter.modelEfforts` 取列表）。
 */
export function matchEffort(
  efforts: readonly { id: string; name: string }[] | undefined,
  level: string,
): string | undefined {
  if (!efforts || efforts.length === 0) return undefined;
  const byId = efforts.find((e) => e.id === level);
  if (byId !== undefined) return byId.id;
  const lower = level.toLowerCase();
  return efforts.find((e) => e.name.toLowerCase() === lower)?.id;
}

/**
 * 解析 `/model <spec>`：`<provider>/<model>[:<effort>]` 或 `<model>[:<effort>]`。
 *
 * - `provider/model` 必须命中目录（不再直通）；裸 model 需跨 provider 唯一命中；
 * - `:effort` 后缀只拆分，有效性由调用方按 `efforts` 校验（命令侧是异步的）；
 * - 模型 id 不含冒号（用户 2026-10-27 确认），故按最后一个 `:` 拆分无歧义；
 * - 未命中只返回原因，不列候选。
 */
/**
 * 解析 `<provider>/<model>[:<effort>]` 或 `<model>[:<effort>]`（纯拆分，不校验目录）。
 * 空段 / 空后缀返回 undefined；模型 id 不含冒号（用户 2026-10-27 确认），按最后一个 `:` 拆。
 */
export function parseModelSpecArg(
  spec: string,
): { provider?: string; model: string; effort?: string } | undefined {
  const colon = spec.lastIndexOf(":");
  let base = spec;
  let effort: string | undefined;
  if (colon >= 0) {
    effort = spec.slice(colon + 1).trim();
    base = spec.slice(0, colon).trim();
    if (effort === "" || base === "") return undefined;
  }
  const slash = base.indexOf("/");
  if (slash >= 0) {
    const provider = base.slice(0, slash).trim();
    const model = base.slice(slash + 1).trim();
    if (provider === "" || model === "") return undefined;
    return { provider, model, ...(effort === undefined ? {} : { effort }) };
  }
  return { model: base, ...(effort === undefined ? {} : { effort }) };
}

/**
 * 解析 `/model <spec>`：`<provider>/<model>[:<effort>]` 或 `<model>[:<effort>]`。
 *
 * - `provider/model` 必须命中目录（不再直通）；裸 model 需跨 provider 唯一命中；
 * - `:effort` 后缀只拆分，有效性由调用方按 `efforts` 校验（命令侧是异步的）；
 * - 未命中只返回原因，不列候选。
 */
export function resolveModelSpec(
  catalog: ModelCatalog,
  spec: string,
): { error: string } | { selection: ModelSelection; same: boolean } {
  const usage =
    "usage: /model <provider>/<model>[:<effort>] or /model <model>[:<effort>]";
  const parsed = parseModelSpecArg(spec);
  if (parsed === undefined) return { error: usage };
  const current = catalog.current;
  const same = (provider: string, model: string): boolean => {
    const wanted = parsed.effort ?? current?.reasoningEffort;
    return (
      current?.provider === provider &&
      current?.model === model &&
      (current?.reasoningEffort ?? "") === (wanted ?? "")
    );
  };
  if (parsed.provider !== undefined) {
    const error = modelRouteError(catalog, parsed.provider, parsed.model);
    if (error !== undefined) {
      // advisory 目录可能不含当前路由：设置到当前值按「already on」处理，不报未命中。
      if (
        current?.provider === parsed.provider &&
        current?.model === parsed.model
      ) {
        return {
          selection: {
            provider: parsed.provider,
            model: parsed.model,
            ...(parsed.effort ? { reasoningEffort: parsed.effort } : {}),
          },
          same: true,
        };
      }
      return { error };
    }
    return {
      selection: {
        provider: parsed.provider,
        model: parsed.model,
        ...(parsed.effort ? { reasoningEffort: parsed.effort } : {}),
      },
      same: same(parsed.provider, parsed.model),
    };
  }
  const matches = catalog.models.filter((m) => m.id === parsed.model);
  if (matches.length === 0) {
    // 同 provider 的当前模型不在目录里（advisory）：设置到当前值按 already-on 处理。
    if (current?.provider && current?.model === parsed.model) {
      return {
        selection: {
          provider: current.provider,
          model: current.model,
          ...(parsed.effort ? { reasoningEffort: parsed.effort } : {}),
        },
        same: true,
      };
    }
    return { error: `model "${parsed.model}" not found` };
  }
  if (matches.length > 1) {
    return { error: `model "${parsed.model}" exists in multiple providers` };
  }
  const m = matches[0]!;
  return {
    selection: {
      provider: m.provider,
      model: m.id,
      ...(parsed.effort ? { reasoningEffort: parsed.effort } : {}),
    },
    same: same(m.provider, m.id),
  };
}

/**
 * Slash 路由决策：本地界面命令 → 对应 kind；其余一律落 `registry`
 * （宿主命令表，由 `cCommand` 登记的命令与宿主侧路由处理）。
 * 宿主侧也未命中时调用方 fail-close（给未知命令提示，绝不把该行当用户消息发给模型）。
 */
export type SlashRoute =
  | "help"
  | "quit"
  | "theme"
  | "clear"
  | "collapse"
  | "verbose"
  | "model"
  | "provider"
  | "effort"
  | "policy"
  | "permission"
  | "session"
  | "new"
  | "continue"
  | "stats"
  | "rename"
  | "task"
  | "guard"
  | "agents"
  | "memory"
  | "files"
  | "jobs"
  | "skills"
  | "tools"
  | "search"
  | "copy"
  | "init"
  | "symbol-unify"
  | "fork"
  | "settings"
  | "config"
  | "detect-char-width"
  | "quit-clean"
  | "quit-restart"
  | "registry";

/**
 * 本地界面命令目录：路由与输入补全的**单一来源**。
 *
 * 只收 TUI 自有的界面命令；其余命令由各插件经 `cCommand.register` 登记，本目录
 * **不再维护全量清单**（补全候选 = 本目录 + `cCommand.completions()` 投影）。
 *  `desc` 供补全候选展示，`/help` 的逐行说明见 `runtime/help.ts`。
 */
export const LOCAL_COMMANDS: readonly {
  name: string;
  route: SlashRoute;
  desc: string;
}[] = [
  { name: "help", route: "help", desc: "本帮助（命令与快捷键）" },
  { name: "quit", route: "quit", desc: "退出 TUI" },
  {
    name: "settings",
    route: "settings",
    desc: "只读展示全部宿主设置项（secret 脱敏）",
  },
  {
    name: "config",
    route: "config",
    desc: "插件条目配置：/config [list | show <id> | set <id> <key>=<value> | unset <id> <key>]",
  },
  {
    name: "theme",
    route: "theme",
    desc: "主题切换：/theme [dark|light|toggle]（无参两主题互切）",
  },
  {
    name: "clear",
    route: "clear",
    desc: "清空会话区缓冲（只清显示，不动上下文）",
  },
  {
    name: "collapse",
    route: "collapse",
    desc: "回合区详略两态：/collapse [on|off]（on = 各类条目压 1 行；无参即切换）",
  },
  {
    name: "verbose",
    route: "verbose",
    desc: "回合区输出档位：/verbose think|tool|step（另可 /verbose [类别] on|off）",
  },
  {
    name: "model",
    route: "model",
    desc: "模型选择面板：三列 provider / model / effort（↑/↓ 移动，←/→ 切列，Enter 提交）",
  },
  {
    name: "provider",
    route: "provider",
    desc: "模型选择面板（焦点先落在 provider 列）",
  },
  {
    name: "effort",
    route: "effort",
    desc: "模型选择面板（焦点先落在 effort 列）",
  },
  {
    name: "policy",
    route: "policy",
    desc: "审批策略面板（ask / never）；带参 /policy ask|never 直写",
  },
  {
    name: "permission",
    route: "permission",
    desc: "权限预设面板；带参 /permission <预设名> 转发宿主写路径",
  },
  {
    name: "session",
    route: "session",
    desc: "历史会话面板：↑/↓ 移动、Enter 切换、Space 标记、d 删除、x 清理空会话；/session clean 直接清理",
  },
  {
    name: "new",
    route: "new",
    desc: "新建会话（当前会话保留，可经 /session 切回）",
  },
  {
    name: "continue",
    route: "continue",
    desc: "切到当前目录下最新的会话（已是最新则不切换）",
  },
  {
    name: "stats",
    route: "stats",
    desc: "token 用量：最近一次 + 会话累计（同 /usage /context）",
  },
  { name: "usage", route: "stats", desc: "同上（同 /stats）" },
  { name: "context", route: "stats", desc: "同上（同 /stats）" },
  {
    name: "rename",
    route: "rename",
    desc: "重命名当前会话标题：/rename <标题>",
  },
  {
    name: "task",
    route: "task",
    desc: "任务树面板（cFlow 全部树：活跃树展开、已完成树与节点默认折叠；空格展开/折叠、Enter 详情、r 刷新）",
  },
  {
    name: "guard",
    route: "guard",
    desc: "守卫面板（边界判别与观察者、静态约束、注入规则；Enter 详情）",
  },
  {
    name: "agents",
    route: "agents",
    desc: "编组面板（在线会话与别名；Enter 详情）",
  },
  {
    name: "memory",
    route: "memory",
    desc: "记忆面板（无参列 cMemory 三级条目；带 search/show/delete 等参数交宿主 /memory 命令）",
  },
  {
    name: "files",
    route: "files",
    desc: "文件查询面板：/files [关键词]（宿主 fileReferences；Enter 展示路径）",
  },
  {
    name: "jobs",
    route: "jobs",
    desc: "后台任务面板（宿主 jobs；Enter 取消选中任务）",
  },
  {
    name: "skills",
    route: "skills",
    desc: "技能目录面板（宿主技能服务；Enter 查看正文）",
  },
  {
    name: "tools",
    route: "tools",
    desc: "工具目录面板（宿主工具服务；Enter 查看参数 schema）",
  },
  {
    name: "search",
    route: "search",
    desc: "网页搜索面板：/search <关键词>（宿主搜索服务；Enter 展示链接）",
  },
  {
    name: "copy",
    route: "copy",
    desc: "复制最后一条模型回复到系统剪贴板（OSC52）",
  },
  {
    name: "init",
    route: "init",
    desc: "当前会话目录无 AGENTS.md 时注入初始化指令（模型据此写 AGENTS.md）",
  },
  {
    name: "symbol-unify",
    route: "symbol-unify",
    desc: "模型输出符号统一偏好（需 symbol-normalizer 服务；未挂载时输出原文透传）",
  },
  {
    name: "fork",
    route: "fork",
    desc: "分叉当前会话为新会话（sessionData.fork + agents.createFromData；不切换活跃）",
  },
  {
    name: "detect-char-width",
    route: "detect-char-width",
    desc: "重新实测终端字符宽度（覆盖静态表并落盘）",
  },
  // 旧代别名（路由与主体命令相同）
  { name: "cls", route: "clear", desc: "同 /clear（清会话区缓冲）" },
  { name: "exit", route: "quit", desc: "同 /quit（退出 TUI）" },
  { name: "thinking", route: "effort", desc: "同 /effort（思考等级）" },
  {
    name: "cleanquit",
    route: "quit-clean",
    desc: "删本会话记录与历史后退出（弹确认面板，不可恢复）",
  },
  {
    name: "clean",
    route: "quit-clean",
    desc: "同 /cleanquit（清理本会话并退出，需确认）",
  },
  {
    name: "restart",
    route: "quit-restart",
    desc: "写交接文件后以退出码 75 退出，由启动器重启 dsh（需启动器声明交接文件）",
  },
];

/** 旧代别名集合：可用但不登记进 `cCommand`（宿主侧只认主体命令名） */
export const LOCAL_ALIASES: ReadonlySet<string> = new Set([
  "cls",
  "exit",
  "thinking",
  "usage",
  "context",
  "clean",
]);

/** 命令名 → 路由（模块加载时构建一次；不在目录中的名字落 registry 转发） */
const LOCAL_ROUTES = new Map<string, SlashRoute>(
  LOCAL_COMMANDS.map((c): [string, SlashRoute] => [c.name, c.route]),
);

export function routeSlashCommand(name: string): SlashRoute {
  return LOCAL_ROUTES.get(name) ?? "registry";
}

/** /init 初始化指令（当前目录无 AGENTS.md 时注入会话）：模型据此阅读目录、总结并写 AGENTS.md */
export const INIT_PROMPT = [
  "请为当前项目初始化 AGENTS.md（面向 agent 的项目协作说明）：",
  "1. 阅读当前目录下的文件与结构（如 package.json、README、配置文件与主要源码目录）；",
  "2. 总结项目用途与技术栈、常用命令（构建/测试/格式化）、代码与提交约定、目录结构与关键模块；",
  "3. 将结果写入当前目录根部的 AGENTS.md（若已存在则不要覆盖，改为报告已存在）。",
].join("\n");

/** 补全候选（命令名 + 一句话说明；子命令与参数提示同形，逐级挂在父候选上） */
export interface CommandCandidate {
  name: string;
  desc: string;
  /** 下一级子命令（`cCommand.completions()` 的投影；本地与宿主命令没有这一层） */
  subcommands?: readonly CommandCandidate[] | undefined;
  /** 该级参数提示（`name` 已是 `--flag` 形态；缺省 = 无参数提示） */
  params?: readonly CommandCandidate[] | undefined;
}

/** 输入是否仍处于「首个命令 token」（字面 `/` 开头 + 仅命令名字符，无空白与参数） */
export function isCommandTokenInput(text: string): boolean {
  return /^\/[a-z0-9_-]*$/i.test(text);
}

/** 输入模式（与 state.InputMode 结构一致；只关心 slash 与否，避免 commands→state 依赖） */
type InputModeLike = "steer" | "followup" | "shell" | "slash" | "interrupt";

/**
 * 取「命令 token」纯文本（不含前导 `/`）：slash 模式下输入区不含前导 `/`
 * （提交时才补，见 App.submit），故先归一为字面 `/name` 形式再判定；
 * 非 token 输入（含参数、非命令首字符、换行）返回 null。
 */
function commandToken(text: string, mode: InputModeLike): string | null {
  const literal = mode === "slash" && !text.startsWith("/") ? "/" + text : text;
  return isCommandTokenInput(literal) ? literal.slice(1).toLowerCase() : null;
}

/**
 * 输入补全候选（纯函数）：仅当 text 是首个命令 token 时给候选，否则 null。
 * 匹配=名称前缀命中（大小写不敏感）；排序=前缀更短（更贴近输入）优先、同长字典序，
 * 故 items[0] 恒为「最匹配」的默认候选（面板默认高亮它）。
 * extra 为宿主注册表命令（ctx.commands.list），同名不与本地目录重复；
 * mode=slash 时输入区文本无前导 `/`（归一后匹配）。
 */
export function completeCommandInput(
  text: string,
  extra: readonly CommandCandidate[] = [],
  mode: InputModeLike = "steer",
): { items: CommandCandidate[]; index: number } | null {
  const token = commandToken(text, mode);
  if (token !== null) {
    const seen = new Set<string>();
    const items: CommandCandidate[] = [];
    for (const c of [...LOCAL_COMMANDS, ...extra]) {
      if (seen.has(c.name) || !c.name.toLowerCase().startsWith(token)) continue;
      seen.add(c.name);
      items.push(c);
    }
    if (items.length === 0) return null;
    return { items: sortCandidates(items), index: 0 };
  }
  return completeNestedCommandInput(text, extra, mode);
}

/**
 * 二级起的补全（`/flow ` 之后）：沿已输入的词下钻到该级子命令，再按末段前缀出候选。
 *
 * 候选 = 该级的子命令名 + 参数提示（`--name` 形态，取自 `cCommand.completions()` 的
 * `params`）。末段以 `-` 开头时只出参数；下钻不到（名字不认识 / 中间某段打错）则不给候选。
 */
function completeNestedCommandInput(
  text: string,
  extra: readonly CommandCandidate[],
  mode: InputModeLike,
): { items: CommandCandidate[]; index: number } | null {
  // slash 模式下输入区不含前导 `/`（提交时才补），先归一成字面形式再切词
  const literal = mode === "slash" && !text.startsWith("/") ? `/${text}` : text;
  const parts = literal.split(/\s+/);
  const head = parts[0] ?? "";
  if (!/^\/[a-z0-9_-]+$/i.test(head)) return null;
  const roots: readonly CommandCandidate[] = [...LOCAL_COMMANDS, ...extra];
  const root = roots.find(
    (candidate) => candidate.name.toLowerCase() === head.slice(1).toLowerCase(),
  );
  if (root === undefined) return null;
  const trailingSpace = /\s$/.test(literal);
  // 已完整输入的词（不含正在输入的末段）；末尾有空格时末段视为空
  const words = literal
    .slice(head.length)
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const typedPath = trailingSpace ? words : words.slice(0, -1);
  const lastPrefix = trailingSpace ? "" : (words.at(-1) ?? "");
  let node = root;
  for (const word of typedPath) {
    const next = (node.subcommands ?? []).find(
      (child) => child.name.toLowerCase() === word.toLowerCase(),
    );
    if (next === undefined) return null;
    node = next;
  }
  const prefix = lastPrefix.toLowerCase();
  const flagsOnly = prefix.startsWith("-");
  const items: CommandCandidate[] = [];
  if (!flagsOnly) {
    for (const child of node.subcommands ?? []) {
      if (child.name.toLowerCase().startsWith(prefix)) items.push(child);
    }
  }
  for (const param of node.params ?? []) {
    const isFlag = param.name.startsWith("--");
    if (isFlag !== flagsOnly) continue;
    if (!param.name.toLowerCase().startsWith(prefix)) continue;
    items.push(param);
  }
  if (items.length === 0) return null;
  return { items: sortCandidates(items), index: 0 };
}

/**
 * 候选排序：前缀更短（更贴近输入）优先、同长字典序，故 `items[0]` 恒为最匹配的默认候选；
 * 子命令与参数同池排（参数以 `-` 开头，天然落在纯词之后）。
 */
function sortCandidates(items: CommandCandidate[]): CommandCandidate[] {
  return items.sort(
    (a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name),
  );
}

/** /model 参数（命令名之后的文本，去首尾空白）；空串 = 无参（进入交互选择） */
export function modelCommandSpec(line: string): string {
  return line.slice("/model".length).trim();
}

/** slash 命令参数（命令名之后的文本，去首尾空白）；`/effort` → ""，`/effort high` → "high" */
export function slashCommandArg(line: string): string {
  return line.replace(/^\/[a-z][a-z0-9_-]*/, "").trim();
}

/** /theme 参数决策：""/toggle → dark|light 互切；显式 light/dark → 取之；其余参数 → usage 错误 */
export type ThemeCommandDecision =
  { kind: "usage" } | { kind: "apply"; theme: ThemeId };

export function themeCommandDecision(
  line: string,
  cur: ThemeId,
): ThemeCommandDecision {
  const arg = line.slice("/theme".length).trim().toLowerCase();
  if (arg === "" || arg === "toggle") {
    return { kind: "apply", theme: cur === "dark" ? "light" : "dark" };
  }
  if (arg === "light" || arg === "dark") {
    return { kind: "apply", theme: arg };
  }
  return { kind: "usage" };
}

/** /rename 参数决策：无参 → usage（用法提示）；参数为空或含换行 → invalid（本地拒绝，
 *  不发服务调用）；其余 → apply。决策为纯函数以便单测覆盖非法分支（App 提交路径已 trim
 *  整行，「仅空白参数」只能经此函数直接构造验证）。 */
export type RenameCommandDecision =
  | { kind: "usage" }
  | { kind: "invalid"; reason: string }
  | { kind: "apply"; title: string };

export function renameCommandDecision(line: string): RenameCommandDecision {
  // 保留未 trim 的原始参数：区分「完全无参」与「有空白参数但内容为空」
  const raw = line.replace(/^\/[a-z][a-z0-9_-]*/i, "");
  const title = raw.trim();
  if (title === "") {
    return raw === ""
      ? { kind: "usage" }
      : { kind: "invalid", reason: "标题不能为空" };
  }
  if (title.includes("\n") || title.includes("\r")) {
    return { kind: "invalid", reason: "标题不能包含换行" };
  }
  return { kind: "apply", title };
}

/** 回合区三类**类别**（`/collapse` 与 `/verbose` 的类别形态共用）。 */
export const ACTIVITY_CATEGORIES: readonly ActivityCategory[] = [
  "think",
  "tool",
  "reply",
];

/** 类别开关决策：`[think|tool|reply|all] [on|off]`；缺参 / 非法值回空对象（调用方给用法）。 */
export interface ActivitySwitchDecision {
  categories?: ActivityCategory[];
  on?: boolean;
}

/** 解析 `[类别|all] [on|off]`（`/collapse` 与 `/verbose` 共用同一语法）。 */
export function activitySwitchDecision(
  line: string,
  command: string,
): ActivitySwitchDecision {
  const parts = line.slice(command.length).trim().toLowerCase().split(/\s+/);
  const category = parts[0];
  const value = parts[1];
  if (category === undefined || category === "") return {};
  if (value !== "on" && value !== "off") return {};
  if (category === "all") {
    return { categories: [...ACTIVITY_CATEGORIES], on: value === "on" };
  }
  if (!ACTIVITY_CATEGORIES.includes(category as ActivityCategory)) return {};
  return { categories: [category as ActivityCategory], on: value === "on" };
}

/** 三类开关的当前值文案（usage 提示用）：`think on / tool off / reply on`。 */
export function formatActivitySwitches(
  switches: Record<ActivityCategory, boolean>,
): string {
  return ACTIVITY_CATEGORIES.map(
    (category) => `${category} ${switches[category] ? "on" : "off"}`,
  ).join(" / ");
}

/** `/verbose` 输出档位名：think 全量 / tool 去思考 / step 去思考且工具块压 1 行。 */
export type VerboseLevel = "think" | "tool" | "step";

/** 档位 → 显示 / 压缩两套开关（复用既有 `activityShow` / `activityCompact`）。 */
export interface VerboseLevelSwitch {
  show: Partial<Record<ActivityCategory, boolean>>;
  compact?: Partial<Record<ActivityCategory, boolean>>;
}

/**
 * 档位开关：状态层与渲染层现成的机制只有「按类别显示」与「按类别压 1 行」两轴，
 * 故 think = 三类全显示；tool = 去思考；step = 去思考且工具块压 1 行（近似「只留调用行」）。
 * 精确到「丢结果行、留辅助行」的第三档要改渲染层，不在本步范围内（见回执边界项）。
 */
export function verboseLevelSwitch(
  level: string,
): VerboseLevelSwitch | undefined {
  switch (level.trim().toLowerCase()) {
    case "think":
      return { show: { think: true, tool: true, reply: true } };
    case "tool":
      return { show: { think: false, tool: true, reply: true } };
    case "step":
      return {
        show: { think: false, tool: true, reply: true },
        compact: { tool: true },
      };
    default:
      return undefined;
  }
}

/** `/verbose` 首参（命令名之后、按空白切段）：档位名或类别名，空串 = 无参。 */
export function verboseTarget(line: string): string {
  return (
    line.slice("/verbose".length).trim().toLowerCase().split(/\s+/)[0] ?? ""
  );
}
