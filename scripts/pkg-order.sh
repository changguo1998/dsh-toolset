#!/usr/bin/env sh
# 包构建序：按各包 package.json 的 `@dsh-toolset/*` 依赖做拓扑分波，每波输出一行（空格分隔）。
# 供 scripts/test-parallel.sh 与 scripts/install.sh 共用；两处都不再写死构建先后。
#
# 用法：scripts/pkg-order.sh [包目录名...]     # 缺省 = 仓库根下全部带 package.json 的目录
# 输出：每波一行，波内并行、波间串行（前一波全部完成才建下一波）。
# 判定依据只有 `dependencies` / `devDependencies` 里形如 `@dsh-toolset/<名>` 且目标也在本次
# 输入集合内的条目；指向仓库外（宿主、第三方）的依赖不计入。成环时把剩余包并成最后一波并
# 在 stderr 告警（不静默死等）。
set -u
root="$(cd "$(dirname "$0")/.." && pwd)" || exit 1
cd "$root" || exit 1

if [ $# -gt 0 ]; then
    dirs="$*"
else
    dirs=""
    for manifest in */package.json; do
        d=$(dirname "$manifest")
        case "$d" in
            node_modules | tmp | .*) continue ;;
        esac
        dirs="$dirs $d"
    done
fi

node -e '
const fs = require("fs");
const path = require("path");
const dirs = process.argv.slice(1).filter((d) => fs.existsSync(path.join(d, "package.json")));
const nameOf = new Map();
const depsOf = new Map();
for (const dir of dirs) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  if (typeof manifest.name !== "string") continue;
  nameOf.set(dir, manifest.name);
  const specs = { ...manifest.dependencies, ...manifest.devDependencies };
  depsOf.set(
    dir,
    Object.keys(specs).filter((name) => name.startsWith("@dsh-toolset/")),
  );
}
const byName = new Map();
for (const [dir, name] of nameOf) byName.set(name, dir);
const pending = new Set(nameOf.keys());
const done = new Set();
const waves = [];
while (pending.size > 0) {
  const wave = [];
  for (const dir of pending) {
    const name = nameOf.get(dir);
    const needs = (depsOf.get(dir) || [])
      .filter((dep) => byName.has(dep) && pending.has(byName.get(dep)))
      .length;
    const selfDep = (depsOf.get(dir) || []).includes(name) ? 1 : 0;
    if (needs === 0 && selfDep === 0) wave.push(dir);
  }
  if (wave.length === 0) {
    const rest = [...pending];
    process.stderr.write(`pkg-order.sh: 依赖成环，剩余 ${rest.length} 个包并入最后一波：${rest.join(" ")}\n`);
    waves.push(rest);
    break;
  }
  waves.push(wave);
  for (const dir of wave) {
    pending.delete(dir);
    done.add(dir);
  }
}
for (const wave of waves) process.stdout.write(`${wave.join(" ")}\n`);
' $dirs
