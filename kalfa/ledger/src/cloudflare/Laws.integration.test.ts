// C2 to C18, the Ledger object's laws on real workerd (tickets 2088, 2089, 3221, 2091, 3224 and 2900), through Alchemy's local dev, with the plain module Worker of
// `ledger-worker.test-support.ts`, its classes bound in `env`. Since 2089 a wait runs whole inside a caller object, parked as that object's reader, and only
// a wake that crossed two real object calls ends it. The Node side holds `stub` itself, handed a namespace that posts the wire to a caller object of the
// Worker (`http-calls.test-support.ts`), which answers over its own stub of a Ledger object: so every call crosses a real object call inside workerd, and
// the shared suites run unchanged. Since 2091 the class also takes a real WebSocket from Node, signs it in and serves the remote ledger's wire on it
// (C11 to C14), and pushes a follow's entries on it (C15 to C17). Since 2900 a step in the object walks a stream page by page (C18). Each run has a Ledger object of its own, told apart by name. It starts workerd and binds a port on 127.0.0.1, so it never runs on the laptop; it runs in the lead's proof run,
// on main's full run and in the scheduled run.
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { NodeSocket } from "@effect/platform-node";
import { afterAll, expect, it } from "@effect/vitest";
import { Transport } from "@kalfa/transport";
import {
  Array as Arr,
  Clock,
  Console,
  type Duration,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { AdmissionRefused, type Failure } from "../Errors.ts";
import { pageSize } from "../internal/pages.ts";
import { answerKind, answered, between, said } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import { layer as commandLayer } from "../transport/Remote.ts";
import { wired } from "../transport/Wire.test-support.ts";
import { Deployed, deployed } from "./deploy.test-support.ts";
import { httpNamespace } from "./http-calls.test-support.ts";
import { Waited } from "./internal/wire.ts";
import { ROW_LIMIT } from "./LedgerObject.ts";
import * as Reader from "./Reader.ts";
import { stub } from "./Stub.ts";

/** The Worker, built and run once for this file, and the HTTP client the Node side calls it with. */
const world = ManagedRuntime.make(
  Layer.merge(
    deployed("ledger-laws", async ({ Alchemy, Cloudflare, port }) =>
      Alchemy.Stack(
        "ledger-laws",
        { providers: Cloudflare.providers(), state: Alchemy.localState() },
        // A plain module Worker: Alchemy bundles `main` as it is, keeping its classes, and binds each as a SQLite Durable Object.
        Cloudflare.Worker("LedgerLawHost", {
          main: join(import.meta.dirname, "ledger-worker.test-support.ts"),
          dev: { host: "127.0.0.1", port, strictPort: true },
          compatibility: { date: "2026-10-12" },
          env: {
            LEDGERS: Cloudflare.DurableObject("LedgerLaws"),
            FACTORY: Cloudflare.DurableObject("LedgerFactoryLaws"),
            OVERLIMIT: Cloudflare.DurableObject("LedgerOverLimit"),
            CONNECTIONS: Cloudflare.DurableObject("LedgerConnections"),
            CALLERS: Cloudflare.DurableObject("LedgerLawCallers"),
            JUNK: Cloudflare.DurableObject("LedgerLawJunk"),
            THROWER: Cloudflare.DurableObject("LedgerLawThrower"),
            HANGERS: Cloudflare.DurableObject("LedgerLawHanger"),
            SPINNERS: Cloudflare.DurableObject("LedgerLawSpinner"),
          },
        }).pipe(Effect.asVoid),
      ),
    ),
    FetchHttpClient.layer,
  ),
);

// oxlint-disable-next-line fabrika/no-promises -- edge: Vitest's own hook stops the Worker once this file's laws are done
afterAll(() => world.dispose(), 60_000);

/** `program` with the Worker's origin and the HTTP client. */
const inWorld = <A, E>(program: Effect.Effect<A, E, Deployed | HttpClient.HttpClient>) =>
  Effect.flatMap(world.contextEffect, (context) => Effect.provide(program, context));

/** The RemoteLedger of the Ledgers object `object`, as the Node side reaches it: `stub` over a caller object of the Worker. */
const remote = (object: string, caller = "c1", target = "ledgers") =>
  inWorld(
    Effect.gen(function* () {
      const { origin } = yield* Deployed;

      // The Node side's own reader is never woken: each wait it sends is run whole by the caller object, which answers it Ready.
      return yield* Effect.provide(
        Effect.service(RemoteLedger),
        stub(httpNamespace(origin, caller, target), object).pipe(
          Layer.provide(Reader.layer(`node-${caller}`)),
        ),
      );
    }),
    // A Worker that would not start is a fault of the set-up, not an answer of the Ledger.
  ).pipe(Effect.orDie);

/** A Ledgers object's name no other run has, with this limit. */
const fresh = (limit: number, label: string) => `limit-${limit}/${label}-${randomUUID()}`;

/** A POST of `body` to the Worker's `path`, and the JSON it answered. */
const post = (path: string, body: unknown) =>
  inWorld(
    Effect.gen(function* () {
      const { origin } = yield* Deployed;
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(
        HttpClientRequest.post(`${origin}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
      );

      return yield* response.json;
    }),
  ).pipe(Effect.orDie);

// ---- C2: the suites through the stub inside workerd

// C2. Plant: return Effect's default `ReadableStream` from `serve` (workerd refuses to send it, so every read fails Unreachable); send `BEGIN` through
// `exec` in the adapter on the platform, which refuses it (every append fails Unreachable through the relay).
const throughWorkerd: LedgerTest.RemoteSubject<Failure> = {
  ledger: (settings) =>
    Layer.unwrap(
      Effect.map(remote(fresh(settings.limits.bytes, "c2")), (ledger) =>
        Layer.succeed(RemoteLedger, ledger),
      ),
    ),
};
const suiteOptions = { runs: { fast: 3, full: 3 }, timeout: 180_000 };

LedgerTest.suite("C2 the stub inside workerd", throughWorkerd, suiteOptions);
LedgerTest.waits("C2 the stub inside workerd", throughWorkerd, suiteOptions);
LedgerTest.streams("C2 the stub inside workerd", throughWorkerd, suiteOptions);
LedgerTest.follows("C2 the stub inside workerd", throughWorkerd, suiteOptions);

// ---- C3: two callers in two objects at one head

// C3. Plant: reject the promise for a refusal (it arrives as a rejected call, not a RevisionConflict: Unreachable).
it.live.prop(
  "C3 two callers in two objects append with one expectedRevision at once: one Placed, one RevisionConflict decoded with both revisions, never Unreachable or BadRow",
  { history: between(0, 3) },
  ({ history }) =>
    Effect.gen(function* () {
      const object = fresh(ROW_LIMIT, "c3");
      const first = yield* remote(object, "c3-a");
      const second = yield* remote(object, "c3-b");

      for (const n of Array.from({ length: history }, (_, index) => index + 1)) {
        yield* first.append("program/p/journal", EntryId.make(`h-${n}`), {
          type: "T",
          body: { n },
        });
      }

      const exits = yield* Effect.forEach(
        [first, second],
        (ledger, at) =>
          Effect.exit(
            ledger.append(
              "program/p/journal",
              EntryId.make(`takeover-${at}`),
              { type: "TookOver", body: { at } },
              {
                expectedRevision: Revision.make(history),
              },
            ),
          ),
        { concurrency: "unbounded" },
      );

      expect(exits.map(answerKind).toSorted(), "one Placed, one RevisionConflict").toEqual([
        "RevisionConflict",
        "placed",
      ]);
      expect(
        exits.map(answered).find((each) => each.includes("RevisionConflict")),
        "both revisions",
      ).toBe(said.conflict(history, history + 1));
    }),
  draw({ fast: 3, full: 20 }, 180_000),
);

// ---- C4: junk and a thrower

// C4. Plant: map a rejected call to BadRow (the thrower's call fails BadRow).
it.live(
  "C4 scenario: a call to a Calls object that answers junk fails BadRow, and a call to a Thrower that has the Calls shape fails Unreachable",
  () =>
    Effect.gen(function* () {
      // scenario: one object of each class; the classes are the fixture's, not drawn.
      const junk = yield* remote("junk", "c4", "junk");
      const thrower = yield* remote("thrower", "c4", "thrower");
      const entry = { type: "T", body: {} };

      expect(
        answerKind(yield* Effect.exit(junk.append("s", EntryId.make("x"), entry))),
        "junk",
      ).toBe("BadRow");
      expect(
        answerKind(yield* Effect.exit(thrower.append("s", EntryId.make("x"), entry))),
        "a thrower",
      ).toBe("Unreachable");
    }),
  180_000,
);

// ---- C5: a step and an admission in the object

/** The admission the fixture's Ledgers objects hold, by its key. */
const QUOTA = "@kalfa/ledger/cloudflare/ledger-worker/Quota";

// C5. Plant: `transaction: (body) => body()` in the adapter (a step that throws keeps its appends; a refused entry's charge is kept).
it.live.prop(
  "C5 a step run inside the Ledger object keeps every append and its charges when it returns and none when it throws, on the platform's own transactionSync; an admission's refusal crosses the stub as AdmissionRefused with its key and reason, and its charge is not kept",
  { size: between(1, 4) },
  ({ size }) =>
    Effect.gen(function* () {
      const object = fresh(ROW_LIMIT, "admit-c5");
      const ledger = yield* remote(object);
      const ids = Array.from({ length: size }, (_, index) => `s-${index}`);
      const entries = (stream: string) =>
        Effect.map(
          Stream.runCollect(ledger.read(stream, Revision.make(0))),
          (read) => Arr.fromIterable(read).length,
        );

      expect(
        yield* post(`/step/${encodeURIComponent(object)}`, { stream: "kept", ids, throws: false }),
        "returned",
      ).toEqual({
        kept: size,
      });
      expect(
        yield* post(`/step/${encodeURIComponent(object)}`, { stream: "thrown", ids, throws: true }),
        "threw",
      ).toEqual({
        threw: true,
      });
      expect(yield* entries("kept"), "a step that returned keeps every append").toBe(size);
      expect(yield* entries("quota/kept"), "and every charge").toBe(size);
      expect(yield* entries("thrown"), "a step that threw keeps none").toBe(0);
      expect(yield* entries("quota/thrown"), "and no charge").toBe(0);

      const refused = yield* Effect.exit(
        ledger.append("refused/x", EntryId.make("r"), { type: "T", body: {} }),
      );

      expect(answered(refused), "the refusal, with its key and reason").toBe(
        answered(
          Exit.fail(
            new AdmissionRefused({ admission: QUOTA, reason: "this stream takes no entry" }),
          ),
        ),
      );
      expect(yield* entries("quota/refused/x"), "its charge is not kept").toBe(0);
    }),
  draw({ fast: 3, full: 5 }, 180_000),
);

// ---- C6: the row limit on the platform

// C6. Plant: leave O4's check out of `layer` (the object above the limit starts and keeps the entry).
it.live(
  "C6 vector: a Ledgers object named with a limit of ROW_LIMIT + 1 refuses to start, so an append through the stub fails Unreachable; one named with ROW_LIMIT takes it",
  () =>
    Effect.gen(function* () {
      // vector: the two limits on either side of the platform's row limit.
      const over = yield* remote(fresh(ROW_LIMIT + 1, "c6"));
      const at = yield* remote(fresh(ROW_LIMIT, "c6"));
      const entry = { type: "T", body: {} };

      expect(
        answerKind(yield* Effect.exit(over.append("s", EntryId.make("x"), entry))),
        "above",
      ).toBe("Unreachable");
      expect(answerKind(yield* Effect.exit(at.append("s", EntryId.make("x"), entry))), "at").toBe(
        "placed",
      );
    }),
  180_000,
);

// ---- C7: the failing-class test of issue 1876

/** Loops of one round of the spin: under 2^31, so the counter stays a small integer (R4 measured ~0.95 s a round locally). */
const ROUND = 200_000_000;

/** A parked wait the caller object `caller` asks for `reader`, decoded: Ready or Parked, or how it failed. */
const park = (object: string, caller: string, reader: string, stream: string) =>
  Effect.flatMap(
    post(`/call/${caller}/ledgers/${encodeURIComponent(object)}/park`, {
      stream,
      after: 0,
      reader,
    }),
    Schema.decodeUnknownEffect(Waited),
  ).pipe(Effect.orDie);

// C7. Plant: build Ledgers and the program classes from one shared start-up Effect that dies when Thrower's does (the append fails Unreachable); `yield*`
// the wakes inside the append in the wrapper (the Hanger's wake holds the append).
it.live(
  "C7 scenario: while a Thrower has thrown in its constructor, a Hanger holds a call that never ends and a Spinner spins about ten seconds, a caller appends to the Ledger object and gets Placed, and a read after shows every entry kept before; then, with a wait parked on a stream by a reader of each failing class and by a caller, an append past them answers Placed in under 2 seconds and the caller's wait still ends",
  () =>
    Effect.gen(function* () {
      // scenario: issue 1876's three failing classes, one object each, at once; the spin's bound is what R4 measured (D2).
      const object = fresh(ROW_LIMIT, "c7");
      const ledger = yield* remote(object);
      const thrower = yield* remote("thrower", "c7", "thrower");

      for (const n of [1, 2, 3]) {
        yield* ledger.append("before", EntryId.make(`b-${n}`), { type: "T", body: { n } });
      }

      expect(
        answerKind(
          yield* Effect.exit(thrower.append("s", EntryId.make("x"), { type: "T", body: {} })),
        ),
        "the thrower",
      ).toBe("Unreachable");

      const hanging = yield* Effect.forkChild(post("/hang/h7", {}));
      const spinning = yield* Effect.forkChild(post("/spin/s7", { loops: ROUND, rounds: 10 }));

      yield* Effect.sleep("300 millis");

      const start = yield* Clock.currentTimeMillis;
      const placed = yield* Effect.exit(
        ledger.append("during", EntryId.make("d"), { type: "T", body: {} }),
      );
      const took = (yield* Clock.currentTimeMillis) - start;

      yield* Console.log(
        `R FACT C7: an append during the three failing classes answered ${answered(placed)} in ${took} ms`,
      );
      expect(answerKind(placed), "the append").toBe("placed");
      expect(
        Arr.fromIterable(yield* Stream.runCollect(ledger.read("before", Revision.make(0)))).map(
          (entry) => entry.revision,
        ),
        "every entry kept before",
      ).toEqual([1, 2, 3]);

      yield* Fiber.join(spinning);
      expect(hanging.pollUnsafe(), "the Hanger still holds its call").toBeUndefined();
      yield* Fiber.interrupt(hanging);

      // The failing classes as readers: each one's wake fails, hangs or spins, and none of it reaches the append.
      for (const reader of ["thrower-c7", "hanger-c7", "spinner-c7"]) {
        expect(yield* park(object, "c7", reader, "parked"), `${reader}: parked`).toEqual(
          Exit.succeed({ _tag: "Parked" }),
        );
      }

      const waiting = yield* Effect.forkChild(
        Effect.flatMap(remote(object, "c7-reader"), (reader) =>
          reader.wait("parked", Revision.make(0)),
        ),
      );

      yield* Effect.sleep("500 millis");

      const past = yield* Clock.currentTimeMillis;
      const kept = yield* Effect.exit(
        ledger.append("parked", EntryId.make("p"), { type: "T", body: {} }),
      );
      const tookPast = (yield* Clock.currentTimeMillis) - past;

      yield* Console.log(
        `R FACT C7: an append past waits parked by a Thrower, a Hanger, a Spinner and a caller answered ${answered(kept)} in ${tookPast} ms`,
      );
      expect(answerKind(kept), "the append past them").toBe("placed");
      expect(tookPast, "in under 2 seconds").toBeLessThan(2_000);
      expect(
        yield* Fiber.join(waiting).pipe(Effect.timeout("10 seconds")),
        "the caller's wait ends",
      ).toBe(1);
    }),
  180_000,
);

// ---- C8: a parked wait leaves the call

// C8. Plant: today's served wait (the call holds, so Parked never answers; the wait answers only at its 20-second turn).
it.live(
  "C8 scenario: through a caller's stub, a parked wait on an empty stream answers Parked in under 1 second, and an append from another caller object wakes a wait parked from the first within 5 seconds",
  () =>
    Effect.gen(function* () {
      // scenario: two caller objects of one Ledgers object; the times are what C8 logs, bounded loosely for local workerd.
      const object = fresh(ROW_LIMIT, "c8");
      const writer = yield* remote(object, "c8-b");
      const start = yield* Clock.currentTimeMillis;
      const parked = yield* park(object, "c8-a", "c8-a", "empty");
      const tookPark = (yield* Clock.currentTimeMillis) - start;

      yield* Console.log(`R FACT C8: a parked wait on an empty stream answered in ${tookPark} ms`);
      expect(parked, "Parked").toEqual(Exit.succeed({ _tag: "Parked" }));
      expect(tookPark, "in under 1 second").toBeLessThan(1_000);

      const waiting = yield* Effect.forkChild(
        Effect.flatMap(remote(object, "c8-a"), (reader) => reader.wait("empty", Revision.make(0))),
      );

      yield* Effect.sleep("500 millis");

      const appended = yield* Clock.currentTimeMillis;

      yield* writer.append("empty", EntryId.make("first"), { type: "T", body: {} });

      const answer = yield* Fiber.join(waiting).pipe(Effect.timeout("5 seconds"));
      const tookWake = (yield* Clock.currentTimeMillis) - appended;

      yield* Console.log(
        `R FACT C8: a wait parked from one caller answered ${tookWake} ms after another caller's append`,
      );
      expect(answer, "the wait's answer").toBe(1);
    }),
  180_000,
);

// ---- C10: the class LedgerObject gives, as an app writes it

// C10. Plant: make the class's methods instance fields (`append = (call) => ...`): workerd exposes no such member over RPC, so every call fails Unreachable.
it.live(
  "C10 scenario: on workerd, the class LedgerObject(defaults, { admissions: { list: [Quota], layer: quota }, waker }) gives, bound in env, answers an append, a read, a wait and a list through the stub from another object, and refuses an admitted entry as AdmissionRefused with its key; and LedgerObject with a limit above the row limit refuses to start, so its append fails Unreachable",
  () =>
    Effect.gen(function* () {
      // scenario: the two classes are fixed by the fixture, as an app writes them; the names are new each run.
      const object = `factory-${randomUUID()}`;
      const ledger = yield* remote(object, "c10", "factory");
      const over = yield* remote(`over-${randomUUID()}`, "c10", "overlimit");
      const placed = yield* Effect.exit(
        ledger.append("c10/s", EntryId.make("a"), { type: "T", body: { n: 1 } }),
      );

      expect(answerKind(placed), "an append").toBe("placed");
      expect(
        Arr.fromIterable(yield* Stream.runCollect(ledger.read("c10/s", Revision.make(0)))).map(
          (entry) => entry.id,
        ),
        "a read",
      ).toEqual(["a"]);
      expect(yield* ledger.wait("c10/s", Revision.make(0)), "a wait").toBe(1);
      expect(Arr.fromIterable(yield* Stream.runCollect(ledger.streams("c10/"))), "a list").toEqual([
        "c10/s",
      ]);
      expect(
        answered(
          yield* Effect.exit(
            ledger.append("refused/x", EntryId.make("r"), { type: "T", body: {} }),
          ),
        ),
        "an admitted entry refused, with its key and reason",
      ).toBe(
        answered(
          Exit.fail(
            new AdmissionRefused({ admission: QUOTA, reason: "this stream takes no entry" }),
          ),
        ),
      );
      expect(
        answerKind(
          yield* Effect.exit(over.append("s", EntryId.make("x"), { type: "T", body: {} })),
        ),
        "a class above the row limit refuses to start",
      ).toBe("Unreachable");
    }),
  180_000,
);

// ---- C11 to C14: the class's own connections

/** What the Worker's test sign-in reads and answers. */
const Proof = Schema.Struct({ name: Schema.String, echo: Schema.String });
const Said = Schema.Union([
  Schema.TaggedStruct("In", { name: Schema.String }),
  Schema.TaggedStruct("Out", {}),
]);

/** The command's half over a real WebSocket to the LedgerConnections object `object`, signed in with the test sign-in, for the scope. */
const connection = (
  object: string,
  recheck: Duration.Input = "20 seconds",
): Effect.Effect<RemoteLedger["Service"], never, Scope.Scope> =>
  Effect.gen(function* () {
    const { origin } = yield* Effect.orDie(inWorld(Effect.service(Deployed)));
    const url = `${origin.replace(/^http/u, "ws")}/connect/${encodeURIComponent(object)}`;
    const socket = yield* Effect.provide(Socket.Socket, NodeSocket.layerWebSocket(url));
    const hello = yield* Transport.connect({
      versions: [1],
      features: [],
      challenge: Schema.String,
      hello: {
        schema: Proof,
        make: (challenge: string) => Effect.succeed({ name: "node", echo: challenge }),
      },
      answer: Said,
    }).pipe(Effect.provide(wired(socket)));

    expect(hello.answer, "the sign-in let the client in").toEqual({ _tag: "In", name: "node" });

    return Context.get(
      yield* Layer.build(commandLayer("app", { recheck }).pipe(Layer.provide(wired(hello.socket)))),
      RemoteLedger,
    );
  }).pipe(
    // A connection that would not open is a fault of the set-up, not an answer of the Ledger.
    Effect.orDie,
  );

// C11. Plant: forget to forward `webSocketMessage` to the gateway (no frame is ever read: the hello times out). The waits suite ends a parked far wait
// through the pushed Wake, since the suite's clock never reaches a recheck.
//
// The suites run on the test clock, and many laws move it far at once (`play` sets it to 1,000 seconds before its first append). The connection is
// built on the live clock, so the socket's keepalive pings in real time: on the test clock a jump fires the pinger's ticks back to back, the second
// before the far end's pong can arrive, and the client closes the connection as stalled. The calls a law makes still run on the test clock.
const throughConnection: LedgerTest.RemoteSubject<Failure> = {
  ledger: (settings) =>
    Layer.effect(RemoteLedger, TestClock.withLive(connection(fresh(settings.limits.bytes, "c11")))),
};

LedgerTest.suite("C11 the class through a real WebSocket", throughConnection, suiteOptions);
LedgerTest.waits("C11 the class through a real WebSocket", throughConnection, suiteOptions);
LedgerTest.streams("C11 the class through a real WebSocket", throughConnection, suiteOptions);
LedgerTest.follows("C11 the class through a real WebSocket", throughConnection, suiteOptions);

// C12. Plant: build a program class's layer in the Ledger class's constructor (a Thrower's object would stop it starting: every call fails Unreachable).
it.live(
  "C12 scenario: on workerd, while a Thrower has thrown, a Hanger holds a call and a Spinner spins in the same Worker, a far append, a far read and a far wait through the class's connection all answer",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: issue 1876's three failing classes at once, as C7 holds them; the names are new each run.
        const object = fresh(ROW_LIMIT, "c12");
        const ledger = yield* connection(object);
        const hanging = yield* Effect.forkChild(post(`/hang/h12-${randomUUID()}`, {}));
        const spinning = yield* Effect.forkChild(
          post(`/spin/s12-${randomUUID()}`, { loops: ROUND, rounds: 3 }),
        );
        const thrown = yield* Effect.exit(
          (yield* remote(`thrower-${randomUUID()}`, "c12", "thrower")).append(
            "t",
            EntryId.make("t"),
            {
              type: "T",
              body: {},
            },
          ),
        );

        expect(answerKind(thrown), "the Thrower's object refuses to start").toBe("Unreachable");
        expect(
          answerKind(
            yield* Effect.exit(ledger.append("c12/s", EntryId.make("a"), { type: "T", body: {} })),
          ),
          "a far append",
        ).toBe("placed");
        expect(
          Arr.fromIterable(yield* Stream.runCollect(ledger.read("c12/s", Revision.make(0)))).map(
            (entry) => entry.id,
          ),
          "a far read",
        ).toEqual(["a"]);
        expect(yield* ledger.wait("c12/s", Revision.make(0)), "a far wait that is ready").toBe(1);
        yield* Fiber.join(spinning);
        yield* Fiber.interrupt(hanging);
      }),
    ),
  180_000,
);

