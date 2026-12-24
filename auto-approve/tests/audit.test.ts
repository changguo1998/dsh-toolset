import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  AUDIT_FILE_NAME,
  AUDIT_KIND,
  createAudit,
  RECENT_LIMIT,
} from "../src/audit.ts";
import type { AuditLine } from "../src/types.ts";
import { createFakeCMemory, createFakeCPath, flush, tempDir } from "./fakes.ts";

function line(overrides: Partial<AuditLine> = {}): AuditLine {
  return {
    t: new Date("2026-10-17T00:00:00.000Z").toISOString(),
    sessionId: "s1",
    callId: "c1",
    toolName: "read",
    outcome: "allowed-once",
    source: "readonly",
    ruleId: "readonly:read",
    mode: "rules",
    fingerprintHash: "hash-1",
    ...overrides,
  };
}

function rowsAt(root: string, sessionId = "s1"): AuditLine[] {
  const text = readFileSync(join(root, sessionId, AUDIT_FILE_NAME), "utf8");
  return text
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row) as AuditLine);
}

interface ProjectWrite {
  level: string;
  category: string;
  key: string;
  text: string;
  tags?: readonly string[];
  sessionId?: string;
}

test("会话那份：经 cPath.ensure 写 <会话目录>/auto-approve-audit.jsonl，字段、recent 与 health 对得上", async () => {
  assert.equal(AUDIT_FILE_NAME, "auto-approve-audit.jsonl");
  assert.equal(AUDIT_KIND, "approval_audit");
  assert.equal(RECENT_LIMIT, 200);

  const root = tempDir();
  const cPath = createFakeCPath(root);
  const warnings: string[] = [];
  const audit = createAudit({
    cPath,
    cMemory: undefined,
    projectEnabled: false,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.sessionUsable(), true);
  const first = line();
  const second = line({
    callId: "c2",
    outcome: "rejected",
    source: "rule",
    ruleId: "deny:bash",
  });
  await audit.write(first);
  await audit.write(second);

  assert.equal(cPath.calls[0], "s1");
  assert.ok(cPath.calls.every((sessionId) => sessionId === "s1"));
  assert.deepEqual(rowsAt(root), [first, second]);

  assert.deepEqual(audit.recent(1), [second]);
  assert.deepEqual(audit.recent(5), [second, first]);

  const health = audit.health();
  assert.equal(health.sessionWritable, true);
  assert.equal(health.sessionLines, 2);
  assert.equal(health.truncated, false);
  assert.equal(health.sessionFilePath, join(root, "s1", AUDIT_FILE_NAME));
  assert.equal(health.projectWritable, false);
  assert.equal(health.projectSkipped, 0);
  assert.deepEqual(warnings, []);

  // health() 返回副本：改返回值不影响内部状态
  health.sessionWritable = false;
  health.sessionLines = 99;
  assert.equal(audit.health().sessionWritable, true);
  assert.equal(audit.health().sessionLines, 2);
});

test("cPath 缺失：创建即降级 + 一次警告（degradedReason 含 cPath），write 不写不记 recent", async () => {
  const root = tempDir();
  const memory = createFakeCMemory();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: undefined,
    cMemory: memory,
    projectEnabled: true,
    maxBytes: 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.sessionUsable(), false);
  const health = audit.health();
  assert.equal(health.sessionWritable, false);
  assert.match(health.degradedReason ?? "", /cPath/);
  assert.equal(health.projectWritable, true);
  assert.equal(health.projectSkipped, 0);
  assert.equal(warnings.length, 1);

  await audit.write(line());
  await flush();
  assert.equal(warnings.length, 1, "只警告一次");
  assert.equal(audit.health().sessionLines, 0);
  assert.equal(audit.health().projectSkipped, 0);
  assert.deepEqual(audit.recent(10), []);
  assert.equal(memory.writes.length, 0);
  assert.equal(existsSync(join(root, "s1", AUDIT_FILE_NAME)), false);
});

test("cPath.ensure 抛错：降级 + 一次警告，不写不记 recent 也不写项目份", async () => {
  const root = tempDir();
  const cPath = createFakeCPath(root, { fail: true });
  const memory = createFakeCMemory();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath,
    cMemory: memory,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.sessionUsable(), true);
  await audit.write(line());
  await flush();

  assert.equal(audit.sessionUsable(), false);
  const health = audit.health();
  assert.equal(health.sessionWritable, false);
  assert.match(health.degradedReason ?? "", /cPath/);
  assert.equal(health.sessionLines, 0);
  assert.equal(health.sessionFilePath, undefined);
  assert.equal(health.projectSkipped, 0);
  assert.equal(memory.writes.length, 0, "会话份失败时不写项目份");
  assert.deepEqual(audit.recent(10), [], "会话份失败时不记 recent");
  assert.equal(warnings.length, 1);

  // 降级后再次写入：不重复告警、不再调用 ensure、不记 recent
  await audit.write(line({ callId: "c2" }));
  await flush();
  assert.equal(warnings.length, 1);
  assert.equal(cPath.calls.length, 1);
  assert.deepEqual(audit.recent(10), []);
  assert.equal(memory.writes.length, 0);
});

