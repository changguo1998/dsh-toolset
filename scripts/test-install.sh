#!/usr/bin/env sh
# install.sh 的守成测试：验证「内容未变则不写、不备份」等幂等行为与 21 包接线一致性。
# 无副作用：只写临时 DSH_HOME（mktemp -d），不动真实 profile、不改仓库。
# 依赖各包目录存在，故在 21 包齐备后（批次 8）跑；批次 0 只做 `sh -n` 语法检查。
# 用法：sh scripts/test-install.sh
set -eu

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
home="$work/home"
fakebin="$work/bin"
log="$work/install.log"
lastlog="$work/last.log"
mkdir -p "$home" "$fakebin"
cleanup() { rm -rf "$work"; }
trap cleanup EXIT INT TERM

# 假 pnpm：install.sh 只要求 pnpm 存在、并能在 profile 目录里执行 install
printf '#!/bin/sh\nexit 0\n' > "$fakebin/pnpm"
chmod +x "$fakebin/pnpm"
# 假 dsh：--version 给固定宿主版本；--dump-config 默认成功且无告警（收尾自检用）
fake_dsh_ok() {
    printf '#!/bin/sh\ncase "$*" in\n*--dump-config*) exit 0 ;;\n*) echo 0.3.0-rc.4 ;;\nesac\n' > "$fakebin/dsh"
    chmod +x "$fakebin/dsh"
}
fake_dsh_dump() { # fake_dsh_dump <stderr 文本> <退出码>：--dump-config 时输出该文本并退出
    printf '#!/bin/sh\ncase "$*" in\n*--dump-config*) printf "%%s\\n" "%s" >&2; exit %s ;;\n*) echo 0.3.0-rc.4 ;;\nesac\n' "$1" "$2" > "$fakebin/dsh"
    chmod +x "$fakebin/dsh"
}
fake_dsh_ok

checks=0
fail() {
    printf '[test-install] 失败：%s\n' "$1" >&2
    printf '%s\n' '--- 最近一次 install.sh 输出 ---' >&2
    cat "$lastlog" >&2 || true
    exit 1
}
assert_eq() { # assert_eq <实际> <期望> <说明>
    checks=$((checks + 1))
    [ "$1" = "$2" ] || fail "$3（实际：$1；期望：$2）"
    printf '[test-install] 通过：%s\n' "$3"
}
assert_contains() { # assert_contains <文件> <固定串> <说明>
    checks=$((checks + 1))
    grep -q -F -- "$2" "$1" || fail "$3（$1 中未找到「$2」）"
    printf '[test-install] 通过：%s\n' "$3"
}
assert_not_contains() { # assert_not_contains <文件> <固定串> <说明>
    if grep -qF -- "$2" "$1"; then
        fail "$3（不应包含：$2；文件 $1）"
    else
        checks=$((checks + 1))
    fi
}
assert_log_contains() { # assert_log_contains <固定串> <说明>：断言最近一次 install.sh 输出
    checks=$((checks + 1))
    grep -q -F -- "$1" "$lastlog" || fail "$2（最近输出中未找到「$1」）"
    printf '[test-install] 通过：%s\n' "$2"
}
assert_log_not_contains() { # assert_log_not_contains <固定串> <说明>
    checks=$((checks + 1))
    if grep -q -F -- "$1" "$lastlog"; then
        fail "$2（最近输出中出现不应有的「$1」）"
    fi
    printf '[test-install] 通过：%s\n' "$2"
}
count_glob() { # count_glob <目录> <通配模式>
    n=0
    for f in "$1"/$2; do
        [ -e "$f" ] && n=$((n + 1))
    done
    printf '%s' "$n"
}
assert_same_file() { # assert_same_file <文件> <快照> <说明>：字节级不变（cmp）
    checks=$((checks + 1))
    cmp -s "$1" "$2" || fail "$3（$1 与快照不一致：$(diff "$2" "$1" | head -5)）"
    printf '[test-install] 通过：%s\n' "$3"
}
assert_count_eq() { # assert_count_eq <文件> <固定串> <期望次数> <说明>
    checks=$((checks + 1))
    n="$(grep -c -F -- "$2" "$1" || true)"
    [ "$n" = "$3" ] || fail "$4（$1 中「$2」出现 $n 次；期望 $3）"
    printf '[test-install] 通过：%s\n' "$4"
}
install_() { # install_ [install.sh 选项...]；最近一次输出落 $lastlog
    PATH="$fakebin:$PATH" DSH_HOME="$home" sh "$repo_root/scripts/install.sh" \
        --skip-dsh --skip-build "$@" > "$lastlog" 2>&1 || {
        cat "$lastlog" >> "$log"
        fail "install.sh $* 退出非 0"
    }
    cat "$lastlog" >> "$log"
}
install_expect_fail() { # install_expect_fail <期望文案> [install.sh 选项...]：断言失败且输出含文案
    expect="$1"
    shift
    if PATH="$fakebin:$PATH" DSH_HOME="$home" sh "$repo_root/scripts/install.sh" \
        --skip-dsh --skip-build "$@" > "$lastlog" 2>&1; then
        cat "$lastlog" >> "$log"
        fail "install.sh $* 应当失败但退出 0"
    fi
    cat "$lastlog" >> "$log"
    assert_log_contains "$expect" "失败文案含「$expect」"
}

