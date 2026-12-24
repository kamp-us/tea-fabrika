#!/bin/sh
# What the compiler says to each mistake of types.ts. Run it from `lab/`. It writes candidates/record/test/types.txt.
here=candidates/record/test
sed 's/@ts-expect-error/(no longer expected)/' $here/types.ts > $here/types-open.ts
npx tsc --noEmit -p candidates/record --pretty false | sed 's/types-open/types/' | cut -c1-600 > $here/types.txt
rm $here/types-open.ts
