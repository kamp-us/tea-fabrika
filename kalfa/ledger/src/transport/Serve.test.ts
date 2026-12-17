// F12 and F14, the app's half against a hand-written client end (ticket 2090): frames the command's half never sends, and how `serve` meets and records
// each. They run in Node on every pull request, on the live clock, since a connection that does not end is what they look for.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Schema,
  Tracer,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { upTo } from "../laws/common.test-support.ts";
import { defectText, NAME_CHARS, take, textBetween, watching } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { Answer, type Sent } from "./internal/wire.ts";
import {
  asSent,
  counting,
  rawEnd,
  type RawEnd,
  reaches,
  sentValue,
  servedOn,
  settles,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
/** How long a law waits for an answer or for the connection to end. */
const SOON = "2 seconds";

const readAnswer = Schema.decodeUnknownOption(Schema.toCodecJson(Answer));

/** The next answer a hand-written client reads, within `SOON`: none when the connection ended or nothing came. */
const nextAnswer = (client: RawEnd) =>
  client.next.pipe(
    Effect.timeoutOption(SOON),
    Effect.map((read) => Option.flatMap(read, (each) => readAnswer(each.value))),
    Effect.catch(() => Effect.succeed(Option.none<Answer>())),
  );

/** Whether the connection ends within `SOON`, as the client end reads it. */
const endsSoon = (client: RawEnd) =>
  Effect.gen(function* () {
    for (const _ of upTo(200)) {
      if (client.ended()) {
        return true;
      }

      yield* Effect.sleep("10 millis");
    }

    return false;
  });

/** What F12 draws: a word for names, and the drawn `ref`s. */
const handTexture = Arbitrary.all({
  word: textBetween(NAME_CHARS, 1, 10),
  ref: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))),
});

// F12. Plant: serve calls sent before an Open against the app's log (a spans client whose first frame was lost writes to the app's log); die `serve` on a
// bad call; answer every bad call with Ended.
it.live.prop(
  "F12 frames a hand-written client sends: a call before Open and an Open naming no known log end the connection; a second Open, a value with no ref and an Interrupt for no running call change nothing; a call with a ref and a bad shape gets one defect answer naming the call, of the kind that call is answered with; of two calls with one ref the first is stopped and the second answers; and in every case other calls keep answering",
  { texture: handTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const stream = `h/${texture.word}`;
      const ref = texture.ref;
      const append = (at: number, id: string): Sent => ({
        _tag: "Append",
        ref: at,
        stream,
        id,
        entry: { type: "T", body: { id } },
      });

      /** One connection served from new memory logs, and a hand-written client on it. */
      const connection = Effect.gen(function* () {
        // The app's log as it is, for the law's own reads, and counted, as `serve` reaches it (a counted read never ends).
        const app = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
        const watched = counting(app);
        const spans = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
        const [near, far] = yield* MemorySocket.pair;

        yield* servedOn(far, { app: watched.ledger, spans });

        return { client: yield* rawEnd(near), app, spans, running: watched.running };
      });

      /** A good append answers, with its own ref: the connection still serves calls. */
      const stillAnswers = (client: RawEnd, at: number, id: string) =>
        Effect.gen(function* () {
          yield* client.send(sentValue(append(at, id)));

          const answer = yield* nextAnswer(client);

          expect(
            Option.map(answer, (each) => [each._tag, "ref" in each ? each.ref : undefined]),
            `${id}: answered`,
          ).toEqual(Option.some(["Appended", at]));
        });

      // A call before any Open, and an Open naming no known log, end the connection.
      for (const first of [
        sentValue(append(ref, "early")),
        { _tag: "Open", log: `other-${texture.word}` },
      ]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client, app } = yield* connection;

            yield* client.send(first);
            expect(
              yield* endsSoon(client),
              `${JSON.stringify(first)} first: the connection ends`,
            ).toBe(true);
            expect(yield* take(app, stream, 0), "nothing was appended").toEqual([]);
          }),
        );
      }

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client, app, spans, running } = yield* connection;

          yield* client.send(sentValue({ _tag: "Open", log: "app" }));
          yield* stillAnswers(client, ref, "first");

          // A second Open changes nothing: the connection keeps the log it named first.
          yield* client.send(sentValue({ _tag: "Open", log: "spans" }));
          yield* stillAnswers(client, ref + 1, "after-open");
          expect(
            (yield* take(app, stream, 0)).map((entry) => entry.id),
            "the app's log holds both",
          ).toEqual(["first", "after-open"]);
          expect(yield* take(spans, stream, 0), "the span log holds none").toEqual([]);

          // A call with a ref and a bad shape: one defect naming the call.
          for (const [tag, call, kind] of [
            ["Append", "append", "Appended"],
            ["Wait", "wait", "Waited"],
            ["Read", "read", "Ended"],
            ["Streams", "streams", "Ended"],
          ] as const) {
            yield* client.send({ _tag: tag, ref: ref + 2, stream: 7, after: "no", prefix: 9 });

            const answer = yield* nextAnswer(client);
            const exit: Exit.Exit<unknown, unknown> | undefined = Option.match(answer, {
              onNone: () => undefined,
              onSome: (each) => ("exit" in each ? each.exit : undefined),
            });

            expect(
              Option.map(answer, (each) => [each._tag, "ref" in each ? each.ref : undefined]),
              `a bad ${tag}: its answer is the kind its call gets, and names its ref`,
            ).toEqual(Option.some([kind, ref + 2]));
            expect(
              exit !== undefined && Exit.isFailure(exit) && Cause.hasDies(exit.cause),
              `a bad ${tag}: a defect`,
            ).toBe(true);
            expect(
              exit === undefined ? undefined : defectText(exit),
              `a bad ${tag}: it names the call`,
            ).toBe(`Error ${call}: the call is not the wire's shape`);
          }

          yield* stillAnswers(client, ref + 3, "after-bad");

          // A value with no ref, and an Interrupt for no running call, change nothing.
          yield* client.send({ hello: texture.word });
          yield* client.send(sentValue({ _tag: "Interrupt", ref: ref + 900 }));
          yield* stillAnswers(client, ref + 4, "after-noise");

          // Two calls with one ref: the first, a wait that never answers, is stopped; the second answers.
          yield* client.send(
            sentValue({ _tag: "Wait", ref: ref + 5, stream: `never/${texture.word}`, after: 0 }),
          );
          expect(yield* reaches(running, 1), "the wait runs").toBe(1);
          yield* stillAnswers(client, ref + 5, "same-ref");
          expect(yield* settles(running), "the first call under the ref is stopped").toBe(0);
          expect(client.ended(), "the connection still serves").toBe(false);
          expect(
            client.received.map((each) => asSent(each.value)).filter(Option.isSome),
            "the client got no value it sends",
          ).toEqual([]);
        }),
      );
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

