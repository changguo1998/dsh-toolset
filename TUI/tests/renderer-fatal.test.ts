// TUI/tests/renderer-fatal.test.ts — 致命异常文本绕开 stderr 桥直写原始 stderr（子进程）
//
// 背景（2026-12-18 登记）：运行期 stderr 桥接管 process.stderr.write 并把完整行转成回合区
// notice；渲染器退出处理器写完异常文本后立刻 process.exit(1)，notice 来不及上屏，于是
// 未捕获异常 / 未处理拒绝表现为静默退出。修法：退出处理器改经 writeFatalError 直写 fd 2。
// 覆盖：桥在场时 unhandledRejection 与 uncaughtException 两条路径——异常文本出现在子进程
// stderr、桥 sink 未收到异常文本、普通运行期写入仍进桥、子进程以 1 退出。
// 用子进程是因为退出处理器会调用 process.exit(1)，不能在测试进程内直接触发。

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 子进程探测脚本：装桥 → 普通写入 → 建渲染器 → 触发致命异常。 */
function probeSource(root: string, sinkPath: string, trigger: string): string {
  return `
import { appendFileSync } from "node:fs";
import { installStderrBridge } from ${JSON.stringify(`${root}/src/app/adapter/stderr-bridge.ts`)};
import { createRenderer } from ${JSON.stringify(`${root}/src/renderer/index.ts`)};

const sinkPath = ${JSON.stringify(sinkPath)};
installStderrBridge((line) => {
  appendFileSync(sinkPath, line + "\\n", "utf8");
});
// 普通运行期写入仍应进桥（不落 stderr）
process.stderr.write("normal-before\\n");
createRenderer({ rawMode: false, exitOnClose: false, write: () => {} });
setTimeout(() => {
  ${trigger}
}, 10);
`;
}

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly trigger: string;
  readonly marker: string;
}> = [
  {
    name: "unhandledRejection",
    trigger: 'Promise.reject(new Error("FATAL-PROBE-REJECTION"));',
    marker: "FATAL-PROBE-REJECTION",
  },
  {
    name: "uncaughtException",
    trigger: 'throw new Error("FATAL-PROBE-UNCAUGHT");',
    marker: "FATAL-PROBE-UNCAUGHT",
  },
];

for (const item of CASES) {
  test(`桥在场时 ${item.name}：异常文本直达 stderr，桥 sink 不收异常文本，退出码 1`, () => {
    const dir = mkdtempSync(join(tmpdir(), "tui-fatal-"));
    const sinkPath = join(dir, "sink.log");
    const probe = join(dir, "probe.mts");
    writeFileSync(
      probe,
      probeSource(process.cwd(), sinkPath, item.trigger),
      "utf8",
    );
    try {
      const r = spawnSync(
        process.execPath,
        ["--experimental-transform-types", probe],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          timeout: 20_000,
        },
      );
      assert.equal(r.error, undefined, `子进程应正常结束：${r.error?.message}`);
      assert.equal(r.status, 1, `子进程应以退出码 1 结束（实际 ${r.status}）`);
      assert.match(
        r.stderr ?? "",
        new RegExp(`Error: ${item.marker}`),
        `stderr 应包含异常文本（实际：${JSON.stringify(r.stderr)}）`,
      );
      const sink = readFileSync(sinkPath, "utf8");
      assert.match(sink, /normal-before/, "普通运行期写入应仍进桥");
      assert.doesNotMatch(
        sink,
        new RegExp(item.marker),
        "桥 sink 不应收到致命异常文本",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
