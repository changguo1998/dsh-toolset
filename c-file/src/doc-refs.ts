/**
 * c-file 文档引用查询：`c_file_refs` 的 `target=doc` / `target=anchor` 实现。
 *
 * 职责: 只扫 Markdown 文件（`.md` / `.markdown`）, 识别三类引用 —— 标准链接 `[x](目标)`、
 *   wiki 链接 `[[目标#锚点]]`（可带 `|别名`）与行内代码路径 `` `目标` `` / `` `目标#锚点` ``;
 *   按目标文档（`doc`）与锚点（`anchor`）匹配, 结果按文件分组并带位置与角色。
 * 边界: 不扫代码文件与 Markdown 的引用式链接定义（`[x]: 目标`）、不解析标题锚点（锚点按
 *   `#` 后原文比较）、不做断链 / 影响面 / 索引（最小口径）; 行内代码只认单行 span, 围栏
 *   代码块整段跳过。
 * 口径: 路径解析 —— 相对路径先按当前文件所在目录、再按项目根（兼容项目根相对写法）;
 *   以 `/` 开头的路径先按项目根相对、再按文件系统绝对路径; 多解时按候选序取首个落盘
 *   存在的路径消歧, 都不存在时任一候选命中即算; 无扩展名目标补 `.md` / `.markdown`
 *   （如 `[[doc#a]]` 指 `doc.md`）。`doc` 目标忽略锚点, 只认带路径的引用;
 *   `anchor` 目标要求锚点匹配（纯 `#锚点` 自引用按当前文件解析）。命中上限沿用 `maxHits`,
 *   遍历沿用 `ignoreDirs` / `maxFiles`; 超限置 `truncated` 与原因。
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

import { renderLocation, toLocation } from "./positions.ts";
import type {
  ErrorReceipt,
  RefGroup,
  RefHit,
  RefsReceipt,
  ResolvedConfig,
} from "./types.ts";
import { collectFiles } from "./walk.ts";

/** 文档引用查询入参（`target` 只取 `doc` / `anchor`）。 */
export interface DocRefsRequest {
  /** 搜索根（文件或目录, 限定扫描面）。 */
  readonly root: string;
  /** 项目根（`doc` 与根相对路径的解析基准）。 */
  readonly projectRoot: string;
  /** 目标种类。 */
  readonly target: "doc" | "anchor";
  /** 目标文档路径（必填）。 */
  readonly doc: string;
  /** 锚点文本（`target=anchor` 时必填; 可带前导 `#`）。 */
  readonly anchor?: string | undefined;
}

/** 命中收集器: 去重、封上限。 */
interface Collector {
  readonly hits: RefHit[];
  readonly keyed: Set<string>;
  readonly limit: number;
  /** 出现过超出上限的命中（命中截断）。 */
  limitExceeded: boolean;
}

/** 行内片段（0 基起止下标, 左闭右开）。 */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** 行内代码片段。 */
interface InlineSpan extends Span {
  readonly text: string;
}

/** 行内候选引用（标准链接 / wiki 链接 / 行内代码路径）。 */
interface Candidate {
  /** `link` = 标准链接与 wiki 链接; `reference` = 行内代码路径。 */
  readonly role: "link" | "reference";
  /** 原始目标（链接目标或行内代码内容, 未拆分锚点）。 */
  readonly raw: string;
  readonly start: number;
  readonly end: number;
}

/** 围栏代码块的开合状态。 */
interface Fence {
  readonly char: string;
  readonly len: number;
}

/** 单文件匹配上下文。 */
interface MatchContext {
  /** 当前被扫的 Markdown 文件（绝对路径）。 */
  readonly file: string;
  /** 项目根（绝对路径）。 */
  readonly projectRoot: string;
  /** 目标文档（绝对路径）。 */
  readonly targetDoc: string;
  /** 目标种类。 */
  readonly target: "doc" | "anchor";
  /** 规范化后的锚点（只有 `target=anchor` 有值）。 */
  readonly anchor: string | undefined;
}

/** 围栏开启行: 可选缩进 + 至少三个反引号或波浪号; 反引号围栏的 info string 不得含反引号。 */
const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/;

