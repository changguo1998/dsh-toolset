/**
 * 学习规则用例：词法根导出 / 切段 / 分词 / 抹值 / A 层形态 / 段覆盖 / 最小泛化 /
 * 形态表（容量、undo、clear、视图、source / target、noteSuccess、mergeCandidate、applyUpgrade）。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  splitCommandSegments as cParseSplit,
  tokenizeSegment as cParseTokenize,
} from "@dsh-toolset/c-parse";

import {
  FormStore,
  HEX_PLACEHOLDER,
  MAX_VARIABLE_SLOTS,
  NUMBER_PLACEHOLDER,
  QUOTED_PLACEHOLDER,
  VALUE_PLACEHOLDER,
  commandOfCall,
  formHash,
  formOfCommand,
  maskToken,
  matchesForm,
  mergeForm,
  segmentForm,
  splitCommandSegments,
  tokenizeSegment,
} from "../src/learn-rules.ts";
import type { CallInfo } from "../src/types.ts";

/* ── 词法层 ─────────────────────────────────────────────────────────────── */

test("词法根导出：与 c-parse 根入口同一实现；切段引号内的 ; | & 换行不切", () => {
  assert.equal(
    splitCommandSegments,
    cParseSplit,
    "splitCommandSegments 直接复用 c-parse 根导出",
  );
  assert.equal(
    tokenizeSegment,
    cParseTokenize,
    "tokenizeSegment 直接复用 c-parse 根导出",
  );

  const quoted = splitCommandSegments('echo "a;b|c&d" ; ls -la');
  assert.deepEqual(quoted.segments, ['echo "a;b|c&d"', "ls -la"]);
  assert.equal(quoted.balanced, true);

  // 引号内的换行不切；引号外的换行与 && / || 一样切段
  const withNewline = splitCommandSegments('echo "a\nb"\nls -la');
  assert.deepEqual(withNewline.segments, ['echo "a\nb"', "ls -la"]);
  assert.deepEqual(splitCommandSegments("a && b || c\nd").segments, [
    "a",
    "b",
    "c",
    "d",
  ]);

  const broken = splitCommandSegments('echo "abc');
  assert.equal(broken.balanced, false, "引号不配对按切分失败处理");
  assert.deepEqual(splitCommandSegments("  ").segments, []);
});

test('分词：引号串整体成 token，-m"b" 粘连与 -m "b" 同形；转义口径随 c-parse', () => {
  const glued = tokenizeSegment('git commit -m"b"');
  assert.deepEqual(
    glued.map((token) => [token.value, token.quoted]),
    [
      ["git", false],
      ["commit", false],
      ["-m", false],
      ["b", true],
    ],
  );
  const spaced = tokenizeSegment('git commit -m "b"');
  assert.deepEqual(
    spaced.map((token) => [token.value, token.quoted]),
    [
      ["git", false],
      ["commit", false],
      ["-m", false],
      ["b", true],
    ],
    "两种写法切出同样的 token 与 quoted 标记",
  );
  assert.deepEqual(
    tokenizeSegment("echo a\\ b").map((token) => token.value),
    ["echo", "a b"],
    "\\ 转义的空格留在词内，不再断成两个词",
  );
  assert.deepEqual(formOfCommand('kubectl get pods -l "app=\\"x\\""'), [
    "kubectl get pods -l <msg>",
  ]);
});