pdir="$home/profiles/fff"
manifest="$pdir/package.json"
: > "$log"
# 用例的样例选择集：TUI + 第一个底座包（覆盖「两个包 + 一个跨包 link: 依赖」的常态）
sample="TUI c-memory"

# 1）首次安装：不产生备份；示例资产与 21 包口径对齐
install_ --plugins "$sample"
assert_log_contains "安装 dsh 0.3.0-rc.4" "默认安装目标版本为 0.3.0-rc.4"
assert_eq "$(count_glob "$pdir" '*.bak.*')" 0 "首次安装不产生备份"
assert_count_eq "$pdir/cordis.patch.yml" "theme: dark" 1 "示例资产 TUI 主题为 dark"
assert_count_eq "$pdir/cordis.patch.yml" "- id: session-title-llm" 1 "示例资产停用官方首条标题 provider（标题归 TUI）"
assert_count_eq "$pdir/cordis.patch.yml" "- id: plan-mode" 1 "示例资产默认停挂官方 plan-mode"
assert_count_eq "$pdir/cordis.patch.yml" "# install.sh generated: hmr-root-begin v1" 1 "生成区写入 hmr 配置热重载条目"
assert_count_eq "$pdir/cordis.patch.yml" "    root: []" 1 "主 profile 生成区 root 空数组（只监听配置）"
assert_count_eq "$pdir/cordis.patch.yml" "    base: '$repo_root'" 0 "主 profile 不写 hmr base（仓库路径）"
assert_count_eq "$pdir/pnpm-workspace.yaml" "# install.sh generated: overrides-begin v1" 1 "生成区写入 overrides"
assert_contains "$pdir/pnpm-workspace.yaml" "\"@dsh-toolset/c-path\": \"file:$repo_root/c-path\"" "overrides 覆盖嵌套 link: 依赖（c-memory → c-path）"
assert_contains "$manifest" "\"@dsh-toolset/tui\": \"file:$repo_root/TUI\"" "本仓库依赖按 file: 指向仓库绝对路径"

# 1b）手写 hmr 行：不追加生成区，保留用户配置
install_ --plugins "$sample" --profile hmanual
hpatch="$home/profiles/hmanual/cordis.patch.yml"
awk '/^# install\.sh generated: hmr-root-begin v1$/{skip=1} /^# install\.sh generated: hmr-root-end v1$/{skip=0; next} !skip' "$hpatch" > "$hpatch.tmp" &&
    mv "$hpatch.tmp" "$hpatch"
printf "\n- id: hmr\n  config:\n    root: ['/tmp/manual-hmr']\n" >> "$hpatch"
install_ --plugins "$sample" --profile hmanual --sync
assert_count_eq "$hpatch" "# install.sh generated: hmr-root-begin v1" 0 "手写 hmr 行时不追加生成区"
assert_count_eq "$hpatch" "root: ['/tmp/manual-hmr']" 1 "手写 hmr 配置保留"
assert_log_contains "检测到手写 - id: hmr" "手写 hmr 有提示"

