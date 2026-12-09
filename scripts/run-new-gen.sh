#!/usr/bin/env sh
# 在临时 DSH_HOME 与临时 profile 里起新代 TUI（人工验收用，不碰 ~/.dsh，也不往仓内写运行产物）。
#
# 做法：
#   1. 把仓内 profile 的清单复制到 `<临时 home>/profiles/<名字>/`，`link:../../x` 重写成仓内绝对
#      路径（于是 node_modules 与宿主生成的 cordis.yml、宽度符号列表全部落在临时目录里）；
#   2. 在该临时 profile 里装依赖（--ignore-workspace，不污染根工作区）；
#   3. 把 dsh 领进当前终端。
#
# 用法：
#   sh scripts/run-new-gen.sh                 # 起 new-gen-batch7 profile
#   sh scripts/run-new-gen.sh --skip-build    # 跳过 pnpm run build（已构建过时更快）
#   PROFILE=其他名字 sh scripts/run-new-gen.sh
#   NEWGEN_DSH_HOME=/some/tmp/dsh-home sh scripts/run-new-gen.sh   # 换临时 home 位置
#
# 注意：故意不读环境里的 DSH_HOME——该变量由 dsh 自己设置（默认 ~/.dsh），
# 直接沿用会往真实 home 里装 profile。要换位置请用 NEWGEN_DSH_HOME。
#
# 退出码即 dsh 的退出码；前置步骤失败时以非 0 退出并打印原因。
set -u

root="$(cd "$(dirname "$0")/.." && pwd)" || exit 1
profile="${PROFILE:-new-gen-batch7}"
home="${NEWGEN_DSH_HOME:-$root/tmp/dsh-home}"
store="$root/tmp/pnpm-store"
skip_build=0
rest=""
for arg in "$@"; do
    case "$arg" in
        --skip-build) skip_build=1 ;;
        *) rest="$rest $arg" ;;
    esac
done

case "$home" in
    "$HOME/.dsh" | "$HOME/.dsh"/*)
        printf '拒绝使用真实 home（%s）：本脚本只跑临时 DSH_HOME，换位置用 NEWGEN_DSH_HOME\n' "$home" >&2
        exit 1
        ;;
esac

if ! command -v dsh > /dev/null 2>&1; then
    printf '找不到 dsh 命令：先把宿主 dsh 装好（见 docs/DEVELOPMENT.md 的「一键安装」）\n' >&2
    exit 1
fi
src_profile="$root/profiles/$profile"
if [ ! -f "$src_profile/package.json" ]; then
    printf 'profile 不存在：%s\n可用的：%s\n' "$src_profile" "$(ls "$root/profiles" | tr '\n' ' ')" >&2
    exit 1
fi

if [ "$skip_build" = 0 ]; then
    printf '[1/3] 构建全部子包 …\n'
    (cd "$root" && pnpm run build) || exit 1
fi

printf '[2/3] 在临时目录装配 profile（运行产物不落在仓内）…\n'
target="$home/profiles/$profile"
# 清掉旧形态：早先版本把仓内 profile 软链到这里，直接写会穿透软链改到仓内文件
if [ -L "$target" ]; then
    rm -f "$target" || exit 1
fi
if [ -e "$target" ] && [ ! -d "$target" ]; then
    printf '临时 profile 位置已被非目录占用：%s\n' "$target" >&2
    exit 1
fi
rm -rf "$target" || exit 1
mkdir -p "$target" "$store" || exit 1
if [ "$target" -ef "$src_profile" ]; then
    printf '拒绝在仓内 profile 目录上装配：%s 与 %s 是同一目录\n' "$target" "$src_profile" >&2
    exit 1
fi
# link:../../x → link:<仓内绝对路径>/x，避免临时目录里的相对路径指错
# 先写临时文件再改名：源与目标在同一目录时也不会把源截断
sed "s|link:\.\./\.\./|link:$root/|g" "$src_profile/package.json" >"$target/.package.json.tmp" || exit 1
mv "$target/.package.json.tmp" "$target/package.json" || exit 1
[ -f "$src_profile/cordis.patch.yml" ] && cp "$src_profile/cordis.patch.yml" "$target/cordis.patch.yml" || exit 1
[ -f "$src_profile/pnpm-workspace.yaml" ] && cp "$src_profile/pnpm-workspace.yaml" "$target/pnpm-workspace.yaml" || exit 1
pnpm --dir "$target" install --ignore-workspace --store-dir "$store" || exit 1

printf '[3/3] 起 TUI\n'
printf '  DSH_HOME = %s\n  profile  = %s\n  仓库     = %s\n' "$home" "$profile" "$root"
printf '  提示：退出后临时物留在 %s（已被 .gitignore 忽略），看配置用 dsh --profile %s --dump-config\n\n' "$home" "$profile"

env DSH_HOME="$home" dsh --profile "$profile" $rest
code=$?
exit "$code"
