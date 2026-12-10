/**
 * c-sync 配置归一（纯函数，不依赖宿主 / Redis）。
 *
 * 职责: 把 profile 传入的 `CSyncConfig` 补齐为 `ResolvedConfig`，缺省值只在这里定义。
 * 边界: 不建连接、不读环境变量、不做键名生成（归 `keys.ts`）。
 */

/** 专用 Redis 实例（与宿主库分离, 不共用实例与库号）。 */
export const DEFAULT_REDIS_URL = "redis://127.0.0.1:6379/0";

/** 键前缀命名空间：全部键以它起头, 保证与同实例的其他库使用者隔离。 */
export const DEFAULT_KEY_PREFIX = "dshtoolset:csync:v1:";

/** 连接探测超时（毫秒）：超时即判不可用, 不阻塞调用方。 */
export const DEFAULT_CONNECT_TIMEOUT_MS = 500;

/** 降级后重试连接的节流间隔（毫秒）：期间跨进程调用直接按不可用处理。 */
export const DEFAULT_RETRY_INTERVAL_MS = 5_000;

/** 等待队列轮询间隔（毫秒）。 */
export const DEFAULT_POLL_INTERVAL_MS = 20;

/** 会话在场登记的存活时长（毫秒）：到期自动下线, 进程内按三分之一续期。 */
export const DEFAULT_PRESENCE_TTL_MS = 60_000;

/** 插件配置（profile 的 cordis.patch.yml 在本条目下 config 键）。 */
export interface CSyncConfig {
  /** Redis 连接串；缺省取专用实例 `redis://127.0.0.1:6379/0`。 */
  redisUrl?: string;
  /** 键前缀命名空间；缺省 `dshtoolset:csync:v1:`。 */
  keyPrefix?: string;
  /** 连接探测超时（毫秒）；缺省 500。 */
  connectTimeoutMs?: number;
  /** 降级后重试连接间隔（毫秒）；缺省 5000。 */
  retryIntervalMs?: number;
  /** 等待队列轮询间隔（毫秒）；缺省 20。 */
  pollIntervalMs?: number;
  /** 会话在场登记的存活时长（毫秒）；缺省 60000（进程内按三分之一续期）。 */
  presenceTtlMs?: number;
}

/** 归一后的配置（各字段必填）。 */
export interface ResolvedConfig {
  redisUrl: string;
  keyPrefix: string;
  connectTimeoutMs: number;
  retryIntervalMs: number;
  pollIntervalMs: number;
  presenceTtlMs: number;
}

/** 非负有限毫秒；非法值报错（调用方算错时早暴露）。 */
export function resolveMillis(
  value: unknown,
  fallback: number,
  field: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `c-sync: 配置 ${field} 必须是非负有限毫秒（收到 ${String(value)}）`,
    );
  }
  return value;
}

/** 配置归一：缺省值在此一处补齐, 其余模块只读归一结果。 */
export function resolveConfig(config?: CSyncConfig): ResolvedConfig {
  const redisUrl = config?.redisUrl ?? DEFAULT_REDIS_URL;
  const keyPrefix = config?.keyPrefix ?? DEFAULT_KEY_PREFIX;
  if (typeof redisUrl !== "string" || redisUrl.length === 0) {
    throw new RangeError(
      `c-sync: 配置 redisUrl 必须是非空字符串（收到 ${String(redisUrl)}）`,
    );
  }
  if (typeof keyPrefix !== "string" || keyPrefix.length === 0) {
    throw new RangeError(
      `c-sync: 配置 keyPrefix 必须是非空字符串（收到 ${String(keyPrefix)}）`,
    );
  }
  return {
    redisUrl,
    keyPrefix,
    connectTimeoutMs: resolveMillis(
      config?.connectTimeoutMs,
      DEFAULT_CONNECT_TIMEOUT_MS,
      "connectTimeoutMs",
    ),
    retryIntervalMs: resolveMillis(
      config?.retryIntervalMs,
      DEFAULT_RETRY_INTERVAL_MS,
      "retryIntervalMs",
    ),
    pollIntervalMs: resolveMillis(
      config?.pollIntervalMs,
      DEFAULT_POLL_INTERVAL_MS,
      "pollIntervalMs",
    ),
    presenceTtlMs: resolveMillis(
      config?.presenceTtlMs,
      DEFAULT_PRESENCE_TTL_MS,
      "presenceTtlMs",
    ),
  };
}
