// G18 and G19 (ticket 2069) on the stand-in (`@kalfa/transport/cloudflare/memory`), which every pull request runs. G18 is the suite of
// `PingLaws.test-support.ts`, which also runs on real workerd in `GatewayLaws.integration.test.ts`; G19 is the stand-in's own half of the
// rule, which only it can count: a ping builds no Layer. A law that waits for a reply runs on the real clock (`it.live`), so a reply that
// never comes fails after a short wait instead of never ending.
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Predicate, Queue, Schema } from "effect";
import type { Socket } from "effect/socket";

import { Format } from "../index.ts";
import { between, SEED } from "../Transport.test-support.ts";
import { fixtureGateway, REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { ReportText } from "./gateway-wire.test-support.ts";
import type { Report } from "./gateway-wire.test-support.ts";
import { memoryWorld } from "./GatewayWorld.test-support.ts";
import * as MemoryGateway from "./MemoryGateway.ts";
import { pingLaws } from "./PingLaws.test-support.ts";
import { clientOn } from "./Platform.test-support.ts";

pingLaws(it.live, memoryWorld, { runs: 100 });

/** format: the ping, as Transport's client writes it. */
const PING = '{"jsonrpc":"2.0","method":"ping","params":{"value":null}}';

/** format: the pong. */
const PONG = '{"jsonrpc":"2.0","method":"pong","params":{"value":null}}';

const PATIENCE = Duration.seconds(2);

const decodeReport = Schema.decodeUnknownSync(ReportText);

/** The fixture app in a stand-in object, with a count of the times its Layer is built: one for each wake that had an event. */
const counted = Effect.gen(function* () {
  const reports = yield* Queue.unbounded<typeof Report.Type>();
  let builds = 0;

  const gateway = Layer.merge(
    fixtureGateway((report) => Effect.asVoid(Queue.offer(reports, report)), REAL_SCRIPT),
    Layer.effectDiscard(
      Effect.sync(() => {
        builds += 1;
      }),
    ),
  ).pipe(Layer.provide(Format.layerJsonRpc));

  const object = yield* MemoryGateway.make(gateway);

  return { object, builds: () => builds };
});

/** The client end of a socket the object holds, and its next frame. */
const client = (socket: Socket.Socket, name: string) =>
  Effect.map(Effect.orDie(clientOn(socket, name)), (reading) => ({
    ...reading,
    next: Effect.orDie(Effect.timeout(Queue.take(reading.inbox), PATIENCE)),
  }));

/** Lets every event the stand-in started run: it runs them as fibers in this process. */
const settle = Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, {
  concurrency: 1,
  discard: true,
});

// G19. Plant: deliver the ping as an event the gateway ignores (the Layer is built after the sleep: red); keep the pair inside the wake, in
// the gateway's Layer (after the sleep no pong: red).
it.live.prop(
  "G19 property: after a sleep, n pings get n pongs and the gateway's Layer is built no more times; the next frame builds it once; a stranger socket, accepted outside the gateway, also gets the pong once the pair is set",
  { n: between(1, 20) },
  ({ n }) =>
    Effect.gen(function* () {
      const { object, builds } = yield* counted;
      const reader = yield* client(yield* object.connect(), "g19");

      // The fixture's `open` sends two frames.
      yield* reader.next;
      yield* reader.next;

      yield* object.sleep;
      const asleep = builds();

      for (let index = 0; index < n; index++) {
        yield* Effect.orDie(reader.send(PING));
      }

      const answers: Array<string> = [];

      for (let index = 0; index < n; index++) {
        answers.push(yield* reader.next);
      }

      yield* settle;

      expect(answers, "n pings get n pongs").toEqual(Array.from({ length: n }, () => PONG));
      expect(builds(), "the pings built no Layer").toBe(asleep);

      yield* Effect.orDie(reader.send("after the pings"));
      const reply = decodeReport(yield* reader.next);

      expect(
        Predicate.isTagged(reply, "Called") && reply.text,
        "the next frame reaches frame",
      ).toBe("after the pings");
      expect(builds(), "and builds the Layer once").toBe(asleep + 1);

      const stranger = yield* client(yield* object.stranger, "g19 stranger");
      yield* Effect.orDie(stranger.send(PING));

      expect(yield* stranger.next, "a stranger socket gets the pong too").toBe(PONG);
    }).pipe(Effect.scoped),
  { arbitrary: { seed: SEED, runs: 100 } },
);
