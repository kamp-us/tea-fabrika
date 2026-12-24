#!/bin/sh
# What the compiler tells a newcomer: test/types.ts without its @ts-expect-error lines. Run from lab/.
cp candidates/component/test/types.ts candidates/component/test/types-shown.ts
sed -i 's#// @ts-expect-error#//#' candidates/component/test/types-shown.ts
npx tsc --noEmit -p candidates/component | grep -A14 'types-shown' | cut -c1-420 > candidates/component/test/COMPILE-ERRORS.txt
rm candidates/component/test/types-shown.ts
