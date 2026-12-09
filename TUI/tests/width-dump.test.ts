// TUI/tests/width-dump.test.ts — 宽度实测诊断落盘（TUI_WIDTH_DUMP）
//
// 覆盖：诊断文本格式（实测 / 拒绝的列差 / 整块作废三行型）、开关未设或空串时不落盘、
// 写入后文件内容与格式一致。

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dumpWidthProbe,
  formatWidthDump,
  widthDumpPath,
} from "../src/app/adapter/width-dump.ts";

test("formatWidthDump：实测行带 measured 与静态 effective", () => {
  const text = formatWidthDump([["✓", 1]]);
  assert.equal(text, "U+2713 ✓ measured=1 effective=1\n");
  assert.equal(formatWidthDump([]), "", "无内容 → 空串（不写空文件）");
});

test("formatWidthDump：REJECT 与 VOID 两类诊断行", () => {
  const text = formatWidthDump(
    [],
    [
      {
        ch: "△",
        delta: null,
        row: 3,
        col: 9,
        prevRow: 2,
        prevCol: 1,
      },
    ],
    [{ reason: "short", chars: ["✗", "✓"], responded: 1, expected: 2 }],
  );
  assert.match(
    text,
    /^REJECT U\+25B3 △ delta=跨行 row=3 col=9 prevRow=2 prevCol=1$/m,
  );
  assert.match(
    text,
    /^VOID reason=short responded=1\/2 chars=U\+2717,U\+2713$/m,
  );
});

test("widthDumpPath：未设 / 空串 → undefined；设置 → 原值", () => {
  assert.equal(widthDumpPath({}), undefined);
  assert.equal(widthDumpPath({ TUI_WIDTH_DUMP: "" }), undefined);
  assert.equal(widthDumpPath({ TUI_WIDTH_DUMP: "/tmp/x.txt" }), "/tmp/x.txt");
});

test("dumpWidthProbe：设了开关则写文件，内容与格式一致", () => {
  const dir = mkdtempSync(join(tmpdir(), "tui-width-dump-"));
  const path = join(dir, "dump.txt");
  const prev = process.env["TUI_WIDTH_DUMP"];
  process.env["TUI_WIDTH_DUMP"] = path;
  try {
    dumpWidthProbe([["△", 2]]);
    assert.equal(
      readFileSync(path, "utf8"),
      "U+25B3 △ measured=2 effective=1\n",
    );
  } finally {
    if (prev === undefined) delete process.env["TUI_WIDTH_DUMP"];
    else process.env["TUI_WIDTH_DUMP"] = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