# 2）--sync 连跑两次：清单内容未变，不写、不备份
install_ --plugins "$sample" --sync
install_ --plugins "$sample" --sync
assert_eq "$(count_glob "$pdir" '*.bak.*')" 0 "--sync 连跑两次不新增备份"

# 3）--force 且内容未变：同样不备份
install_ --plugins "$sample" --force
assert_eq "$(count_glob "$pdir" '*.bak.*')" 0 "--force 同内容不新增备份"

# 4）--dry-run：不改动 profile 目录
before="$(ls -1 "$pdir")"
install_ --plugins "$sample" --sync --dry-run
assert_eq "$(ls -1 "$pdir")" "$before" "--dry-run 不改动 profile 目录"

# 5）内容确有变化：备份 1 份、再跑不增；用户自加依赖 / bundle 保留
node -e '
const fs = require("fs");
const file = process.argv[1];
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.dependencies["@deepseek-ai/dsh-session-stats"] = "0.3.0-rc.4";
manifest.dsh.profile.bundles.push("@deepseek-ai/dsh-session-stats", "some-third-party-bundle");
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
' "$manifest"
install_ --plugins "$sample c-path" --sync
assert_contains "$manifest" '"@dsh-toolset/c-path"' "合并补挂 c-path"
assert_contains "$manifest" '"@deepseek-ai/dsh-session-stats"' "用户自加依赖保留"
assert_contains "$manifest" '"some-third-party-bundle"' "用户自加 bundle 保留"
assert_eq "$(count_glob "$pdir" 'package.json.bak.*')" 1 "内容有变化时产生 1 份备份"
install_ --plugins "$sample c-path" --sync
assert_eq "$(count_glob "$pdir" 'package.json.bak.*')" 1 "再跑 --sync 不再新增备份"

# 5b）包改名残留（独立 profile）：旧名（依赖值仍 link: 指向本仓库）按本仓条目移除，
#     不被当成「用户自加」保留；同一轮里真·用户自加 bundle 仍保留
rpdir="$home/profiles/trename"
rmanifest="$rpdir/package.json"
install_ --plugins "$sample c-path" --profile trename
node -e '
const fs = require("fs");
const file = process.argv[1];
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.dependencies["@dsh-toolset/c-path-old"] = manifest.dependencies["@dsh-toolset/c-path"];
delete manifest.dependencies["@dsh-toolset/c-path"];
manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.map((name) =>
  name === "@dsh-toolset/c-path" ? "@dsh-toolset/c-path-old" : name,
);
manifest.dsh.profile.bundles.push("some-third-party-bundle");
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
' "$rmanifest"
install_ --plugins "$sample c-path" --profile trename --sync
assert_not_contains "$rmanifest" '@dsh-toolset/c-path-old' "改名残留（依赖 + bundle）被移除"
assert_contains "$rmanifest" '"@dsh-toolset/c-path"' "当前名照常挂载"
assert_contains "$rmanifest" '"some-third-party-bundle"' "真·用户自加 bundle 仍保留"

# 6）--force 且内容有变：备份 1 份并覆盖
install_ --plugins "$sample c-path" --force
assert_eq "$(count_glob "$pdir" 'package.json.bak.*')" 2 "--force 内容有变时备份 1 份"

# 7）标题 provider：本脚本不再改写 patch（旧代 --take-over-title 已删除）
assert_count_eq "$pdir/cordis.patch.yml" "title-takeover" 0 "patch 不再出现标题接管生成区"
install_expect_fail "未知参数：" --plugins "$sample" --sync --take-over-title

