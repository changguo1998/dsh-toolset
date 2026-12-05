/**
 * sessions 根的归一与宿主服务的守护读。
 *
 * 职责：给服务面提供两件与「怎么算目录」无关的基础件 ——
 * 1. `resolveRoot`：把配置的 `root` 归一成绝对路径（配置 > `DSH_HOME/sessions` > `~/.dsh/sessions`）；
 * 2. `readService`：从 `ctx` 防御式取宿主服务（`get` 本身也要保护 —— 代理宿主上任何未 inject 的
 *    属性读都可能抛），读不到即视为服务缺失。
 *
 * 边界：只读 `process.env`、不读写磁盘、不 import 宿主实现细节；两者都不属服务面
 * （服务面只有 `cPath.resolve` / `cPath.ensure`，见 `PLAN.md` 第 1 节）。
 *
 * 出处：逻辑从旧代 `session-paths/src/index.ts` 原样搬出（`resolveRoot` / `readService` 未改语义）。
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** 宿主 `sessions` 服务的最小结构面（`SessionStore.get` + `Session.header.cwd`）。 */
export interface SessionStoreLike {
  get(sessionId: string): { header?: { cwd?: string } } | undefined;
}

/**
 * 归一 sessions 根：显式配置优先；否则 `DSH_HOME/sessions`；再否则 `~/.dsh/sessions`。
 * 返回值一律是绝对路径（宿主 `dshHomePath('sessions')` 的同义实现，宿主面没有插件可用的
 * `dshHomePath`，故自己按 `DSH_HOME` 约定推）。空串与缺省同义。
 */
export function resolveRoot(root?: string): string {
  if (typeof root === "string" && root.length > 0) return resolve(root);
  const home = process.env["DSH_HOME"];
  if (typeof home === "string" && home.length > 0) {
    return resolve(join(home, "sessions"));
  }
  return resolve(join(homedir(), ".dsh", "sessions"));
}

/**
 * 可选读取宿主服务（与旧代 `session-paths` 同套路）：`get` 本身的读取也要保护
 * —— 代理宿主上任何未 inject 的属性读都可能抛；`get` 抛错时退回直接属性读。
 */
export function readService<T>(
  ctx: unknown,
  serviceName: string,
): T | undefined {
  if (ctx === null || typeof ctx !== "object") return undefined;
  const c = ctx as Record<string, unknown>;
  let getter: ((key: string) => unknown) | undefined;
  try {
    const g = c["get"];
    if (typeof g === "function") getter = g as (key: string) => unknown;
  } catch {
    getter = undefined;
  }
  if (getter !== undefined) {
    try {
      const service = getter.call(c, serviceName);
      if (service !== undefined && service !== null) return service as T;
    } catch {
      /* 严格模式读取异常 → 尝试直接属性读 */
    }
  }
  try {
    const direct = c[serviceName];
    if (direct !== undefined && direct !== null) return direct as T;
  } catch {
    /* 忽略：不可读即视为缺失 */
  }
  return undefined;
}
