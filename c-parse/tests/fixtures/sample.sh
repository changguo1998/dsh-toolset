#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"

build() {
  local target="$1"
  echo "building ${target}"
  sh -c "make -C '${ROOT}' '${target}'"
}

build app | tee build.log
