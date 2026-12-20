#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
repo="$(cd "${1:?Pass the path of the tea-fabrika repository}" && pwd)"
npm ci --ignore-scripts --no-audit --no-fund
mkdir -p node_modules/@kalfa
ln -s "$repo/kalfa/ledger" node_modules/@kalfa/ledger
ln -s "$repo/node_modules/effect" node_modules/effect
ln -s "$repo/node_modules/@types" node_modules/@types
node_modules/.bin/relay-compiler
node_modules/.bin/relay-compiler --validate
"$repo/node_modules/.bin/tsc" -p tsconfig.json
node compare.mjs
node --permission --allow-fs-read="$PWD" --allow-fs-read="$repo" demo.mjs
