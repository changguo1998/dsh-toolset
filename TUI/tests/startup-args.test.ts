// TUI/tests/startup-args.test.ts — 启动参数解析
//
// 覆盖：`--resume <id>` / `--resume=<id>` / `-c` / `--continue` 的识别、
// 空值与「像另一个 flag」的值忽略、`--resume` 与 `-c` 同时给出时的优先级、
// `--provider` / `--model` / `--effort` 两种写法与空值忽略、未知参数忽略。

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStartupArgs } from "../src/app/runtime/lifecycle.ts";

test("--resume <id> 与 --resume=<id> 两种写法", () => {
  assert.deepEqual(parseStartupArgs(["--resume", "abc"]), {
    resume: "abc",
    continueLatest: false,
  });
  assert.deepEqual(parseStartupArgs(["--resume=abc"]), {
    resume: "abc",
    continueLatest: false,
  });
});

test("-c 与 --continue 等价", () => {
  assert.deepEqual(parseStartupArgs(["-c"]), { continueLatest: true });
  assert.deepEqual(parseStartupArgs(["--continue"]), {
    continueLatest: true,
  });
});

test("--resume 缺值 / 空值 / 像 flag 时忽略", () => {
  assert.deepEqual(parseStartupArgs(["--resume"]), { continueLatest: false });
  assert.deepEqual(parseStartupArgs(["--resume="]), { continueLatest: false });
  assert.deepEqual(parseStartupArgs(["--resume", "--continue"]), {
    continueLatest: true,
  });
});

test("--resume 与 -c 同时给出：--resume 优先（两者都记录）", () => {
  assert.deepEqual(parseStartupArgs(["-c", "--resume", "abc"]), {
    resume: "abc",
    continueLatest: true,
  });
});

test("--provider / --model / --effort：两种写法与空值 / 缺值忽略", () => {
  assert.deepEqual(
    parseStartupArgs([
      "--provider",
      "p1",
      "--model",
      "p1/m1:high",
      "--effort",
      "max",
    ]),
    {
      continueLatest: false,
      provider: "p1",
      model: "p1/m1:high",
      effort: "max",
    },
  );
  assert.deepEqual(
    parseStartupArgs([
      "--provider=p1",
      "--model=m1",
      "--effort=low",
      "--resume=s1",
    ]),
    {
      resume: "s1",
      continueLatest: false,
      provider: "p1",
      model: "m1",
      effort: "low",
    },
  );
  assert.deepEqual(
    parseStartupArgs(["--provider=", "--model", "--effort"]),
    { continueLatest: false },
    "空值 / 缺值忽略",
  );
  assert.deepEqual(
    parseStartupArgs(["--provider", "--model", "p/m", "--effort", "-c"]),
    { continueLatest: true, model: "p/m" },
    "值以 - 开头 → 视为缺值，不吞掉后续 flag",
  );
  assert.deepEqual(
    parseStartupArgs([
      "--provider",
      " p1 ",
      "--provider",
      "p2",
      "--effort",
      " high ",
    ]),
    { continueLatest: false, provider: "p2", effort: "high" },
    "trim 后重复项取最后一个",
  );
});

test("未知参数与其它插件的参数一律忽略", () => {
  assert.deepEqual(
    parseStartupArgs(["--profile", "fff", "--theme", "dark", "-c"]),
    { continueLatest: true },
  );
});