// C13. Plant: as S6's, run the call against a ledger built without the admissions (a refused entry is placed).
it.live.prop(
  "C13 on workerd, a far append through the class's connection passes the Worker's Quota admission: an admitted entry is placed and charged into quota/<stream>, and one under refused/ fails AdmissionRefused with its key and keeps no charge",
  { id: between(0, 1_000) },
  ({ id }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = yield* connection(fresh(ROW_LIMIT, "admit-c13"));
        const entry = { type: "T", body: { id } };

        expect(
          answerKind(yield* Effect.exit(ledger.append("c13/s", EntryId.make(`a-${id}`), entry))),
          "admitted",
        ).toBe("placed");
        expect(
          Arr.fromIterable(
            yield* Stream.runCollect(ledger.read("quota/c13/s", Revision.make(0))),
          ).map((each) => each.type),
          "the charge is kept",
        ).toEqual(["Charged"]);
        expect(
          answered(
            yield* Effect.exit(ledger.append("refused/c13", EntryId.make(`r-${id}`), entry)),
          ),
          "refused",
        ).toBe(
          answered(
            Exit.fail(
              new AdmissionRefused({ admission: QUOTA, reason: "this stream takes no entry" }),
            ),
          ),
        );
        expect(
          Arr.fromIterable(
            yield* Stream.runCollect(ledger.read("quota/refused/c13", Revision.make(0))),
          ),
          "no charge kept for the refused entry",
        ).toEqual([]);
      }),
    ),
  draw({ fast: 3, full: 3 }, 180_000),
);

