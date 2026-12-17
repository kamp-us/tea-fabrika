// W1 to W3, how the command's half answers a far wait that a host parked (ticket 2091): it asks again, under the same `ref`, at each `Wake` of its stream
// and at each recheck, and Node's `serve`, which never parks, runs one wait under that `ref` however often it is asked. W1 and W2 run the command's half
// against a stand-in app end that answers by hand; W3 runs both halves. They run in Node on every pull request.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import {
  Arbitrary,
  Context,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  type Scope,
} from "effect";
import type { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { between } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import type { Answer } from "./internal/wire.ts";
import { layer } from "./Remote.ts";
import {
  answerValue,
  counting,
  nextCall,
  rawEnd,
  type RawEnd,
  servedOn,
  wired,
} from "./Wire.test-support.ts";

/** The command's half over `socket` with this recheck, built in the scope. */
const commandWith = (socket: Socket.Socket, recheck: Duration.Input) =>
  Effect.map(Layer.build(layer("app", { recheck }).pipe(Layer.provide(wired(socket)))), (built) =>
    Context.get(built, RemoteLedger),
  ).pipe(Effect.orDie);

/** The streams the waits of W1 and W2 are on. */
const STREAMS = ["w/a", "w/b", "w/c"] as const;

/** What (c) draws for the command's half: the waits (a stream of the pool and an after each), and the stream a wake names. */
const waitsTexture = Arbitrary.all({
  waits: Arbitrary.array(Arbitrary.all({ stream: between(0, 2), after: between(0, 50) }), {
    minLength: 1,
    maxLength: 5,
  }),
  woken: between(0, 2),
  revision: between(51, 1_000),
  rechecks: between(1, 3),
  seconds: between(1, 60),
});

/** A wait the command's half sent, as the stand-in app end read it. */
interface Asked {
  readonly ref: number;
  readonly stream: string;
  readonly after: number;
}

/** The next call the app end reads, within `within` on the live clock: none when nothing came. */
const nextAsked = (app: RawEnd, within: Duration.Input) =>
  nextCall(app).pipe(
    Effect.map(({ call }): Option.Option<Asked> =>
      call._tag === "Wait"
        ? Option.some({ ref: call.ref, stream: call.stream, after: call.after })
        : Option.none(),
    ),
    Effect.timeoutOption(within),
    Effect.map(Option.flatten),
    Effect.catch(() => Effect.succeed(Option.none<Asked>())),
  );

/** Opens each drawn wait in its own fiber and reads, at the app end, the Wait each one sent. */
const openWaits = (
  ledger: RemoteLedger["Service"],
  app: RawEnd,
  waits: ReadonlyArray<{ stream: number; after: number }>,
) =>
  Effect.gen(function* () {
    const opened: Array<{ readonly asked: Asked; readonly fiber: Fiber.Fiber<Revision, unknown> }> =
      [];

    for (const each of waits) {
      const stream = STREAMS[each.stream] ?? "w/a";
      const fiber = yield* Effect.forkChild(ledger.wait(stream, Revision.make(each.after)));
      const { call } = yield* nextCall(app);

      expect(call._tag, "the wait is sent").toBe("Wait");

      if (call._tag === "Wait") {
        opened.push({ asked: { ref: call.ref, stream: call.stream, after: call.after }, fiber });
      }
    }

    return opened;
  });

const answerOf = (ref: number, revision: number): Answer => ({
  _tag: "Waited",
  ref,
  exit: Exit.succeed(Revision.make(revision)),
});

/** The command's half over one end of a new pair, and a stand-in app end on the other, for the scope. */
const standIn = (
  recheck: Duration.Input,
): Effect.Effect<{ ledger: RemoteLedger["Service"]; app: RawEnd }, never, Scope.Scope> =>
  Effect.gen(function* () {
    const [client, gateway] = yield* MemorySocket.pair;
    const app = yield* rawEnd(gateway);
    const ledger = yield* commandWith(client, recheck);

    // The opening.
    yield* app.next.pipe(Effect.orDie);

    return { ledger, app };
  });

// W1. Plant: ignore `Wake` (only the recheck ends the wait, and it is an hour away: no Wait comes again); ask again for every wait on any wake.
it.live.prop(
  "W1 a far wait held by the command's half asks again with the same ref, stream and after on a Wake of its stream, once for each wait on that stream and for no other; a Wake for a stream no wait holds sends nothing; and each wait then answers once with the answer its ref got",
  { texture: waitsTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ledger, app } = yield* standIn("1 hour");
        const opened = yield* openWaits(ledger, app, texture.waits);
        const woken = STREAMS[texture.woken] ?? "w/a";
        const holding = opened.filter((each) => each.asked.stream === woken);

        yield* app.send(
          answerValue({ _tag: "Wake", stream: woken, revision: Revision.make(texture.revision) }),
        );

        const again: Array<Asked> = [];

        for (const _ of holding) {
          const asked = yield* nextAsked(app, "2 seconds");

          expect(Option.isSome(asked), "a wait on the woken stream asks again").toBe(true);
          again.push(...Option.toArray(asked));
        }

        expect(
          again.toSorted((a, b) => a.ref - b.ref),
          "each wait on the woken stream asked again, as it first asked",
        ).toEqual(holding.map((each) => each.asked).toSorted((a, b) => a.ref - b.ref));

        // A Wake for a stream no wait holds, then nothing more is asked.
        yield* app.send(
          answerValue({
            _tag: "Wake",
            stream: "w/none",
            revision: Revision.make(texture.revision),
          }),
        );
        expect(
          yield* nextAsked(app, "100 millis"),
          "no wait asked again for another stream",
        ).toEqual(Option.none());

        for (const [at, each] of opened.entries()) {
          yield* app.send(answerValue(answerOf(each.asked.ref, texture.revision + at)));
        }

        for (const [at, each] of opened.entries()) {
          expect(yield* Fiber.join(each.fiber), `wait ${at} answered its own answer`).toBe(
            texture.revision + at,
          );
        }
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

/** Lets the memory pair's fibers run, with the test clock still. */
const letRun = Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, {
  discard: true,
});

// W2. Plant: no recheck (the wait sends its Wait once, and the clock moving sends nothing more); take a new ref at each recheck.
it.effect.prop(
  "W2 with every Wake lost, a far wait still asks again at each recheck, under the same ref, stream and after, and answers once its answer comes",
  { texture: waitsTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const recheck: Duration.Input = `${texture.seconds} seconds`;
        const { ledger, app } = yield* standIn(recheck);
        const [first] = yield* openWaits(ledger, app, texture.waits.slice(0, 1));

        if (first === undefined) {
          return yield* Effect.die(new Error("one wait is open"));
        }

        for (let round = 1; round <= texture.rechecks; round += 1) {
          const before = app.received.length;

          yield* TestClock.adjust(recheck);
          yield* letRun;

          const sent = app.received.slice(before);

          expect(sent.length, `recheck ${round}: the wait asked again once`).toBe(1);

          const { call } = yield* nextCall(app);

          expect(call, `recheck ${round}: the same call`).toEqual({
            _tag: "Wait",
            ref: first.asked.ref,
            stream: first.asked.stream,
            after: first.asked.after,
          });
        }

        yield* app.send(answerValue(answerOf(first.asked.ref, texture.revision)));
        expect(yield* Fiber.join(first.fiber), "the wait answered").toBe(texture.revision);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// W3. Plant: take a new ref at each recheck and never Interrupt the old one (two waits run in the app); never ask again (the app runs the wait once).
it.live.prop(
  "W3 on Node's serve, a wait asked again under one ref at each recheck runs once at a time in the app, answers once when its stream grows past it, and leaves no wait running",
  { rechecks: between(2, 4) },
  ({ rechecks }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const app = Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger);
        const watched = counting(app);
        let started = 0;
        const recorded = RemoteLedger.of({
          ...watched.ledger,
          wait: (stream, after) =>
            Effect.suspend(() => ((started += 1), watched.ledger.wait(stream, after))),
        });
        const [client, gateway] = yield* MemorySocket.pair;

        yield* servedOn(gateway, { app: recorded, spans: app });

        const ledger = yield* commandWith(client, "40 millis");
        const waiting = yield* Effect.forkChild(ledger.wait("w/one", Revision.make(0)));
        let most = 0;

        for (const _ of Array.from({ length: 400 })) {
          if (started > rechecks) {
            break;
          }

          most = Math.max(most, watched.running());
          yield* Effect.sleep("5 millis");
        }

        expect(
          started,
          "the wait was asked again at each recheck, each time run anew under its ref",
        ).toBeGreaterThan(rechecks);
        expect(most, "at most one wait runs in the app at a time").toBeLessThanOrEqual(1);
        yield* ledger.append("w/one", EntryId.make("one"), { type: "T", body: {} });
        expect(yield* Fiber.join(waiting), "the wait answered once, with the head").toBe(1);

        for (const _ of Array.from({ length: 100 })) {
          if (watched.running() === 0) {
            break;
          }

          yield* Effect.sleep("10 millis");
        }

        expect(watched.running(), "no wait runs in the app after").toBe(0);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);
