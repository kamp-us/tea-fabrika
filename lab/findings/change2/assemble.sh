#!/bin/bash
# Puts each arm's sources in one flat folder, $BENCH/src-<arm>, as a subject will see them. The forms' authors split the
# construction form over two folders. Here the pieces sit together, and only import paths and doc comments differ.
set -e
here=$(cd "$(dirname "$0")" && pwd); lab=$(cd "$here/../.." && pwd); repo=$(cd "$lab/.." && pwd)
BENCH=${BENCH:?set BENCH}
ledger=$lab/candidates/ledger; con=$lab/findings/construction
for a in construct beside owner record today; do rm -rf "${BENCH:?}/src-$a"; done; mkdir -p "$BENCH"
# One node_modules for the three arms that run on the product's Ledger.
nm=$BENCH/nm-kalfa; rm -rf "${BENCH:?}/nm-kalfa"; mkdir -p "$nm/@kalfa" "$nm/.bin"
ln -s "$repo/kalfa/ledger" "$nm/@kalfa/ledger"; ln -s "$repo/kalfa/ledger/node_modules/effect" "$nm/effect"
ln -s "$lab/node_modules/typescript" "$nm/typescript"; ln -s "$lab/node_modules/@types" "$nm/@types"; ln -s "$lab/node_modules/.bin/tsc" "$nm/.bin/tsc"
[ -e "$BENCH/node_modules" ] || cp -r "$lab/node_modules" "$BENCH/node_modules"

b=$BENCH/src-beside; mkdir -p "$b/lib" "$b/programs"
cp -r "$ledger/kalfa" "$b/"; cp "$ledger"/lib/{Sequence,Undo,Every}.ts "$b/lib/"; cp "$ledger"/programs/{Notes,Brief,Watch}.ts "$b/programs/"

c=$BENCH/src-construct; mkdir -p "$c/lib" "$c/programs"
cp -r "$ledger/kalfa" "$c/"; mv "$c/kalfa/State.ts" "$c/kalfa/StateBase.ts"
sed -i 's#"./State.ts"#"./StateBase.ts"#' "$c"/kalfa/{Step,Program,Middleware,Tool}.ts
cp "$con"/kalfa/{Connection,Names,Process,State,Store}.ts "$c/kalfa/"
sed -i 's#"../../../candidates/ledger/kalfa/State.ts"#"./StateBase.ts"#; s#"../../../candidates/ledger/kalfa/#"./#' "$c"/kalfa/{Connection,Names,Process,State,Store}.ts
cp "$con"/lib/*.ts "$c/lib/"; cp "$con"/programs/{Notes,Brief,Watch}.ts "$c/programs/"
python3 "$here/docs.py" "$c"

o=$BENCH/src-owner; cp -r "$c" "$o"; rm "${BENCH:?}"/src-owner/lib/*.ts; cp "$b"/lib/{Sequence,Undo,Every}.ts "$o/lib/"; cp "$b"/programs/* "$o/programs/"
python3 "$here/owner/build.py" "$o" "$here/owner"

r=$BENCH/src-record; mkdir -p "$r/programs"
for d in lib program state store-sql; do cp -r "$lab/candidates/record/$d" "$r/"; done
cp "$lab"/candidates/record/programs/{Notes,Brief,Watch}.ts "$r/programs/"; cp "$lab/candidates/record/README.md" "$r/"

t=$BENCH/src-today; mkdir -p "$t/programs"; (cd "$lab" && node contenders/today/setup.mjs >/dev/null)
cp -r "$lab"/contenders/today/{libs,host,README.md} "$t/"
cp "$lab"/contenders/today/programs/notes-undo.fab.ts "$t/programs/notes.fab.ts"; cp "$lab"/contenders/today/programs/brief.fab.ts "$t/programs/"
mkdir -p "$t/node_modules/.bin"; for l in "$lab"/contenders/today/node_modules/{@kalfa,@demlik,effect}; do ln -s "$(readlink -f "$l")" "$t/node_modules/$(basename "$l")"; done
ln -s "$lab/node_modules/typescript" "$t/node_modules/typescript"; ln -s "$lab/node_modules/@types" "$t/node_modules/@types"; ln -s "$lab/node_modules/.bin/tsc" "$t/node_modules/.bin/tsc"
python3 "$here/readme.py" "$BENCH"
