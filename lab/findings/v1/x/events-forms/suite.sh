#!/bin/sh
# Runs the lab's tests against this folder's kernel copy, as `../join2/suite.sh` does. Run from `lab/`:
#   sh findings/v1/x/events-forms/suite.sh <json out> [vitest paths...]
# It copies the lab to a temp folder and puts this kernel in place of `candidates/joined/kalfa` there.
set -e
out=$(realpath "$1"); shift
from=$(realpath "${KERNEL:-findings/v1/x/events-forms/kernel}")
T=$(mktemp -d)
mkdir "$T/lab"
for each in *; do [ "$each" = node_modules ] || cp -a "$each" "$T/lab/"; done
ln -s "$PWD/node_modules" "$T/lab/node_modules"
ln -s "$PWD/../kalfa" "$T/kalfa"
ln -s "$PWD/../node_modules" "$T/node_modules"
cd "$T/lab"
rm -rf candidates/joined/kalfa
cp -a "$from" candidates/joined/kalfa
npx vitest run --maxWorkers=2 --reporter=json --outputFile="$out" "$@" > "$out.log" 2>&1 || true
rm -rf "$T"