# 8）树外官方插件版本检查：一致 / 不一致 / 非精确 / link: 排除 / 解析失败 / 版本取不到
vdir="$home/profiles/vercheck"
vmanifest="$vdir/package.json"
write_vmanifest() { # write_vmanifest <dependencies JSON 片段>
    install_ --profile vercheck --plugins "$sample" > /dev/null 2>&1 || true
    node -e '
const fs = require("fs");
const [file, extra] = process.argv.slice(1);
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
// 版本检查子用例互相隔离：先清掉上一例留下的树外 @deepseek-ai/dsh-* 依赖
for (const name of Object.keys(manifest.dependencies))
  if (name.startsWith("@deepseek-ai/dsh-")) delete manifest.dependencies[name];
for (const [name, spec] of Object.entries(JSON.parse(extra))) manifest.dependencies[name] = spec;
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
' "$vmanifest" "$1"
}
install_v() { install_ --profile vercheck --plugins "$sample"; }

# 8a）无此类依赖：跳过（不告警）
write_vmanifest '{"@dsh-toolset/tui":"link:/tmp/nowhere"}'
install_v
assert_log_contains "无树外官方插件依赖" "无树外依赖时跳过检查"
assert_eq "$(count_glob "$vdir" '*.bak.*')" 0 "版本检查为只读（无备份产生）"

# 8b）不一致（多条目）：逐条告警 + 精确提示，且不落盘、仍退出 0
write_vmanifest '{"@deepseek-ai/dsh-session-stats":"0.1.7-rc.2","@deepseek-ai/dsh-message-feedback":"^0.1.0"}'
install_v
assert_log_contains "dsh-session-stats：0.1.7-rc.2 → 与宿主不一致" "报出第 1 条不一致"
assert_log_contains "dsh-message-feedback：^0.1.0 → 与宿主不一致" "报出第 2 条不一致"
assert_log_contains "cd $vdir && pnpm install" "给出精确修复提示"
assert_eq "$(count_glob "$vdir" '*.bak.*')" 0 "不一致告警不落盘"

# 8c）一致（~ 前缀兼容）
write_vmanifest '{"@deepseek-ai/dsh-session-stats":"~0.3.0-rc.4"}'
install_v
assert_log_contains "与宿主 dsh 一致（0.3.0-rc.4）" "~ 前缀下判定一致"
assert_log_not_contains "与宿主不一致" "一致时不告警"

# 8d）非精确版本：单列「无法自动判定」，不给改 pin 的强建议
write_vmanifest '{"@deepseek-ai/dsh-session-stats":">=0.2.0"}'
install_v
assert_log_contains "无法自动判定" "非精确版本单列"
assert_log_not_contains "cd $vdir && pnpm install" "非精确版本不给改 pin 提示"

# 8e）link: 值排除（无候选）
write_vmanifest '{"@deepseek-ai/dsh-session-stats":"link:../somewhere"}'
install_v
assert_log_contains "无树外官方插件依赖" "link: 值被排除"

# 8f）manifest 解析失败：warn 跳过，退出码仍为 0（install_ 已隐含断言）
printf '{ broken json\n' > "$vmanifest"
install_v
assert_log_contains "无法解析" "解析失败时告警跳过"

# 8g）dsh 存在但版本输出为空：告警跳过（「PATH 无 dsh」态受本机真实 dsh 限制，无法安全模拟）
# 上一例故意写坏 manifest；先恢复为合法 JSON 再继续后续只读检查
printf '{"name":"dsh-profile-vercheck","private":true,"dependencies":{},"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base"]}}}\n' > "$vmanifest"
write_vmanifest '{"@deepseek-ai/dsh-session-stats":"0.1.7-rc.2"}'
printf '#!/bin/sh\nexit 0\n' > "$fakebin/dsh"
install_v
assert_log_contains "拿不到 dsh --version 输出" "版本取不到时告警跳过"
assert_log_not_contains "与宿主不一致" "版本取不到时不判不一致"
fake_dsh_ok

# 9）收尾自检（--dump-config）：通过 / stderr 告警 / rc≠0 / --skip-verify / --dry-run / 截断
write_vmanifest '{"@deepseek-ai/dsh-session-stats":"0.3.0-rc.4"}'

# 9a）通过：rc=0 且 stderr 为空
install_v
assert_log_contains "收尾自检通过" "自检通过输出"
assert_log_not_contains "自检未通过" "通过时不告警"

