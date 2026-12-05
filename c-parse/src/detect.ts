/**
 * detect.ts — 语言识别。
 *
 * 职责：按路径扩展名、shebang、首行与内容特征判断方言并给置信度（0 至 1）。
 * 判据次序：显式方言别名 → 扩展名 → shebang（首行 `#!`）→ 内容嗅探 → `unknown`。
 *
 * 边界：只认七种方言；不做语法校验（内容嗅探只看特征不看能否解析），不读宿主配置。
 */

import type { Language } from "./index.ts";

/** 识别结果：`confidence` 为 0 至 1。 */
export interface DetectResult {
  language: Language;
  confidence: number;
}

/** 语言名别名（大小写不敏感；未收录的名字归 `unknown`）。 */
const LANGUAGE_ALIASES: Readonly<Record<string, Language>> = {
  ts: "ts",
  typescript: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "js",
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  node: "js",
  nodejs: "js",
  py: "py",
  python: "py",
  python3: "py",
  md: "md",
  markdown: "md",
  mdx: "md",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  shell: "shell",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  dash: "shell",
  ksh: "shell",
};

/** 扩展名 → 方言（小写、含点）。 */
const EXTENSIONS: Readonly<Record<string, Language>> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "ts",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "js",
  ".py": "py",
  ".pyi": "py",
  ".md": "md",
  ".markdown": "md",
  ".mdx": "md",
  ".json": "json",
  ".jsonc": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".sh": "shell",
  ".bash": "shell",
  ".zsh": "shell",
  ".ksh": "shell",
  ".dash": "shell",
};

/** 扩展名命中时的置信度（扩展名是强判据，但不是语义保证）。 */
const EXTENSION_CONFIDENCE = 0.95;

/** shebang 命中时的置信度。 */
const SHEBANG_CONFIDENCE = 0.9;

/** 语言名归一：别名或方言标识 → `Language`；认不出归 `unknown`。 */
export function normalizeLanguage(name: string): Language {
  const key = name.trim().toLowerCase();
  if (key === "unknown" || key === "") return "unknown";
  return LANGUAGE_ALIASES[key] ?? "unknown";
}

/** 取路径扩展名（小写；无扩展名回空串）。 */
function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  const at = name.lastIndexOf(".");
  return at <= 0 ? "" : name.slice(at).toLowerCase();
}

/** 识别 shebang 里的解释器名（`#!/usr/bin/env node` → `node`）。 */
function shebangLanguage(text: string): Language | undefined {
  const first = text.split("\n", 1)[0] ?? "";
  if (!first.startsWith("#!")) return undefined;
  const words = first.slice(2).trim().split(/\s+/);
  const interpreter = (words[0] ?? "").split("/").pop() ?? "";
  const name =
    interpreter === "env"
      ? ((words[1] ?? "").split("/").pop() ?? "")
      : interpreter;
  const mapped = LANGUAGE_ALIASES[name.toLowerCase()];
  if (mapped !== undefined) return mapped;
  // `env -S python3 -u` 这类写法：取 env 之后第一个非选项词
  if (interpreter === "env") {
    const at = words.findIndex(
      (word, index) => index > 0 && !word.startsWith("-"),
    );
    const fallback =
      at > 0 ? LANGUAGE_ALIASES[(words[at] ?? "").toLowerCase()] : undefined;
    return fallback;
  }
  return undefined;
}

/** JSON 嗅探：能整体解析给高置信，形如对象 / 数组但解析失败给低置信。 */
function sniffJson(text: string): DetectResult | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    JSON.parse(trimmed);
    return { language: "json", confidence: 0.8 };
  } catch {
    return { language: "json", confidence: 0.4 };
  }
}

/** YAML 嗅探：文档分隔符或多行 `键: 值`。 */
function sniffYaml(text: string): DetectResult | undefined {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return undefined;
  if (/^---\s*$/.test(lines[0] ?? ""))
    return { language: "yaml", confidence: 0.6 };
  const pairs = lines.filter((line) =>
    /^\s*(-\s+)?[A-Za-z_][\w.-]*\s*:\s*\S/.test(line),
  ).length;
  if (pairs >= 2 && !/[{};]/.test(text))
    return { language: "yaml", confidence: 0.5 };
  return undefined;
}