/** 围栏闭合行: 可选缩进 + 同种围栏串 + 可选尾随空白。 */
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

/** wiki 链接 `[[目标]]` / `[[目标#锚点]]` / `[[目标|别名]]` / `[[目标#锚点|别名]]`。 */
const WIKI_LINK = /\[\[([^\]\n]+)\]\]/g;

/** 是否 Markdown 文件（`.md` / `.markdown`, 大小写不敏感）。 */
function isMarkdownFile(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === ".md" || ext === ".markdown";
}

/** 站外目标（任意 scheme 前缀, 含协议相对 `//`）。 */
function isExternal(href: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href.trim());
}

/** `decodeURIComponent` 的容错包装（畸形转义原样保留）。 */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 拆分目标为路径与锚点（去掉 query; 路径先解码, 锚点保留原文待比较时规范化）。 */
function splitHref(raw: string): { path: string; anchor?: string | undefined } {
  const trimmed = raw.trim();
  const hashAt = trimmed.indexOf("#");
  const beforeHash = hashAt < 0 ? trimmed : trimmed.slice(0, hashAt);
  const anchorRaw = hashAt < 0 ? undefined : trimmed.slice(hashAt + 1);
  const queryAt = beforeHash.indexOf("?");
  const pathRaw = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt);
  return {
    path: safeDecode(pathRaw),
    ...(anchorRaw === undefined || anchorRaw.trim() === ""
      ? {}
      : { anchor: anchorRaw }),
  };
}