test("达上限：保留最近一半并写 truncated marker，最新记录仍在", async () => {
  const root = tempDir();
  const cPath = createFakeCPath(root);
  const dir = await cPath.ensure("s1");
  const file = join(dir, AUDIT_FILE_NAME);
  const seeded = [0, 1, 2, 3].map((index) =>
    JSON.stringify(line({ callId: `old-${index}` })),
  );
  writeFileSync(file, `${seeded.join("\n")}\n`, "utf8");

  const audit = createAudit({
    cPath,
    cMemory: undefined,
    projectEnabled: false,
    maxBytes: 10,
    warn: () => {},
  });
  await audit.write(line({ callId: "new" }));

  const rawRows = readFileSync(file, "utf8").trim().split("\n");
  const marker = JSON.parse(rawRows[0] ?? "{}") as {
    t?: string;
    truncated?: boolean;
    keptLines?: number;
  };
  assert.equal(marker.truncated, true);
  assert.equal(typeof marker.t, "string");
  assert.equal(marker.keptLines, 2);
  const rest = rawRows.slice(1).map((row) => JSON.parse(row) as AuditLine);
  assert.deepEqual(
    rest.map((row) => row.callId),
    ["old-2", "old-3", "new"],
  );
  assert.equal(audit.health().truncated, true);
  assert.equal(audit.health().sessionLines, 1, "只计本进程写入行数");
  assert.deepEqual(
    audit.recent(5).map((row) => row.callId),
    ["new"],
  );
});

test("连续写入达上限：截断后最新记录仍在，保留最近一段", async () => {
  const root = tempDir();
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: undefined,
    projectEnabled: false,
    maxBytes: 300,
    warn: () => {},
  });
  for (let index = 0; index < 6; index += 1) {
    await audit.write(
      line({
        callId: `c${index}`,
        toolName: `tool-${index}-${"x".repeat(60)}`,
      }),
    );
  }
  const rawRows = readFileSync(join(root, "s1", AUDIT_FILE_NAME), "utf8")
    .trim()
    .split("\n");
  const marker = JSON.parse(rawRows[0] ?? "{}") as {
    truncated?: boolean;
    keptLines?: number;
  };
  assert.equal(marker.truncated, true);
  const kept = rawRows.slice(1, -1).map((row) => JSON.parse(row) as AuditLine);
  const last = JSON.parse(rawRows[rawRows.length - 1] ?? "{}") as AuditLine;
  assert.equal(last.callId, "c5");
  assert.equal(marker.keptLines, kept.length);
  assert.ok(kept.length > 0);
  const expected = [0, 1, 2, 3, 4]
    .slice(5 - kept.length)
    .map((index) => `c${index}`);
  assert.deepEqual(
    kept.map((row) => row.callId),
    expected,
  );
  assert.equal(audit.health().truncated, true);
  assert.equal(audit.health().sessionLines, 6);
});

test("项目那份：会话写成功后异步写 c-memory P 级 approval_audit，text 同形、key 唯一", async () => {
  const root = tempDir();
  const memory = createFakeCMemory();
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: memory,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: () => {},
  });
  const withCall = line({ callId: "c1", outcome: "allowed-once" });
  const withoutCall: AuditLine = {
    t: "2026-10-17T00:00:01.000Z",
    sessionId: "s1",
    toolName: "bash",
    outcome: "rejected",
    source: "rule",
    ruleId: "deny:bash",
    mode: "rules",
  };
  // 与 withCall 同 callId、同 t：仅靠进程内 seq 区分 key
  const sameFields = line({
    callId: "c1",
    outcome: "rejected",
    source: "rule",
  });
  await audit.write(withCall);
  await audit.write(withoutCall);
  await audit.write(sameFields);
  await flush();

  const writes = memory.writes.map((entry) => entry as ProjectWrite);
  assert.equal(writes.length, 3);
  const sessionRaw = readFileSync(join(root, "s1", AUDIT_FILE_NAME), "utf8")
    .trim()
    .split("\n");
  assert.equal(sessionRaw.length, 3);
  const expectedLines = [withCall, withoutCall, sameFields];
  for (const [index, expected] of expectedLines.entries()) {
    const write = writes[index];
    assert.ok(write, `第 ${index} 条项目写入存在`);
    assert.equal(write.level, "P");
    assert.equal(write.category, "approval_audit");
    assert.equal(write.category, AUDIT_KIND);
    assert.deepEqual(write.tags, ["auto-approve"]);
    assert.equal(write.sessionId, "s1");
    assert.equal(write.text, sessionRaw[index]);
    assert.deepEqual(JSON.parse(write.text), expected);
  }
  const first = writes[0];
  const second = writes[1];
  const third = writes[2];
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  assert.ok(first.key.startsWith("auto-approve:s1:c1:"));
  assert.ok(second.key.startsWith("auto-approve:s1:no-call:"));
  assert.ok(third.key.startsWith("auto-approve:s1:c1:"));
  assert.equal(first.key === third.key, false);
  assert.equal(
    new Set(writes.map((write) => write.key)).size,
    3,
    "key 逐行唯一",
  );
  assert.equal(audit.health().projectWritable, true);
  assert.equal(audit.health().projectSkipped, 0);
});