// C14. Plant: keep a connection's waits in a Map in memory in place of parked rows (the object sleeps and forgets it: no Wake, and the recheck is an hour
// away, so the wait hangs).
it.live(
  "C14 scenario: on workerd, a far wait parks on the class's connection, the object is left 12 seconds so it sleeps, another connection appends past it, and the wait answers through the pushed Wake, with a recheck of an hour",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: one sleep on real workerd; the names are new each run.
        const object = fresh(ROW_LIMIT, "c14");
        const waiter = yield* connection(object, "1 hour");
        const waiting = yield* Effect.forkChild(waiter.wait("c14/s", Revision.make(0)));

        yield* Effect.sleep("12 seconds");

        const writer = yield* connection(object);

        expect(
          answerKind(
            yield* Effect.exit(
              writer.append("c14/s", EntryId.make("past"), { type: "T", body: {} }),
            ),
          ),
          "the append",
        ).toBe("placed");
        expect(
          yield* Fiber.join(waiting).pipe(Effect.timeout("10 seconds"), Effect.orDie),
          "the wait answers through the pushed Wake",
        ).toBe(1);
      }),
    ),
  180_000,
);

/** Runs a follow in its own fiber until it gave `count` entries; `gave` joins it. No clock runs on the fiber, so a law may wait before it appends. */
const followed = (ledger: RemoteLedger["Service"], stream: string, after: number, count: number) =>
  Effect.forkChild(
    Stream.runCollect(Stream.take(ledger.follow(stream, Revision.make(after)), count)).pipe(
      Effect.map((entries) => Arr.fromIterable(entries).map((entry) => entry.id)),
      Effect.orDie,
    ),
  );

