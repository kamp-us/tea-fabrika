#!/bin/sh
# The shared suite and the kill sweep, one process for each part, four side by side. From `lab/`:
#   sh candidates/joined/run-conformance.sh <log folder>
out=${1:?a log folder}
mkdir -p "$out"
printf '%s\n' 'conformance C[137]' 'conformance C[256]' 'conformance C4' 'kills committed.write.[0-9]+$' 'kills statement' 'kills snapshot' |
  xargs -P 4 -L 1 sh -c 'npx vitest run "candidates/joined/test/$1" -t "$2" --testTimeout 200000 >"'"$out"'/$1-$(echo "$2" | tr -dc "a-zA-Z0-9").log" 2>&1' _
grep -hE "Tests  |Duration|seed [0-9]+[,:]|Error:|×" "$out"/*.log | cut -c1-300
