#!/usr/bin/env bash
# Copies the prototype, patches the copy, and runs the builder's own tests and fixed.test.ts on it.
# From lab/: bash redteam/service/fix/run.sh
set -eu
here=redteam/service/fix
rm -rf "$here/copy"
cp -r contenders/service "$here/copy"
trap 'rm -rf "$here/copy"' EXIT
python3 "$here/apply.py" "$here/copy"
sed -i "s|../../tsconfig.json|../../../../tsconfig.json|" "$here/copy/tsconfig.json"
cp "$here/fixed.test.ts.in" "$here/copy/fixed.test.ts"
count() { cat "$1"/kernel/*.ts "$1"/kernel/internal/*.ts | grep -vcE '^\s*(//|/\*|\*|$)'; }
echo "kernel lines: before $(count contenders/service), after $(count "$here/copy")"
npx tsc --noEmit -p "$here/copy" || true
echo "Expected: fixed.test.ts passes. Five of the builder's tests fail: four count log records (an open is now one more),"
echo "and the two-runner test expects the older copy to go on, which the fix ends on purpose."
npx vitest run "$here/copy" 2>&1 | grep -E "✓|×|Tests|AssertionError" || true
