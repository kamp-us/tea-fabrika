#!/bin/sh
# Builds this folder's kernel again: a copy of the lab's kernel with every small patch, in this order. Run from `lab/`.
# The copy is not formatted, so that `joined.patch` shows the patches and nothing else.
set -e
here=findings/v1/x/join
rm -rf "$here/kernel"
cp -a candidates/joined/kalfa "$here/kernel"
patch -s --no-backup-if-mismatch "$here/kernel/Process.ts" < findings/v1/w-doors/kernel.patch
patch -s --no-backup-if-mismatch "$here/kernel/Process.ts" < findings/v1/w-doors/replay.patch
patch -s --no-backup-if-mismatch "$here/kernel/Process.ts" < findings/v1/w-contract/outdated.patch
node "$here/apply-time.mjs"
# The view with an argument (candidate2/view-argument.patch) is in the lab's kernel already.
diff -u candidates/joined/kalfa/Process.ts "$here/kernel/Process.ts" > "$here/joined.patch" || true