# 9b）stderr 非空（多行 + % 与反斜杠）：告警，但不改退出码（install_ 已隐含断言）
fake_dsh_dump 'dsh: [patch] entry no-such-id not found
line2: 50% done
line3: back\slash path' 0
install_v
assert_log_contains "收尾自检未通过" "stderr 非空时告警"
assert_log_contains "no-such-id" "stderr 原文透出"
assert_log_contains "50% done" "格式串安全（% 原样）"
assert_log_contains "back\slash path" "转义安全（反斜杠原样）"

# 9c）退出码非 0：告警含退出码
fake_dsh_dump 'boom: dump-config failed' 3
install_v
assert_log_contains "退出码 3" "报出退出码"
assert_log_contains "boom: dump-config failed" "报出错误文本"

# 9d）--skip-verify：跳过且不执行自检（失败态 stub 仍生效）
install_ --profile vercheck --plugins "$sample" --skip-verify
assert_log_contains "按 --skip-verify 跳过" "skip-verify 生效"
assert_log_not_contains "自检未通过" "skip-verify 下不执行自检"

# 9e）--dry-run：只打印将执行的命令
install_v --dry-run
assert_log_contains "dsh --profile vercheck --dump-config" "dry-run 打印自检命令"
assert_log_not_contains "收尾自检通过" "dry-run 不执行自检"

# 9f）超长 stderr：截到前 20 行并注明
long_msg="$(
    i=1
    while [ "$i" -le 25 ]; do
        printf 'err line %s\n' "$i"
        i=$((i + 1))
    done
)"
fake_dsh_dump "$long_msg" 0
install_v
assert_log_contains "仅显示前 20 行" "超长 stderr 有截断提示"
assert_log_contains "err line 20" "截断保留前 20 行"
assert_log_not_contains "err line 21" "截断丢弃后续行"

fake_dsh_ok

# 10）--sync 收窄选择集：按当前选择集移除本仓库条目（依赖 + bundle），非本仓库条目保留
install_ --plugins "$sample c-path" --sync
node -e '
const fs = require("fs");
const file = process.argv[1];
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
manifest.dependencies["@deepseek-ai/dsh-session-stats"] = "0.3.0-rc.4";
manifest.dsh.profile.bundles.push("@deepseek-ai/dsh-session-stats", "some-third-party-bundle");
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
' "$manifest"
install_ --plugins "$sample" --sync
assert_not_contains "$manifest" '"@dsh-toolset/c-path"' "--sync 移除已不在选择集的本仓库条目（依赖 / bundle）"
assert_contains "$manifest" '"@deepseek-ai/dsh-session-stats"' "--sync 收窄后非本仓库依赖仍保留"
assert_contains "$manifest" '"some-third-party-bundle"' "--sync 收窄后非本仓库 bundle 仍保留"
assert_log_contains "已按当前选择集移除本仓库条目：bundle [@dsh-toolset/c-path]" "收窄时打移除日志并列明移除名单"

# 11）并行构建：帮助文案 + 非法 BUILD_JOBS 在构建前被拒（不真构建）
sh "$repo_root/scripts/install.sh" --help > "$work/help.txt" 2>&1
assert_contains "$work/help.txt" "BUILD_JOBS" "--help 说明 BUILD_JOBS"
assert_contains "$work/help.txt" "BUILD_RUNNER" "--help 说明 BUILD_RUNNER"
assert_contains "$work/help.txt" "--dsh-version <版本>  安装的 dsh 版本（默认 0.3.0-rc.4）" "--help 默认版本为 0.3.0-rc.4"
if PATH="$fakebin:$PATH" DSH_HOME="$home" BUILD_JOBS=abc sh "$repo_root/scripts/install.sh" \
    --skip-dsh --skip-verify --profile buildjobs --plugins c-path > "$lastlog" 2>&1; then
    cat "$lastlog" >> "$log"
    fail "非法 BUILD_JOBS 应退出非 0"
fi
assert_log_contains "BUILD_JOBS 必须是正整数" "非法 BUILD_JOBS 在构建前被拒"