/** 规范化锚点文本: 去空白与前导 `#` 后 URL 解码（区分大小写）。 */
function normalizeAnchor(value: string): string {
  return safeDecode(value.trim().replace(/^#+/, "").trim());
}

/**
 * 目标文档绝对路径: 无前导 `/` 按项目根解析; `/` 开头在项目根相对与文件系统绝对之间
 * 按落盘存在性取一, 都不存在时按文件系统绝对路径。
 */
function resolveTargetDoc(projectRoot: string, doc: string): string {
  if (!doc.startsWith("/")) return resolve(projectRoot, doc);
  const asRoot = resolve(projectRoot, doc.replace(/^\/+/, ""));
  const asAbs = resolve(doc);
  if (existsSync(asAbs) && !existsSync(asRoot)) return asAbs;
  if (existsSync(asRoot)) return asRoot;
  return asAbs;
}

/** 路径末段是否已有扩展名（如 `.md` / `.txt`）。 */
function hasExtension(pathPart: string): boolean {
  const base = pathPart.split("/").pop() ?? "";
  return /\.[A-Za-z0-9]+$/.test(base);
}

/**
 * 引用的候选绝对路径（按优先级去重）: 相对先当前文件目录再项目根; `/` 开头先项目根再
 * 文件系统绝对; 无扩展名时每个基路径再补 `.md` / `.markdown`（如 `[[doc#a]]` 指 `doc.md`）。
 */
function candidatePaths(
  fromFile: string,
  projectRoot: string,
  pathPart: string,
): string[] {
  const bases: string[] = [];
  const addBase = (value: string): void => {
    const abs = resolve(value);
    if (!bases.includes(abs)) bases.push(abs);
  };
  if (pathPart.startsWith("/")) {
    addBase(resolve(projectRoot, pathPart.replace(/^\/+/, "")));
    addBase(pathPart);
  } else {
    addBase(resolve(dirname(fromFile), pathPart));
    addBase(resolve(projectRoot, pathPart));
  }
  const out: string[] = [];
  const push = (value: string): void => {
    if (!out.includes(value)) out.push(value);
  };
  const extensionless = !hasExtension(pathPart);
  for (const base of bases) {
    push(base);
    if (extensionless) {
      push(`${base}.md`);
      push(`${base}.markdown`);
    }
  }
  return out;
}

/** 引用路径是否指向目标文档（多解时按候选序取首个落盘存在的路径消歧）。 */
function matchesDoc(
  fromFile: string,
  projectRoot: string,
  pathPart: string,
  targetDoc: string,
): boolean {
  const candidates = candidatePaths(fromFile, projectRoot, pathPart);
  if (!candidates.includes(targetDoc)) return false;
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate === targetDoc;
  }
  return true;
}

/** 候选引用是否命中目标（按目标种类与锚点判定）。 */
function matchesCandidate(
  candidate: Candidate,
  context: MatchContext,
): boolean {
  const raw = candidate.raw.trim();
  if (raw.length === 0 || isExternal(raw)) return false;
  const { path: pathPart, anchor: refAnchor } = splitHref(raw);
  if (candidate.role === "reference") {
    // 行内代码只认带路径且无空白的路径 token（示例命令与参数不参与）
    if (
      pathPart.length === 0 ||
      /\s/.test(pathPart) ||
      pathPart.startsWith("-")
    )
      return false;
    if (
      !matchesDoc(
        context.file,
        context.projectRoot,
        pathPart,
        context.targetDoc,
      )
    )
      return false;
    if (context.target === "anchor")
      return normalizeAnchor(refAnchor ?? "") === context.anchor;
    return true;
  }
  // 标准链接与 wiki 链接
  if (context.target === "anchor") {
    if (pathPart.length === 0) {
      // 纯锚点自引用: 按当前文件解析
      if (context.file !== context.targetDoc) return false;
    } else if (
      !matchesDoc(
        context.file,
        context.projectRoot,
        pathPart,
        context.targetDoc,
      )
    ) {
      return false;
    }
    return normalizeAnchor(refAnchor ?? "") === context.anchor;
  }
  // target=doc: 只认带路径的引用, 忽略锚点
  if (pathPart.length === 0) return false;
  return matchesDoc(
    context.file,
    context.projectRoot,
    pathPart,
    context.targetDoc,
  );
}

/** 在 `from` 之后找长度恰为 `len` 的反引号串; 找不到回 -1。 */
function findBacktickRun(line: string, from: number, len: number): number {
  for (let i = from; i < line.length;) {
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    let run = 0;
    while (line[i + run] === "`") run += 1;
    if (run === len) return i;
    i += run;
  }
  return -1;
}

/** 一行内的行内代码片段（单行语义; 被转义的反引号不开启）。 */
function inlineCodeSpans(line: string): InlineSpan[] {
  const out: InlineSpan[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    let run = 0;
    while (line[i + run] === "`") run += 1;
    if (i > 0 && line[i - 1] === "\\") {
      i += run;
      continue;
    }
    const close = findBacktickRun(line, i + run, run);
    if (close < 0) {
      i += run;
      continue;
    }
    out.push({ start: i, end: close + run, text: line.slice(i + run, close) });
    i = close + run;
  }
  return out;
}

/** 下标是否落在某个片段内（左闭右开）。 */
function inSpans(spans: readonly Span[], index: number): boolean {
  return spans.some((span) => index >= span.start && index < span.end);
}

/** 找链接文本的闭合 `]`（跳过转义与行内代码内的 `]`）。 */
function findTextEnd(
  line: string,
  from: number,
  codeSpans: readonly Span[],
): number {
  for (let i = from; i < line.length; i += 1) {
    if (line[i] !== "]") continue;
    if (i > 0 && line[i - 1] === "\\") continue;
    if (inSpans(codeSpans, i)) continue;
    return i;
  }
  return -1;
}

/**
 * 解析链接目标（`(` 之后）: 支持 `<...>` 与成对括号, 去掉空白后的可选标题;
 * 回去掉标题的原始目标与右括号后下标。
 */
function parseDestination(
  line: string,
  from: number,
): { raw: string; end: number } | undefined {
  let i = from;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i += 1;
  if (i >= line.length) return undefined;
  if (line[i] === "<") {
    const close = line.indexOf(">", i + 1);
    if (close < 0) return undefined;
    let j = close + 1;
    while (j < line.length && line[j] !== ")") j += 1;
    if (j >= line.length) return undefined;
    return { raw: line.slice(i + 1, close), end: j + 1 };
  }
  const start = i;
  let depth = 1;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length) {
      i += 2;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
    i += 1;
  }
  if (depth !== 0) return undefined;
  const inner = line.slice(start, i);
  const ws = inner.search(/\s/);
  return { raw: ws < 0 ? inner : inner.slice(0, ws), end: i + 1 };
}

