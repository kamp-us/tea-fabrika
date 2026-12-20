// Small fixture projection. No Tracker package or live GitHub connection.
import { RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Schema, Stream } from "effect";

const Filed = Schema.Struct({ title: Schema.String });
const Observed = Schema.Struct({
  pullRequest: Schema.Int,
  head: Schema.String,
  decision: Schema.String,
});
const Changed = Schema.Struct({ head: Schema.String });

export const readTicket = Effect.fn("fixture.readTicket")(function* (number: number) {
  const ledger = yield* RemoteLedger;
  const entries = yield* Stream.runCollect(ledger.read(`demo/tickets/${number}`, Revision.make(0)));
  let title: string | null = null;
  let head: string | null = null;
  let revision = 0;
  let review: typeof Observed.Type | null = null;
  for (const entry of entries) {
    revision = entry.revision;
    if (entry.type === "Filed") title = Schema.decodeUnknownSync(Filed)(entry.body).title;
    if (entry.type === "HeadChanged") {
      head = Schema.decodeUnknownSync(Changed)(entry.body).head;
      review = null;
    }
    if (entry.type === "ReviewSeen") {
      const seen = Schema.decodeUnknownSync(Observed)(entry.body);
      if (seen.head === head) review = seen;
    }
  }
  if (!title) return null;
  return { id: `demo:ticket:${number}`, title, revision, review };
});
