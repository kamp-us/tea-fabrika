#!/usr/bin/env bash
set -eu
unset CDPATH

if (( $# > 1 )); then
  printf 'Run bash %s [tea-fabrika-checkout]\n' "$0" >&2
  exit 2
fi
trials=$(cd -- "$(dirname -- "$0")" && pwd -P)
cd -- "${1:-.}"
if [[ ! -f kalfa/ledger/src/MemoryLedger.ts || ! -d kalfa/ledger/node_modules/effect ]]; then
  printf 'Pass the root of a tea-fabrika checkout with dependencies installed.\n' >&2
  exit 2
fi
if [[ $(node --version) != v26.* ]] || ! command -v python3 >/dev/null; then
  printf 'Set up Node 26 and Python 3 before running these checks.\n' >&2
  exit 2
fi

printf '\n1/8  Graph edits\n'
node "$trials/graph/check.mjs"
printf '\n2/8  Saving a start and recovering it\n'
(
  cd kalfa/ledger
  node "$trials/storage/trial.mjs"
)
printf '\n3/8  Other work during a failure\n'
python3 -I -B "$trials/progress/progress.py"
printf '\n4/8  Retrying a write after a lost reply\n'
node "$trials/effects/run.mjs"
printf '\n5/8  Changing versions\n'
python3 -I -B "$trials/upgrade/check.py"
printf '\n6/8  Registering a new edge\n'
python3 -I -B "$trials/edges/check.py"
printf '\n7/8  Recovering a proposed change\n'
python3 -I -B "$trials/proposals/check.py"
printf '\n8/8  Submitting while the room recovers\n'
python3 -I -B "$trials/admission/trial.py"
printf '\nAll eight groups matched their expected outcomes, including deliberate failures.\n'