test("抹值：引号串 <msg> / 长 hex <hex> / 纯数字 <n>；路径 / 选项 / URL 保留", () => {
  assert.equal(VALUE_PLACEHOLDER, "<v>");
  assert.equal(QUOTED_PLACEHOLDER, "<msg>");
  assert.equal(HEX_PLACEHOLDER, "<hex>");
  assert.equal(NUMBER_PLACEHOLDER, "<n>");
  assert.equal(MAX_VARIABLE_SLOTS, 2);

  assert.equal(maskToken({ value: "修复文档", quoted: true }), "<msg>");
  assert.equal(
    maskToken({ value: "123", quoted: true }),
    "<msg>",
    "引号优先于数字 / hex",
  );
  assert.equal(
    maskToken({ value: "0123456789abcdef", quoted: false }),
    "<hex>",
    "16 位 hex 抹值",
  );
  assert.equal(
    maskToken({ value: "0123456789abcde", quoted: false }),
    "0123456789abcde",
    "15 位 hex 不抹",
  );
  assert.equal(
    maskToken({ value: "0123456789abcdef0", quoted: false }),
    "<hex>",
    "17 位 hex 也抹",
  );
  assert.equal(maskToken({ value: "12345", quoted: false }), "<n>");
  assert.equal(
    maskToken({ value: "src/main.ts", quoted: false }),
    "src/main.ts",
  );
  assert.equal(maskToken({ value: "--amend", quoted: false }), "--amend");
  assert.equal(maskToken({ value: "main", quoted: false }), "main");
  assert.equal(
    maskToken({ value: "https://example.com/a", quoted: false }),
    "https://example.com/a",
    "URL 保留",
  );

  assert.deepEqual(segmentForm('echo "a b" 123'), ["echo", "<msg>", "<n>"]);
  assert.equal(segmentForm("   "), undefined, "空段无 token");
});

test("A 层形态：引号与空格两种写法归一；段首命令词永不遮成占位", () => {
  const a = formOfCommand('git commit -m "a"');
  const b = formOfCommand('git commit -m"b"');
  assert.deepEqual(a, ["git commit -m <msg>"]);
  assert.deepEqual(b, a);
  assert.deepEqual(formOfCommand("  "), undefined);
  assert.deepEqual(formOfCommand(""), undefined);
  assert.deepEqual(formOfCommand('echo "abc'), undefined, "引号不配对不猜");
  assert.deepEqual(
    formOfCommand('"rm" -rf /tmp/x'),
    ["rm -rf /tmp/x"],
    "段首命令词即使是引号串也不抹",
  );
  assert.deepEqual(
    formOfCommand('git add . && git commit -m "fix bug"'),
    ["git add .", "git commit -m <msg>"],
    "复合命令逐段成形态",
  );
  assert.deepEqual(
    formOfCommand("echo 123; git log --oneline 0123456789abcdef"),
    ["echo <n>", "git log --oneline <hex>"],
  );
});

test("commandOfCall：只对 bash / pwsh / shell 取命令；c_run 暂不纳入形态学习", () => {
  const call = (name: string, args: unknown): CallInfo => ({
    callId: "c1",
    name,
    arguments: args,
  });
  assert.equal(
    commandOfCall(call("bash", { command: "git status" })),
    "git status",
  );
  assert.equal(
    commandOfCall(call("pwsh", { command: "Get-ChildItem" })),
    "Get-ChildItem",
  );
  assert.equal(commandOfCall(call("shell", { command: "ls -la" })), "ls -la");
  assert.equal(
    commandOfCall(call("c_run", { script: "echo hi" })),
    undefined,
    "c_run 暂不纳入形态学习",
  );
  assert.equal(
    commandOfCall(call("bash", { script: "echo hi" })),
    "echo hi",
    "命令键按 command → script 顺序取",
  );
  assert.equal(commandOfCall(call("bash", { command: "" })), undefined);
  assert.equal(commandOfCall(call("bash", {})), undefined);
  assert.equal(commandOfCall(call("bash", undefined)), undefined);
  assert.equal(
    commandOfCall(call("read", { file_path: "/w/a" })),
    undefined,
    "非命令类工具不取命令",
  );
  assert.equal(
    commandOfCall(call("bash2", { command: "echo hi" })),
    undefined,
    "工具名精确匹配",
  );
});

/* ── 段覆盖 / 最小泛化 ──────────────────────────────────────────────────── */