test(
  "项目那份异步 fire-and-forget：cMemory 未返回时 write 已返回",
  { timeout: 2000 },
  async () => {
    const root = tempDir();
    const pending: unknown[] = [];
    let release: (() => void) | undefined;
    const audit = createAudit({
      cPath: createFakeCPath(root),
      cMemory: {
        write(input) {
          pending.push(input);
          return new Promise<void>((resolve) => {
            release = resolve;
          });
        },
      },
      projectEnabled: true,
      maxBytes: 1024 * 1024,
      warn: () => {},
    });
    await audit.write(line());
    assert.equal(pending.length, 1);
    assert.equal(audit.health().sessionLines, 1);
    assert.equal(audit.health().projectWritable, true);
    assert.equal(audit.health().projectSkipped, 0);
    release?.();
    await flush();
    assert.equal(audit.health().projectSkipped, 0);
  },
);

test("cMemory 缺失且开启项目份：告警一次、只计数不抛、不影响会话份", async () => {
  const root = tempDir();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: undefined,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.health().projectWritable, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cMemory/);

  const first = line();
  const second = line({ callId: "c2" });
  await audit.write(first);
  await audit.write(second);
  await flush();

  assert.equal(audit.sessionUsable(), true);
  const health = audit.health();
  assert.equal(health.sessionLines, 2);
  assert.equal(health.projectWritable, false);
  assert.equal(health.projectSkipped, 2);
  assert.deepEqual(audit.recent(5), [second, first]);
  assert.deepEqual(rowsAt(root), [first, second]);
  assert.equal(warnings.length, 1, "只告警一次");
});

test("cMemory 写入抛错：只计数不抛、projectWritable 转 false、不影响会话份", async () => {
  const root = tempDir();
  const memory = createFakeCMemory({ fail: true });
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: memory,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.health().projectWritable, true);
  const first = line();
  const second = line({ callId: "c2" });
  await audit.write(first);
  await flush();

  let health = audit.health();
  assert.equal(health.projectSkipped, 1);
  assert.equal(health.projectWritable, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cMemory/);
  assert.equal(audit.sessionUsable(), true);
  assert.equal(health.sessionLines, 1);
  assert.equal(memory.writes.length, 0);

  // 失败后跳过后续项目写入（不重试），会话那份照常写
  await audit.write(second);
  await flush();
  health = audit.health();
  assert.equal(health.projectSkipped, 2);
  assert.equal(health.projectWritable, false);
  assert.equal(warnings.length, 1, "只告警一次");
  assert.equal(audit.sessionUsable(), true);
  assert.equal(health.sessionLines, 2);
  assert.deepEqual(rowsAt(root), [first, second]);
  assert.deepEqual(audit.recent(5), [second, first]);
});

test("audit.project: false 时不写项目份、不告警、不计数", async () => {
  const root = tempDir();
  const memory = createFakeCMemory();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: memory,
    projectEnabled: false,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.health().projectWritable, false);
  const row = line();
  await audit.write(row);
  await flush();

  assert.equal(memory.writes.length, 0);
  assert.equal(audit.health().projectSkipped, 0);
  assert.equal(audit.health().projectWritable, false);
  assert.deepEqual(warnings, []);
  assert.deepEqual(rowsAt(root), [row]);

  // cMemory 缺失但项目份关闭：同样不告警、不计数
  const noMemoryWarnings: string[] = [];
  const disabled = createAudit({
    cPath: createFakeCPath(tempDir()),
    cMemory: undefined,
    projectEnabled: false,
    maxBytes: 1024 * 1024,
    warn: (message) => noMemoryWarnings.push(message),
  });
  await disabled.write(row);
  await flush();
  assert.equal(disabled.health().projectWritable, false);
  assert.equal(disabled.health().projectSkipped, 0);
  assert.deepEqual(noMemoryWarnings, []);
});

