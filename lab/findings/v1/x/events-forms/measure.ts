/**
 * What it costs to read each saved value back at once and compare it. Run from `lab/`:
 *   node findings/v1/x/events-forms/measure.ts
 */
import { Schema } from "effect";

import { codec, toSaved } from "../../../../candidates/joined/kalfa/Construction.ts";

const Row = Schema.Struct({ id: Schema.Int, text: Schema.String, on: Schema.Date });
const row = (id: number) => ({ id, text: `note ${id}`, on: new Date(id) });
const time = (work: () => unknown, times: number) => {
  const taken = Array.from({ length: times }, () => {
    const from = performance.now();
    work();
    return performance.now() - from;
  }).toSorted((a, b) => a - b);
  return `${(taken[Math.floor(times / 2)]! * 1000).toFixed(1)} us`;
};
for (const [name, schema, value, times] of [
  ["one small event", Row, row(1), 5000],
  ["a list of 1,000 rows", Schema.Array(Row), Array.from({ length: 1000 }, (_, i) => row(i)), 60],
] as const) {
  const equal = Schema.toEquivalence(schema as Schema.Codec<any, any>);
  const check = () => {
    const saved = toSaved(schema, value);
    if (!equal(Schema.decodeUnknownSync(codec(schema))(saved), value))
      throw new Error("not the same");
  };
  for (let n = 0; n < times / 5; n++) check();
  console.log(
    name,
    "| saved:",
    time(() => toSaved(schema, value), times),
    "| saved, read back, compared:",
    time(check, times),
  );
}
const Two = Schema.Struct({ v: Schema.Union([Schema.String, Schema.BigInt]) });
const back = Schema.decodeUnknownSync(codec(Two))(toSaved(Two, { v: "5" }));
console.log(
  "it sees the text 5 that became a bigint:",
  !Schema.toEquivalence(Two)(back as never, { v: "5" }),
);
