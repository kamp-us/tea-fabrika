// G18 (ticket 2069): the platform answers the exact ping text with the exact pong text, awake or asleep, and no handler sees it. One law
// on the `World` of `GatewayWorld.test-support.ts`, so it runs on two worlds: the stand-in on every pull request (`Ping.test.ts`) and real
// workerd in the proof run (`GatewayLaws.integration.test.ts`), which holds the stand-in to what the platform does. The docs say neither
// that the platform answers while the object is awake nor that it compares text only; workerd's source does, and this law is the proof.
import { expect } from "@effect/vitest";
import type { Vitest } from "@effect/vitest";
import { Arbitrary, Effect, Predicate, Queue, Schema } from "effect";
import type { Scope } from "effect";

import {
  between,
  notification,
  SEED,
  traceSeed,
  validTraces,
  word,
} from "../Transport.test-support.ts";
import { REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { ReportText } from "./gateway-wire.test-support.ts";
import type { Called, Script } from "./gateway-wire.test-support.ts";
import { connected, echo, send } from "./GatewayLaws.test-support.ts";
import type { Session, World } from "./GatewayWorld.test-support.ts";

/** format: the ping, as Transport's client writes it. */
const PING = '{"jsonrpc":"2.0","method":"ping","params":{"value":null}}';

/** format: the pong the gateway sets as the platform's answer to it. */
const PONG = '{"jsonrpc":"2.0","method":"pong","params":{"value":null}}';

/** The classes (p2) to (p6): text and bytes near the ping that pass "is text from a gateway socket" and reach the exact compare. */
const NEAR_PINGS = [
  "p2: the ping text as bytes",
  "p3: the ping text with a trailing space",
  "p4: the ping with a traceparent",
  "p5: the bare text ping",
  "p6: the pong text, sent by the client",
] as const;

const decodeReport = Schema.decodeUnknownEffect(ReportText);

/** The next frame the client reads, as text; a defect when none comes in the world's patience. */
const nextFrame = (world: World, session: Session) =>
  Effect.orDie(Effect.timeout(Queue.take(session.client.inbox), world.patience));

/** The next frame, read as the fixture's reply to a frame: a `Called` report; a pong or anything else first is a defect. */
const replied = (world: World, session: Session): Effect.Effect<typeof Called.Type> =>
  Effect.flatMap(nextFrame(world, session), (text) =>
    Effect.flatMap(Effect.orDie(decodeReport(text)), (report) =>
      Predicate.isTagged(report, "Called")
        ? Effect.succeed(report)
        : Effect.die(new Error(`a reply was expected and ${report._tag} came`)),
    ),
  );

/** The ping, sent: the pong comes back as the next frame, and once the world has settled no handler was called for it. */
const pinged = (world: World, session: Session, when: string) =>
  Effect.gen(function* () {
    yield* Queue.clear(session.reports);
    yield* send(session, PING);

    expect(
      yield* nextFrame(world, session),
      `${when}: the exact pong text answers the exact ping text`,
    ).toBe(PONG);

    yield* world.settle;

    expect(
      (yield* Queue.clear(session.reports)).filter((report) =>
        Predicate.isTagged(report, "Called"),
      ),
      `${when}: no handler is called for the ping`,
    ).toEqual([]);
    expect(yield* Queue.clear(session.client.inbox), `${when}: one pong, and nothing more`).toEqual(
      [],
    );
  });

const draw = Arbitrary.all({ sleeps: between(0, 3), text: word, trace: traceSeed });

/** How a suite of the ping runs: how many runs the law gets. */
interface PingOptions {
  readonly runs: number;
}

/** G18 on a world: `make` gives a fresh world for each run, as `gatewayLaws` takes it. */
export const pingLaws = <R>(
  tester: Vitest.Tester<Scope.Scope | R>,
  make: (script: typeof Script.Type) => Effect.Effect<World, never, Scope.Scope | R>,
  options: PingOptions,
): void => {
  // G18. Plant: in the stand-in, compare after reading bytes as text (p2 gets a pong: red, and workerd keeps the stand-in honest); trim
  // before comparing (p3 gets a pong: red); answer before a sleep only (after the sleep no pong: red). In `serve`, never call `autoRespond`
  // (no pong: red in both worlds).
  tester.prop(
    "G18 property: the exact ping text gets exactly the pong text, with the object awake and after each sleep, and no handler is called for it; the next frame after a sleep is the first call of its wake; the ping as bytes, with a trailing space, with a traceparent, the bare text ping and the pong text each reach frame as a frame with their text and get no pong",
    { each: draw },
    ({ each }) =>
      Effect.flatMap(make(REAL_SCRIPT), (world) =>
        world.watch(
          Effect.gen(function* () {
            const session = yield* connected(world);

            yield* pinged(world, session, "awake");

            const sleeps = Math.min(each.sleeps, world.maxSleeps);

            for (let slept = 1; slept <= sleeps; slept++) {
              yield* world.sleep;
              yield* pinged(world, session, `after sleep ${slept}`);

              const next = yield* echo(world, session, `after-${slept}-${each.text}`);
              expect(
                next.seq,
                `after sleep ${slept}: the ping woke nothing, so the next frame is its wake's first call`,
              ).toBe(1);
            }

            const [written] = validTraces(each.trace);
            const traceparent = `00-${written?.traceId ?? ""}-${written?.spanId ?? ""}-01`;

            const near: ReadonlyArray<readonly [(typeof NEAR_PINGS)[number], string]> = [
              [NEAR_PINGS[0], PING],
              [NEAR_PINGS[1], `${PING} `],
              [NEAR_PINGS[2], notification("ping", null, {}, { traceparent })],
              [NEAR_PINGS[3], "ping"],
              [NEAR_PINGS[4], PONG],
            ];

            for (const [name, text] of near) {
              if (name === NEAR_PINGS[0]) {
                yield* session.bytes(new TextEncoder().encode(text));
              } else {
                yield* send(session, text);
              }

              // The next frame is the fixture's reply: a pong before it would fail the read as no reply.
              const reply = yield* replied(world, session);
              expect(reply.event, `${name}: it reaches frame`).toBe("frame");
              expect(reply.text, `${name}: as a frame with its own text`).toBe(text);
            }

            // One wait for all five, so a run on real workerd waits it once.
            yield* world.settle;
            expect(yield* Queue.clear(session.client.inbox), "the near pings get no pong").toEqual(
              [],
            );
          }),
        ),
      ),
    { arbitrary: { seed: SEED, runs: options.runs } },
  );
};
