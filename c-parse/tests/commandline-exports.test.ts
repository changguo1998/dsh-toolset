import assert from "node:assert/strict";
import test from "node:test";

import {
  splitCommandSegments,
  tokenizeSegment,
  type CommandToken,
  type SegmentedCommand,
} from "../src/index.ts";

test("包入口导出切段：引号内的分隔符不切，引号不配对时 balanced 为 false", () => {
  const ok: SegmentedCommand = splitCommandSegments(
    'echo "a;b" | grep a && ls',
  );
  assert.deepEqual(ok.segments, ['echo "a;b"', "grep a", "ls"]);
  assert.equal(ok.balanced, true);

  const broken = splitCommandSegments('echo "a;b');
  assert.equal(broken.balanced, false);
});

test("包入口导出分词：引号串整体成 token，-m\"b\" 与 -m \"b\" 同形", () => {
  const glued: CommandToken[] = tokenizeSegment('-m"b"');
  assert.deepEqual(glued, [
    { value: "-m", quoted: false },
    { value: "b", quoted: true },
  ]);
  const spaced = tokenizeSegment('-m "b"');
  assert.deepEqual(spaced, glued);
});
