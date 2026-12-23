// What the laws of a typed `plan` share: a name for its planner, and what its processes published, read from their journals.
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

type Shown = { readonly id: string; readonly details: readonly string[] };
type Seen = { readonly _tag: string; readonly question?: Shown | undefined };
/** The question that this line would answer, once it waits there. It only looks, so nothing is sent. */
export const questionOn = <E, R>(look: (line: string) => Effect.Effect<Seen, E, R>) =>
  Effect.fnUntraced(function* (line: string) {
    for (let n = 0; n < 60; n++) {
      const reply = yield* look(line);
      if (reply._tag === "confirmationRequired" && reply.question) return reply.question;
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.withLive(Effect.sleep("20 millis"));
    }
    return yield* Effect.die("not asked: " + line);
  });

/** A program with no work of its own, and the line that starts it. */
export interface Scribe {
  readonly room: string;
  readonly line: string;
}
const reserving: Scribe = { room: "/packs/fabrika/work", line: "reserve --work land" };
/** `--by @scribe` must name somebody in the room. Which program it runs is for the provider to judge, and this one only waits. */
export const nameScribe = Effect.fnUntraced(function* <E, R>(
  type: (line: string, id: string) => Effect.Effect<unknown, E, R>,
  ledger: Ledger["Service"],
  { room, line } = reserving,
) {
  yield* type(`from ${room} use ${line.split(" ", 1)[0]}`, "scribe-from");
  yield* type(line + " as scribe", "scribe");
  // A name counts once its process has started.
  const started = ledger.streams("processes/steps/").pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.runCollect,
    Effect.map((rows) => rows.some(({ type }) => type === "started")),
  );
  while (!(yield* started)) yield* TestClock.withLive(Effect.sleep("20 millis"));
});
