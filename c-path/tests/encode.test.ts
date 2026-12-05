/**
 * 编码纯函数用例（`c-path/src/encode.ts`）。
 *
 * 判据来源：
 * - 表驱动样本：与宿主 `format.ts` 的四个函数逐字符对拍（宿主实现不导出，本包是逐字复刻）；
 * - `c-path/tests/fixtures/host-encoding.json`：真宿主跑出来的样本（会话 id、`header.cwd`、宿主给出的目录
 *   相对 sessions 根的路径），逐条断言本包算式相等，并断言解码往返 —— 无宿主会话时的等价判据与
 *   守成测试基线（`PLAN.md` 第 6 节第 3 条）。
 *
 * 断言一律逐字符相等（`assert.equal` 或整体 `deepEqual`），不用「包含」。
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  decodeSegment,
  encodeSegment,
  projectDir,
  projectKey,
  sessionDir,
} from "../src/encode.ts";

/** 用例目录（`c-path/tests/`）。 */
const TESTS_DIR = dirname(fileURLToPath(import.meta.url));

test("projectKey：本机真实桶名逐字符相等", () => {
  const cases: ReadonlyArray<readonly [cwd: string, bucket: string]> = [
    ["/home/guochang", "--home-guochang--"],
    ["/home/guochang/.dsh", "--home-guochang-.dsh--"],
    ["/home/guochang/.dsh/profiles/tui", "--home-guochang-.dsh-profiles-tui--"],
    ["/home/guochang/fff", "--home-guochang-fff--"],
    [
      "/home/guochang/Projects/dsh-toolset",
      "--home-guochang-Projects-dsh-toolset--",
    ],
    [
      "/home/guochang/Projects/dsh-toolset/.worktree/preference-analysis",
      "--home-guochang-Projects-dsh-toolset-.worktree-preference-analysis--",
    ],
    ["/home/guochang/Projects/RTEMS", "--home-guochang-Projects-RTEMS--"],
  ];
  for (const [cwd, bucket] of cases) {
    assert.equal(projectKey(cwd), bucket, cwd);
  }
});

test("projectKey：非白名单字符走 ~XXXX（4 位大写十六进制）", () => {
  const cases: ReadonlyArray<readonly [cwd: string, bucket: string]> = [
    ["/tmp/中文", "--tmp-~4E2D~6587--"],
    ["~", "--~007E--"],
    ["/tmp/a~b", "--tmp-a~007Eb--"],
    ["/tmp/中文 目录", "--tmp-~4E2D~6587~0020~76EE~5F55--"],
  ];
  for (const [cwd, bucket] of cases) {
    assert.equal(projectKey(cwd), bucket, cwd);
  }
});

test("projectKey：分隔符归一为 - 且连续分隔符合并、前导 - 去掉", () => {
  const cases: ReadonlyArray<readonly [cwd: string, bucket: string]> = [
    ["//a\\\\b::c", "--a-b-c--"],
    ["C:\\Users\\x", "--C-Users-x--"],
    ["/", "--root--"],
    // 末尾分隔符变成一个 -，宿主不去尾（有意有损）；照抄该行为。
    ["/home/x/", "--home-x---"],
  ];
  for (const [cwd, bucket] of cases) {
    assert.equal(projectKey(cwd), bucket, cwd);
  }
});

test("projectKey：正文截断到 251 字符（外壳之外，总长 255）", () => {
  const key = projectKey("a".repeat(300));
  assert.equal(key, `--${"a".repeat(251)}--`);
  assert.equal(key.length, 255);
});

test("projectKey：空 cwd 按宿主同语义抛错", () => {
  assert.throws(() => projectKey(""), /cannot encode an empty project path/);
});

test("encodeSegment：安全字符原样、不安全字符转义", () => {
  const cases: ReadonlyArray<readonly [raw: string, segment: string]> = [
    [
      "07bd659f-f134-44de-9946-8c9f7575af28",
      "07bd659f-f134-44de-9946-8c9f7575af28",
    ],
    ["...", "..."],
    ["~", "~007E"],
    ["a b", "a~0020b"],
    ["a/b", "a~002Fb"],
    ["中", "~4E2D"],
    // 孤立代理项按 UTF-16 码元转义，可原样还原。
    ["\uD800", "~D800"],
    ["\u0000", "~0000"],
    ["\u00e9", "~00E9"],
  ];
  for (const [raw, segment] of cases) {
    assert.equal(encodeSegment(raw), segment, JSON.stringify(raw));
  }
});

