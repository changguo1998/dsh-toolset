/**
 * 服务面用例（`c-path/src/index.ts` 的 `resolve` / `ensure` 与 `apply`）。
 *
 * 判据（`PLAN.md` 第 6 节第 2、4 条）：
 * - 五态：有 `cwd` / 无 `cwd` / `sessions` 缺失 / 会话取不到 / 空 id；
 * - `resolve` 只算不建（调用前后目录都不存在）；
 * - `ensure` 建出 0700、连跑两次幂等、已存在目录也归一到 0700、`cwd` 不存在也不失败；
 * - `apply` 注册服务面（含无 `provide` 时的属性挂载退路）。
 *
 * 边界：全部用假 ctx 与临时目录，不起宿主；真宿主对照见 `c-path/tests/host-parity.test.ts`。
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { apply, CPathService, name, provide } from "../src/index.ts";
import type { CPath } from "../src/index.ts";

/** 假宿主：`sessions` 只在给定时登记；`provide` 把服务写进登记表。 */
interface FakeCtx {
  get(name: string): unknown;
  provide?(name: string, value: unknown): void;
  services: Map<string, unknown>;
}

/** 造一个假 ctx；`sessions` 传 `undefined` 表示该服务缺失。 */
function fakeCtx(sessions?: unknown): FakeCtx {
  const services = new Map<string, unknown>();
  if (sessions !== undefined) services.set("sessions", sessions);
  return {
    services,
    get(name: string) {
      return services.get(name);
    },
    provide(name: string, value: unknown) {
      services.set(name, value);
    },
  };
}

/** 只有 `get` 的会话面：按给定表返回会话（缺省 = 取不到）。 */
function sessionsWith(table: Record<string, { header?: { cwd?: string } }>) {
  return {
    get(sessionId: string) {
      return table[sessionId];
    },
    has(sessionId: string) {
      return Object.prototype.hasOwnProperty.call(table, sessionId);
    },
  };
}

/** 临时 sessions 根；结束后删。 */
async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const base = await mkdtemp(join(tmpdir(), "c-path-service-"));
  try {
    await run(join(base, "sessions"));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

/** 取文件权限位（只比较低 9 位）。 */
async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

test("bundle 条目名与服务面声明", () => {
  assert.equal(name, "c-path");
  assert.deepEqual(provide, ["cPath"]);
});

test("resolve：有 cwd 时等于 root + 项目桶 + 编码 id", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    assert.equal(await service.resolve("s1"), join(root, "--home-x--", "s1"));
  });
});

test("resolve：无 cwd 时落 _no-cwd 桶", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: {} } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    assert.equal(await service.resolve("s1"), join(root, "_no-cwd", "s1"));
  });
});

test("resolve：只算不建（调用前后目录都不存在）", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const dir = await service.resolve("s1");
    assert.equal(existsSync(dir), false, "resolve 不应建目录");
    assert.equal(existsSync(root), false, "resolve 不应建 sessions 根");
    assert.equal(existsSync(join(root, "--home-x--")), false);
  });
});

test("resolve：sessions 缺失时抛明示例外", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx();
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    await assert.rejects(service.resolve("s1"), /宿主 sessions 服务不可用/);
  });
});

test("resolve：会话取不到时抛明示例外", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({}));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    await assert.rejects(service.resolve("missing"), /不在宿主的 sessions 里/);
  });
});

test("resolve / ensure：空会话 id 抛明示例外且不建目录", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({}));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    await assert.rejects(service.resolve(""), /会话 id 不能为空/);
    await assert.rejects(service.ensure(""), /会话 id 不能为空/);
    assert.equal(existsSync(root), false);
  });
});

test("ensure：建出 0700 目录并返回同一路径", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const dir = await service.ensure("s1");
    assert.equal(dir, await service.resolve("s1"));
    assert.equal(existsSync(dir), true);
    assert.equal(await modeOf(dir), 0o700);
  });
});

test("ensure：连跑两次幂等（路径相同、权限不变）", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const first = await service.ensure("s1");
    const firstMode = await modeOf(first);
    const second = await service.ensure("s1");
    assert.equal(second, first);
    assert.equal(await modeOf(second), firstMode);
    assert.equal(firstMode, 0o700);
  });
});

