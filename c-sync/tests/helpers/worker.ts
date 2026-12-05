/**
 * 两进程联调的 worker（子进程侧）。
 *
 * 职责: 按场景起一个独立进程, 只经 `cSync` 服务面操作共享 Redis; 每步结果以 JSON 行写到 stdout,
 * 后续动作由父进程经 stdin 逐行下发（`wake` / `release` / `exit`）。
 * 边界: 不 `import` 用例文件; 只做一件事 —— 把「另一个进程」的动作跑出来。
 */

import { createInterface } from "node:readline";

import { createCSyncService } from "../../src/service.ts";
import type { SyncHandle } from "../../src/types.ts";

const scenario = process.argv[2] ?? "";
const redisUrl = process.env["CSYNC_TEST_URL"] ?? "redis://127.0.0.1:6379/0";
const keyPrefix =
  process.env["CSYNC_TEST_PREFIX"] ?? "dshtoolset:csync:test:worker:";
const leaseMs = Number(process.env["CSYNC_TEST_LEASE_MS"] ?? "300");

function emit(step: string, data: Record<string, unknown> = {}): void {
  process.stdout.write(`${JSON.stringify({ step, data })}\n`);
}

const service = createCSyncService(
  { redisUrl, keyPrefix, pollIntervalMs: 10 },
  { warn: (message) => emit("warn", { message }) },
);

const reader = createInterface({ input: process.stdin });

function nextCommand(): Promise<string> {
  return new Promise((resolve) => {
    reader.once("line", (line: string) => resolve(line.trim()));
  });
}

/** 回收句柄的场景：登记 / 释放。 */
async function runRegisterSession(): Promise<
  (command: string) => Promise<void>
> {
  const handle = await service.register({
    kind: "session",
    key: "sess-A",
    owner: "proc-A",
    ttlMs: 60_000,
  });
  emit("registered", {
    handleId: handle.id,
    key: handle.key,
    owner: handle.owner,
    expiresAt: handle.expiresAt ?? null,
  });
  return async (command) => {
    if (command === "release") {
      await service.unregister(handle);
      emit("released", { handleId: handle.id });
    }
  };
}

/** 排队场景：先领一个号, 再由父进程下发 wake 归还号位。 */
async function runHoldTicket(): Promise<(command: string) => Promise<void>> {
  const handle: SyncHandle = await service.register({
    kind: "queue",
    key: "job",
    owner: "proc-A",
    capacity: 1,
  });
  const started = Date.now();
  const tickets = await service.allocate(handle, 1, 5_000);
  emit("allocated", {
    tickets,
    waitedMs: Date.now() - started,
    handleId: handle.id,
  });
  return async (command) => {
    if (command === "wake") {
      await service.wake(handle, { from: "proc-A" });
      emit("woken", { at: Date.now() });
    }
  };
}

/** 等号场景：容量被另一进程占满, 只等到 wake 才能领号。 */
async function runWaitTicket(): Promise<(command: string) => Promise<void>> {
  const handle = await service.register({
    kind: "queue",
    key: "job",
    owner: "proc-B",
    capacity: 1,
  });
  emit("enqueuing", { handleId: handle.id });
  const started = Date.now();
  const tickets = await service.allocate(handle, 1, 10_000);
  emit("allocated", {
    tickets,
    waitedMs: Date.now() - started,
    handleId: handle.id,
  });
  return async (command) => {
    if (command === "wake") {
      await service.wake(handle, { from: "proc-B" });
      emit("woken", { at: Date.now() });
    }
  };
}

/** 持锁场景：取一次租约且不续期, 由父进程观察到期。 */
async function runLockHold(): Promise<(command: string) => Promise<void>> {
  const lease = await service.exclusive("shared-lock", leaseMs);
  emit("locked", { token: lease.token, key: lease.key });
  return async (command) => {
    if (command === "release") {
      await lease.release();
      emit("released", { token: lease.token });
    }
  };
}

/** 别名场景：上报会话拿别名, 退出时撤销。 */
async function runReportAlias(): Promise<(command: string) => Promise<void>> {
  const alias = await service.report("sess-A");
  emit("reported", { alias, sessionId: "sess-A" });
  return async (command) => {
    if (command === "clear") {
      emit("cleared", {
        count: await service.aliasClear({ sessionId: "sess-A" }),
      });
    }
  };
}

async function main(): Promise<void> {
  const runners: Record<
    string,
    () => Promise<(command: string) => Promise<void>>
  > = {
    "register-session": runRegisterSession,
    "hold-ticket": runHoldTicket,
    "wait-ticket": runWaitTicket,
    "lock-hold": runLockHold,
    "report-alias": runReportAlias,
  };
  const runner = runners[scenario];
  if (runner === undefined) {
    emit("error", { message: `未知场景 ${scenario}` });
    await service.dispose();
    process.exit(2);
  }
  const onCommand = await runner();
  emit("ready", { scenario, pid: process.pid });
  for (;;) {
    const command = await nextCommand();
    if (command === "exit") {
      await service.dispose();
      emit("exit", { scenario });
      process.exit(0);
    }
    if (command !== "") await onCommand(command);
  }
}

await main();