test("段覆盖：复合命令逐段判定（顺序无关、缺一段即不命中；跨会话与跨目标不命中）", () => {
  const store = new FormStore(8);
  store.add("s1", "echo a", "bash", "manual");
  store.add("s1", "ls -la", "bash", "manual");
  assert.equal(store.covers("s1", ["echo a", "ls -la"]), true);
  assert.equal(store.covers("s1", ["ls -la", "echo a"]), true, "顺序无关");
  assert.equal(store.covers("s1", ["echo a"]), true, "单段也按覆盖判定");
  assert.equal(
    store.covers("s1", ["echo a", "git status"]),
    false,
    "缺一段不命中",
  );
  assert.equal(store.covers("s1", ["echo a", "echo a"]), true);
  assert.equal(store.covers("s2", ["echo a"]), false, "跨会话不生效");
  assert.equal(store.covers("s1", []), false, "段数 0 不命中");
  assert.equal(store.covers("ghost", ["echo a"]), false, "未知会话不命中");

  // 复合命令先切段成形态，再逐段覆盖（段顺序无关）
  const forms = formOfCommand('git add . && git commit -m "x"; ls -la');
  assert.deepEqual(forms, ["git add .", "git commit -m <msg>", "ls -la"]);
  const composite = new FormStore(8);
  composite.add("s1", "git commit -m <msg>", "bash", "manual");
  composite.add("s1", "ls -la", "bash", "manual");
  composite.add("s1", "git add .", "bash", "manual");
  assert.equal(composite.covers("s1", forms ?? []), true);

  // 升级目标绑定：形态只在同目标模式下覆盖
  const targeted = new FormStore(8);
  targeted.add(
    "s1",
    "git push origin <v>",
    "bash",
    "manual",
    "workspace-write",
  );
  targeted.add("s1", "echo done", "bash", "manual");
  assert.equal(
    targeted.covers("s1", ["git push origin dev"], "workspace-write"),
    true,
  );
  assert.equal(targeted.covers("s1", ["git push origin dev"]), false);
  assert.equal(
    targeted.covers("s1", ["git push origin dev"], "danger-full-access"),
    false,
  );
  assert.equal(
    targeted.covers(
      "s1",
      ["echo done", "git push origin dev"],
      "workspace-write",
    ),
    false,
    "每段都必须按同一目标模式命中",
  );
  assert.equal(targeted.covers("s1", ["echo done"]), true);
});

test("最小泛化：只值位不同才升级；段首 / 子命令 / 选项 / 路径 / URL 永不通配", () => {
  const main = "git push origin main".split(" ");
  const dev = "git push origin dev".split(" ");
  assert.deepEqual(mergeForm(main, dev), [
    "git",
    "push",
    "origin",
    VALUE_PLACEHOLDER,
  ]);
  // 段首命令词 / 子命令不同：永不泛化
  assert.equal(
    mergeForm("git push x y".split(" "), "svn push x z".split(" ")),
    undefined,
  );
  assert.equal(
    mergeForm("git push a x".split(" "), "git fetch a y".split(" ")),
    undefined,
  );
  // 三个变位超过上限
  assert.equal(
    mergeForm("npm run a b c".split(" "), "npm run d e f".split(" ")),
    undefined,
  );
  // 路径不作为值位泛化（宁可少泛化）
  assert.equal(
    mergeForm("rm -rf /tmp/a".split(" "), "rm -rf /tmp/b".split(" ")),
    undefined,
  );
  // 选项名不同不泛化
  assert.equal(
    mergeForm("git log -v".split(" "), "git log -q".split(" ")),
    undefined,
  );
  // URL 不泛化
  assert.equal(
    mergeForm(
      "curl https://a.example".split(" "),
      "curl https://b.example".split(" "),
    ),
    undefined,
  );
  // 长度不同不泛化
  assert.equal(mergeForm(main, "git push origin".split(" ")), undefined);
  // 无差异 → 不动表
  assert.equal(mergeForm(main, main), undefined);

  // 已有变位计入上限：1 个已有 + 1 个新增 = 2（可）；2 个已有 + 1 个新增 = 3（不可）
  assert.deepEqual(
    mergeForm("git push <v> main".split(" "), "git push origin dev".split(" ")),
    ["git", "push", VALUE_PLACEHOLDER, VALUE_PLACEHOLDER],
  );
  assert.equal(
    mergeForm(
      "git push <v> <v> main".split(" "),
      "git push a b dev".split(" "),
    ),
    undefined,
  );
});

