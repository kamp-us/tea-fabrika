#!/bin/sh
# Writes the compiler's own words for each mistake in types.ts to COMPILE-ERRORS.txt. Run from lab/.
set -e
here=contenders/ideal/test
sed '/@ts-expect-error/d' "$here/types.ts" > "$here/types-raw.ts"
npx tsc --noEmit -p contenders/ideal 2>&1 | grep -A 12 "types-raw.ts" | sed "s#contenders/ideal/test/types-raw.ts#types.ts#" > "$here/COMPILE-ERRORS.txt" || true
rm "$here/types-raw.ts"
