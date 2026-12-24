#!/usr/bin/env bash
# Repeats probe B. Run it from the root of a checkout of this branch: `bash kalfa/program/prototype/setup-probe-b/run.sh <new folder> [part ...]`
# It makes one extra worktree in the new folder, puts `library.patch` there and nowhere else, and leaves this checkout as it is: the control.
# Parts: cases life private n9 trace pack typescript (after cases). No part named means all of them.
set -euo pipefail
here=kalfa/program/prototype/setup-probe-b
patched=$(realpath -m "${1:?a new folder for the patched worktree}"); shift
parts=${*:-cases life private n9 trace pack typescript}
export VITEST_MAX_WORKERS=2
if [ ! -d "$patched" ]; then
  git worktree add --detach "$patched" 29564882732f35c52261b0a7784c49e70954f832
  mkdir -p "$patched/$here"
  (cd "$patched" && git apply --whitespace=nowarn) < "$here/library.patch"
  (cd "$patched" && pnpm install --frozen-lockfile)
fi
mkdir -p "$patched/$here"; cp "$here"/*.ts "$here/tsconfig.json" "$patched/$here/"
out=$here/out-run; mkdir -p "$out"
node="nice -n 15 node"
for part in $parts; do
  case $part in
    cases)
      for shard in 1 2 3; do $node "$patched/$here/run-cases.ts" "$patched" $shard/3 > "$out/cases$shard.txt" 2>&1 & done
      $node "$here/run-cases.ts" . > "$out/cases-control.txt" 2>&1 & wait
      grep -hc '^ok' "$out"/cases[123].txt; grep -h '^GAP' "$out"/cases*.txt || true ;;
    life) $node "$patched/$here/life.ts" "$patched" ;;
    private) mkdir -p "$patched/$here/author"; cp "$here"/author/* "$patched/$here/author/"; $node "$patched/$here/private.ts" "$patched" ;;
    typescript)
      for shard in 1 2 3; do $node "$patched/$here/api-break.ts" "$patched" $shard/3 > "$out/typescript$shard.txt" 2>&1 & done; wait
      cat "$out"/typescript[123].txt ;;
    n9) $node "$patched/$here/n9.ts" "$patched" ;;
    trace)
      $node "$here/trace.ts" . "$out/control.json" > "$out/control.txt" 2>&1 &
      $node "$patched/$here/trace.ts" "$patched" "$out/probe.json" > "$out/probe.txt" 2>&1 & wait
      cmp "$out/control.json" "$out/probe.json" && echo "trace: the same" ;;
    pack)
      $node "$patched/$here/pack.ts" "$patched" | tail -n 1
      $node "$patched/$here/convert.ts" "$patched"
      $node "$patched/$here/pack.ts" "$patched" "$patched/$here/outall/fabrika" | tail -n 1 ;;
  esac
done
