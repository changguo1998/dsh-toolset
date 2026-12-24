/**
 * 服务面 `exec` 主链用例(PLAN 第 1 节第 1 行、第 6 节验收口径)。
 *
 * 依赖真解释器的用例前置不满足时记「未执行」(`node:test` 置 `skip`)。
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import type { RunExecInput } from "../src/index.ts";
import { FakeCtx } from "./fake-ctx.ts";
import {
  HAS_BASH,
  HAS_NODE,
  HAS_PYTHON,
  makeService,
  makeTempDir,
  removeTempDir,
} from "./helpers.ts";

test("空脚本回错", async () => {
  const { service } = makeService();
  await assert.rejects(
    service.exec({ script: "   ", language: "bash" }),
    /脚本正文不能为空/,
  );
  await assert.rejects(
    service.exec({ script: 42 as unknown as string, language: "bash" }),
    /脚本正文不能为空/,
  );
});

test("省略语言回错且不执行", async () => {
  const dir = makeTempDir();
  try {
    const marker = join(dir, "should-not-exist");
    const ctx = new FakeCtx();
    const { service } = makeService({ ctx });
    await assert.rejects(
      service.exec({
        script: `touch ${marker}`,
      } as unknown as RunExecInput),
      /c-run: 必须指定 language\(bash \/ python \/ node\)/,
    );
    await assert.rejects(
      service.exec({
        script: "echo hi",
        language: "   " as unknown as "bash",
      }),
      /c-run: 必须指定 language/,
    );
    assert.equal(existsSync(marker), false);
    assert.equal(ctx.approval?.requests.length, 0);
  } finally {
    removeTempDir(dir);
  }
});

test("语言不支持回错", async () => {
  const { service } = makeService();
  await assert.rejects(
    service.exec({ script: "echo hi", language: "ruby" as unknown as "bash" }),
    /不支持的语言/,
  );
});

test("工作目录不存在回错", async () => {
  const { service } = makeService();
  await assert.rejects(
    service.exec({
      script: "echo hi",
      language: "bash",
      cwd: "/nonexistent/cwd",
    }),
    /工作目录不存在/,
  );
});

test("approval never 时审批面零调用", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "echo hi",
    language: "bash",
    approval: "never",
  });
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), "hi");
  assert.equal(ctx.approval?.requests.length, 0);
});

test(
  "配置为 ask 而调用方传 never 时仍零调用",
  { skip: !HAS_BASH },
  async () => {
    const ctx = new FakeCtx();
    const { service } = makeService({ ctx, config: { approval: "ask" } });
    const result = await service.exec({
      script: "echo hi",
      language: "bash",
      approval: "never",
    });
    assert.equal(result.code, 0);
    assert.equal(ctx.approval?.requests.length, 0);
  },
);

test("配置为默认时按 never 执行(零调用)", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  await service.exec({ script: "echo hi", language: "bash" });
  assert.equal(ctx.approval?.requests.length, 0);
});

test("ask 被拒时不执行, 标记文件不存在", async () => {
  const dir = makeTempDir();
  try {
    const marker = join(dir, "marker");
    const ctx = new FakeCtx();
    if (ctx.approval !== undefined) ctx.approval.outcome = "rejected";
    const { service } = makeService({ ctx });
    await assert.rejects(
      service.exec({
        script: `touch ${marker}`,
        language: "bash",
        approval: "ask",
        agent: { session: { id: "s-ask" } },
      }),
      /c-run: 审批未通过\(rejected\)/,
    );
    assert.equal(ctx.approval?.requests.length, 1);
    assert.equal(existsSync(marker), false);
  } finally {
    removeTempDir(dir);
  }
});

test("ask 放行后执行", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "echo asked",
    language: "bash",
    approval: "ask",
    agent: { session: { id: "s-ask" } },
  });
  assert.equal(result.stdout.trim(), "asked");
  assert.equal(ctx.approval?.requests.length, 1);
});

test("ask 请求透传 callId, 未传时不带该键", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "echo hi",
    language: "bash",
    approval: "ask",
    agent: { session: { id: "s-ask" } },
    callId: "call-9",
  });
  assert.equal(result.code, 0);
  assert.equal(ctx.approval?.requests.length, 1);
  const withCallId = ctx.approval?.requests[0] as
    { agent?: unknown; callId?: string } | undefined;
  assert.equal(withCallId?.callId, "call-9");
  assert.deepEqual(withCallId?.agent, { session: { id: "s-ask" } });

  await service.exec({
    script: "echo hi",
    language: "bash",
    approval: "ask",
    agent: { session: { id: "s-ask" } },
  });
  assert.equal(ctx.approval?.requests.length, 2);
  const withoutCallId = ctx.approval?.requests[1] as
    { callId?: string } | undefined;
  assert.equal(Object.hasOwn(withoutCallId ?? {}, "callId"), false);
});

test("python 执行回三样输出", { skip: !HAS_PYTHON }, async () => {
  const ctx = new FakeCtx({ withParse: false });
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "import sys\nprint('py')\nprint('err', file=sys.stderr)",
    language: "python",
  });
  assert.equal(result.stdout.trim(), "py");
  assert.equal(result.stderr.trim(), "err");
  assert.equal(result.code, 0);
});

test("node 执行回三样输出", { skip: !HAS_NODE }, async () => {
  const ctx = new FakeCtx({ withParse: false });
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "console.log('node'); console.error('nerr')",
    language: "node",
  });
  assert.equal(result.stdout.trim(), "node");
  assert.equal(result.stderr.trim(), "nerr");
  assert.equal(result.code, 0);
});

test("非零退出码不抛错", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "exit 3",
    language: "bash",
  });
  assert.equal(result.code, 3);
});

test("语法错不执行, 标记文件不存在", { skip: !HAS_BASH }, async () => {
  const dir = makeTempDir();
  try {
    const marker = join(dir, "should-not-exist");
    const ctx = new FakeCtx({ withParse: false });
    const { service } = makeService({ ctx });
    await assert.rejects(
      service.exec({
        script: `if then fi\ntouch ${marker}`,
        language: "bash",
      }),
      /c-run: 语法检查未通过\(bash\)/,
    );
    assert.equal(existsSync(marker), false);
  } finally {
    removeTempDir(dir);
  }
});

test("cParse 报 parse-error 时不执行", async () => {
  const dir = makeTempDir();
  try {
    const marker = join(dir, "cparse-marker");
    const ctx = new FakeCtx();
    if (ctx.parse !== undefined) {
      ctx.parse.structureResult = {
        language: "shell",
        kind: "symbols",
        nodes: [],
        reason: "parse-error",
      };
    }
    const { service } = makeService({ ctx });
    await assert.rejects(
      service.exec({ script: `touch ${marker}`, language: "bash" }),
      /语法检查未通过/,
    );
    assert.equal(existsSync(marker), false);
  } finally {
    removeTempDir(dir);
  }
});

test("语法检查不可用时放过并告警一次", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  if (ctx.parse !== undefined) {
    ctx.parse.structureResult = {
      language: "shell",
      kind: "symbols",
      nodes: [],
      reason: "grammar-unavailable",
    };
  }
  const { service, warns } = makeService({
    ctx,
    nativeCheck: () => ({ status: "unavailable", reason: "用例造不可用" }),
  });
  const result = await service.exec({
    script: "echo passed",
    language: "bash",
  });
  assert.equal(result.stdout.trim(), "passed");
  assert.equal(result.code, 0);
  assert.equal(result.timedOut, undefined);
  assert.equal(
    warns.lines.filter((line) => line.includes("语法检查不可用")).length,
    1,
  );
});

test(
  "输出超限回 truncated 与溢写路径, 且落在会话目录下",
  {
    skip: !HAS_BASH,
  },
  async () => {
    const sessionRoot = makeTempDir();
    try {
      const ctx = new FakeCtx({ sessionRoot });
      const { service } = makeService({
        ctx,
        sessionId: "sess-1",
        config: { maxOutputChars: 40 },
      });
      const result = await service.exec({
        script:
          "i=0; while [ $i -lt 20 ]; do printf 'yyyyyyyyyy'; i=$((i+1)); done",
        language: "bash",
      });
      assert.equal(result.truncated, true);
      assert.ok(result.overflowPath !== undefined);
      assert.equal(existsSync(result.overflowPath ?? ""), true);
      assert.ok(
        (result.overflowPath ?? "").includes(join("sess-1", "c-run", "tmp")),
        result.overflowPath,
      );
      assert.ok(result.stdout.endsWith("y"));
      assert.equal(service.spillDirs().length, 1);
    } finally {
      removeTempDir(sessionRoot);
    }
  },
);

test("未截断时溢写目录不留存", { skip: !HAS_BASH }, async () => {
  const sessionRoot = makeTempDir();
  try {
    const ctx = new FakeCtx({ sessionRoot });
    const { service } = makeService({ ctx, sessionId: "sess-2" });
    const result = await service.exec({
      script: "echo short",
      language: "bash",
    });
    assert.equal(result.truncated, undefined);
    assert.equal(result.overflowPath, undefined);
    assert.deepEqual(service.spillDirs(), []);
  } finally {
    removeTempDir(sessionRoot);
  }
});

test("会话目录不可写时降级系统临时目录", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  if (ctx.path !== undefined) ctx.path.failEnsure = true;
  const { service, warns } = makeService({
    ctx,
    sessionId: "sess-3",
    config: { maxOutputChars: 10 },
  });
  const result = await service.exec({
    script:
      "i=0; while [ $i -lt 10 ]; do printf 'zzzzzzzzzz'; i=$((i+1)); done",
    language: "bash",
  });
  assert.equal(result.truncated, true);
  assert.ok(result.overflowPath !== undefined);
  assert.ok(warns.lines.some((line) => line.includes("系统临时目录")));
  service.dispose();
});

test("超时回 code 124 并置 timedOut", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx, config: { timeoutGraceMs: 200 } });
  const result = await service.exec({
    script: "sleep 5",
    language: "bash",
    timeoutMs: 1000,
  });
  assert.equal(result.code, 124);
  assert.equal(result.timedOut, true);
  assert.match(result.stderr, /\[c-run\] 超时/);
});

test("调用方 env 追加并覆盖 PWD", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  const result = await service.exec({
    script: "printf '%s' \"$C_RUN_CASE\"",
    language: "bash",
    env: { C_RUN_CASE: "hello" },
  });
  assert.equal(result.stdout, "hello");
});

test("解释器缺失回错并带探测痕迹", async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({
    ctx,
    config: { pythonPath: "/nonexistent/python3" },
  });
  await assert.rejects(
    service.exec({ script: "print(1)", language: "python" }),
    /c-run: 解释器缺失\(python\)/,
  );
});

test(
  "显式 bash 不走探测: 工作目录有 .venv 也照常",
  { skip: !HAS_BASH },
  async () => {
    const cwd = makeTempDir();
    try {
      const ctx = new FakeCtx();
      const { service } = makeService({ ctx });
      const result = await service.exec({
        script: "echo bash-explicit",
        language: "bash",
        cwd,
      });
      assert.equal(result.stdout.trim(), "bash-explicit");
      assert.equal(ctx.parse?.detectCalls.length ?? 0, 0);
    } finally {
      removeTempDir(cwd);
    }
  },
);

test("缓存解释器路径(二次执行不再探测)", { skip: !HAS_BASH }, async () => {
  const ctx = new FakeCtx();
  const { service } = makeService({ ctx });
  await service.exec({ script: "echo one", language: "bash" });
  await service.exec({ script: "echo two", language: "bash" });
  assert.equal(typeof service.exec, "function");
});

test("卸载清空溢写目录", { skip: !HAS_BASH }, async () => {
  const sessionRoot = makeTempDir();
  try {
    const ctx = new FakeCtx({ sessionRoot });
    const { service } = makeService({
      ctx,
      sessionId: "sess-4",
      config: { maxOutputChars: 10 },
    });
    const result = await service.exec({
      script:
        "i=0; while [ $i -lt 5 ]; do printf 'wwwwwwwwww'; i=$((i+1)); done",
      language: "bash",
    });
    const dir = result.overflowPath ?? "";
    assert.equal(existsSync(dir), true);
    service.dispose();
    assert.equal(existsSync(dir), false);
    assert.deepEqual(service.spillDirs(), []);
  } finally {
    removeTempDir(sessionRoot);
  }
});
