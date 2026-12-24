#!/bin/bash
# Builds the workspaces of the planned trials. usage: BENCH=... prepare.sh
here=$(cd "$(dirname "$0")" && pwd)
node -e 'for(const p of JSON.parse(require("fs").readFileSync(process.argv[1])))console.log(p.model,p.task,p.id,p.book??"open")' "$here/results/plan.json" |
while read -r m t i b; do [ -e "$BENCH/ws/$i" ] || "$here/make.sh" "$m" "$t" "$BENCH/ws/$i" "$b"; done
