/**
 * 真宿主对照用例（批次表第 1 行判据）。
 *
 * 做法：在临时 `DSH_HOME` 下建一个 profile（`@deepseek-ai/dsh-base` + 本包），经宿主
 * `runProfile` 起真实进程内宿主；用宿主 `sessions` 建若干会话（不同 `header.cwd`），把会话落盘后
 * 取 `sessionPersistence.stat(id).location.path`，断言其所在目录等于本包 `resolve(id)`。
 *
 * 前置：本包必须先 `npm run build`（profile 按 `package.json` 的 `main` 加载 `dist/src/index.js`）；
 * `dist` 不在位或宿主起不来时判 skip 并打印原因，全 skip 按「未执行」记（`TASKS.md` 第 7 项）。
 *
 * 边界：本用例只读宿主的路径事实，不写宿主的配置；临时目录用完即删。
 */

import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/** 本包根目录（`c-path/`）：用例经 profile 把它挂进宿主。 */
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/** 宿主上下文的最小结构面（只取本用例用到的服务）。 */
interface HostCtx {
  get(name: string): unknown;
  fiber: { dispose(): Promise<void> };
}

/** 一组受测会话：显式 cwd、非 ASCII cwd、无 cwd（宿主的 `_no-cwd` 桶）。 */
const CASES: ReadonlyArray<{ id: string; cwd?: string }> = [
  { id: "parity-plain", cwd: "/tmp/c-path-parity/project" },
  { id: "parity-non-ascii", cwd: "/tmp/c-path-parity/中文 目录" },
  { id: "parity-no-cwd" },
];

/** 进程环境快照（测试不读 `.env`；宿主 `runProfile` 只经 `process` 源取值）。 */
function processEnvironment(): {
  get(name: string): { value: string; source: "process" } | undefined;
  getFrom(
    name: string,
    sources: readonly string[],
  ): { value: string; source: "process" } | undefined;
} {
  const get = (name: string) => {
    const value = process.env[name];
    return value === undefined
      ? undefined
      : { value, source: "process" as const };
  };
  return {
    get,
    getFrom: (name, sources) =>
      sources.includes("process") ? get(name) : undefined,
  };
}

/** 起一个只挂 `dsh-base` + 本包的真实宿主；调用方负责 `dispose()`。 */
async function bootHost(): Promise<{
  ctx: HostCtx;
  home: string;
  profile: string;
  dispose(): Promise<void>;
}> {
  const home = mkdtempSync(join(tmpdir(), "c-path-host-"));
  const profile = "e2e-c-path";
  const profileDir = join(home, "profiles", profile);
  const linkPath = join(profileDir, "node_modules", "@dsh-toolset", "c-path");
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(PACKAGE_DIR, linkPath, "dir");
  writeFileSync(
    join(profileDir, "package.json"),
    `${JSON.stringify(
      {
        name: "c-path-e2e-profile",
        private: true,
        dsh: {
          profile: {
            bundles: ["@deepseek-ai/dsh-base", "@dsh-toolset/c-path"],
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  process.env.DSH_HOME = home;
  process.env.DSH_TELEMETRY_DISABLED = "1";
  // 变量式 specifier：宿主包不在本包 `node_modules` 里，运行时从仓库根解析，类型面按 unknown 处理。
  const specifier = "@deepseek-ai/dsh/profile-boot";
  const boot = (await import(specifier)) as {
    runProfile(options: {
      environment: unknown;
      profile: string;
      patchFiles: string[];
      args: string[];
    }): Promise<{ ctx: HostCtx }>;
  };
  const { ctx } = await boot.runProfile({
    environment: processEnvironment(),
    profile,
    patchFiles: [],
    args: [],
  });
  return {
    ctx,
    home,
    profile,
    async dispose() {
      await ctx.fiber.dispose();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

/**
 * 等宿主把会话物化落盘并给出 `location.path`（落盘是异步的，不固定 sleep）。
 * 超时即按「未落盘」失败 —— 不静默兜底。
 */
async function waitForLocation(
  persistence: {
    stat(id: string): Promise<{ location?: { path: string } } | undefined>;
  },
  sessionId: string,
  timeoutMs = 5_000,
): Promise<{ location?: { path: string } } | undefined> {
  const started = Date.now();
  let snapshot = await persistence.stat(sessionId);
  while (snapshot?.location?.path === undefined) {
    if (Date.now() - started > timeoutMs) return snapshot;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    snapshot = await persistence.stat(sessionId);
  }
  return snapshot;
}

test("真宿主对照：宿主会话目录 = cPath.resolve", async (t) => {
  const entry = join(PACKAGE_DIR, "dist", "src", "index.js");
  if (!existsSync(entry)) {
    t.skip(`未执行：本包 dist 未构建（缺 ${entry}），先 npm run build`);
    return;
  }
  let host: Awaited<ReturnType<typeof bootHost>>;
  try {
    host = await bootHost();
  } catch (error) {
    t.skip(`未执行：真宿主起不来（${String(error)}）`);
    return;
  }
  try {
    // 走真实创建路径：`agents.create` 会让宿主 agent 工厂向 sessionPersistence 取写句柄并物化落盘。
    const agents = host.ctx.get("agents") as {
      create(options: {
        sessionId: string;
        meta?: { cwd?: string };
      }): Promise<{ agent: unknown; dispose(): Promise<void> }>;
    };
    const sessions = host.ctx.get("sessions") as {
      get(id: string): { header: { id: string; cwd?: string } } | undefined;
      flush(session: unknown): Promise<boolean>;
    };
    const persistence = host.ctx.get("sessionPersistence") as {
      stat(id: string): Promise<{ location?: { path: string } } | undefined>;
      flush(): Promise<void>;
    };
    const cPath = host.ctx.get("cPath") as {
      resolve(sessionId: string): Promise<string>;
    };
    assert.equal(typeof cPath?.resolve, "function", "cPath.resolve 应已挂载");

    for (const item of CASES) {
      const handle = await agents.create(
        item.cwd === undefined
          ? { sessionId: item.id }
          : { sessionId: item.id, meta: { cwd: item.cwd } },
      );
      try {
        const session = sessions.get(item.id);
        assert.notEqual(session, undefined, `${item.id}: 会话应进宿主 store`);
        await sessions.flush(session);
        await persistence.flush();
        const snapshot = await waitForLocation(persistence, item.id);
        const path = snapshot?.location?.path;
        assert.equal(
          typeof path,
          "string",
          `${item.id}: 宿主未给出 location.path（会话未落盘）`,
        );
        const hostDir = dirname(path as string);
        const ours = await cPath.resolve(item.id);
        assert.equal(ours, hostDir, `${item.id}: 本包算出的目录应与宿主一致`);
        if (item.cwd !== undefined) {
          // 反向核对：宿主记下的 header.cwd 就是本包解析所用的 cwd（排除「两边都错」）。
          assert.equal(
            sessions.get(item.id)?.header.cwd,
            item.cwd,
            `${item.id}: 宿主 header.cwd 应为用例给定值`,
          );
        } else {
          assert.equal(
            sessions.get(item.id)?.header.cwd,
            undefined,
            `${item.id}: 无 cwd 的会话不应有 header.cwd`,
          );
        }
      } finally {
        await handle.dispose();
      }
    }
  } finally {
    await host.dispose();
  }
});
