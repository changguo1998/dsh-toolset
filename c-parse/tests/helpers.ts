/**
 * c-parse/tests/helpers.ts — 用例共用夹具读取与解析（测试辅助，不进服务面）。
 *
 * 职责：按文件名读 `tests/fixtures/` 下的样本文本，并用生产加载器解析成语法树。
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createParser, type ParseLanguage } from "../src/loader.ts";

/** 夹具目录。 */
const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** 读样本文本。 */
export function fixtureText(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), "utf8");
}

/** 样本的绝对路径。 */
export function fixturePath(name: string): string {
  return join(FIXTURE_DIR, name);
}

/** 读样本并解析成语法树（语法包不可用时抛错，便于用例直接失败）。 */
export function fixtureTree(
  name: string,
  language: ParseLanguage,
): { tree: unknown; text: string } {
  const text = fixtureText(name);
  return { tree: parseText(text, language), text };
}

/** 把任意文本解析成语法树。 */
export function parseText(text: string, language: ParseLanguage): unknown {
  const loaded = createParser(language);
  if (!loaded.ok) throw new Error(`语法包不可用：${loaded.reason}`);
  const parser = loaded.parser as { parse(text: string): unknown };
  return parser.parse(text);
}
