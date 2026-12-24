#!/bin/sh
# Writes the compiler's words for each mistake to ERRORS.txt. Run it from `lab/`.
here=findings/reading/errors
sed '/@ts-expect-error/d' $here/mistakes.ts > $here/bare.ts
npx tsc --noEmit -p findings/reading | sed "s|$here/bare.ts|mistakes|" > $here/ERRORS.txt
rm $here/bare.ts
