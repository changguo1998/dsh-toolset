/**
 * c-sync 的 Redis 连接与降级。
 *
 * 职责: 惰性连接、带超时的可用性探测、不可用只在每次降级过程告警一次、恢复后按需重连;
 * 全部失败都归一为「拿不到客户端」, 不向调用方抛错（调用方据此退回进程内实现）。
 * 边界: 不做键名生成（`keys.ts`）与业务读写（`store.ts`）。
 */

import { createClient } from "redis";
import type { RedisClientType } from "redis";

import type { ResolvedConfig } from "./config.ts";

/** 连接客户端类型（`redis` 包的默认客户端, RESP 3）。 */
export type RedisClient = RedisClientType<{}, {}, {}, 3, {}>;

export interface RedisConnectorOptions extends ResolvedConfig {
  /** 降级告警回调（只在一次降级过程内调用一次, 进程内去重由连接器负责）。 */
  onUnavailable?: (message: string) => void;
}

/** 连接面：`get()` 永不抛错, 拿不到就回 `undefined`。 */
export interface RedisConnector {
  /** 取可用客户端；连不上（或降级节流期内）回 `undefined`。 */
  get(): Promise<RedisClient | undefined>;
  /** 最近一次探测结果：`true` 表示当前手上有一个已连接的客户端。 */
  isAvailable(): boolean;
  /** 关闭并丢弃客户端；下次 `get()` 重新连接。 */
  close(): Promise<void>;
}

/** 建连接器（不立即连接：首次 `get()` 才探测）。 */
export function createRedisConnector(
  options: RedisConnectorOptions,
): RedisConnector {
  const warn =
    options.onUnavailable ??
    ((message: string) => process.stderr.write(`${message}\n`));
  let client: RedisClient | undefined;
  let lastFailureAt: number | undefined;
  let degraded = false;

  const markUnavailable = (reason: string): undefined => {
    lastFailureAt = Date.now();
    if (!degraded) {
      degraded = true;
      warn(
        `[c-sync] warn: Redis 不可用（${options.redisUrl}）：${reason}；只服务进程内资源`,
      );
    }
    return undefined;
  };

  const disconnect = async (target: RedisClient): Promise<void> => {
    try {
      if (target.isOpen) await target.close();
      else target.destroy();
    } catch {
      // Closing a half-open socket is best effort.
    }
  };

  const connectOnce = async (): Promise<RedisClient | undefined> => {
    const fresh = createClient({
      url: options.redisUrl,
      socket: {
        connectTimeout: options.connectTimeoutMs,
        reconnectStrategy: false,
      },
    });
    // Keep driver errors local: an unhandled 'error' event would take down the host.
    fresh.on("error", () => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), options.connectTimeoutMs);
      timer.unref?.();
    });
    try {
      const outcome = await Promise.race([fresh.connect(), timeout]);
      if (outcome === "timeout") {
        await disconnect(fresh);
        return markUnavailable(`连接探测超时（${options.connectTimeoutMs}ms）`);
      }
      client = fresh;
      degraded = false;
      lastFailureAt = undefined;
      return fresh;
    } catch (error) {
      await disconnect(fresh);
      return markUnavailable(String(error));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  return {
    async get() {
      if (client !== undefined && client.isOpen) return client;
      if (
        lastFailureAt !== undefined &&
        Date.now() - lastFailureAt < options.retryIntervalMs
      ) {
        return undefined;
      }
      return connectOnce();
    },
    isAvailable() {
      return client !== undefined && client.isOpen;
    },
    async close() {
      const target = client;
      client = undefined;
      if (target !== undefined) await disconnect(target);
    },
  };
}
