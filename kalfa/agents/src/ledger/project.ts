import { type RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Schema, Stream } from "effect";

import { bad, unavailable } from "./history.ts";

const Fact = Schema.Struct({
  reference: Schema.NonEmptyString,
  sender: Schema.NonEmptyString,
  outcome: Schema.Literals(["ready", "refused", "ended"]),
  cost: Schema.NullOr(Schema.Struct({ amount: Schema.Finite, currency: Schema.NonEmptyString })),
});

/** Only the project host writes these facts. It supplies an independent opaque
 * reference, checked sender and attributed cost, and checks visibility on each read. */
export const readProject = Effect.fn("agents.project")(function* (
  project: RemoteLedger["Service"],
  visible: (fact: typeof Fact.Type) => Effect.Effect<boolean>,
) {
  const rows = yield* project
    .read("agents", Revision.make(0), { types: ["session"] })
    .pipe(
      Stream.runCollect,
      Effect.catchTag("EmptyTypes", Effect.die),
      Effect.mapError(unavailable),
    );
  const result: Array<typeof Fact.Type> = [];
  for (const row of rows) {
    if (row.stream !== "agents" || row.type !== "session") return yield* bad(row);
    const fact = yield* Schema.decodeUnknownEffect(Fact)(row.body, {
      onExcessProperty: "error",
    }).pipe(Effect.mapError(bad));
    if (yield* visible(fact)) {
      const { reference, sender, outcome, cost } = fact;
      result.push({ reference, sender, outcome, cost });
    }
  }
  return result;
});
