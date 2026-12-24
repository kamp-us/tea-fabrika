#!/bin/sh
# Puts the three round-3 candidates into lab/candidates/, each at the commit this study read. Run it from lab/.
# They live on branches of their own. A folder that is already there is left alone.
set -e
get() {
  test -e "candidates/$1/tsconfig.json" && { echo "candidates/$1 is already there"; return; }
  git fetch -q origin "claude/lab-k-$1"
  git -C .. archive "$2" "lab/candidates/$1" | tar -x -C ..
  echo "candidates/$1 at $2"
}
get record 07537a0
get component 198cba3
get ledger 21b67f1
node candidates/ledger/setup.mjs
