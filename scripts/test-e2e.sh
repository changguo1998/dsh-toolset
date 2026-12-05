#!/usr/bin/env sh
# e2e 用例入口：跑 e2e/*.test.ts（真宿主装配用例）。
# 新代批次 0 删除了旧代的逐包用例与夹具，新用例按 IMPLEMENTATION.md 第 9 节第 5 条的场景
# 随相关批次补齐（最晚批次 7）。当前无用例时给出明示并退出 0，避免根链出现「假失败」。
#
# 用法：sh scripts/test-e2e.sh
set -u
root="$(cd "$(dirname "$0")/.." && pwd)" || exit 1
cd "$root" || exit 1

found=0
for f in e2e/*.test.ts; do
    [ -f "$f" ] && found=1 && break
done
if [ "$found" = 0 ]; then
    printf 'SKIP  e2e：当前无用例（新代用例随批次补齐，最晚批次 7）\n'
    exit 0
fi

node --experimental-transform-types --test --test-force-exit --test-concurrency=4 e2e/*.test.ts