/** What a follow gave, once it gave all it must: joined within 10 seconds of the last append, which a law calls this after. */
const gave = (fiber: Fiber.Fiber<ReadonlyArray<string>>) =>
  Fiber.join(fiber).pipe(Effect.timeout("10 seconds"), Effect.orDie);

// C15. Plant: push each Line by a tag to every socket in place of by the connection's id (a follower gets the line twice, or one of another follow).
it.live(
  "C15 scenario: on workerd, two real WebSockets follow one stream and a third connection appends: each follower reads that entry once",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: two followers and one writer on real sockets; the names are new each run.
        const object = fresh(ROW_LIMIT, "c15");
        const first = yield* connection(object, "1 hour");
        const second = yield* connection(object, "1 hour");
        const reads = [
          yield* followed(first, "c15/s", 0, 1),
          yield* followed(second, "c15/s", 0, 1),
        ];

        // Each Follow frame is sent and saved before the append, so the append makes each follow due.
        yield* Effect.sleep("1 second");

        const writer = yield* connection(object);

        expect(
          answerKind(
            yield* Effect.exit(
              writer.append("c15/s", EntryId.make("once"), { type: "T", body: {} }),
            ),
          ),
          "the append",
        ).toBe("placed");

        for (const [at, read] of reads.entries()) {
          expect(yield* gave(read), `follower ${at + 1} reads the entry once`).toEqual(["once"]);
        }
      }),
    ),
  180_000,
);

