/**
 * 批 1 修复用例：`lived-sessions` 的回执形状必须符合 cCommand 的归一约定。
 *
 * 判据: 回调返回对象只有 `kind` / `text` 两个约定字段，`kind === "success"`，`text` 为正文；
 * 不再带 `ok` / `aliases` 等编外字段（`c-command/src/route.ts` 的归一函数只认
 * `{kind:"success"|"error"}`，其余一律当「返回不合约定」回错误回执）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { buildLivedSessionsCommand } from "../src/command.ts";
import type { CSync, SyncAlias, SyncStatusSnapshot } from "../src/types.ts";

/** 只回固定快照的服务面桩：不连 Redis，专测回执形状。 */
function stubService(): CSync {
  const aliases: readonly SyncAlias[] = [
    { alias: "tui-abcd", sessionId: "sess-1", online: true },
  ];
  const status: SyncStatusSnapshot = {
    resources: [],
    updatedAt: 0,
    crossProcess: false,
  };
  const face = {
    aliasList: async () => aliases,
    status: async () => status,
  };
  return face as unknown as CSync;
}

test("lived-sessions: 回执只有 kind 与 text，kind 为 success", async () => {
  const command = buildLivedSessionsCommand(stubService());
  const receipt = (await command.execute(undefined)) as Record<string, unknown>;
  assert.equal(receipt["kind"], "success");
  assert.equal(typeof receipt["text"], "string");
  assert.deepEqual(Object.keys(receipt).sort(), ["kind", "text"]);
  assert.match(String(receipt["text"]), /^alias +session +state$/m);
  assert.match(String(receipt["text"]), /^tui-abcd +sess-1 +online$/m);
});

test("lived-sessions: 命令名与描述保持稳定", () => {
  const command = buildLivedSessionsCommand(stubService());
  assert.equal(command.name, "lived-sessions");
  assert.ok(command.description.length > 0);
});
