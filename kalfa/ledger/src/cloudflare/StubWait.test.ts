// K2 to K6, a wait through the stub once the Ledger object parks it (ticket 2089): `stub` over the channel to a Ledger object on the stand-in storage,
// whose Waker reaches the stub's own `Reader` through the channel's readers. No wake is lost between the park and its answer, a missed wake is caught by the
// recheck, a wake is a hint, and the stub's `ParkedWaits` answers what the object answers. K1 is in `Stub.test.ts`.
import { expect, it } from "@effect/vitest";
import { Context, type Duration, Effect, Exit, Fiber, Inspectable, Layer } from "effect";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import {
  answerKind,
  between,
  defectText,
  NAME_CHARS,
  textBetween,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import { answerTexture, junkAppends } from "./Answers.test-support.ts";
import { channel, readers } from "./Channel.test-support.ts";
import {
  headsIn,
  Model,
  objectOn,
  parksOf,
  parksTexture,
  playHistory,
  settled,
} from "./Parked.test-support.ts";
import { ParkedWaits } from "./Parked.ts";
import * as Reader from "./Reader.ts";
import { standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
/** The reader every stub here parks its waits as. */
const READER = "program-1";

/** The stream the waits here wait on. */
const STREAM = "a/b";

/**
 * A Ledger object on a new stand-in with `history` entries on `STREAM`, a channel to it, and a stub over it whose waits park as `READER` with `recheck`,
 * for the scope. With `drop`, the object's Waker reaches nobody.
 */
const stubWorld = (
  history: number,
  recheck: Duration.Input,
  options?: { readonly drop?: boolean },
) =>
  Effect.gen(function* () {
    const world = readers(options);
    const standIn = yield* standInScoped();
    const object = yield* objectOn(standIn, world.waker);
    const wire = yield* channel(object.calls, world);
    const reader = Context.get(yield* Layer.build(world.reader(READER)), Reader.Reader);
    const built = yield* Layer.build(
      stub(wire.namespace, "app", { recheck }).pipe(
        Layer.provide(Layer.succeed(Reader.Reader, reader)),
      ),
    );

    for (let n = 1; n <= history; n += 1) {
      yield* object.ledger.append(STREAM, EntryId.make(`h-${n}`), { type: "T", body: { n } });
    }

    return {
      ...object,
      standIn,
      wire,
      world,
      reader,
      remote: Context.get(built, RemoteLedger),
      parks: Context.get(built, ParkedWaits),
    };
  });

/** A short look on the live clock, so a wake or a call already on its way lands. */
const landed = settled(() => false, 20);

// ---- K2: no wake is lost between the park and its answer

// K2. Plant: subscribe after the call answered (the held-back case waits for its hour).
it.effect.prop(
  "K2 no wake is lost between the park and its answer: with the Parked answer held back until the wake was handed to the reader, and with it let through first, the wait answers the new head with a recheck of 1 hour",
  { history: between(0, 4) },
  ({ history }) =>
    Effect.gen(function* () {
      for (const heldBack of [true, false]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, wire, world, remote } = yield* stubWorld(history, "1 hour");
            const held = heldBack ? wire.hold("wait") : undefined;
            const label = heldBack ? "held back" : "let through";
            const waiting = yield* Effect.forkChild(remote.wait(STREAM, Revision.make(history)));

            expect(
              yield* settled(() =>
                held === undefined ? wire.reached.wait === 1 && wire.running() === 0 : held.ready(),
              ),
              `${label}: the object answered Parked`,
            ).toBe(true);
            yield* ledger.append(STREAM, EntryId.make("grown"), { type: "T", body: {} });
            expect(
              yield* settled(() => world.handed.length === 1),
              `${label}: the wake was handed to the reader`,
            ).toBe(true);
            yield* landed;
            held?.release();

            expect(
              yield* settled(() => waiting.pollUnsafe() !== undefined),
              `${label}: the wait answered`,
            ).toBe(true);
            expect(yield* Fiber.join(waiting), `${label}: the new head`).toBe(history + 1);
          }),
        );
      }
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- K3: a missed wake is caught by the recheck

// K3. Plant: ignore `options.recheck` and use the default (a recheck under 20 s never fires; one over it fires early).
it.effect.prop(
  "K3 a missed wake is caught by the recheck: with a Waker that reaches nobody, a wait answers once the clock passes a drawn recheck of 1 to 120 seconds after the write, not before, with one more wait call than parks",
  { history: between(0, 4), seconds: between(1, 120) },
  ({ history, seconds }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, wire, world, remote } = yield* stubWorld(history, `${seconds} seconds`, {
          drop: true,
        });
        const waiting = yield* Effect.forkChild(remote.wait(STREAM, Revision.make(history)));

        expect(
          yield* settled(() => wire.reached.wait === 1 && wire.running() === 0),
          "parked",
        ).toBe(true);
        yield* ledger.append(STREAM, EntryId.make("grown"), { type: "T", body: {} });
        expect(yield* settled(() => world.handed.length === 1), "the wake went nowhere").toBe(true);
        yield* TestClock.adjust(`${seconds * 1_000 - 1} millis`);
        yield* landed;
        expect(waiting.pollUnsafe(), "1 ms before the recheck: still waiting").toBeUndefined();
        expect(wire.reached.wait, "1 ms before the recheck: one call").toBe(1);
        yield* TestClock.adjust("1 millis");

        expect(
          yield* settled(() => waiting.pollUnsafe() !== undefined),
          "at the recheck: answered",
        ).toBe(true);
        expect(yield* Fiber.join(waiting), "the new head").toBe(history + 1);
        expect(wire.reached.wait, "one more call than parks").toBe(2);
      }),
    ),
  draw({ fast: 3, full: 30 }, 120_000),
);