/** Markdown 嗅探：标题行、围栏代码块或链接。 */
function sniffMarkdown(text: string): DetectResult | undefined {
  if (/^#{1,6}\s+\S/m.test(text)) return { language: "md", confidence: 0.6 };
  if (/^```/m.test(text)) return { language: "md", confidence: 0.55 };
  if (/\[[^\]\n]+\]\([^)\n]+\)/.test(text))
    return { language: "md", confidence: 0.5 };
  return undefined;
}

/** Python 嗅探：`def` / `class` / `import` 行或缩进块。 */
function sniffPython(text: string): DetectResult | undefined {
  if (/^\s*(async\s+)?def\s+[A-Za-z_]\w*\s*\(/m.test(text))
    return { language: "py", confidence: 0.7 };
  if (/^\s*from\s+[\w.]+\s+import\s+/m.test(text))
    return { language: "py", confidence: 0.65 };
  if (/^\s*import\s+[A-Za-z_][\w.]*\s*$/m.test(text))
    return { language: "py", confidence: 0.6 };
  return undefined;
}

/** TypeScript / JavaScript 嗅探：类型标注与 `interface` 归 ts，函数与声明归 js。 */
function sniffScript(text: string): DetectResult | undefined {
  if (
    /^\s*interface\s+[A-Za-z_]\w*/m.test(text) ||
    /^\s*(import|export)\s+type\s+/m.test(text)
  ) {
    return { language: "ts", confidence: 0.7 };
  }
  if (/:\s*(string|number|boolean|unknown|void|never)\b/.test(text))
    return { language: "ts", confidence: 0.6 };
  if (
    /\b(import|export)\s+(const|function|class|\{)/.test(text) ||
    /=>/.test(text)
  ) {
    return { language: "js", confidence: 0.5 };
  }
  return undefined;
}

/** shell 嗅探：命令位特征与常见控制结构。 */
function sniffShell(text: string): DetectResult | undefined {
  const lines = text
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  if (lines.length === 0) return undefined;
  const commandLike = lines.filter((line) =>
    /^\s*(set\s+-|\w+=\S*\s+\w+|(if|then|fi|for|while|do|done|case|esac)\b|\$\()/.test(
      line,
    ),
  ).length;
  if (commandLike > 0) return { language: "shell", confidence: 0.5 };
  return undefined;
}

/** 内容嗅探（次序即优先级：结构化格式在前，脚本语言在后）。 */
function sniffContent(text: string): DetectResult | undefined {
  if (text.trim() === "") return undefined;
  return (
    sniffJson(text) ??
    sniffYaml(text) ??
    sniffMarkdown(text) ??
    sniffPython(text) ??
    sniffScript(text) ??
    sniffShell(text)
  );
}

/**
 * 识别语言：路径与文本都可给（路径给扩展名判据，文本给 shebang 与内容判据）。
 *
 * 两者都没有特征时回 `{ language: "unknown", confidence: 0 }`，不抛错。
 */
export function detectLanguageFromInput(input: {
  path?: string;
  text?: string;
}): DetectResult {
  const path = input.path;
  if (path !== undefined) {
    const byExtension = EXTENSIONS[extensionOf(path)];
    if (byExtension !== undefined)
      return { language: byExtension, confidence: EXTENSION_CONFIDENCE };
  }
  const text = input.text;
  if (text === undefined) {
    // 路径给不出扩展名判据，却没有内容可嗅探：只能回 unknown
    return { language: "unknown", confidence: 0 };
  }
  const shebang = shebangLanguage(text);
  if (shebang !== undefined)
    return { language: shebang, confidence: SHEBANG_CONFIDENCE };
  return sniffContent(text) ?? { language: "unknown", confidence: 0 };
}
