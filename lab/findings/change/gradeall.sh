#!/bin/bash
# Grades the first copy and the end state of every trial that has run and is not graded yet. 4 at a time.
# usage: BENCH=... gradeall.sh [finished ids...]
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$here/results/graded"; export here
node -e 'const only=process.argv.slice(2);for(const p of JSON.parse(require("fs").readFileSync(process.argv[1])))if(!only.length||only.includes(p.id))console.log(p.model,p.task,p.id)' "$here/results/plan.json" "$@" |
while read -r m t i; do
  [ -d "$BENCH/snap/$i/1" ] || continue
  # The first attempt is the first copy that differs from the unchanged program.
  f=; for n in $(ls "$BENCH/snap/$i" | sort -n); do
    s=$BENCH/snap/$i/$n
    if ! diff -rq "$BENCH/base/$m/programs" "$s/programs" >/dev/null || ! diff -q "$BENCH/base/$m/wiring.ts" "$s/wiring.ts" >/dev/null; then f=$n; break; fi
  done
  [ -z "$f" ] || [ -e "$here/results/graded/$i.first.json" ] || echo "$m $t $BENCH/snap/$i/$f $i.first"
  [ -e "$here/results/graded/$i.last.json" ] || echo "$m $t $BENCH/ws/$i $i.last"
done | xargs -P 4 -L 1 bash -c 'o=$here/results/graded/$3; node --no-warnings "$here/hidden/grade.ts" $0 $1 $2 > $o.tmp && mv $o.tmp $o.json || echo "grading failed: $3"'
