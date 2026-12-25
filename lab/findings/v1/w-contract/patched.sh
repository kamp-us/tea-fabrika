#!/bin/sh
# Guard (c) inside the kernel. Copies the lab to a temp folder that looks like the repo, applies outdated.patch to the
# kernel copy, and runs patched.test.ts and candidate 2's own suite there.
# (Three snapshots of w-replace/contract.test.ts change under the patch, from a defect to this refusal. That is the point.) Run from lab/:
#   sh findings/v1/w-contract/patched.sh
set -e
T=$(mktemp -d)
mkdir "$T/lab"
for each in *; do [ "$each" = node_modules ] || cp -a "$each" "$T/lab/"; done
ln -s "$PWD/node_modules" "$T/lab/node_modules"
ln -s "$PWD/../kalfa" "$T/kalfa"
ln -s "$PWD/../node_modules" "$T/node_modules"
cd "$T/lab"
patch -p2 < findings/v1/w-contract/outdated.patch
KERNEL_PATCHED=1 npx vitest run "$@" findings/v1/w-contract/patched.test.ts findings/v1/test/candidate2.test.ts
rm -rf "$T"
