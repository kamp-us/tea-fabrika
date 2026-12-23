// What the processes of a typed script published, read from their journals.
import { type Ledger, Revision } from "@kalfa/ledger";
import { Effect, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

const Event = Schema.Struct({ name: Schema.String, data: Schema.Json });
const Row = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      // A script keeps each of its events beside whom it speaks for.
      value: Schema.Struct({
        events: Schema.Array(Schema.Union([Event, Schema.Struct({ event: Event })])),
      }),
    }),
  }),
});
const events = (body: unknown) =>
  Option.match(Schema.decodeUnknownOption(Row)(body), {
    onNone: () => [],
    onSome: ({ record }) =>
      record.msg.value.events.map((saved) => ("event" in saved ? saved.event : saved)),
  });

/** Each event of this name that the job's processes published, once there are `count`. A script looks for its steps' news every ten seconds. */
export const publishedOn = (ledger: Ledger["Service"]) =>
  Effect.fnUntraced(function* (event: string, count = 1) {
    for (let n = 0; n < 60; n++) {
      const found: Schema.Json[] = [];
      for (const stream of yield* Stream.runCollect(ledger.streams("journal/")))
        for (const { body } of yield* Stream.runCollect(ledger.read(stream, Revision.make(0))))
          for (const { name, data } of events(body)) if (name === event) found.push(data);
      if (found.length >= count) return found;
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.withLive(Effect.sleep("20 millis"));
    }
    return yield* Effect.die("no " + event);
  });
