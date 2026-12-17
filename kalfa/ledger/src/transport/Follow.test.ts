// J1 to J3, the command's half of a far follow (ticket 3224), against a stand-in app end that answers by hand: it gives each revision once, in order, from
// lines that come shuffled, twice or late, asking again once per gap under the same ref; it fails on an answer no follow gets; and it ends as a call ends,
// sending nothing while it is idle. J4 is S1's Follow class in `Step.test.ts`; the U suite runs through both halves in `Halves.test.ts`. They run in Node
// on every pull request.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import {
  Arbitrary,
  Array as Arr,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Redacted,
  type Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { type Entry, Placed, Position, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import * as Errors from "../Errors.ts";
import { followRaw } from "../Follow.test-support.ts";
import { upTo } from "../laws/common.test-support.ts";
import {
  answerKind,
  BAD_AFTERS,
  between,
  NAME_CHARS,
  refusedStreams,
  shapeTexture,
  textBetween,
} from "../Ledger.test-support.ts";
import type { RemoteLedger } from "../Ledger.ts";
import type { Answer, Sent } from "./internal/wire.ts";
import {
  answerValue,
  asSent,
  CLOSE_CODES,
  commandOver,
  rawEnd,
  type RawEnd,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
/** How long a law waits for a follow that must give or end: one that stalls runs past it and fails the law. */
const NO_HANG = "2 seconds";

/** The command's half over one end of a new pair, and a stand-in app end on the other, its opening read, for the scope. */
const standIn: Effect.Effect<{ ledger: RemoteLedger["Service"]; app: RawEnd }, never, Scope.Scope> =
  Effect.gen(function* () {
    const [client, gateway] = yield* MemorySocket.pair;
    const app = yield* rawEnd(gateway);
    const ledger = yield* Effect.orDie(commandOver(client, "app"));

    // The opening.
    yield* Effect.orDie(app.next);

    return { ledger, app };
  });

/** Every value the command's half sent after its opening, as the wire reads them: a value that is no `Sent` is kept as `none`. */
const sentAfterOpening = (app: RawEnd): ReadonlyArray<Option.Option<Sent>> =>
  app.received
    .map((each) => asSent(each.value))
    .filter((each) => !Option.exists(each, (sent) => sent._tag === "Open"));

/** The next value the command's half sends, within `within` on the live clock: none when nothing came. */
const nextSent = (app: RawEnd, within: Duration.Input) =>
  app.next.pipe(
    Effect.map((each) => asSent(each.value)),
    Effect.timeoutOption(within),
    Effect.map(Option.flatten),
    Effect.catch(() => Effect.succeed(Option.none<Sent>())),
  );

/** The `Follow` the command's half sent: its ref, stream and after. */
const followOf = (sent: Option.Option<Sent>) =>
  Option.flatMap(sent, (value) =>
    value._tag === "Follow"
      ? Option.some({ ref: value.ref, stream: value.stream, after: value.after })
      : Option.none(),
  );

/** The entry of `stream` at `revision`, valid on the wire. */
const entryAt = (stream: string, revision: number): Entry => ({
  id: EntryId.make(`e-${revision}`),
  stream,
  revision: Revision.make(revision),
  position: Position.make(revision * 3),
  arrivedAt: 1_000 + revision,
  type: "T",
  body: { revision },
  metadata: {},
});

const lineOf = (ref: number, stream: string, revision: number): Answer => ({
  _tag: "Line",
  ref,
  entry: entryAt(stream, revision),
});

// ---- J1: lines out of order

/** What (f) draws: where the follow starts, how many entries come, and for each its place, whether it comes twice, comes late or is left out. */
const disorderTexture = Arbitrary.all({
  after: between(0, 50),
  count: between(3, 12),
  word: textBetween(NAME_CHARS, 1, 8),
  lines: Arbitrary.array(
    Arbitrary.all({
      key: between(0, 1_000),
      twice: between(0, 3),
      late: between(0, 3),
      lost: between(0, 4),
    }),
    { minLength: 12, maxLength: 12 },
  ),
});

type Disorder = typeof disorderTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/**
 * The lines the app end sends for one follow, as (f) draws them: shuffled, the first and some drawn ones twice, the second and some drawn ones late (after
 * the rest), the one before the last and some drawn ones never, unless asked again. The last always comes, so a gap is always seen when one is left.
 */
const disordered = (texture: Disorder): ReadonlyArray<number> => {
  const first: Array<{ readonly key: number; readonly revision: number }> = [];
  const late: Array<{ readonly key: number; readonly revision: number }> = [];

  for (const offset of upTo(texture.count)) {
    const drawn = Arr.getUnsafe(texture.lines, offset - 1);
    const revision = texture.after + offset;
    const lost = offset !== texture.count && (offset === texture.count - 1 || drawn.lost === 0);
    const isLate = offset === 2 || drawn.late === 0;
    const twice = offset === 1 || drawn.twice === 0;

    if (lost) {
      continue;
    }

    (isLate ? late : first).push({ key: drawn.key, revision });

    if (twice) {
      first.push({ key: (drawn.key * 7) % 1_001, revision });
    }
  }

  const ordered = (list: ReadonlyArray<{ readonly key: number; readonly revision: number }>) =>
    list.toSorted((a, b) => a.key - b.key || a.revision - b.revision).map((each) => each.revision);

  return [...ordered(first), ...ordered(late)];
};

/** The re-asks the command's half must send for lines that come in this order: one per gap, from the last revision it gave, once for each such revision. */
const reasksFor = (lines: ReadonlyArray<number>, after: number): ReadonlyArray<number> => {
  let last = after;
  const asked: Array<number> = [];

  for (const revision of lines) {
    if (revision === last + 1) {
      last = revision;
    } else if (revision > last + 1 && !asked.includes(last)) {
      asked.push(last);
    }
  }

  return asked;
};

// J1. Plant: no drop of a line already given (the follow gives duplicates); no re-ask on a gap (the follow stalls); re-ask from the gap's revision, not the
// last given (an entry is never asked for: the follow stalls); re-ask under a new ref (its lines are late and dropped: the follow stalls); re-ask on every
// line past a gap, not once per gap (more Follow frames than gaps).
it.live.prop(
  "J1 over a stand-in app end whose lines for a follow come shuffled, some twice, some late and some left out, the follow gives each revision past after once, in order; for each gap it sends one Follow with the same ref and stream and the last revision it gave, and no other frame until it is stopped",
  { texture: disorderTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, app } = yield* standIn;
        const stream = `f/${texture.word}`;
        const following = yield* Effect.forkChild(
          Stream.runCollect(Stream.take(followRaw(ledger, stream, texture.after), texture.count)),
        );
        const asked = followOf(yield* nextSent(app, NO_HANG));

        expect(
          Option.map(asked, (each) => ({ stream: each.stream, after: each.after })),
          "the follow is sent with its stream and after",
        ).toEqual(Option.some({ stream, after: texture.after }));

        const ref = Option.getOrElse(
          Option.map(asked, (each) => each.ref),
          () => 0,
        );
        const lines = disordered(texture);

        for (const revision of lines) {
          yield* app.send(answerValue(lineOf(ref, stream, revision)));
        }

        // Each re-ask is answered with every entry past it, in order.
        const answering = yield* Effect.forkChild(
          Effect.forever(
            Effect.gen(function* () {
              const again = followOf(yield* nextSent(app, "1 hour"));

              if (Option.isSome(again)) {
                for (const revision of upTo(texture.after + texture.count).filter(
                  (each) => each > again.value.after,
                )) {
                  yield* app.send(answerValue(lineOf(ref, stream, revision)));
                }
              }
            }),
          ),
        );
        const given = yield* Effect.timeoutOption(Fiber.join(following), NO_HANG);

        yield* Effect.sleep("50 millis");
        yield* Fiber.interrupt(answering);

        expect(
          Option.map(given, (entries) => entries.map((entry) => entry.revision)),
          "every revision past after, once, in order",
        ).toEqual(Option.some(upTo(texture.count).map((offset) => texture.after + offset)));

        const sent = sentAfterOpening(app).slice(1);
        const interrupts = sent.filter((each) =>
          Option.exists(each, (value) => value._tag === "Interrupt"),
        );

        expect(
          sent
            .filter((each) => !Option.exists(each, (value) => value._tag === "Interrupt"))
            .map(followOf),
          "one Follow per gap, under the same ref, from the last revision given, and no other frame",
        ).toEqual(
          reasksFor(lines, texture.after).map((after) => Option.some({ ref, stream, after })),
        );
        expect(interrupts.length, "at most the one Interrupt of its stop").toBeLessThanOrEqual(1);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- J2: answers no follow gets

/** What (i) draws: the follow's start, the lines that come right before the wrong answer, and a word. */
const wrongTexture = Arbitrary.all({
  after: between(0, 50),
  before: between(0, 2),
  word: textBetween(NAME_CHARS, 1, 8),
});

/** Each failure a far end may end a follow with, with a secret as its hidden cause. */
const failures = (word: string): ReadonlyArray<Errors.Failure> => {
  const cause = Redacted.make(new Error(`storage said ${word}-secret`));

  return [
    new Errors.Unreachable({ cause }),
    new Errors.BadRow({ cause }),
    new Errors.StorageFailed({ cause }),
  ];
};

/** (i): each answer for the follow's ref that no follow gets, and what the follow must then end with: `BadRow`, a failure's own tag, or a defect. */
const wrongAnswers = (
  ref: number,
  stream: string,
  next: number,
  word: string,
): ReadonlyArray<{ readonly id: string; readonly answer: Answer; readonly end: string }> => [
  {
    id: "a Line of the next revision for another stream",
    answer: lineOf(ref, `${stream}x`, next),
    end: "BadRow",
  },
  {
    id: "a Waited",
    answer: { _tag: "Waited", ref, exit: Exit.succeed(Revision.make(next)) } as const,
    end: "BadRow",
  },
  {
    id: "an Appended",
    answer: {
      _tag: "Appended",
      ref,
      exit: Exit.succeed(
        Placed.make({ revision: Revision.make(next), position: Position.make(next) }),
      ),
    } as const,
    end: "BadRow",
  },
  { id: "a Name", answer: { _tag: "Name", ref, name: stream } as const, end: "BadRow" },
  {
    id: "an Ended with success",
    answer: { _tag: "Ended", ref, exit: Exit.void } as const,
    end: "BadRow",
  },
  {
    id: "an Ended with EmptyTypes",
    answer: { _tag: "Ended", ref, exit: Exit.fail(new Errors.EmptyTypes({})) } as const,
    end: "BadRow",
  },
  ...failures(word).map((failure) => ({
    id: `an Ended with ${failure._tag}`,
    answer: { _tag: "Ended", ref, exit: Exit.fail(failure) } as const,
    end: failure._tag,
  })),
  {
    id: "an Ended with a defect",
    answer: { _tag: "Ended", ref, exit: Exit.die(new Error(`the follow died: ${word}`)) } as const,
    end: "defect",
  },
];

// J2. Plant: skip the stream check (a line of another stream is given as the next entry); read an Ended with success as a clean end of the follow.
it.live.prop(
  "J2 a follow whose ref gets a Line of the next revision for another stream, a Waited, an Appended, a Name, an Ended with success or an Ended with EmptyTypes fails BadRow; an Ended with a failure fails with that failure, and one with a defect dies; the lines before it are given",
  { texture: wrongTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const stream = `f/${texture.word}`;

      for (const at of upTo(wrongAnswers(0, stream, 0, texture.word).length)) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, app } = yield* standIn;
            const given: Array<number> = [];
            const following = yield* Effect.forkChild(
              Effect.exit(
                Stream.runForEach(followRaw(ledger, stream, texture.after), (entry) =>
                  Effect.sync(() => given.push(entry.revision)),
                ),
              ),
            );
            const asked = followOf(yield* nextSent(app, NO_HANG));

            expect(Option.isSome(asked), "the follow is sent").toBe(true);

            const ref = Option.getOrElse(
              Option.map(asked, (each) => each.ref),
              () => 0,
            );

            for (const offset of upTo(texture.before)) {
              yield* app.send(answerValue(lineOf(ref, stream, texture.after + offset)));
            }

            const wrong = Arr.getUnsafe(
              wrongAnswers(ref, stream, texture.after + texture.before + 1, texture.word),
              at - 1,
            );

            yield* app.send(answerValue(wrong.answer));

            const exit = yield* Effect.timeoutOption(Fiber.join(following), NO_HANG);

            expect(Option.map(exit, answerKind), `${wrong.id}: how the follow ends`).toEqual(
              Option.some(wrong.end),
            );
            expect(given, `${wrong.id}: the lines before it were given`).toEqual(
              upTo(texture.before).map((offset) => texture.after + offset),
            );
          }),
        );
      }
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- J3: endings, and nothing while idle

