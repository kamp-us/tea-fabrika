#!/usr/bin/env bash
# Bring the old compiler and examples to this experiment without changing the checkout.
set -euo pipefail
previous=5f9fee52286b0611c0495ecb134877ec6b0b57d8
git cat-file -e "$previous^{commit}" 2>/dev/null || git fetch --no-tags --no-write-fetch-head origin "$previous"
directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
git archive "$previous:kalfa/program/prototype/flow-run" | tar -x -C "$directory"
node "$(dirname "$0")/compare.mjs" "$directory" "$@"
