#!/usr/bin/env bash
# Runs each named prototype's tests and type check exactly as its README says. Usage: ./reproduce.sh tx sql ...
# Raw output goes to results/<name>.tests.txt and results/<name>.tsc.txt, one summary line per prototype to stdout.
cd "$(dirname "$0")/../.." || exit 1
out=findings/atlas/results
for name in "$@"; do
  a=$(date +%s%N)
  NO_COLOR=1 npx vitest run "contenders/$name" --reporter=verbose > "$out/$name.tests.txt" 2>&1; t=$?
  b=$(date +%s%N)
  NO_COLOR=1 npx tsc --noEmit -p "contenders/$name" > "$out/$name.tsc.txt" 2>&1; c=$?
  d=$(date +%s%N)
  echo "$name tests-exit=$t seconds=$(( (b-a)/1000000 ))ms tsc-exit=$c tsc=$(( (d-b)/1000000 ))ms $(grep -E '^ +(Tests|Test Files) ' "$out/$name.tests.txt" | tr -s ' ' | tr '\n' ' ')"
done
