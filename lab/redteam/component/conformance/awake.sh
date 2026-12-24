#!/bin/sh
# Is the suite awake through my adapter? Breaks a copy of the candidate in five ways and runs C1 to C7 on each.
# From lab/: sh redteam/component/conformance/awake.sh
set -u
one() {
  d=$(mktemp -d "redteam/awake-XXXXXX"); mkdir -p "$d/candidates" "$d/r/component"
  cp -r candidates/component "$d/candidates/"; cp -r conformance "$d/conformance"; cp redteam/component/conformance/driver.ts "$d/r/component/driver.ts"
  mkdir -p "$d/r/component/c"; sed 's#\.\./\.\./\.\./#../../#g' redteam/component/conformance/driver.ts > "$d/r/driver.ts"
  sed -i 's#"\.\./\.\./#"../#g' "$d/r/driver.ts"; rm -r "$d/r/component"
  printf 'import { expect, it } from "vitest"\nimport { conformance, sweep } from "../conformance/suite.ts"\nimport { Outside } from "../candidates/component/kalfa/index.ts"\nimport { make } from "./driver.ts"\nconformance(make("broken", Outside.owned), { seeds: 8 })\nit("statement 5 to 8: C4", async () => { for (const call of [5, 6, 7, 8]) expect(await sweep(make("broken", Outside.owned), 3, 40, (_, ops) => ({ name: "s", plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) } }))).toEqual([]) })\n' > "$d/r/it.test.ts"
  python3 - "$d/candidates/component/$2" "$3" "$4" <<'P'
import sys
p, a, b = sys.argv[1:]; s = open(p).read(); assert a in s, a; open(p, "w").write(s.replace(a, b, 1))
P
  out=$(npx vitest run "$d/r" 2>&1); echo "$1: $(echo "$out" | grep -oE '(×|✗) .*C[1-7]( |$)' | grep -oE 'C[1-7]'  | sort -u | tr '\n' ' ')$(echo "$out" | grep -E '^ +Tests')"
  rm -r "$d"
}
one "unchanged" kalfa/Process.ts "let draft = saved" "let draft = saved" &
one "no look-up of ids" kalfa/Process.ts "if (named.length > 0)" "if (named.length > 999)" &
one "append is not one transaction" kalfa/Journal.ts "}).pipe(sql.withTransaction, Effect.catchIf" "}).pipe(Effect.catchIf" &
one "undo keeps its past in memory only" lib/Undo.ts "past: [...past, change].slice(-limit)" "past: []" &
one "sequence goes back with undo" lib/Sequence.ts "forwardOnly(Schema.Struct({ next: Schema.Int }))" "Schema.Struct({ next: Schema.Int })" &
one "waiting Commands are not made again" kalfa/Process.ts "else again.push(found)" "" &
wait