test("ensure：已存在目录也被设为 0700", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const dir = await service.resolve("s1");
    await mkdir(dir, { recursive: true, mode: 0o755 });
    assert.equal(await modeOf(dir), 0o755);
    await service.ensure("s1");
    assert.equal(await modeOf(dir), 0o700);
  });
});

test("ensureDir：任意目录建出 0700、幂等，空路径抛明示例外", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const dir = join(root, "external", "memory");
    assert.equal(await service.ensureDir(dir), dir);
    assert.equal(existsSync(dir), true);
    assert.equal(await modeOf(dir), 0o700);
    // 连跑两次幂等：权限与路径不变
    assert.equal(await service.ensureDir(dir), dir);
    assert.equal(await modeOf(dir), 0o700);
    await assert.rejects(service.ensureDir(""), /目录路径不能为空/);
  });
});

test("ensure：_no-cwd 桶可建出且权限 0700", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: {} } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    const dir = await service.ensure("s1");
    assert.equal(dir, join(root, "_no-cwd", "s1"));
    assert.equal(await modeOf(dir), 0o700);
  });
});

test("ensure：cwd 指向不存在的目录也不失败（本包不探盘）", async () => {
  await withRoot(async (root) => {
    const ghost = "/nonexistent/c-path-ghost";
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: ghost } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    assert.equal(existsSync(ghost), false);
    const dir = await service.ensure("s1");
    assert.equal(existsSync(dir), true);
    assert.equal(await modeOf(dir), 0o700);
  });
});

test("apply：有 provide 时把服务挂进 ctx", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    assert.equal(typeof service.resolve, "function");
    assert.equal(typeof service.ensure, "function");
  });
});

test("apply：无 provide 时退回属性挂载", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: { cwd: "/home/x" } } }));
    const bare = { get: ctx.get } as unknown as Record<string, unknown>;
    apply(bare, { root });
    const service = bare["cPath"] as CPath;
    assert.equal(typeof service.resolve, "function");
  });
});

test("apply：ctx 非对象时告警且不抛错", async () => {
  const writes: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    writes.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    apply(null);
    apply(42);
  } finally {
    process.stderr.write = original;
  }
  assert.equal(writes.length, 2);
  assert.match(writes[0] ?? "", /cPath 未注册/);
});

test("CPathService：构造期归一 root，实例可直接用", async () => {
  await withRoot(async (root) => {
    const service = new CPathService(root, {
      get: () => sessionsWith({ s1: { header: { cwd: "/p" } } }),
    });
    assert.equal(await service.resolve("s1"), join(root, "--p--", "s1"));
  });
});

test("projectCwd：有 cwd 时原样返回项目工作目录", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(
      sessionsWith({ s1: { header: { cwd: "/home/x/proj" } } }),
    );
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    assert.equal(await service.projectCwd("s1"), "/home/x/proj");
  });
});

test("projectCwd：无 cwd 时抛明示例外，不回落到 _no-cwd 桶", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(sessionsWith({ s1: { header: {} } }));
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    await assert.rejects(
      service.projectCwd("s1"),
      /没有 header.cwd.*不回落到 _no-cwd 桶/,
    );
  });
});

test("projectCwd：空 id / sessions 缺失 / 会话取不到各抛明示例外", async () => {
  await withRoot(async (root) => {
    const missingSessions = fakeCtx();
    apply(missingSessions, { root });
    const noSessions = missingSessions.services.get("cPath") as CPath;
    await assert.rejects(
      noSessions.projectCwd("s1"),
      /宿主 sessions 服务不可用/,
    );

    const ctx = fakeCtx(sessionsWith({}));
    apply(ctx, { root: join(root, "b") });
    const service = ctx.services.get("cPath") as CPath;
    await assert.rejects(service.projectCwd(""), /会话 id 不能为空/);
    await assert.rejects(
      service.projectCwd("missing"),
      /不在宿主的 sessions 里/,
    );
  });
});

test("projectCwd：只算不建（不写盘、不建 sessions 根）", async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx(
      sessionsWith({ s1: { header: { cwd: "/home/x/proj" } } }),
    );
    apply(ctx, { root });
    const service = ctx.services.get("cPath") as CPath;
    await service.projectCwd("s1");
    assert.equal(existsSync(root), false);
  });
});
