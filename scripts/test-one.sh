#!/usr/bin/env sh
# 并行调度的单包执行单元：直接执行一个子包 `<脚本>` 的脚本体，输出写 <dir>/<safe>.log，
# 退出码与耗时分别写 <dir>/<safe>.exit、<dir>/<safe>.ms（safe = 包名经 `/`、`.` 替换后的
# 安全文件名，避免嵌套路径；由 test-parallel.sh 的 GNU parallel / xargs 调度后统一聚合）。
# 脚本由 TEST_SCRIPT 指定（缺省 test，也可为 check / build），包内没有该脚本时记 SKIP。
#
# 缓存：脚本名为 test / check / build 时，先经 scripts/test-cache.mjs 算输入哈希并查缓存
# （node_modules/.cache/test-hash/）；命中写 CACHE 行并直接返回，未命中才执行；成功后写记录、
# 失败清记录。TEST_CACHE=0 时不读缓存、全部重跑（成功刷新记录、失败清除记录）。
#
# 不经 `pnpm run`：pnpm 会把 NODE_V8_COVERAGE 从脚本环境里清掉，覆盖率采集需要它
# 传进 node --test 的子进程。脚本体只用到 node / sh，PATH 补上本包 node_modules/.bin。
set -u
pkg="$1"
dir="$2"
script="${TEST_SCRIPT:-test}"
root="$(cd "$(dirname "$0")/.." && pwd)"
pkgdir="$root/$pkg"
safe=$(printf '%s' "$pkg" | tr '/.' '__')
t0=$(date +%s%N)
body=$(node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(p.scripts?.[process.argv[2]] ?? "")' "$pkgdir/package.json" "$script" 2> /dev/null)
if [ -z "$body" ]; then
    echo "SKIP $pkg（缺少 $script 脚本）" > "$dir/$safe.log"
    echo 0 > "$dir/$safe.exit"
    echo 0 > "$dir/$safe.ms"
    exit 0
fi

cacheable=0
case "$script" in
    test | check | build) cacheable=1 ;;
esac
cache_on=1
[ "${TEST_CACHE:-1}" = "0" ] && cache_on=0
hash=""
hash_note=""
if [ "$cacheable" = 1 ]; then
    hash=$(node "$root/scripts/test-cache.mjs" hash "$pkg" "$script" 2> /dev/null) || hash=""
    if ! printf '%s' "$hash" | grep -qE '^[0-9a-f]{64}$'; then
        hash=""
        hash_note="WARN  缓存哈希计算失败，按未命中处理"
    elif [ "$cache_on" = 1 ] && node "$root/scripts/test-cache.mjs" hit "$pkg" "$script" "$hash" > /dev/null 2>&1; then
        printf 'CACHE %s %s %s\n' "$pkg" "$script" "$hash" > "$dir/$safe.log"
        echo 0 > "$dir/$safe.exit"
        echo $((($(date +%s%N) - t0) / 1000000)) > "$dir/$safe.ms"
        exit 0
    fi
fi

(
    cd "$pkgdir" || exit 1
    PATH="$PWD/node_modules/.bin:$PATH" sh -c "$body"
) > "$dir/$safe.log" 2>&1
code=$?
if [ -n "$hash_note" ]; then
    printf '%s\n' "$hash_note" >> "$dir/$safe.log"
fi
if [ "$cacheable" = 1 ]; then
    if [ "$code" = 0 ] && [ -n "$hash" ]; then
        if ! node "$root/scripts/test-cache.mjs" record "$pkg" "$script" "$hash" >> "$dir/$safe.log" 2>&1; then
            printf 'WARN  缓存记录写入失败\n' >> "$dir/$safe.log"
        fi
    elif [ "$code" != 0 ]; then
        node "$root/scripts/test-cache.mjs" clear "$pkg" "$script" > /dev/null 2>&1 || true
    fi
fi
echo "$code" > "$dir/$safe.exit"
echo $((($(date +%s%N) - t0) / 1000000)) > "$dir/$safe.ms"
exit $code
