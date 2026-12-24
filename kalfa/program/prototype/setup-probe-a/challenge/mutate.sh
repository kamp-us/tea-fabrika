#!/bin/sh
# Each change, and which of the probe's own tests turn red.
cd "$(dirname "$0")/../../.." || exit 1
node --input-type=module -e 'import { mutants } from "./prototype/setup-probe-a/challenge/mutants.ts"; console.log(Object.keys(mutants).join("\n"))' | while IFS= read -r m; do
  echo "== $m"
  MUTANT="$m" VITEST_MAX_WORKERS=2 nice -n 15 pnpm exec vitest run --reporter=verbose --config prototype/setup-probe-a/challenge/mutate.config.ts prototype/setup-probe-a/cases.test.ts prototype/setup-probe-a/extra.test.ts prototype/setup-probe-a/holes.test.ts prototype/setup-probe-a/trace.test.ts </dev/null 2>&1 | grep -E "^ *(Tests|FAIL|AssertionError|Error)|does not fit|E3 (given|yield) " | sort -u | cut -c1-220
done