// C16. Plant: keep a connection's follows in a Map in memory in place of rows (the object sleeps and forgets it: no Line comes); the new instance believes no
// follow is saved (`return false` in place of the read at build: no Line comes). The follow's 10 seconds start after the sleep and the append.
it.live(
  "C16 scenario: on workerd, a follow is held on the class's connection, the object is left 12 seconds so it sleeps, another connection appends, and the follower gets the entry",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: one sleep on real workerd; the names are new each run.
        const object = fresh(ROW_LIMIT, "c16");
        const follower = yield* connection(object, "1 hour");
        const read = yield* followed(follower, "c16/s", 0, 1);

        yield* Effect.sleep("12 seconds");

        const writer = yield* connection(object);

        expect(
          answerKind(
            yield* Effect.exit(
              writer.append("c16/s", EntryId.make("past"), { type: "T", body: {} }),
            ),
          ),
          "the append",
        ).toBe("placed");
        expect(yield* gave(read), "the follower gets the entry after the sleep").toEqual(["past"]);
      }),
    ),
  180_000,
);

// C17. Plant: start a saved follow at the stream's head in place of its after (the two missed entries never come).
it.live(
  "C17 scenario: on workerd, a follower is cut off, two entries are appended, and a new connection following from the revision of the last entry it got gets exactly those two, then a new one",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // scenario: one cut-off on real workerd; the names are new each run.
        const object = fresh(ROW_LIMIT, "c17");
        const writer = yield* connection(object);
        const put = (id: string) =>
          Effect.andThen(
            writer.append("c17/s", EntryId.make(id), { type: "T", body: {} }),
            Effect.void,
          );

        yield* Effect.orDie(put("first"));

        // The first connection follows, gets the first entry, and is closed when its scope ends.
        const got = yield* Effect.scoped(
          Effect.gen(function* () {
            const follower = yield* connection(object, "1 hour");

            return yield* gave(yield* followed(follower, "c17/s", 0, 1));
          }),
        );

        expect(got, "the first follow got the first entry").toEqual(["first"]);
        yield* Effect.orDie(put("missed-1"));
        yield* Effect.orDie(put("missed-2"));

        const again = yield* connection(object, "1 hour");
        const resumed = yield* followed(again, "c17/s", 1, 3);

        yield* Effect.sleep("1 second");
        yield* Effect.orDie(put("new"));
        expect(yield* gave(resumed), "the missed entries, then the new one, none twice").toEqual([
          "missed-1",
          "missed-2",
          "new",
        ]);
      }),
    ),
  180_000,
);

