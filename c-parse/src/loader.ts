/**
 * loader.ts — 语法包懒加载器。
 *
 * 职责：按方言取 tree-sitter 语法包并建一个解析器句柄，成功后常驻进程内缓存；
 * 取不到时把原因（异常原文）记下来，由上层按 PLAN 第 5 节的降级口径处理（不抛错）。
 *
 * 边界：只认七种方言；原生包用 `createRequire` 按需加载（ESM 入口下对 CJS 原生包最稳），
 * 不 import 宿主实现细节，不做语法查询、不产出结构。
 */

import { createRequire } from "node:module";

/** 可解析的方言（`unknown` 不在其列）。 */
export type ParseLanguage =
  "ts" | "js" | "py" | "md" | "json" | "yaml" | "shell";

/** 模块加载函数（可注入，便于用例模拟缺包）。 */
export type ModuleLoader = (id: string) => unknown;

/** 加载成功：带解析器句柄（同一方言复用同一个对象）。 */
export interface GrammarLoadOk {
  ok: true;
  parser: unknown;
  language: ParseLanguage;
}

/** 加载失败：带原因原文。 */
export interface GrammarLoadFail {
  ok: false;
  reason: string;
}

/** 加载结果。 */
export type GrammarLoad = GrammarLoadOk | GrammarLoadFail;

/** 单个方言的语法包声明。 */
interface GrammarSpec {
  /** 语法包名。 */
  module: string;
  /** 从模块导出里取语法对象：多数包直接收模块本身（原生绑定的 LanguageFn 形态），
   * `tree-sitter-typescript` 要取 `typescript` 字段（其模块本身尚不是合法语言对象）。 */
  pick: (loaded: unknown) => unknown;
}

/** 方言 → 语法包。 */
const GRAMMARS: Readonly<Record<ParseLanguage, GrammarSpec>> = {
  ts: {
    module: "tree-sitter-typescript",
    pick: (loaded) => (loaded as Record<string, unknown>)["typescript"],
  },
  js: { module: "tree-sitter-javascript", pick: (loaded) => loaded },
  py: { module: "tree-sitter-python", pick: (loaded) => loaded },
  shell: { module: "tree-sitter-bash", pick: (loaded) => loaded },
  json: { module: "tree-sitter-json", pick: (loaded) => loaded },
  yaml: {
    module: "@tree-sitter-grammars/tree-sitter-yaml",
    pick: (loaded) => loaded,
  },
  md: {
    module: "@tree-sitter-grammars/tree-sitter-markdown",
    pick: (loaded) => loaded,
  },
};

/** 缺省模块加载函数：从本文件所在位置解析原生包。 */
const defaultLoader: ModuleLoader = createRequire(import.meta.url);

/** 进程内句柄缓存（成功与失败都缓存，失败不反复重试）。 */
const handles = new Map<ParseLanguage, GrammarLoad>();

/** 从模块导出里取语法对象；取不到或不是合法语言对象时抛错（由上层转成失败原因）。 */
function pickLanguage(spec: GrammarSpec, loaded: unknown): unknown {
  const grammar = spec.pick(loaded);
  if (grammar === undefined || grammar === null) {
    throw new Error(`${spec.module} 未给出语法对象`);
  }
  return grammar;
}

/**
 * 取得某方言的语法：建 Parser 并 `setLanguage`。
 *
 * 失败时把异常原文放进 `reason`，不抛错 —— 上层据此回 `grammar-unavailable`。
 */
export function loadGrammar(
  language: ParseLanguage,
  load: ModuleLoader = defaultLoader,
): GrammarLoad {
  try {
    const spec = GRAMMARS[language];
    const grammar = pickLanguage(spec, load(spec.module));
    const Parser = load("tree-sitter") as new () => {
      setLanguage(language: unknown): void;
    };
    const parser = new Parser();
    parser.setLanguage(grammar);
    return { ok: true, parser, language };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 取方言的解析器（带进程内缓存）。
 *
 * 同一方言重复调用返回同一个结果对象（含同一个 Parser 句柄）；
 * 失败结果同样缓存，避免每次调用都重试缺包。
 */
export function createParser(language: ParseLanguage): GrammarLoad {
  const cached = handles.get(language);
  if (cached !== undefined) return cached;
  const loaded = loadGrammar(language);
  handles.set(language, loaded);
  return loaded;
}

/** 清空句柄缓存（用例隔离用；服务面不暴露）。 */
export function resetGrammarCache(): void {
  handles.clear();
}
