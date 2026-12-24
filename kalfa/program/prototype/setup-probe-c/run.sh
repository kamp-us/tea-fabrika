#!/usr/bin/env bash
# Repeats probe C. Run it from the root of a checkout of this branch: `bash kalfa/program/prototype/setup-probe-c/run.sh <new folder>`
# It makes one extra worktree at 29564882 in the new folder, puts probe B's patch and then this one there, and leaves this checkout as it is.
# To take it away again: `git worktree remove --force <new folder>`
set -euo pipefail
b=kalfa/program/prototype/setup-probe-b
c=kalfa/program/prototype/setup-probe-c
patched=$(realpath -m "${1:?a new folder for the patched worktree}")
if [ ! -d "$patched" ]; then
  git worktree add --detach "$patched" 29564882732f35c52261b0a7784c49e70954f832
  mkdir -p "$patched/$b" "$patched/$c"
  cp "$b"/*.ts "$b/tsconfig.json" "$patched/$b/"
  (cd "$patched" && git apply --whitespace=nowarn) < "$b/library.patch"
  (cd "$patched" && git apply --whitespace=nowarn) < "$c/library.patch"
  (cd "$patched" && nice -n 15 pnpm install --frozen-lockfile)
fi
cp "$c"/*.ts "$c/tsconfig.json" "$patched/$c/"
nice -n 15 node "$patched/$c/n9.ts" "$patched"
