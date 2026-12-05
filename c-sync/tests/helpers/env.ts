/**
 * 用例公共环境：Redis 地址、可达性探测与每次用例独立的键前缀。
 *
 * 职责: 给各用例提供同一专用实例地址与互不干扰的键前缀, 并在结尾清理自己写入的键。
 * 边界: 不建服务面（各用例自建）, 不依赖宿主。
 */

import { createClient } from "redis";

/** 用例使用的 Redis 地址（与缺省一致：专用实例）。 */
export const TEST_REDIS_URL =
  process.env["CSYNC_TEST_REDIS_URL"] ?? "redis://127.0.0.1:6379/0";

/** 每次运行 / 每个用例独立的前缀, 避免并行用例互相看到对方的键。 */
export function uniquePrefix(label: string): string {
  return `dshtoolset:csync:test:${label}:${process.pid.toString(36)}${Date.now().toString(36)}:`;
}

/** 探测 Redis 是否可达（回 PONG 才算）。 */
export async function redisReachable(url = TEST_REDIS_URL): Promise<boolean> {
  const client = createClient({
    url,
    socket: { connectTimeout: 500, reconnectStrategy: false },
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const reply = await client.ping();
    await client.close();
    return reply === "PONG";
  } catch {
    try {
      client.destroy();
    } catch {
      // ignore
    }
    return false;
  }
}

/** 删除某前缀下的全部键（用例收尾用）。 */
export async function clearPrefix(
  prefix: string,
  url = TEST_REDIS_URL,
): Promise<void> {
  const client = createClient({
    url,
    socket: { connectTimeout: 500, reconnectStrategy: false },
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const keys: string[] = [];
    for await (const batch of client.scanIterator({
      MATCH: `${prefix}*`,
      COUNT: 200,
    })) {
      keys.push(...batch);
    }
    if (keys.length > 0) await client.del(keys);
  } catch {
    // Cleanup is best effort: a missing Redis means nothing was written.
  } finally {
    try {
      await client.close();
    } catch {
      client.destroy();
    }
  }
}
