// Q1 to Q3 (ticket 2069): `connect` waits `ConnectWait` for each of the gateway's two frames, the challenge and the answer, and
// fails with `Stalled` when one has not come. Each wait starts when its read starts, so a slow `make` never counts against it. Every
// law runs on the line of `ping.test-support.ts` under `it.effect`'s `TestClock`, so a wait of a minute costs no real time.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Duration, Effect, Exit, Option, Predicate } from "effect";
import { TestClock } from "effect/testing";

import { ConnectWait, Format, Transport } from "./index.ts";
import {
  connectOn,
  connectWait,
  failedWith,
  helloFar,
  isStalled,
  line,
  reaches,
} from "./ping.test-support.ts";
import type { FarProgram } from "./ping.test-support.ts";
import {
  between,
  Challenge,
  challengeFrom,
  SEED,
  watching,
  word,
} from "./Transport.test-support.ts";

const after = (millis: number) => TestClock.adjust(Duration.millis(millis));

const waitDraw = Arbitrary.all({
  wait: connectWait,
  nonce: word,
  ping: between(1, 600_000),
  extra: between(1, 120_000),
});

/** A far end that sends nothing, and reads to the end. */
const silent: FarProgram = () => Effect.void;

/** A far end that sends the challenge, reads the hello, and answers nothing. */
const noAnswer =
  (nonce: string): FarProgram =>
  (far) =>
    Effect.gen(function* () {
      yield* far.send([yield* Transport.challenge(Challenge)(challengeFrom(nonce))]);
      yield* far.read;
    });

/** How a span ended, when it failed: its typed failure. */
const spanFailure = (
  spans: ReadonlyArray<{ readonly name: string; readonly status: unknown }>,
  name: string,
) => {
  const span = spans.find((each) => each.name === name);
  const status = span?.status;

  return Predicate.isTagged(status, "Ended") &&
    Predicate.hasProperty(status, "exit") &&
    Exit.isExit(status.exit) &&
    Exit.isFailure(status.exit)
    ? Cause.findErrorOption(status.exit.cause)
    : Option.none();
};