# 12）双 profile：主 profile 走 file: 快照、伴随 <主名>-test 走 link:，其余内容一致
dmain="$home/profiles/dual"
dtest="$home/profiles/dual-test"
install_ --plugins "$sample" --profile dual
assert_contains "$dmain/package.json" '"@dsh-toolset/tui": "file:' "主 profile 依赖用 file:（快照安装）"
assert_not_contains "$dmain/package.json" '"@dsh-toolset/tui": "link:' "主 profile 不再用 link:"
assert_contains "$dtest/package.json" '"@dsh-toolset/tui": "link:' "伴随 profile 依赖用 link:"
assert_contains "$dtest/package.json" '"name": "dsh-profile-dual-test"' "伴随 profile 清单名带 -test"
assert_eq \
    "$(node -e 'const fs=require("fs");const r=(f)=>Object.keys(JSON.parse(fs.readFileSync(f,"utf8")).dependencies).sort().join(",");process.stdout.write(r(process.argv[1])===r(process.argv[2])?"same":r(process.argv[1])+" != "+r(process.argv[2]))' "$dmain/package.json" "$dtest/package.json")" \
    "same" "两 profile 依赖键集相同"
assert_eq \
    "$(node -e 'const fs=require("fs");const r=(f)=>JSON.stringify(JSON.parse(fs.readFileSync(f,"utf8")).dsh);process.stdout.write(r(process.argv[1])===r(process.argv[2])?"same":"diff")' "$dmain/package.json" "$dtest/package.json")" \
    "same" "两 profile 的 dsh.profile.bundles 一致"
assert_count_eq "$dmain/cordis.patch.yml" "    base: '$repo_root'" 0 "主 profile 不监听仓库"
assert_count_eq "$dtest/cordis.patch.yml" "    base: '$repo_root'" 1 "伴随 profile 启用 hmr（base 指仓库）"
assert_count_eq "$dtest/cordis.patch.yml" "    root: ['.']" 1 "伴随 profile 的 hmr root 相对 base"
assert_count_eq "$dtest/cordis.patch.yml" "      - '**/*.md'" 1 "伴随 profile 忽略 Markdown"
assert_eq \
    "$(node -e '
const fs = require("fs");
const [a, b] = process.argv.slice(1);
const strip = (f) => {
  const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
  const bi = lines.indexOf("# install.sh generated: hmr-root-begin v1");
  const ei = lines.indexOf("# install.sh generated: hmr-root-end v1");
  return (bi >= 0 && ei > bi ? [...lines.slice(0, bi), ...lines.slice(ei + 1)] : lines)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n*$/, "\n");
};
process.stdout.write(strip(a) === strip(b) ? "same" : "diff");
' "$dmain/cordis.patch.yml" "$dtest/cordis.patch.yml")" \
    "same" "两 profile 的 cordis.patch.yml 除 hmr 生成区外逐字节一致"
assert_eq \
    "$(node -e '
const fs = require("fs");
const [mainFile, testFile] = process.argv.slice(1);
const lines = fs.readFileSync(mainFile, "utf8").split(/\r?\n/);
const bi = lines.indexOf("# install.sh generated: overrides-begin v1");
const ei = lines.indexOf("# install.sh generated: overrides-end v1");
const stripped = (bi >= 0 && ei > bi ? [...lines.slice(0, bi), ...lines.slice(ei + 1)] : lines)
  .join("\n")
  .replace(/\n{3,}/g, "\n\n")
  .replace(/\n*$/, "\n");
const got = fs.readFileSync(testFile, "utf8").replace(/\n*$/, "\n");
process.stdout.write(stripped === got ? "same" : "diff");
' "$dmain/pnpm-workspace.yaml" "$dtest/pnpm-workspace.yaml")" \
    "same" "伴随 profile 的 pnpm-workspace.yaml = 主 profile 剥掉 overrides 生成区后的内容"
assert_count_eq "$dtest/pnpm-workspace.yaml" "# install.sh generated: overrides-begin v1" 0 "伴随 profile 不继承 overrides 生成区"
assert_log_contains "4b/5 生成伴随 profile（dual-test" "日志报出伴随 profile"