/** 扫一行里的标准 Markdown 链接（跳过图片、转义与行内代码内的片段）; 同时回占位范围。 */
function scanLinks(
  line: string,
  codeSpans: readonly Span[],
): { candidates: Candidate[]; spans: Span[] } {
  const candidates: Candidate[] = [];
  const spans: Span[] = [];
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf("[", cursor);
    if (open < 0) break;
    if (open > 0 && line[open - 1] === "\\") {
      cursor = open + 1;
      continue;
    }
    if (inSpans(codeSpans, open)) {
      cursor = open + 1;
      continue;
    }
    const image = open > 0 && line[open - 1] === "!";
    const closeText = findTextEnd(line, open + 1, codeSpans);
    if (closeText < 0 || line[closeText + 1] !== "(") {
      cursor = open + 1;
      continue;
    }
    const dest = parseDestination(line, closeText + 2);
    if (dest === undefined) {
      cursor = open + 1;
      continue;
    }
    spans.push({ start: open, end: dest.end });
    if (!image)
      candidates.push({
        role: "link",
        raw: dest.raw,
        start: open,
        end: dest.end,
      });
    cursor = dest.end;
  }
  return { candidates, spans };
}

/** 扫一行里的 wiki 链接（取 `|` 前的目标文本; 跳过行内代码与标准链接内的片段）。 */
function scanWikiLinks(
  line: string,
  codeSpans: readonly Span[],
  linkSpans: readonly Span[],
): Candidate[] {
  if (!line.includes("[[")) return [];
  const out: Candidate[] = [];
  WIKI_LINK.lastIndex = 0;
  for (const matched of line.matchAll(WIKI_LINK)) {
    const start = matched.index;
    if (inSpans(codeSpans, start) || inSpans(linkSpans, start)) continue;
    const inner = matched[1] ?? "";
    const target = (inner.split("|")[0] ?? "").trim();
    if (target.length === 0) continue;
    out.push({
      role: "link",
      raw: target,
      start,
      end: start + matched[0].length,
    });
  }
  return out;
}

/** 追加一条命中: 同起点去重; 命中数已达上限时记 `limitExceeded`（不再追加）。 */
function pushHit(
  collector: Collector,
  file: string,
  line: number,
  start: number,
  end: number,
  role: string,
): void {
  const key = `${file}:${line}:${start + 1}`;
  if (collector.keyed.has(key)) return;
  if (collector.hits.length >= collector.limit) {
    collector.limitExceeded = true;
    return;
  }
  collector.keyed.add(key);
  const location = toLocation(file, {
    startLine: line,
    startCol: start + 1,
    endLine: line,
    endCol: end + 1,
  });
  collector.hits.push({
    location,
    text: renderLocation(location),
    role,
    depth: 1,
  });
}

/** 按文件分组（组序 = 首次出现顺序, 组内按行号升序）。 */
function groupHits(hits: readonly RefHit[]): RefGroup[] {
  const groups = new Map<string, RefHit[]>();
  for (const hit of hits) {
    const list = groups.get(hit.location.path);
    if (list === undefined) groups.set(hit.location.path, [hit]);
    else list.push(hit);
  }
  const out: RefGroup[] = [];
  for (const [path, list] of groups) {
    list.sort(
      (left, right) =>
        left.location.start.line - right.location.start.line ||
        left.location.start.column - right.location.start.column,
    );
    out.push({ path, text: path, count: list.length, hits: list });
  }
  return out;
}

/** 扫一行: 收集三类候选并按起点顺序匹配, 命中写入收集器。 */
function scanLine(
  line: string,
  lineNo: number,
  context: MatchContext,
  collector: Collector,
): void {
  if (!line.includes("[") && !line.includes("`")) return;
  const codeSpans = inlineCodeSpans(line);
  const links = scanLinks(line, codeSpans);
  const wiki = scanWikiLinks(line, codeSpans, links.spans);
  const code: Candidate[] = codeSpans.map((span) => ({
    role: "reference",
    raw: span.text,
    start: span.start,
    end: span.end,
  }));
  const candidates = [...links.candidates, ...wiki, ...code].sort(
    (left, right) => left.start - right.start,
  );
  for (const candidate of candidates) {
    if (collector.limitExceeded) return;
    if (!matchesCandidate(candidate, context)) continue;
    pushHit(
      collector,
      context.file,
      lineNo,
      candidate.start,
      candidate.end,
      candidate.role,
    );
  }
}

