#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
repo="$(cd "${1:-$(git rev-parse --show-toplevel)}" && pwd)"
work="$(mktemp -d)"
printf 'The sources and generated files are in %s\n' "$work"
cp -R providers relay-ledger "$work/"
bash "$work/providers/check.sh" "$repo"
bash "$work/relay-ledger/check.sh" "$repo"
