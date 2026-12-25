#!/bin/sh
# Runs the lab's tests against this folder's kernel, which holds every small patch. Run from `lab/`:
#   sh findings/v1/x/join2/suite.sh <json out> [vitest paths...]
# `KERNEL=<folder>` runs another kernel copy, for one patch alone.
# It copies the lab to a temp folder that looks like the repo, puts this kernel in place of `candidates/joined/kalfa`
# and of every kernel copy, and runs vitest there with the three switches that say the kernel is patched.
set -e
out=$(realpath "$1"); shift
from=$(realpath "${KERNEL:-findings/v1/x/join2/kernel}")
T=$(mktemp -d)
mkdir "$T/lab"
for each in *; do [ "$each" = node_modules ] || cp -a "$each" "$T/lab/"; done
ln -s "$PWD/node_modules" "$T/lab/node_modules"
ln -s "$PWD/../kalfa" "$T/kalfa"
ln -s "$PWD/../node_modules" "$T/node_modules"
cd "$T/lab"
for kernel in candidates/joined/kalfa findings/v1/w-doors/kernel findings/v1/x/join/kernel findings/v1/x/join2/kernel; do
  rm -rf "$kernel"
  cp -a "$from" "$kernel"
done
IDS_CURE=1 W_TIME_CURE=1 KERNEL_PATCHED=1 npx vitest run --maxWorkers=2 --reporter=json --outputFile="$out" "$@" > "$out.log" 2>&1 || true
rm -rf "$T"