// ---- K4: a wake is a hint

/** The wake calls of (e) a reader gets, while its wait on `STREAM` is parked at `head`. */
const wakeCalls = (
  head: number,
): ReadonlyArray<{ readonly id: string; readonly call: unknown; readonly asks: boolean }> => [
  {
    id: "a call for its stream at its after",
    call: { stream: STREAM, revision: head },
    asks: true,
  },
  {
    id: "a call for its stream under its after",
    call: { stream: STREAM, revision: 0 },
    asks: true,
  },
  {
    id: "a call for its stream with a forged revision",
    call: { stream: STREAM, revision: head + 1_000 },
    asks: true,
  },
  { id: "a call for another stream", call: { stream: "a/bc", revision: 7 }, asks: false },
  { id: "not an object", call: 7, asks: false },
  { id: "no stream", call: { revision: 3 }, asks: false },
  { id: "a stream that is a number", call: { stream: 5, revision: 3 }, asks: false },
  { id: "null", call: null, asks: false },
];

// K4. Plant: answer the wake's own revision when it is past after (a forged revision is answered).
it.effect.prop(
  "K4 a wake is a hint: for every call of (e) a Reader gets, woken never fails or dies; a call for the waited stream makes the wait ask the Ledger again and answer only a revision past its after and at most the head, so a forged revision is never answered; junk and other streams' calls end no wait and send nothing",
  { history: between(0, 4) },
  ({ history }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, wire, reader, remote } = yield* stubWorld(history, "1 hour");
        const waiting = yield* Effect.forkChild(remote.wait(STREAM, Revision.make(history)));

        expect(
          yield* settled(() => wire.reached.wait === 1 && wire.running() === 0),
          "parked",
        ).toBe(true);

        for (const each of wakeCalls(history)) {
          const before = wire.reached.wait;
          const exit = yield* Effect.exit(reader.woken(each.call));

          expect(Exit.isSuccess(exit), `${each.id}: woken never fails or dies`).toBe(true);
          expect(
            yield* settled(
              () => wire.reached.wait - before === (each.asks ? 1 : 0) && wire.running() === 0,
            ),
            `${each.id}: asked again or not`,
          ).toBe(true);
          yield* landed;
          expect(waiting.pollUnsafe(), `${each.id}: the wait still waits`).toBeUndefined();
          expect(wire.reached.wait - before, `${each.id}: the calls it made`).toBe(
            each.asks ? 1 : 0,
          );
        }

        yield* ledger.append(STREAM, EntryId.make("grown"), { type: "T", body: {} });

        expect(
          yield* settled(() => waiting.pollUnsafe() !== undefined),
          "the stream grew: answered",
        ).toBe(true);
        expect(yield* Fiber.join(waiting), "the new head, never a forged one").toBe(history + 1);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- K5: the stub's ParkedWaits

// K5. Plant: decode Parked as Ready with revision 0.
it.effect.prop(
  "K5 the stub's ParkedWaits.wait answers what the object answers for each park of (a), sending exactly one call and never waiting; an answer that does not decode fails BadRow, and a call that never reached the object Unreachable",
  { texture: parksTexture, answers: answerTexture },
  ({ texture, answers }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, wire, parks, standIn } = yield* stubWorld(0, "1 hour");
        const model = new Model();

        yield* playHistory(ledger, texture);

        for (const park of parksOf(texture)) {
          const head = headsIn(standIn).get(park.stream) ?? 0;
          const after = park.after(head);
          const before = wire.reached.wait;
          const answer = yield* parks.wait(park.reader, park.stream, Revision.make(after));

          expect(answer, `${park.reader} on ${park.stream} after ${after}`).toEqual(
            model.park(park.reader, park.stream, after, head),
          );
          expect(wire.reached.wait - before, `${park.reader} on ${park.stream}: one call`).toBe(1);
        }

        for (const junk of junkAppends(answers)) {
          wire.answer("wait", { kind: "value", value: junk.value });
          expect(
            answerKind(yield* Effect.exit(parks.wait(READER, STREAM, Revision.make(0)))),
            junk.id,
          ).toBe("BadRow");
        }

        wire.answer("wait", { kind: "reject" });
        expect(
          answerKind(yield* Effect.exit(parks.wait(READER, STREAM, Revision.make(0)))),
          "a call that never arrived",
        ).toBe("Unreachable");
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- K6: a reader's name

/** Names a reader may not have, as a caller past the types sends them. */
const BAD_NAMES: ReadonlyArray<unknown> = ["", "\uD800", "a\uDC00b", 7, undefined, null];

// K6. Plant: accept "" (the layer builds).
it.effect.prop(
  "K6 Reader.layer with a name no append would take as a stream's dies naming reader; with a good name it builds and keeps that name",
  { name: textBetween(NAME_CHARS, 1, 40) },
  ({ name }) =>
    Effect.gen(function* () {
      for (const bad of BAD_NAMES) {
        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a name sent past its type, as a caller from JavaScript may
        const exit = yield* Effect.exit(Effect.scoped(Layer.build(Reader.layer(bad as string))));

        expect(answerKind(exit), `${Inspectable.toStringUnknown(bad)}: dies`).toBe("defect");
        expect(defectText(exit), `${Inspectable.toStringUnknown(bad)}: names reader`).toContain(
          "reader",
        );
      }

      const built = yield* Effect.scoped(
        Effect.map(
          Layer.build(Reader.layer(name)),
          (context) => Context.get(context, Reader.Reader).name,
        ),
      );

      expect(built, "a good name builds").toBe(name);
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);
