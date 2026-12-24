#!/bin/sh
# Runs Effect's own checker over the prototypes and this folder, in a throwaway copy. The lab's TypeScript (7.1) is newer
# than the checker the house pins supports, so the copy gets 7.0.2. Usage, from `lab/`: sh findings/reading/evidence/effect-checker.sh
set -e
to=$(mktemp -d); cp -r contenders conformance findings package.json package-lock.json tsconfig.json "$to"; cd "$to"
npm install --silent; npm install --silent -D typescript@7.0.2 @effect/tsgo@0.74.2; npx effect-tsgo patch --typescript
echo '{"extends":"./tsconfig.json","compilerOptions":{"plugins":[{"name":"@effect/language-service","includeSuggestionsInTsc":true}]}}' > base.json
for c in tx cluster workflow eventlog sql service atom ideal; do
  echo "{\"extends\":\"./base.json\",\"include\":[\"contenders/$c/programs/**/*.ts\",\"contenders/$c/lib*/**/*.ts\",\"contenders/$c/k*/**/*.ts\",\"contenders/$c/k*.ts\"],\"exclude\":[]}" > "c-$c.json"
done
echo '{"extends":"./base.json","include":["findings/reading/kalfa/**/*.ts","findings/reading/lib/*.ts","findings/reading/programs/*.ts","findings/reading/errors/mistakes.ts"],"exclude":[]}' > c-mine.json
for c in tx cluster workflow eventlog sql service atom ideal mine; do
  npx tsc --noEmit -p "c-$c.json" > "out-$c.txt" 2>&1 || true
  echo "$c: $(grep -oE 'effect\([a-zA-Z]+\)' "out-$c.txt" | sort | uniq -c | tr -s ' ' | tr '\n' ',')"
done
echo "full output in $to"