/** The names of the events a span holds. */
const eventsOf = (span: Tracer.Span): ReadonlyArray<string> =>
  Predicate.hasProperty(span, "events") && Array.isArray(span.events)
    ? span.events.flatMap((each) =>
        Array.isArray(each) && Predicate.isString(each[0]) ? [each[0]] : [],
      )
    : [];

// F14. Plant: end a refused connection with no event; drop a value with no ref with no event; add the dropped event for a bad call with a ref too; record
// the dropped event on the span log too.
it.live.prop(
  "F14 the app's half leaves a record of what it turns away: a connection whose first value is no Open ends with one ledger.serve.refused span event, and each value with no ref is dropped with one ledger.serve.dropped span event; a good call and a bad call with a ref add neither, and on the span log a dropped value adds none",
  { texture: handTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const stream = `h/${texture.word}`;
      const append: Sent = {
        _tag: "Append",
        ref: texture.ref,
        stream,
        id: "one",
        entry: { type: "T", body: {} },
      };

      /** One connection served under a watching tracer, a hand-written client on it, and the names of every event the app's spans hold. */
      const connection = Effect.gen(function* () {
        const watch = yield* watching;
        const app = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
        const spans = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
        const [near, far] = yield* MemorySocket.pair;

        yield* servedOn(far, { app, spans }).pipe(Effect.withTracer(watch.tracer));

        return { client: yield* rawEnd(near), events: () => watch.spans.flatMap(eventsOf) };
      });

      for (const first of [sentValue(append), { hello: texture.word }]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client, events } = yield* connection;

            yield* client.send(first);
            expect(
              yield* endsSoon(client),
              `${JSON.stringify(first)} first: the connection ends`,
            ).toBe(true);
            expect(
              events().filter((name) => name.startsWith("ledger.serve.")),
              `${JSON.stringify(first)} first: one refused event`,
            ).toEqual(["ledger.serve.refused"]);
          }),
        );
      }

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client, events } = yield* connection;
          const served = () => events().filter((name) => name.startsWith("ledger.serve."));

          yield* client.send(sentValue({ _tag: "Open", log: "app" }));
          yield* client.send(sentValue(append));
          expect(
            Option.map(yield* nextAnswer(client), (each) => each._tag),
            "a good call answers",
          ).toEqual(Option.some("Appended"));
          yield* client.send({ _tag: "Append", ref: texture.ref + 1, stream: 7 });
          expect(
            Option.map(yield* nextAnswer(client), (each) => each._tag),
            "a bad call with a ref answers",
          ).toEqual(Option.some("Appended"));
          expect(served(), "a good call and a bad call with a ref: no event").toEqual([]);

          yield* client.send({ hello: texture.word });
          yield* client.send(texture.word);
          yield* client.send(sentValue({ ...append, ref: texture.ref + 2, id: "two" }));
          expect(
            Option.map(yield* nextAnswer(client), (each) => each._tag),
            "a later call answers",
          ).toEqual(Option.some("Appended"));
          expect(served(), "two values with no ref: two dropped events").toEqual([
            "ledger.serve.dropped",
            "ledger.serve.dropped",
          ]);
          expect(client.ended(), "the connection still serves").toBe(false);
        }),
      );

      // On the span log no call makes a span (decision 1882), and neither does a dropped value.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client, events } = yield* connection;

          yield* client.send(sentValue({ _tag: "Open", log: "spans" }));
          yield* client.send({ hello: texture.word });
          yield* client.send(sentValue(append));
          expect(
            Option.map(yield* nextAnswer(client), (each) => each._tag),
            "the span log answers",
          ).toEqual(Option.some("Appended"));
          expect(events(), "the span log: a value with no ref adds no event").toEqual([]);
        }),
      );
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);
