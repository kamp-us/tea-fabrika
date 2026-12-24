#!/usr/bin/env bash
# Prints the compile errors behind each `@ts-expect-error` of types.ts. Run from lab/: bash redteam/service/compile-errors.sh
set -u
raw=redteam/service/types.raw.ts
trap 'rm -f "$raw"' EXIT
sed '/@ts-expect-error/d' redteam/service/types.ts > "$raw"
npx tsc --noEmit --pretty false -p redteam/service | sed 's/types\.raw\.ts/types.ts (directives removed)/'
exit 0
