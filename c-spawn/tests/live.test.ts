/**
 * 任务 9 用例：真会话联调（外部依赖 herdr 通道）。
 *
 * 前置: socket 在（`HERDR_SOCKET_PATH` 或 `$XDG_CONFIG_HOME/herdr/herdr.sock`）且 herdr CLI
 * 可解析; 不满足时整组跳过并打印 `herdr-channel-missing`（`IMPLEMENTATION.md` 4.3 第 3 条）。
 * 断言: `spawn` 回真 tab id、read 通道能读到该 pane、`kill` 关掉 tab 且本地登记读不到、
 * 重复 `kill` 回明确失败。
 * 边界: cSync 侧的别名断言需要一个真实 cSync 实例, 而本包跨包只允许 `import type`
 * （不产生运行期依赖）, 故真会话用例不建真 cSync（就绪判定与别名回填由假 cSync 的用例守,
 * 见 `service.test.ts` / `ready.test.ts`）; 该差异记入 `PLAN.md` 偏差记录。
 */

import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { CSync } from "@dsh-toolset/c-sync";

import { resolveConfig } from "../src/config.ts";
import { createHerdrChannel } from "../src/herdr.ts";
import { CSpawnService } from "../src/service.ts";

/** 前置缺失时打印并跳过的标记（`TASKS.md` 任务 9）。 */
export const LIVE_SKIP_REASON = "herdr-channel-missing";

/** 非空字符串取值。 */
function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** 按 `PLAN.md` 第 2 节第 2 条的同一口径推导 socket 路径（这里只读环境, 不建连接）。 */
export function liveSocketPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const explicit = nonEmpty(env["HERDR_SOCKET_PATH"]);
  if (explicit !== undefined) return explicit;
  const configHome = nonEmpty(env["XDG_CONFIG_HOME"]);
  const home = nonEmpty(env["HOME"]) ?? homedir();
  return join(configHome === undefined ? join(home, ".config") : configHome, "herdr", "herdr.sock");
}

/** socket 文件存在且是 socket。 */
function isSocket(path: string): boolean {
  try {
    return statSync(path).isSocket();
  } catch {
    return false;
  }
}

/** 最小 cSync 桩: 真会话用例只验 herdr 通道, 不验跨进程上报。 */
function makeSyncStub(): CSync {
  const face = {
    async status() {
      return { resources: [], updatedAt: 0, crossProcess: true };
    },
    async aliasList() {
      return [];
    },
    async aliasClear() {
      return 0;
    },
  };
  return face as unknown as CSync;
}

const socketPath = liveSocketPath();
const resolved = resolveConfig({}, { warn: () => undefined });
const missingReason =
  !isSocket(socketPath)
    ? `socket 不在: ${socketPath}`
    : resolved.herdrBinPath === undefined
      ? "herdr CLI 不可解析（PATH 里没有 herdr）"
      : undefined;
const skip = missingReason === undefined ? false : LIVE_SKIP_REASON;

test("前置: herdr 通道是否就绪", (t) => {
  if (missingReason === undefined) {
    t.diagnostic(`herdr 通道就绪: bin=${String(resolved.herdrBinPath)}, socket=${socketPath}`);
    return;
  }
  process.stdout.write(`${LIVE_SKIP_REASON}: ${missingReason}\n`);
  t.diagnostic(`真会话联调跳过: ${missingReason}`);
});

test(
  "真会话: spawn 拉起后 read 通道可读, kill 关掉 tab 并清本地登记",
  { skip, timeout: 90_000 },
  async () => {
    const channel = createHerdrChannel({
      binPath: resolved.herdrBinPath,
      socketPath: resolved.herdrSocketPath,
      createTimeoutMs: resolved.createTimeoutMs,
      closeTimeoutMs: resolved.closeTimeoutMs,
      socketTimeoutMs: resolved.socketTimeoutMs,
    });
    assert.doesNotThrow(() => channel.assertAvailable());

    const warnings: string[] = [];
    const service = new CSpawnService({
      config: { ...resolved, readyTimeoutMs: 1_000, pollIntervalMs: 250 },
      channel,
      warn: (message) => warnings.push(message),
      getSync: () => makeSyncStub(),
    });

    let tabId: string | undefined;
    try {
      const receipt = await service.spawn({ cwd: process.cwd() });
      tabId = receipt.tabId;
      assert.equal(typeof receipt.tabId, "string");
      assert.ok(receipt.tabId.length > 0, "真拉起应回非空 tab id");

      const record = service.registry.get(receipt.tabId);
      assert.ok(record !== undefined, "拉起后本地登记应能按 tab id 查到");
      assert.equal(record.paneId.length > 0, true);

      // 真 tab 存在: socket 读通道能读到该 pane 的屏幕（含刚跑过的启动命令回显）
      const read = await channel.readPane(record.paneId);
      assert.equal(read.ok, true, read.ok ? "" : read.message);
      if (read.ok) assert.equal(typeof read.read.text, "string");

      await service.kill({ tabId: receipt.tabId });
      tabId = undefined;
      assert.equal(service.registry.get(receipt.tabId), undefined);

      await assert.rejects(service.kill({ tabId: receipt.tabId }), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^c-spawn: /u);
        assert.match(error.message, /反查不到目标会话/u);
        return true;
      });
    } finally {
      // 中途失败时尽力关掉已开的 tab; 关不掉则残留给人工处理（记录进告警）。
      if (tabId !== undefined) {
        try {
          await service.kill({ tabId });
        } catch (error) {
          warnings.push(`清理残留 tab ${tabId} 失败（需人工关闭）: ${String(error)}`);
        }
      }
      service.dispose();
    }
  },
);