// ---- C18: a step's read takes one page at a time, on the platform

/** What the fixture's walk answers: the revisions of each page it read, in order. */
const Walked = Schema.Struct({ pages: Schema.Array(Schema.Array(Schema.Int)) });

// C18. Plant: default a step's read's limit to `head - after` (the walk's first page holds the whole stream).
it.live.prop(
  "C18 on workerd, a step inside a LedgerLaws object walks a stream of whole pages and one at the object's limit, page by page along each page's next: each page holds at most one page of entries, and the walk gives every entry once, in order",
  { times: between(2, 3) },
  ({ times }) =>
    Effect.gen(function* () {
      const object = fresh(ROW_LIMIT, "c18");
      const ledger = yield* remote(object);
      const p = pageSize({ limits: { bytes: ROW_LIMIT } });
      const length = times * p + 1;
      const revisions = Array.from({ length }, (_, at) => at + 1);

      yield* Effect.forEach(
        revisions,
        (revision) =>
          ledger.append("c18/s", EntryId.make(`w-${revision}`), { type: "T", body: { revision } }),
        { concurrency: 1, discard: true },
      );

      const walked = Schema.decodeUnknownSync(Walked)(
        yield* post(`/walk/${encodeURIComponent(object)}`, { stream: "c18/s" }),
      );

      expect(
        walked.pages.every((page) => page.length <= p),
        `a page of ${p}, ${length} entries: each page holds at most one page`,
      ).toBe(true);
      expect(
        walked.pages.flat(),
        `a page of ${p}, ${length} entries: the walk gives every entry`,
      ).toEqual(revisions);
    }),
  draw({ fast: 3, full: 5 }, 180_000),
);
