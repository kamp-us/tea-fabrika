#!/bin/sh
# Runs the shared suite with one process for each part. Run it from `lab/`: sh candidates/ledger/run-conformance.sh <log folder>
out=${1:?a log folder}
for p in C1 C2 C3 C4 "C[56]"; do
  npx vitest run candidates/ledger/test/conformance -t "$p" --testTimeout 270000 >"$out/conf-$p.log" 2>&1 &
done
wait
grep -hE "Tests  |Duration|seed [0-9]+[,:]|Error:" "$out"/conf-*.log | cut -c1-400