test("encodeSegment：. 与 .. 特判、空串抛错", () => {
  assert.equal(encodeSegment("."), "~002E");
  assert.equal(encodeSegment(".."), "~002E~002E");
  assert.throws(() => encodeSegment(""), /cannot encode an empty path segment/);
});

test("encodeSegment：路径穿越串不产生分隔符", () => {
  const encoded = encodeSegment("../x");
  assert.equal(encoded, "..~002Fx");
  assert.ok(!encoded.includes("/"));
});

test("decodeSegment：编码往返（含孤立代理项与非 ASCII）", () => {
  const samples: readonly string[] = [
    "07bd659f-f134-44de-9946-8c9f7575af28",
    ".",
    "..",
    "...",
    "~",
    "a b",
    "a/b",
    "中",
    "中文 目录",
    "\uD800",
    "\u0000",
    "\u00e9",
    "~/x\ty",
  ];
  for (const raw of samples) {
    assert.equal(decodeSegment(encodeSegment(raw)), raw, JSON.stringify(raw));
  }
  assert.throws(
    () => decodeSegment("abc~00"),
    /cannot decode a malformed path segment/,
  );
  assert.throws(() => decodeSegment(""), /cannot decode an empty path segment/);
});

test("projectDir：cwd 缺失走 _no-cwd，其余走 projectKey", () => {
  assert.equal(projectDir("/srv/sessions", undefined), "/srv/sessions/_no-cwd");
  assert.equal(
    projectDir("/srv/sessions", "/home/x"),
    "/srv/sessions/--home-x--",
  );
  assert.throws(
    () => projectDir("/srv/sessions", ""),
    /cannot encode an empty project path/,
  );
});

test("sessionDir：项目桶 + 编码后的会话 id", () => {
  assert.equal(
    sessionDir("/srv/sessions", "/home/x", "s1"),
    "/srv/sessions/--home-x--/s1",
  );
  assert.equal(
    sessionDir("/srv/sessions", undefined, "s1"),
    "/srv/sessions/_no-cwd/s1",
  );
  assert.equal(
    sessionDir("/srv/sessions", "/p", "../x"),
    "/srv/sessions/--p--/..~002Fx",
  );
  assert.throws(
    () => sessionDir("/srv/sessions", "/p", ""),
    /cannot encode an empty path segment/,
  );
});

test("纯函数不落盘：目录不存在也照常返回", async () => {
  const base = await mkdtemp(join(tmpdir(), "c-path-pure-"));
  const root = join(base, "sessions");
  try {
    const dir = sessionDir(root, "/home/x", "s1");
    assert.equal(existsSync(dir), false);
    assert.equal(existsSync(root), false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("对照样本：host-encoding.json 逐条相等且解码往返", async (t) => {
  const fixturePath = join(TESTS_DIR, "fixtures", "host-encoding.json");
  if (!existsSync(fixturePath)) {
    t.skip(`未执行：对照样本不在位（缺 ${fixturePath}）`);
    return;
  }
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
    source: string;
    recordedAt: string;
    sessionsRoot: string;
    samples: {
      sessionId: string;
      cwd?: string;
      hostRelative: string;
    }[];
  };
  assert.ok(fixture.samples.length >= 3, "样本至少 3 条");
  for (const sample of fixture.samples) {
    assert.equal(
      sessionDir(fixture.sessionsRoot, sample.cwd, sample.sessionId),
      join(fixture.sessionsRoot, sample.hostRelative),
      sample.sessionId,
    );
    // 会话 id 段可解码回原值（项目桶有损，不做往返）。
    assert.equal(
      decodeSegment(encodeSegment(sample.sessionId)),
      sample.sessionId,
      sample.sessionId,
    );
  }
});