# 12a）幂等：重跑不产生新备份、内容不变
before_bak="$(count_glob "$dmain" '*.bak.*')"
install_ --plugins "$sample" --profile dual --sync
assert_eq "$(count_glob "$dmain" '*.bak.*')" "$before_bak" "重跑 --sync 不新增主 profile 备份"
assert_eq "$(count_glob "$dtest" '*.bak.*')" 0 "伴随 profile 内容未变时不产生备份"

# 12b）--no-test-profile：只装主 profile
install_ --plugins "$sample" --profile solo --no-test-profile
assert_eq "$([ -d "$home/profiles/solo" ] && echo yes || echo no)" "yes" "--no-test-profile 仍装主 profile"
assert_eq "$([ -e "$home/profiles/solo-test" ] && echo yes || echo no)" "no" "--no-test-profile 不生成伴随 profile"

# 12c）--profile-test：自定义伴随名
install_ --plugins "$sample" --profile named --profile-test named-dev
assert_eq "$([ -d "$home/profiles/named-dev" ] && echo yes || echo no)" "yes" "--profile-test 用自定义名"

# 12d）--mode link：主 profile 也用软链接（开发期形态）
install_ --plugins "$sample" --profile devlink --mode link
assert_contains "$home/profiles/devlink/package.json" '"@dsh-toolset/tui": "link:' "--mode link 时主 profile 用 link:"
assert_count_eq "$home/profiles/devlink/pnpm-workspace.yaml" "# install.sh generated: overrides-begin v1" 0 "--mode link 不写 overrides 生成区"

# 12e）协议切换：已有 link: 清单 → 默认 copy 的 --sync 改成 file:（旧 link 条目按本仓库条目处理）
install_ --plugins "$sample" --profile devlink --sync
assert_contains "$home/profiles/devlink/package.json" '"@dsh-toolset/tui": "file:' "--sync 把 link: 切成 file:"
assert_not_contains "$home/profiles/devlink/package.json" '"@dsh-toolset/tui": "link:' "切换后不残留 link:"
assert_count_eq "$home/profiles/devlink/pnpm-workspace.yaml" "# install.sh generated: overrides-begin v1" 1 "切到 copy 后写入 overrides 生成区"

# 12e-补）再切回 link：生成区里的 file: 覆盖会让这些包钉成快照副本、link 语义失效，必须删掉
install_ --plugins "$sample" --profile devlink --mode link
assert_count_eq "$home/profiles/devlink/pnpm-workspace.yaml" "# install.sh generated: overrides-begin v1" 0 "--mode link 移除 overrides 生成区"
assert_log_contains "已移除 overrides 生成区" "日志报出移除 overrides 生成区"

# 12f）非法 --mode：写盘前被拒
install_expect_fail "--mode 只接受 copy" --plugins TUI --profile badmode --mode tarball

# 13）接线一致性：canonical_pkgs ←→ test-parallel.sh default_pkgs ←→ 仓库包目录（21 个包）
canonical="$(sed -n 's/^canonical_pkgs="\(.*\)"$/\1/p' "$repo_root/scripts/install.sh")"
[ -n "$canonical" ] || fail "无法从 install.sh 提取 canonical_pkgs（sed 模式失效？）"
default_pkgs="$(sed -n 's/^default_pkgs="\(.*\)"$/\1/p' "$repo_root/scripts/test-parallel.sh")"
[ -n "$default_pkgs" ] || fail "无法从 test-parallel.sh 提取 default_pkgs（sed 模式失效？）"
assert_eq "$canonical" "$default_pkgs" "canonical_pkgs 与 test-parallel.sh default_pkgs 同序"
consistency="$(node -e '
const fs = require("fs");
const path = require("path");
const [root, canonical] = process.argv.slice(1);
// 仓库包目录 = 根目录下 package.json 的 name 以 @dsh-toolset/ 开头的子目录
const dirs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
  .map((entry) => entry.name)
  .filter((name) => {
    try {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(root, name, "package.json"), "utf8"),
      );
      return typeof manifest.name === "string" && manifest.name.startsWith("@dsh-toolset/");
    } catch {
      return false;
    }
  });
