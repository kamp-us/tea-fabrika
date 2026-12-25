#!/bin/sh
# Runs the kernel's own suite against this folder's copy of the kernel. Run from `lab/`.
# It makes a throwaway copy of `candidates/joined` beside this file, swaps the kernel in, runs vitest and removes it.
set -e
here=findings/v1/w-doors
rm -rf "$here/suite-tmp"
mkdir "$here/suite-tmp"
for part in test programs lib forms examples real stranger breaks node_modules; do
  [ -e "candidates/joined/$part" ] && cp -a "candidates/joined/$part" "$here/suite-tmp/$part"
done
cp -a "$here/kernel" "$here/suite-tmp/kalfa"
# The copy sits two folders deeper than the suite, so its three imports of `lab/conformance` get two more steps up.
sed -i 's#"\.\./\.\./\.\./conformance/#"../../../../../conformance/#' "$here"/suite-tmp/test/*.ts
npx vitest run "$here/suite-tmp/" "$@" || true
rm -rf "$here/suite-tmp"
