#!/bin/sh
# The shared properties at a higher count, in four processes side by side. Run it from `lab/`: sh .../long.sh [seeds]
for part in 0 1 2 3; do
  SEEDS=${1:-200} PART=$part npx vitest run candidates/record/conformance/long.test.ts --reporter=verbose 2>&1 | grep -E "✓|×|Assertion|seed " &
done
wait
