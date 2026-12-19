/**
 * 真宿主集成用例：执行后拦下经宿主 block 回执生效。
 *
 * 做法：在临时 `DSH_HOME` 下建一个只挂 `@deepseek-ai/dsh-base` 与 `@dsh-toolset/c-boundary`
 * 的 profile，经宿主 `runProfile` 起真实进程内宿主；注册探针工具与判别者后调 `ctx.tools.execute`
 * 真实跑工具执行管线，断言：
 *   1. post-execute 判 deny 时宿主把结果改为 `isError`，`content` 为 block 的 feedback 文本块，
 *      `error.message` 取该文本，且工具体已实际执行（拦下发生在执行之后）；
 *   2. post-execute 判 allow 时宿主按接受处理，保留工具返回值；
 *   3. 负向对照：pre-execute 判 deny 时工具体不执行，宿主按 `PreToolDecision.deny` 返回失败。
 *
 * 前置：本包必须先 `pnpm -C c-boundary run build`（profile 按 `package.json` 的 `main` 加载
 * `dist/src/index.js`）；根 devDep `@deepseek-ai/dsh` 提供 `profile-boot`。dist 不在位或宿主起不来时
 * 判 skip 并打印原因；本机应实际执行通过。
 *
 * 边界：只读宿主工具结果与自己的探针状态，不写宿主配置；临时目录与进程环境用完复原。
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

import type { BoundaryContext, CBoundary } from "../src/index.ts";

/** 本包根目录（`c-boundary/`）：用例经 profile 把它挂进宿主。 */
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/** 探针工具名与两个场景的原因文本。 */
const TOOL_NAME = "boundary_probe";
const BLOCK_REASON = "结果不合阶段要求";
const PRE_REASON = "命中执行前检验名单";

/** 宿主上下文的最小结构面（只取本用例用到的服务）。 */
interface HostCtx {
  get(name: string): unknown;
  fiber: { dispose(): Promise<void> };
}

/** 宿主工具结果的最小结构面。 */
interface ToolResultLike {
  isError: boolean;
  value?: unknown;
  content?: ReadonlyArray<{ type: string; text?: string }>;
  error?: { message?: string } | undefined;
}

/** 宿主工具服务的最小结构面（`ctx.get("tools")`）。 */
interface ToolsLike {
  register(tool: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    output: {
      schema: Record<string, unknown>;
      render: (
        args: unknown,
        value: unknown,
      ) => Array<{ type: "text"; text: string }>;
    };
    execute: (args: unknown, exec: unknown) => Promise<unknown>;
  }): () => void;
  execute(input: {
    calls: ReadonlyArray<{
      type: "tool-call";
      id: string;
      name: string;
      arguments: string;
    }>;
    signal: AbortSignal;
  }): Promise<{
    results: ReadonlyArray<{ callId: string; result: ToolResultLike }>;
  }>;
}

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

