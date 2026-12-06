/**
 * c-flow 告警出口与去重。
 *
 * 职责: 统一 `[c-flow] warn: ...` 文案, 并提供按原因键去重的 `warnOnce`（同一原因只告警一次）。
 * 边界: 只写日志, 不做降级决策; 出口由 `c-flow/src/ctx.ts` 选定（宿主 logger 或 stderr）。
 */

/** 告警出口。 */
export type Warn = (message: string) => void;

/** 告警去重面。 */
export interface Warner {
  /** 每次调用都告警。 */
  warn: Warn;
  /** 同一原因只告警一次（按键去重）。 */
  warnOnce(key: string, message: string): void;
  /** 已告警过的不重复键数（用例断言告警条数）。 */
  count(): number;
}

/** 缺省出口: 写 stderr。 */
export const stderrWarn: Warn = (message: string): void => {
  process.stderr.write(`[c-flow] warn: ${message}\n`);
};

/** 造去重告警面: `sink` 决定去向, 同一个 `Warner` 内按 `key` 只放行一次。 */
export function createWarner(sink: Warn = stderrWarn): Warner {
  const seen = new Set<string>();
  return {
    warn: (message: string): void => {
      sink(message);
    },
    warnOnce: (key: string, message: string): void => {
      if (seen.has(key)) return;
      seen.add(key);
      sink(message);
    },
    count: (): number => seen.size,
  };
}