test("泛化后的形态用 <v> 通配：同形不同值命中，长度不同与段首通配不命中", () => {
  const pattern = "git push origin <v>".split(" ");
  assert.equal(matchesForm(pattern, "git push origin dev".split(" ")), true);
  assert.equal(
    matchesForm(pattern, "git push origin feature/x".split(" ")),
    true,
  );
  assert.equal(
    matchesForm(pattern, "git push origin".split(" ")),
    false,
    "长度不同不命中",
  );
  assert.equal(matchesForm(pattern, "git push".split(" ")), false);
  assert.equal(
    matchesForm(
      "git push origin <v> extra".split(" "),
      "git push origin dev".split(" "),
    ),
    false,
    "长度不同不命中",
  );
  // <v> 只允许从第 3 位起：段首 / 子命令位置的 <v> 永不命中
  assert.equal(
    matchesForm(["<v>", "push", "origin"], ["git", "push", "origin"]),
    false,
  );
  assert.equal(
    matchesForm(["git", "<v>", "origin"], ["git", "push", "origin"]),
    false,
  );
});

/* ── 形态表 ─────────────────────────────────────────────────────────────── */

test("FormStore 容量与清理：近似 LRU 淘汰最早；undo 支持完整 hash 与 8 位前缀；clear 按会话 / 全部", () => {
  const store = new FormStore(2);
  store.add("s1", "a 1", "bash", "manual");
  store.add("s1", "b 2", "bash", "manual");
  store.add("s1", "c 3", "bash", "manual");
  assert.equal(store.size("s1"), 2);
  assert.equal(store.covers("s1", ["a 1"]), false, "最早的被淘汰");
  assert.equal(store.covers("s1", ["b 2"]), true);
  assert.equal(store.covers("s1", ["c 3"]), true);

  // 完整 hash 删除
  const rows = store.list("s1");
  assert.equal(rows.length, 2);
  const first = rows[0];
  const second = rows[1];
  assert.ok(first);
  assert.ok(second);
  assert.equal(store.remove(first.formHash), 1);
  assert.equal(store.size("s1"), 1);
  assert.equal(store.covers("s1", [first.form]), false);

  // 8 位前缀删除
  assert.equal(store.remove(second.formHash.slice(0, 8)), 1);
  assert.equal(store.size("s1"), 0);
  assert.equal(store.remove("00000000"), 0, "无匹配返回 0");

  // 不足 8 位按完整 id 精确匹配（不做前缀匹配）
  store.add("s1", "echo a", "bash", "manual");
  const full = formHash("echo a");
  assert.match(full, /^[0-9a-f]{16}$/);
  assert.equal(store.remove(full.slice(0, 7)), 0);
  assert.equal(store.size("s1"), 1);
  assert.equal(store.remove(full), 1);
  assert.equal(store.size("s1"), 0);

  // undo 带会话 id 时只删该会话；不带时跨会话删
  store.add("s1", "echo same", "bash", "manual");
  store.add("s2", "echo same", "bash", "manual");
  const prefix = formHash("echo same").slice(0, 8);
  assert.equal(store.remove(prefix, "s1"), 1);
  assert.equal(store.size("s1"), 0);
  assert.equal(store.size("s2"), 1, "带会话的 undo 只删该会话");
  assert.equal(store.remove(prefix), 1);
  assert.equal(store.size("s2"), 0, "不带会话的 undo 跨会话生效");

  // clear 按会话 / 全部
  store.add("s1", "echo a", "bash", "manual");
  store.add("s2", "echo b", "bash", "manual");
  store.add("s2", "echo c", "bash", "manual");
  assert.equal(store.clear("ghost"), 0);
  assert.equal(store.clear("s1"), 1);
  assert.equal(store.size("s1"), 0);
  assert.equal(store.size("s2"), 2, "clear 只清指定会话");
  assert.equal(store.clear(), 2, "clear 不给会话清全部并返回总数");
  assert.equal(store.size(), 0);
});

