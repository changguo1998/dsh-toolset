/**
 * 子进程执行与超时用例(PLAN 第 3 节第 5、6 步、第 7 节第 5 项)。
 *
 * 依赖真解释器的用例前置不满足时记「未执行」(`node:test` 置 `skip`)。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { interpreterArgs } from "../src/languages.ts";
import { SpillStore } from "../src/output.ts";
import { runScript } from "../src/run.ts";
import {
  HAS_BASH,
  HAS_NODE,
  HAS_PYTHON,
  makeTempDir,
  makeWarnLog,
  removeTempDir,
} from "./helpers.ts";

/** 组装一次执行请求的缺省值。 */
function request(overrides: {
  interpreter: string;
  args: readonly string[];
  script: string;
  timeoutMs?: number;
  timeoutGraceMs?: number;
  maxOutputChars?: number;
}) {
  return {
    interpreter: overrides.interpreter,
    args: overrides.args,
    script: overrides.script,
    cwd: process.cwd(),
    env: { ...process.env } as Record<string, string>,
    timeoutMs: overrides.timeoutMs ?? 10000,
    timeoutGraceMs: overrides.timeoutGraceMs ?? 3000,
    maxOutputChars: overrides.maxOutputChars ?? 100000,
    spill: undefined,
  };
}

test(
  "bash 脚本回 stdout / stderr / code 三样",
  { skip: !HAS_BASH },
  async () => {
    const outcome = await runScript(
      request({
        interpreter: "/bin/bash",
        args: interpreterArgs("bash"),
        script: "echo out; echo err 1>&2; exit 0",
      }),
    );
    assert.equal(outcome.stdout.trim(), "out");
    assert.equal(outcome.stderr.trim(), "err");
    assert.equal(outcome.code, 0);
    assert.equal(outcome.timedOut, false);
    assert.equal(outcome.truncated, false);
    assert.equal(outcome.overflowPath, undefined);
  },
);

test("python 脚本经 stdin 执行", { skip: !HAS_PYTHON }, async () => {
  const outcome = await runScript(
    request({
      interpreter: "python3",
      args: interpreterArgs("python"),
      script: "import sys\nprint('py-out')\nprint('py-err', file=sys.stderr)\n",
    }),
  );
  assert.equal(outcome.stdout.trim(), "py-out");
  assert.equal(outcome.stderr.trim(), "py-err");
  assert.equal(outcome.code, 0);
});

test("node 脚本经 stdin 执行", { skip: !HAS_NODE }, async () => {
  const outcome = await runScript(
    request({
      interpreter: process.execPath,
      args: interpreterArgs("node"),
      script: "console.log('node-out'); console.error('node-err');",
    }),
  );
  assert.equal(outcome.stdout.trim(), "node-out");
  assert.equal(outcome.stderr.trim(), "node-err");
  assert.equal(outcome.code, 0);
});

test("非零退出码不抛错, 原样回 code", { skip: !HAS_BASH }, async () => {
  const outcome = await runScript(
    request({
      interpreter: "/bin/bash",
      args: interpreterArgs("bash"),
      script: "exit 42",
    }),
  );
  assert.equal(outcome.code, 42);
});

test(
  "超时回 code 124 并置 timedOut, stderr 有一行说明",
  { skip: !HAS_BASH },
  async () => {
    const started = Date.now();
    const outcome = await runScript(
      request({
        interpreter: "/bin/bash",
        args: interpreterArgs("bash"),
        script: "sleep 5",
        timeoutMs: 300,
        timeoutGraceMs: 200,
      }),
    );
    const elapsed = Date.now() - started;
    assert.equal(outcome.code, 124);
    assert.equal(outcome.timedOut, true);
    assert.match(outcome.stderr, /\[c-run\] 超时/);
    assert.ok(elapsed < 4000, `超时终止耗时过长: ${elapsed} ms`);
  },
);

test("超时能终止忽略 SIGTERM 的进程组", { skip: !HAS_BASH }, async () => {
  const started = Date.now();
  const outcome = await runScript(
    request({
      interpreter: "/bin/bash",
      args: interpreterArgs("bash"),
      script: "trap '' TERM; sleep 5",
      timeoutMs: 300,
      timeoutGraceMs: 300,
    }),
  );
  const elapsed = Date.now() - started;
  assert.equal(outcome.timedOut, true);
  assert.equal(outcome.code, 124);
  assert.ok(elapsed < 4000, `SIGKILL 兜底耗时过长: ${elapsed} ms`);
});

test(
  "输出超过上限时置 truncated 并给溢写目录",
  { skip: !HAS_BASH },
  async () => {
    const base = makeTempDir();
    const store = new SpillStore({ keep: 5, warnOnce: makeWarnLog().warnOnce });
    try {
      const spill = store.create(base);
      const outcome = await runScript({
        ...request({
          interpreter: "/bin/bash",
          args: interpreterArgs("bash"),
          script:
            "i=0; while [ $i -lt 40 ]; do printf 'xxxxxxxxxxxxxxxxxxxx'; i=$((i+1)); done",
          maxOutputChars: 50,
        }),
        spill,
      });
      assert.equal(outcome.truncated, true);
      assert.equal(outcome.overflowPath, spill?.dir);
      assert.ok(outcome.stdout.endsWith("x"));
      store.clearAll();
    } finally {
      removeTempDir(base);
    }
  },
);

test("子进程起不来时抛 c-run 明示例外", async () => {
  await assert.rejects(
    runScript(
      request({
        interpreter: "/nonexistent/runner",
        args: [],
        script: "echo hi",
      }),
    ),
    /c-run: 执行失败/,
  );
});