/** 扫一个 Markdown 文件的全部行（围栏代码块整段跳过）。 */
function scanFile(
  text: string,
  context: MatchContext,
  collector: Collector,
): void {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  let fence: Fence | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    if (collector.limitExceeded) return;
    const line = lines[index] ?? "";
    if (fence !== undefined) {
      if (fenceCloser(line, fence)) fence = undefined;
      continue;
    }
    const opener = fenceOpener(line);
    if (opener !== undefined) {
      fence = opener;
      continue;
    }
    scanLine(line, index + 1, context, collector);
  }
}

/** 围栏开启标记; 反引号围栏的 info string 含反引号时不算（避免行内代码误判）。 */
function fenceOpener(line: string): Fence | undefined {
  const matched = FENCE_OPEN.exec(line);
  if (matched === null) return undefined;
  const marker = matched[1] ?? "";
  if (marker.startsWith("`") && (matched[2] ?? "").includes("`"))
    return undefined;
  return { char: marker[0] ?? "`", len: marker.length };
}

/** 行是否闭合当前围栏（同字符且不短于开启串, 行内仅余空白）。 */
function fenceCloser(line: string, open: Fence): boolean {
  const matched = FENCE_CLOSE.exec(line);
  if (matched === null) return false;
  const marker = matched[1] ?? "";
  return marker[0] === open.char && marker.length >= open.len;
}

/**
 * 执行一次文档 / 锚点引用查询。
 *
 * 只扫 Markdown 文件; `doc` 忽略锚点, `anchor` 要求锚点匹配; 沿用配置的忽略目录、
 * 文件数上限与命中数上限, 超限置 `truncated` 与原因。
 */
export async function runDocRefs(
  request: DocRefsRequest,
  config: ResolvedConfig,
): Promise<RefsReceipt | ErrorReceipt> {
  const doc = request.doc.trim();
  if (doc.length === 0)
    return {
      ok: false,
      reason: "invalid-arguments",
      error: `target=${request.target} 时 doc 必填且不能为空`,
    };
  const anchor =
    request.target === "anchor"
      ? normalizeAnchor(request.anchor ?? "")
      : undefined;
  if (request.target === "anchor" && (anchor === undefined || anchor === ""))
    return {
      ok: false,
      reason: "invalid-arguments",
      error: "target=anchor 时 anchor 必填且不能为空",
    };

  const projectRoot = resolve(request.projectRoot);
  const targetDoc = resolveTargetDoc(projectRoot, doc);
  const walked = collectFiles(request.root, {
    ignoreDirs: config.ignoreDirs,
    maxFiles: config.maxFiles,
  });
  if (walked.error !== undefined)
    return { ok: false, reason: "path-missing", error: walked.error };

  const collector: Collector = {
    hits: [],
    keyed: new Set<string>(),
    limit: config.maxHits,
    limitExceeded: false,
  };
  const markdownFiles = walked.files.filter(isMarkdownFile);
  let filesScanned = 0;
  for (let index = 0; index < markdownFiles.length; index += 1) {
    const file = markdownFiles[index];
    if (file === undefined) continue;
    if (collector.limitExceeded) break;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    filesScanned += 1;
    scanFile(
      text,
      {
        file,
        projectRoot,
        targetDoc,
        target: request.target,
        anchor,
      },
      collector,
    );
  }

  const truncated = walked.truncated || collector.limitExceeded;
  let reason = walked.reason;
  if (collector.limitExceeded) reason ??= "hit-limit";
  const groups = groupHits(collector.hits);
  return {
    ok: true,
    target: request.target,
    doc: targetDoc,
    ...(anchor === undefined ? {} : { anchor }),
    transitive: false,
    groups,
    count: collector.hits.length,
    filesScanned,
    truncated,
    ...(reason === undefined ? {} : { reason }),
  };
}