test("FormStore 视图：list 按会话与入表时间升序，带 source / target 且 target 可选", () => {
  const store = new FormStore(8);
  const t0 = new Date("2026-12-01T00:00:00.000Z");
  const t1 = new Date("2026-12-01T00:00:01.000Z");
  store.add("s2", "echo b", "bash", "manual", undefined, t1);
  store.add("s1", "ls -la", "bash", "manual", undefined, t1);
  store.add("s1", "echo a", "bash", "decision", "workspace-write", t0);

  const all = store.list();
  assert.deepEqual(
    all.map((row) => [
      row.sessionId,
      row.form,
      row.toolName,
      row.source,
      row.target,
    ]),
    [
      ["s1", "echo a", "bash", "decision", "workspace-write"],
      ["s1", "ls -la", "bash", "manual", undefined],
      ["s2", "echo b", "bash", "manual", undefined],
    ],
  );
  const first = all[0];
  assert.ok(first);
  assert.equal(first.formHash, formHash("echo a", "workspace-write"));
  assert.equal(first.approvedAt, t0.toISOString());
  const second = all[1];
  assert.ok(second);
  assert.equal(second.formHash, formHash("ls -la"));
  assert.equal(second.approvedAt, t1.toISOString());
  assert.equal(
    Object.hasOwn(second, "target"),
    false,
    "无 target 时不出现 target 键",
  );

  assert.deepEqual(
    store.list("s2").map((row) => row.form),
    ["echo b"],
  );
  assert.deepEqual(store.list("ghost"), []);

  // 同形态不同目标互不覆盖、各自独立入表
  assert.equal(store.add("s1", "echo a", "bash", "manual"), true);
  assert.equal(
    store.add("s1", "echo a", "bash", "manual", "workspace-write"),
    false,
    "同目标重复入表幂等",
  );
  assert.equal(store.size("s1"), 3);
  assert.equal(
    formHash("echo a") === formHash("echo a", "workspace-write"),
    false,
    "formHash 包含绑定目标",
  );
});

test("FormStore：noteSuccess 计入成功观测（未知会话 / 未覆盖不计，重复观测仍命中），驱动 mergeCandidate", () => {
  const store = new FormStore(8);
  assert.deepEqual(
    store.noteSuccess("s1", "c0", ["echo foo a"]),
    [],
    "未知会话返回空数组",
  );
  store.add("s1", "echo foo a", "bash", "manual");
  assert.deepEqual(
    store.mergeCandidate("s1", "echo foo b"),
    undefined,
    "首次成功观测之前不升级",
  );
  assert.deepEqual(
    store.noteSuccess("s1", "c1", ["echo foo a", "echo unknown"]),
    ["echo foo a"],
  );
  assert.deepEqual(
    store.mergeCandidate("s1", "echo foo b"),
    { form: "echo foo a", next: "echo foo <v>" },
    "同段第二次成功观测（值位不同）可最小泛化",
  );

  // 同一 callId + 同一形态重复观测：仍返回命中形态（幂等，不重复计数）
  assert.deepEqual(store.noteSuccess("s1", "c1", ["echo foo a"]), [
    "echo foo a",
  ]);
  // 不同 callId 观测同一形态：同样命中
  assert.deepEqual(store.noteSuccess("s1", "c2", ["echo foo a"]), [
    "echo foo a",
  ]);
  // 同一 callId 观测两条不同形态：各自命中
  store.add("s1", "ls -la", "bash", "manual");
  assert.deepEqual(store.noteSuccess("s1", "c3", ["echo foo a", "ls -la"]), [
    "echo foo a",
    "ls -la",
  ]);

  // target 隔离：带目标的条目只在同目标模式下计入与泛化
  store.add("s1", "echo bar a", "bash", "manual", "workspace-write");
  assert.deepEqual(
    store.noteSuccess("s1", "c4", ["echo bar a"]),
    [],
    "目标不同不命中",
  );
  assert.deepEqual(
    store.noteSuccess("s1", "c4", ["echo bar a"], "workspace-write"),
    ["echo bar a"],
  );
  assert.equal(
    store.mergeCandidate("s1", "echo bar b"),
    undefined,
    "无目标不匹配带目标条目",
  );
  assert.deepEqual(
    store.mergeCandidate("s1", "echo bar b", "workspace-write"),
    { form: "echo bar a", next: "echo bar <v>" },
  );

  // 多条候选时优先变位最少的旧形态
  const multi = new FormStore(8);
  multi.add("s1", "echo q a y", "bash", "manual");
  multi.noteSuccess("s1", "m1", ["echo q a y"]);
  multi.add("s1", "echo q <v> <v>", "bash", "manual");
  multi.noteSuccess("s1", "m2", ["echo q x y"]);
  assert.deepEqual(
    multi.mergeCandidate("s1", "echo q x y"),
    { form: "echo q a y", next: "echo q <v> y" },
    "选泛化后变位数更少的条目",
  );
});

