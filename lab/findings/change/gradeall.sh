#!/bin/bash
# Grades the first copy and the end state of every trial that has run and is not graded yet. 4 at a time.
# Only trials that collect.mjs saw hand back are graded, and a grade older than the work it is about is made again.
# usage: BENCH=... gradeall.sh [ids...]
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$here/results/graded"; export here; : > "$BENCH/same"
node -e 'const only=process.argv.slice(2);for(const p of JSON.parse(require("fs").readFileSync(process.argv[1])))if(!only.length||only.includes(p.id))console.log(p.model,p.task,p.id)' "$here/results/plan.json" "$@" |
while read -r m t i; do
  grep -q '"done": true' "$here/results/raw/$i.json" 2>/dev/null || { echo "$i has not handed back" >&2; continue; }
  g=$here/results/graded/$i.last.json
  if [ -e "$g" ] && [ -n "$(find "$BENCH/ws/$i/programs" "$BENCH/ws/$i/wiring.ts" -newer "$g")" ]; then rm "$g"; fi
  # A closed trial has no ./check. What it handed back is its first and only attempt.
  if grep -q '"book": "closed"' "$here/results/raw/$i.json" && [ ! -d "$BENCH/snap/$i/1" ]; then
    mkdir -p "$BENCH/snap/$i/1"; cp -r "$BENCH/ws/$i/programs" "$BENCH/ws/$i/wiring.ts" "$BENCH/snap/$i/1/"
  fi
  [ -d "$BENCH/snap/$i/1" ] || continue
  # The first attempt is the first copy that differs from the unchanged program.
  b=$m; [ "$t" = slip ] && b=$m-slip
  f=; for n in $(ls "$BENCH/snap/$i" | sort -n); do
    s=$BENCH/snap/$i/$n
    if ! diff -rq "$BENCH/base/$b/programs" "$s/programs" >/dev/null || ! diff -q "$BENCH/base/$b/wiring.ts" "$s/wiring.ts" >/dev/null; then f=$n; break; fi
  done
  [ -z "$f" ] || [ -e "$here/results/graded/$i.first.json" ] || echo "$m $t $BENCH/snap/$i/$f $i.first"
  [ -e "$here/results/graded/$i.last.json" ] && continue
  # The same programs and wiring as the first attempt: the same grade, with no second run.
  if [ -n "$f" ] && diff -rq "$BENCH/snap/$i/$f/programs" "$BENCH/ws/$i/programs" >/dev/null && diff -q "$BENCH/snap/$i/$f/wiring.ts" "$BENCH/ws/$i/wiring.ts" >/dev/null
  then echo "$i" >> "$BENCH/same"; else echo "$m $t $BENCH/ws/$i $i.last"; fi
done | xargs -P 4 -L 1 bash -c 'o=$here/results/graded/$3; node --no-warnings "$here/hidden/grade.ts" $0 $1 $2 > $o.tmp && mv $o.tmp $o.json || echo "grading failed: $3"'
for i in $(sort -u "$BENCH/same" 2>/dev/null); do
  [ -e "$here/results/graded/$i.last.json" ] || cp "$here/results/graded/$i.first.json" "$here/results/graded/$i.last.json"
done
