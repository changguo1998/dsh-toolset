/**
 * 跨进程用例的子进程：装一套真 cSync + cChannel, 等父进程指令收发。
 *
 * 职责: 供 `live.test.ts` 起第二个进程 —— 用自己的 cSync 服务面（真 Redis、同一键前缀）
 *   与自己的会话 id 装配 c-channel, 上报别名后待命; 收 `receive` 指令回一次收件箱,
 *   收 `exit` 指令卸载退出。
 * 边界: 只服务本包用例; 不建宿主 ctx（c-channel 的装配面按注入的假 ctx 提供服务面）。
 * 协议: 逐行 JSON —— 子进程出 `{type:"ready", sessionId, alias}` / `{type:"inbox", messages}`;
 *   父进程入 `"receive"` / `"exit"`。
 */

import { createInterface } from "node:readline";

import { createCSyncService } from "@dsh-toolset/c-sync";

import { CChannelService } from "../../src/service.ts";
import { resolveConfig } from "../../src/config.ts";

const redisUrl =
  process.env["CCHANNEL_REDIS_URL"] ?? "redis://127.0.0.1:6379/0";
const keyPrefix = process.env["CCHANNEL_KEY_PREFIX"] ?? "c-channel/live/";
const sessionId = process.env["CCHANNEL_SESSION_ID"] ?? "s-peer";

const sync = createCSyncService(
  { redisUrl, keyPrefix, pollIntervalMs: 20 },
  { warn: (message) => process.stderr.write(`${message}\n`) },
);
const service = new CChannelService({
  config: resolveConfig({ sessionId, keyPrefix }),
  warn: (message) => process.stderr.write(`${message}\n`),
  warnOnce: (_key, message) => process.stderr.write(`${message}\n`),
  getSync: () => sync,
  getSessions: () => undefined,
});

/** 向父进程写一行 JSON。 */
function emit(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const alias = await sync.report(sessionId);
service.start();
emit({ type: "ready", sessionId, alias });

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const command = line.trim();
  if (command === "receive") {
    void service.receive().then(
      (messages) => emit({ type: "inbox", messages }),
      (error: unknown) =>
        emit({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
    );
    return;
  }
  if (command === "exit") {
    void (async () => {
      await service.dispose();
      await sync.aliasClear({ sessionId });
      await sync.dispose();
      lines.close();
      process.exit(0);
    })();
  }
});