/** What (g) draws: the follow's start, the lines it gets before it ends, and a word. */
const endTexture = Arbitrary.all({
  after: between(0, 50),
  lines: between(0, 3),
  code: between(0, CLOSE_CODES.length - 1),
  word: textBetween(NAME_CHARS, 1, 8),
  shape: shapeTexture,
});

/** How a fiber that ran a follow to its exit has ended so far: none while it runs, else the kind of its exit. */
const endedAs = (fiber: Fiber.Fiber<Exit.Exit<void, unknown>>): Option.Option<string> =>
  Option.map(Option.fromNullishOr(fiber.pollUnsafe()), (outer) =>
    Exit.isSuccess(outer) ? answerKind(outer.value) : "the fiber failed",
  );

/** Lets the memory pair's fibers run, with the test clock still. */
const letRun = Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, {
  discard: true,
});

// J3. Plant: no Interrupt when a follow is stopped (none is sent); a recheck on follows, as a wait has (a frame is sent within the idle hour); send a
// Follow for a stream name no append would take.
it.effect.prop(
  "J3 a follow that is open and idle sends no frame over an hour; stopping it sends one Interrupt of its ref; a follow of a name no append would take, or from an after that is no revision, sends nothing; once the connection is gone, from the app end with any close code, an open follow fails Unreachable and a later one fails Unreachable at once",
  { texture: endTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, app } = yield* standIn;
        const stream = `f/${texture.word}`;
        const stopped = yield* Effect.forkChild(
          Stream.runDrain(followRaw(ledger, stream, texture.after)),
        );

        yield* letRun;

        const asked = followOf(
          Option.flatMap(Option.fromNullishOr(app.received.at(-1)), (each) => asSent(each.value)),
        );

        expect(Option.isSome(asked), "the follow is sent").toBe(true);

        const ref = Option.getOrElse(
          Option.map(asked, (each) => each.ref),
          () => 0,
        );

        for (const offset of upTo(texture.lines)) {
          yield* app.send(answerValue(lineOf(ref, stream, texture.after + offset)));
        }

        yield* letRun;

        // Idle for an hour: nothing is sent.
        const before = app.received.length;

        yield* TestClock.adjust("1 hour");
        yield* letRun;
        expect(app.received.length, "an idle follow sends nothing over an hour").toBe(before);

        // Stopped: one Interrupt of its ref.
        yield* Fiber.interrupt(stopped);
        yield* letRun;
        expect(
          sentAfterOpening(app).slice(1),
          "stopping it sends one Interrupt of its ref, and nothing else",
        ).toEqual([Option.some({ _tag: "Interrupt", ref })]);

        // A refused name and a bad after send nothing.
        const quiet = yield* Effect.forEach(
          [
            ...refusedStreams(texture.shape).map((each) =>
              followRaw(ledger, each.value, texture.after),
            ),
            ...BAD_AFTERS.map((after) => followRaw(ledger, stream, after)),
          ],
          (follow) => Effect.forkChild(Stream.runDrain(follow)),
        );

        yield* letRun;
        expect(
          app.received.length,
          "a follow of a refused name or from a bad after sends nothing",
        ).toBe(before + 1);
        yield* Effect.forEach(quiet, Fiber.interrupt, { discard: true });

        // The connection goes: the open follow fails Unreachable, and a later one fails at once.
        const open = yield* Effect.forkChild(
          Effect.exit(Stream.runDrain(followRaw(ledger, stream, texture.after))),
        );

        yield* letRun;
        yield* app.close(Arr.getUnsafe(CLOSE_CODES, texture.code));
        yield* letRun;
        expect(endedAs(open), "the open follow fails Unreachable").toEqual(
          Option.some("Unreachable"),
        );

        const later = yield* Effect.forkChild(
          Effect.exit(Stream.runDrain(followRaw(ledger, stream, texture.after))),
        );

        yield* letRun;
        expect(endedAs(later), "a later follow fails Unreachable at once").toEqual(
          Option.some("Unreachable"),
        );
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);
