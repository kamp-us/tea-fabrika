#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
repo="$(cd "${1:?Pass the path of the tea-fabrika repository}" && pwd)"
mkdir -p node_modules/@kalfa
for name in ci codehost github quality; do
  ln -sfn "$repo/kalfa/$name" "node_modules/@kalfa/$name"
done
for name in effect @types; do
  ln -sfn "$repo/node_modules/$name" "node_modules/$name"
done

tsc="$repo/node_modules/.bin/tsc"
"$tsc" --noEmit -p tsconfig.json
for example in example.ts scopes.ts; do
  node --permission --allow-fs-read="$PWD" --allow-fs-read="$repo" "$example"
done
if errors=$("$tsc" --noEmit -p tsconfig.missing.json --pretty false 2>&1); then
  echo "Missing GitHub service unexpectedly compiled" >&2
  exit 1
fi
printf '%s\n' "$errors"
test "$(grep -c 'error TS2379:' <<< "$errors")" -eq 2
test "$(grep -c 'error TS377004: .*`GitHub`' <<< "$errors")" -eq 2
test "$(grep -c 'error TS' <<< "$errors")" -eq 4
test "$(grep -c "Type 'GitHub' is not assignable to type 'never'." <<< "$errors")" -eq 2
echo "Both adapters require the GitHub service."