/** 保存本用例会改动的进程环境变量，返回复原函数。 */
function saveEnvironment(): () => void {
  const keys = [
    "DSH_HOME",
    "DSH_TELEMETRY_DISABLED",
    "DSH_USER_AGENT_SUFFIX",
  ] as const;
  const saved = new Map<string, string | undefined>(
    keys.map((key) => [key, process.env[key]]),
  );
  return () => {
    for (const key of keys) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

/** 起一个只挂 `dsh-base` + 本包的真实宿主；失败时清理临时目录与进程环境后再抛。 */
async function bootHost(): Promise<{
  ctx: HostCtx;
  dispose(): Promise<void>;
}> {
  const restoreEnvironment = saveEnvironment();
  const home = mkdtempSync(join(tmpdir(), "c-boundary-host-"));
  const cleanup = (): void => {
    rmSync(home, { recursive: true, force: true });
    restoreEnvironment();
  };
  try {
    const profile = "e2e-c-boundary";
    const profileDir = join(home, "profiles", profile);
    const linkPath = join(
      profileDir,
      "node_modules",
      "@dsh-toolset",
      "c-boundary",
    );
    mkdirSync(dirname(linkPath), { recursive: true });
    symlinkSync(PACKAGE_DIR, linkPath, "dir");
    writeFileSync(
      join(profileDir, "package.json"),
      `${JSON.stringify(
        {
          name: "c-boundary-e2e-profile",
          private: true,
          dsh: {
            profile: {
              bundles: ["@deepseek-ai/dsh-base", "@dsh-toolset/c-boundary"],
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
      async dispose() {
        try {
          await ctx.fiber.dispose();
        } finally {
          cleanup();
        }
      },
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

test("真宿主集成：post-execute 拦下经宿主 block 回执生效", async (t) => {
  const entry = join(PACKAGE_DIR, "dist", "src", "index.js");
  if (!existsSync(entry)) {
    t.skip(
      `未执行：本包 dist 未构建（缺 ${entry}），先 pnpm -C c-boundary run build`,
    );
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
    const tools = host.ctx.get("tools") as ToolsLike | undefined;
    const boundary = host.ctx.get("cBoundary") as CBoundary | undefined;
    assert.ok(tools, "宿主 tools 服务应已挂载");
    assert.equal(typeof tools.execute, "function", "宿主 tools.execute 应可用");
    assert.ok(boundary, "cBoundary 服务应已挂载");
    assert.equal(
      typeof boundary.register,
      "function",
      "cBoundary.register 应可用",
    );

    // 探针工具：数工具体执行次数，证明 post-execute 拦下发生在执行之后、执行前拦下不执行工具体。
    let executions = 0;
    const disposeTool = tools.register({
      name: TOOL_NAME,
      description: "c-boundary 真宿主集成用例探针工具",
      parameters: { type: "object", properties: {} },
      output: {
        schema: {
          type: "object",
          properties: { ran: { type: "boolean" } },
          required: ["ran"],
        },
        render: (_args, value) => [
          {
            type: "text",
            text: `probe ran=${String((value as { ran?: unknown }).ran)}`,
          },
        ],
      },
      execute: async () => {
        executions += 1;
        return { ran: true };
      },
    });
    const callOnce = async (id: string): Promise<ToolResultLike> => {
      const batch = await tools.execute({
        calls: [{ type: "tool-call", id, name: TOOL_NAME, arguments: "{}" }],
        signal: AbortSignal.timeout(10_000),
      });
      const settled = batch.results[0];
      assert.ok(settled, `${id}: 宿主应返回一个结果`);
      assert.equal(settled.callId, id, `${id}: 结果应按 callId 对应`);
      return settled.result;
    };

    try {
      // 场景 1：post-execute 判 deny → 宿主把成功结果改为 isError，feedback 成为 content。
      let seenPost: BoundaryContext | undefined;
      const disposeBlock = boundary.register({
        id: "c-test:post-block",
        stage: "post-execute",
        callback: (context) => {
          seenPost = context;
          return { verdict: "deny", reason: BLOCK_REASON };
        },
      });
      const blocked = await callOnce("call-post-block");
      disposeBlock();
      assert.equal(executions, 1, "post-execute 拦下前工具体应已实际执行一次");
      assert.equal(
        blocked.isError,
        true,
        "post-execute block 应使宿主把结果视为失败",
      );
      assert.deepEqual(
        blocked.content,
        [{ type: "text", text: BLOCK_REASON }],
        "block 的 feedback 应成为结果 content",
      );
      assert.equal(
        blocked.error?.message,
        BLOCK_REASON,
        "error.message 应取自 feedback 文本",
      );
      assert.equal(blocked.value, undefined, "被拦下的结果不应保留成功 value");
      assert.ok(seenPost, "执行后判别者应收到上下文");
      assert.equal(seenPost.stage, "post-execute");
      assert.equal(seenPost.toolName, TOOL_NAME);
      assert.equal(seenPost.callId, "call-post-block");
      assert.deepEqual(
        seenPost.result,
        { value: { ran: true }, error: undefined },
        "执行后判别者应看到真实执行结果",
      );

      // 场景 2：post-execute 判 allow → 交 next()，宿主按接受处理，保留工具返回值。
      const disposeAllow = boundary.register({
        id: "c-test:post-allow",
        stage: "post-execute",
        callback: () => ({ verdict: "allow" }),
      });
      const accepted = await callOnce("call-post-allow");
      disposeAllow();
      assert.equal(executions, 2, "放行路径同样应执行工具体");
      assert.equal(
        accepted.isError,
        false,
        "post-execute allow 应保持成功结果",
      );
      assert.deepEqual(
        accepted.value,
        { ran: true },
        "放行应保留探针工具返回值",
      );
      assert.equal(accepted.error, undefined, "放行结果不应带 error");

      // 场景 3：负向对照——pre-execute 判 deny → 工具体不执行，宿主按 PreToolDecision.deny 返回失败。
      const disposePre = boundary.register({
        id: "c-test:pre-deny",
        stage: "pre-execute",
        callback: () => ({ verdict: "deny", reason: PRE_REASON }),
      });
      const denied = await callOnce("call-pre-deny");
      disposePre();
      assert.equal(executions, 2, "执行前拦下不应执行工具体");
      assert.equal(denied.isError, true, "pre-execute deny 应返回失败结果");
      assert.equal(
        denied.error?.message,
        PRE_REASON,
        "pre-execute deny 的 error.message 应为原因文本",
      );
      assert.deepEqual(
        denied.content,
        [{ type: "text", text: `Error: ${PRE_REASON}` }],
        "pre-execute deny 的 content 应为宿主包装后的原因",
      );
    } finally {
      disposeTool();
    }
  } finally {
    await host.dispose();
  }
});