test("会话份写入失败（ensure 成功但 append 失败）：不写项目份、不记 recent", async () => {
  const root = tempDir();
  const cPath = createFakeCPath(root);
  // 在审计文件位置预置同名目录，使 ensure 成功后 appendFileSync 失败
  mkdirSync(join(root, "s1", AUDIT_FILE_NAME), { recursive: true });
  const memory = createFakeCMemory();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath,
    cMemory: memory,
    projectEnabled: true,
    maxBytes: 16 * 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.sessionUsable(), true);
  await audit.write(line());
  await flush();

  const health = audit.health();
  assert.equal(audit.sessionUsable(), false);
  assert.equal(health.sessionWritable, false);
  assert.match(health.degradedReason ?? "", /写入失败/);
  assert.equal(health.sessionLines, 0);
  assert.equal(health.sessionFilePath, undefined);
  assert.equal(health.projectSkipped, 0);
  assert.equal(memory.writes.length, 0, "会话份失败时不写项目份");
  assert.deepEqual(audit.recent(10), [], "会话份失败时不记 recent");
  assert.equal(warnings.length, 1);

  // 后续写入也不写项目份、不记 recent、不重复告警、不再调用 ensure
  await audit.write(line({ callId: "c2" }));
  await flush();
  assert.equal(warnings.length, 1);
  assert.equal(cPath.calls.length, 1);
  assert.equal(memory.writes.length, 0);
  assert.deepEqual(audit.recent(10), []);
});

test("recent 上限 200（新 → 旧），dispose 清空", async () => {
  const root = tempDir();
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: undefined,
    projectEnabled: false,
    maxBytes: 16 * 1024 * 1024,
    warn: () => {},
  });
  const total = RECENT_LIMIT + 5;
  for (let index = 0; index < total; index += 1) {
    await audit.write(line({ callId: `c${index}` }));
  }
  const recent = audit.recent(RECENT_LIMIT + 10);
  assert.equal(recent.length, RECENT_LIMIT);
  assert.equal(recent[0]?.callId, `c${total - 1}`);
  assert.equal(recent[recent.length - 1]?.callId, `c${total - RECENT_LIMIT}`);
  assert.equal(audit.health().sessionLines, total);

  audit.dispose();
  assert.deepEqual(audit.recent(10), []);
  assert.equal(audit.health().sessionLines, total, "dispose 只清 recent");
});

test("cMemory getter：延迟解析到服务后项目份可用并写入", async () => {
  const root = tempDir();
  const memory = createFakeCMemory();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: () => memory,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.health().projectWritable, true);
  await audit.write(line());
  await flush();
  assert.equal(audit.health().projectWritable, true);
  assert.equal(audit.health().projectSkipped, 0);
  assert.equal(memory.writes.length, 1);
  assert.equal(warnings.length, 0, "延迟解析成功时不告警");
});

test("cMemory getter：首次使用仍缺失时告警一次并跳过项目份", async () => {
  const root = tempDir();
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: () => undefined,
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  assert.equal(audit.health().projectWritable, false);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? "", /cMemory/);
  await audit.write(line());
  await audit.write(line({ callId: "c2" }));
  await flush();
  assert.equal(audit.sessionUsable(), true);
  assert.equal(audit.health().projectWritable, false);
  assert.equal(audit.health().projectSkipped, 2);
  assert.equal(warnings.length, 1, "只告警一次");
});

test("cMemory getter：服务晚到后项目份恢复可用", async () => {
  const root = tempDir();
  const memory = createFakeCMemory();
  let ready = false;
  const warnings: string[] = [];
  const audit = createAudit({
    cPath: createFakeCPath(root),
    cMemory: () => (ready ? memory : undefined),
    projectEnabled: true,
    maxBytes: 1024 * 1024,
    warn: (message) => warnings.push(message),
  });
  await audit.write(line());
  await flush();
  assert.equal(audit.health().projectWritable, false);
  assert.equal(audit.health().projectSkipped, 1);
  assert.equal(memory.writes.length, 0);

  ready = true;
  await audit.write(line({ callId: "c2" }));
  await flush();
  assert.equal(audit.health().projectWritable, true, "服务就绪后恢复可用");
  assert.equal(audit.health().projectSkipped, 1);
  assert.equal(memory.writes.length, 1);
  assert.equal(warnings.length, 1, "仍只告警一次");
});
