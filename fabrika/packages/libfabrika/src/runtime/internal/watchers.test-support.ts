// fabrika/, the saved view membership laws' shared pieces, and W3's drain law, which runs in parts over two files
// (`watchers.drain-1-2.test.ts`, `watchers.drain-3-4.test.ts`) so Vitest spreads them over workers. Moved out of
// `watchers.test.ts` (ticket 3368).
import { applyCell } from "@demlik/tea";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";

import { nth } from "../RepliesTest.ts";
import { Model, watchers } from "./watchers.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
export const Tag = Schema.TaggedUnion({
  end: {},
  open: {},
});

export const Client = Schema.Struct({
  client: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  at: Schema.Number,
  position: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const entropy = Arbitrary.schema(Client);

export const Walk = Arbitrary.array(
  Arbitrary.all([Arbitrary.schema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))), entropy]),
  { minLength: 4, maxLength: 40 },
);

export const clients = (model: typeof Model.Type) => (model._tag === "empty" ? [] : model.clients);

// Only the fixed fill is shared. Each run keeps the original generated walk, including colliding fresh ids; the churn law checks every step
// and the drain law drains that walked state through every size.
export const opened = Array.from({ length: 1026 }, (_, i) => ({
  client: `client-${i}`,
  at: i,
  position: i,
}));
let filled: typeof Model.Type | undefined;

/** 1,026 clients opened in turn: the state at the bound of 1,024, made once per test file. */
export const atTheBound = () => {
  if (filled === undefined) {
    let [state] = watchers.init(null, {});

    for (const watch of opened) {
      [state] = applyCell(watchers, state, { ...Tag.cases.open.make({}), watch });
    }

    filled = state;
  }

  return filled;
};

/** The four drain parts. A part is one law of 25 runs with its own seed, 119120 + part. */
type Part = 0 | 1 | 2 | 3;

// The drain of W3, a law of its own. Each `end` of a full state checks the whole new state against its Schema, so the 1,024 ends of one run took
// 0.1 s, a third of the churn law's time in CI with the drain inside it. A drain does not depend on the walk, only on the names in the state,
// so it is four laws of 25 runs, one seed each: its 100 runs, 4 s locally for each part, and the churn keeps its 100.
/** Registers W3's drain law for `part`, with its title, seed and runs fixed here. Call it inside the describe. */
export const drain = (part: Part): void => {
  it.prop(
    `W3: a state walked at the bound drains through every size to empty, part ${part + 1}`,
    [Walk],
    ([walk]) => {
      let [state] = watchers.init(atTheBound(), {});

      for (const [pick, fresh] of walk) {
        const open = clients(state);
        const client = open.length > 0 && pick % 3 !== 0 ? nth(open, pick).client : fresh.client;

        [state] =
          pick % 3 === 2
            ? applyCell(watchers, state, { ...Tag.cases.end.make({}), client })
            : applyCell(watchers, state, {
                ...Tag.cases.open.make({}),
                watch: { ...fresh, client },
              });
      }

      for (const c of Array.from(clients(state))) {
        [state] = applyCell(watchers, state, { ...Tag.cases.end.make({}), client: c.client });
      }

      expect(state).toEqual(Model.cases.empty.make({}));
    },
    { arbitrary: { seed: 119120 + part, runs: 25 } },
  );
};