test("FormStore：applyUpgrade 升级形态、清掉被覆盖的旧条目并保留未覆盖条目", () => {
  const store = new FormStore(8);
  const t0 = new Date("2026-12-01T00:00:00.000Z");
  const t1 = new Date("2026-12-01T00:00:01.000Z");
  const t2 = new Date("2026-12-01T00:00:02.000Z");
  store.add("s1", "echo a x y", "bash", "manual", undefined, t0);
  store.add("s1", "echo a k y", "bash", "manual", undefined, t1);
  store.add("s1", "echo a x z", "bash", "manual", undefined, t2);
  store.add("s1", "echo z x y", "bash", "manual", undefined, t2);
  store.noteSuccess("s1", "c1", ["echo a x y"]);

  const upgradedAt = new Date("2026-12-01T00:00:03.000Z");
  assert.equal(
    store.applyUpgrade(
      "s1",
      "echo a x y",
      "echo a <v> y",
      undefined,
      upgradedAt,
    ),
    true,
  );
  const forms = store
    .list("s1")
    .map((row) => row.form)
    .sort();
  assert.deepEqual(
    forms,
    ["echo a <v> y", "echo a x z", "echo z x y"],
    "被覆盖的 echo a k y 一并清掉，未覆盖的条目保留",
  );
  assert.equal(store.covers("s1", ["echo a q y"]), true);
  assert.equal(store.covers("s1", ["echo a x y"]), true);
  assert.equal(store.covers("s1", ["echo a k y"]), true);
  assert.equal(store.covers("s1", ["echo a x z"]), true);
  assert.equal(store.covers("s1", ["echo z x y"]), true);
  assert.equal(store.size("s1"), 3);
  assert.equal(
    store.list("s1").find((row) => row.form === "echo a <v> y")?.approvedAt,
    upgradedAt.toISOString(),
    "升级后 approvedAt 取本次时间",
  );
  assert.equal(
    store.mergeCandidate("s1", "echo a q y"),
    undefined,
    "已泛化形态不再重复升级（无差异）",
  );

  // 失败分支：未知会话 / 源形态不存在 / 目标形态已存在 / 目标模式不符
  assert.equal(
    store.applyUpgrade("ghost", "echo a <v> y", "echo a <v> <v>"),
    false,
  );
  assert.equal(
    store.applyUpgrade("s1", "echo missing y y", "echo <v> <v> y"),
    false,
  );
  assert.equal(
    store.applyUpgrade("s1", "echo z x y", "echo a x z"),
    false,
    "目标形态已存在时不覆盖",
  );
  assert.equal(
    store.applyUpgrade(
      "s1",
      "echo a <v> y",
      "echo a <v> <v>",
      "workspace-write",
    ),
    false,
    "目标模式不符找不到源形态",
  );

  // 目标隔离：升级只清同目标下被覆盖的条目，其它目标的同形条目保留
  const targeted = new FormStore(8);
  targeted.add("s1", "echo a x y", "bash", "manual", "workspace-write");
  targeted.add("s1", "echo a k y", "bash", "manual", "workspace-write");
  targeted.add("s1", "echo a k y", "bash", "manual");
  assert.equal(
    targeted.applyUpgrade(
      "s1",
      "echo a x y",
      "echo a <v> y",
      "workspace-write",
    ),
    true,
  );
  assert.deepEqual(
    targeted
      .list("s1")
      .map((row) => [row.form, row.target ?? ""])
      .sort(),
    [
      ["echo a <v> y", "workspace-write"],
      ["echo a k y", ""],
    ].sort(),
  );
  assert.equal(targeted.covers("s1", ["echo a k y"]), true);
  assert.equal(targeted.covers("s1", ["echo a k y"], "workspace-write"), true);
});