// Q1. Plant: no wait (connect never ends: still running at the wait, red); one deadline from the dial for the whole of connect (Q2's slow
// make class: red); close with 1000 (the close check: red).
it.effect.prop(
  "Q1 property: a gateway that never sends its challenge: connect still waits 1 ms before the wait and fails with Stalled waiting for the challenge at the wait; it closes with 4000 Stalled; one dial; transport.connect and transport.connect.challenge end failed with that Stalled",
  { draw: waitDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      reaches(["c1: no challenge"], ["c1: no challenge"], "Q1");

      const watched = yield* watching;
      const { client, seen, dials } = yield* line(silent);
      const fiber = yield* connectOn(client).pipe(
        Effect.provide(ConnectWait.layer(Duration.millis(draw.wait))),
        Effect.withTracer(watched.tracer),
        Effect.forkChild,
      );

      yield* after(draw.wait - 1);
      expect(fiber.pollUnsafe(), "still waiting 1 ms before the wait").toBeUndefined();

      yield* after(1);
      const error = failedWith(fiber, "Q1");

      expect(
        isStalled(error, "challenge"),
        `Stalled waiting for the challenge: ${String(error)}`,
      ).toBe(true);
      expect(seen.close, "closed with 4000 Stalled").toEqual(
        Option.some({ code: 4000, reason: "Stalled" }),
      );
      expect(dials(), "one dial").toBe(1);

      for (const name of ["transport.connect", "transport.connect.challenge"]) {
        const failed = spanFailure(watched.spans, name);
        expect(
          Option.exists(failed, (each) => isStalled(each, "challenge")),
          `${name} ends failed with the Stalled`,
        ).toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

/** The classes of Q2. */
const ANSWER_CLASSES = [
  "c2: a challenge and no answer",
  "c3: a make slower than the wait, then a prompt answer",
  "c4: the challenge and the answer each 1 ms inside the wait",
] as const;

// Q2. Plant: start the answer's wait at the dial (c3 stalls: red); start it before `make` (c3 stalls: red); a wait 1 ms short (c4 stalls:
// red).
it.effect.prop(
  "Q2 property: a gateway that sends the challenge and never answers fails with Stalled waiting for the answer exactly the wait after the hello was written; a make slower than the wait followed by a prompt answer succeeds; a challenge and an answer each 1 ms inside the wait succeed",
  { draw: waitDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      reaches(ANSWER_CLASSES, ANSWER_CLASSES, "Q2");
      const wait = ConnectWait.layer(Duration.millis(draw.wait));

      // c2: the hello is written at once, so the wait for the answer runs from now.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client, seen } = yield* line(noAnswer(draw.nonce));
          const fiber = yield* connectOn(client).pipe(Effect.provide(wait), Effect.forkChild);

          yield* after(draw.wait - 1);
          expect(
            fiber.pollUnsafe(),
            `${ANSWER_CLASSES[0]}: still waiting 1 ms before the wait`,
          ).toBeUndefined();
          expect(seen.read.length, `${ANSWER_CLASSES[0]}: the hello was written`).toBe(1);

          yield* after(1);
          const error = failedWith(fiber, ANSWER_CLASSES[0]);
          expect(
            isStalled(error, "answer"),
            `${ANSWER_CLASSES[0]}: Stalled waiting for the answer: ${String(error)}`,
          ).toBe(true);
          expect(seen.close, `${ANSWER_CLASSES[0]}: closed with 4000 Stalled`).toEqual(
            Option.some({ code: 4000, reason: "Stalled" }),
          );
        }),
      );

      // c3: make takes longer than the wait, and the answer comes at once after the hello.
      const slow = draw.wait + 1 + (draw.extra % (2 * draw.wait));

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line((far) => helloFar(draw.ping, draw.nonce, far));
          const fiber = yield* connectOn(client, Duration.millis(slow)).pipe(
            Effect.provide(wait),
            Effect.forkChild,
          );

          yield* after(slow);
          const exit = fiber.pollUnsafe();
          expect(
            exit !== undefined && Exit.isSuccess(exit),
            `${ANSWER_CLASSES[1]}: connect succeeds`,
          ).toBe(true);
        }),
      );

      // c4: the challenge and the answer each come 1 ms before their wait ends.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line((far) =>
            helloFar(draw.ping, draw.nonce, far, draw.wait - 1),
          );
          const fiber = yield* connectOn(client).pipe(Effect.provide(wait), Effect.forkChild);

          yield* after(draw.wait - 1);
          yield* after(draw.wait - 1);
          const exit = fiber.pollUnsafe();
          expect(
            exit !== undefined && Exit.isSuccess(exit),
            `${ANSWER_CLASSES[2]}: connect succeeds`,
          ).toBe(true);
        }),
      );
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// Q3. Plant: default the Reference to a literal 5 seconds (it stalls at 5 s: red); read the Reference once at module load (the Layer is
// ignored: red).
it.effect.prop(
  "Q3 scenario: with no ConnectWait provided, a silent gateway stalls connect at exactly 10 seconds; ConnectWait.layer with a drawn wait overrides it",
  { draw: waitDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line(silent);
          const fiber = yield* Effect.forkChild(connectOn(client));

          yield* after(9_999);
          expect(fiber.pollUnsafe(), "the default: still waiting at 9,999 ms").toBeUndefined();

          yield* after(1);
          expect(
            isStalled(failedWith(fiber, "the default"), "challenge"),
            "the default: Stalled at 10 s",
          ).toBe(true);
        }),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line(silent);
          const fiber = yield* connectOn(client).pipe(
            Effect.provide(ConnectWait.layer(Duration.millis(draw.wait))),
            Effect.forkChild,
          );

          yield* after(draw.wait);
          expect(
            isStalled(failedWith(fiber, "the layer"), "challenge"),
            "the layer: Stalled at the drawn wait",
          ).toBe(true);
        }),
      );
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 20 } },
);
