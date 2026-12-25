#!/bin/sh
# Builds this folder's kernel again: `join/kernel` with the message id. Run from `lab/`. Not formatted, as `join/kernel` is not.
set -e
here=findings/v1/x/join2
rm -rf "$here/kernel"
cp -a findings/v1/x/join/kernel "$here/kernel"
node "$here/edits.mjs"
for file in Process.ts Step.ts Program.ts Command.ts; do diff -u --label "join/$file" --label "join2/$file" "findings/v1/x/join/kernel/$file" "$here/kernel/$file" || true; done > "$here/message.patch"
