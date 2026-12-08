#!/usr/bin/env sh
# 在临时 DSH_HOME 与临时 profile 里起新代 TUI（人工验收用，不碰 ~/.dsh）。
#
# 做法：先把 21 个包装进 profiles/<名字>/（link 到仓内目录），再把该 profile 软链进
# 临时 DSH_HOME，最后把 dsh 领进当前终端；退出后临时物留在 tmp/ 下，可自行检查或删。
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
skip_build=0
for arg in "$@"; do
    case "$arg" in
        --skip-build) skip_build=1 ;;
    esac
done

case "$home" in
    "$HOME/.dsh" | "$HOME/.dsh"/*)
        printf '拒绝使用真实 home（%s）：本脚本只跑临时 DSH_HOME，换位置用 NEWGEN_DSH_HOME\n' "$home" >&2
        exit 1
        ;;
esac

if ! command -v dsh >/dev/null 2>&1; then
    printf '找不到 dsh 命令：先把宿主 dsh 装好（见 docs/DEVELOPMENT.md 的「一键安装」）\n' >&2
    exit 1
fi
if [ ! -f "$root/profiles/$profile/package.json" ]; then
    printf 'profile 不存在：%s\n可用的：%s\n' "$root/profiles/$profile" "$(ls "$root/profiles" | tr '\n' ' ')" >&2
    exit 1
fi

if [ "$skip_build" = 0 ]; then
    printf '[1/3] 构建全部子包 …\n'
    ( cd "$root" && pnpm run build ) || exit 1
fi

printf '[2/3] 装 profile 依赖（--ignore-workspace，不污染根工作区）…\n'
pnpm --dir "$root/profiles/$profile" install --ignore-workspace --store-dir "$root/.pnpm-store" || exit 1

mkdir -p "$home/profiles" || exit 1
ln -sfn "$root/profiles/$profile" "$home/profiles/$profile" || exit 1

printf '[3/3] 起 TUI\n'
printf '  DSH_HOME = %s\n  profile  = %s\n  仓库     = %s\n' "$home" "$profile" "$root"
printf '  提示：退出后临时物留在 %s，看配置用 dsh --profile %s --dump-config\n\n' "$home" "$profile"

env DSH_HOME="$home" dsh --profile "$profile" "$@"
code=$?
exit "$code"
