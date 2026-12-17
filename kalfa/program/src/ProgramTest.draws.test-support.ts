// What A1 draws: one step alone (i), with some states given and some not, the date state always given so a given value goes through its JSON
// form (e), the step's operations, and how it ends.
import { Arbitrary, Schema } from "effect";

import { Count, FIRST, Move, Text, type Values, When } from "./laws/support.test-support.ts";

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Alone = Schema.Struct({
  count: Schema.UndefinedOr(between(-999, 999)),
  text: Schema.UndefinedOr(between(-999, 999)),
  when: between(0, 1_000_000_000),
  ops: Move.fields.ops,
  ending: Schema.Literals(["ok", "fail", "die"]),
  base: between(0, 1_000_000_000),
});

type Alone = typeof Alone.Type;

export const alones = Arbitrary.schema(Alone);

/** The values a step alone starts from: each given one, else the state's first value. */
export const givenValues = (alone: Alone): Values => ({
  count: alone.count ?? FIRST.count,
  text: alone.text ?? FIRST.text,
  when: alone.when,
});

/** The message of a step alone: it reads every state, moves two, then the drawn operations, and ends as drawn. */
export const aloneMove = (alone: Alone): Move =>
  Move.make({
    id: 0,
    ops: [
      { target: "when", kind: "read", value: 0 },
      { target: "count", kind: "read", value: 0 },
      { target: "text", kind: "read", value: 0 },
      { target: "count", kind: "add", value: 1 },
      { target: "when", kind: "add", value: 1 },
      ...alone.ops,
    ],
    ending: alone.ending,
    at: new Date(alone.base),
  });

/** The pairs a test names for a step alone: the date always, the others when drawn. */
export const givens = (alone: Alone) => [
  [When, new Date(alone.when)] as const,
  ...(alone.count === undefined ? [] : [[Count, alone.count] as const]),
  ...(alone.text === undefined ? [] : [[Text, alone.text] as const]),
];
