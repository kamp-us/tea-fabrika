#!/bin/sh
# Runs the slow tests side by side, one process for each part. Run it from `lab/`.
# usage: sh contenders/today/run-conformance.sh <log folder>
out=${1:?a log folder}
t=contenders/today/test
run() { npx vitest run "$t/$1" -t "$2" --testTimeout 300000 >"$out/$3.log" 2>&1 || echo "FAILED $3"; }
run conformance "C2" c2 &
run conformance "C4" c4 &
(run conformance "C1" c1; run conformance "C[356]" c356) &
wait
run kills "committed write (1|2|3|4|5|6|7|15|16|17|18|19|20)$" k1 &
run kills "committed write (8|9|10|11|12|13|14|40|2[1-9]|3[0-4])$" k2 &
run kills "statement (1|5|9|13|17|21|25|29|33|37|100|150)$" k3 &
run kills "statement (41|45|49|53|57|61|65|69|73|77|200|300)$" k4 &
wait
grep -hE "Tests  |Duration|seed [0-9]+," "$out"/c*.log "$out"/k*.log