const canon = canonical.trim().split(/\s+/);
const sorted = (list) => [...new Set(list)].sort();
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const problems = [];
if (canon.length !== 21 || dirs.length !== 21)
  problems.push(`包数不是 21：canonical ${canon.length} / 目录 ${dirs.length}`);
if (!eq(sorted(canon), sorted(dirs))) {
  const onlyCanon = sorted(canon).filter((name) => !dirs.includes(name));
  const onlyDirs = sorted(dirs).filter((name) => !canon.includes(name));
  problems.push(
    `集合不一致：只在 canonical=${onlyCanon.join(",") || "（无）"} / 只在目录=${onlyDirs.join(",") || "（无）"}`,
  );
}
console.log(problems.length ? problems.join("；") : "ok");
' "$repo_root" "$canonical")"
assert_eq "$consistency" "ok" "canonical_pkgs 与仓库包目录一致且为 21 个包"
missing=""
for d in $canonical; do
    [ -d "$repo_root/$d" ] || missing="$missing $d"
done
assert_eq "$missing" "" "canonical_pkgs 每个目录都存在"

# 14）构建序：拓扑分波脚本按依赖分波（c-parse 先于 c-command，c-memory 先于 c-channel）
waves="$(sh "$repo_root/scripts/pkg-order.sh" $canonical)"
wave_of() { # wave_of <包名>：返回它所在波次序号（1 基）
    n=0
    printf '%s\n' "$waves" | while IFS= read -r wave; do
        n=$((n + 1))
        case " $wave " in
            *" $1 "*) printf '%s' "$n" && break ;;
        esac
    done
}
assert_eq "$(wave_of c-parse)" "1" "c-parse 在第一波"
assert_eq "$(wave_of c-memory)" "2" "c-memory 在第二波（依赖 c-path 已建）"
assert_eq "$(wave_of c-command)" "2" "c-command 在第二波（依赖 c-parse 已建）"
assert_eq "$(wave_of c-channel)" "2" "c-channel 在第二波（依赖 c-sync 已建）"

# 15）Node 版本门槛：只接受 >=26.13.1（其余命令委托真 node）
real_node="$(command -v node)"
gatebin="$work/gatebin"
mkdir -p "$gatebin"
fake_node() { # fake_node <版本>：gate 读版本号，其余 node 调用委托真 node
    printf '#!/bin/sh\nif [ "$1" = "-p" ] && [ "$2" = "process.versions.node" ]; then echo %s; exit 0; fi\nexec "%s" "$@"\n' "$1" "$real_node" > "$gatebin/node"
    chmod +x "$gatebin/node"
}
assert_node_rejected() { # assert_node_rejected <版本>
    fake_node "$1"
    if PATH="$gatebin:$fakebin:$PATH" DSH_HOME="$home" sh "$repo_root/scripts/install.sh" \
        --skip-dsh --skip-build --profile "gate-$1" --plugins "$sample" --no-test-profile > "$lastlog" 2>&1; then
        cat "$lastlog" >> "$log"
        fail "Node $1 应被拒绝但退出 0"
    fi
    cat "$lastlog" >> "$log"
    assert_log_contains "node 版本不满足要求" "Node $1 被拒绝"
    assert_eq "$([ -e "$home/profiles/gate-$1" ] && echo yes || echo no)" "no" "Node $1 被拒时不建 profile"
}
assert_node_rejected "24.16.0"
assert_node_rejected "24.22.3"
assert_node_rejected "25.0.0"
assert_node_rejected "26.13.0"
for okver in 26.13.1 26.15.1 27.0.0; do
    fake_node "$okver"
    if ! PATH="$gatebin:$fakebin:$PATH" DSH_HOME="$home" sh "$repo_root/scripts/install.sh" \
        --skip-dsh --skip-build --profile "gate-$okver" --plugins "$sample" --no-test-profile > "$lastlog" 2>&1; then
        cat "$lastlog" >> "$log"
        fail "Node $okver 应放行但退出非 0"
    fi
    cat "$lastlog" >> "$log"
    assert_log_not_contains "node 版本不满足" "Node $okver 放行"
done

printf '[test-install] 全部 %s 项通过\n' "$checks"
