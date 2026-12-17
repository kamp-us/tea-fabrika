// S3 to S15, the Ledger object's connections (ticket 2091): the object's gateway, built as the class builds it, on Transport's stand-in
// Durable Object over the stand-in storage. A client signs in with the hello, then speaks the remote ledger's wire through the command's half, or frames by
// hand. A far wait that parks is answered by a Wake pushed to its connection alone (S7 to S9). They run in Node on every pull request, on the live clock,
// since a call that never answers is what most of them look for.
import type * as cf from "@cloudflare/workers-types";
import { expect, it, vi } from "@effect/vitest";
import { Format } from "@kalfa/transport";
import {
  Arbitrary,
  Array as Arr,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
  type Tracer,
} from "effect";
import { Socket } from "effect/socket";

import { RuleOne } from "../Admissions.test-support.ts";
import { draw } from "../Draw.test-support.ts";
import { type Entry, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import type { Failure } from "../Errors.ts";
import {
  answered,
  between,
  defectText,
  NAME_CHARS,
  send,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission, LedgerAdmission } from "../LedgerAdmission.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults } from "../Settings.ts";
import { channel, readers } from "./Channel.test-support.ts";
import {
  answerOf,
  connected,
  connectionRows,
  helloAs,
  helloValue,
  rawClient,
  type RawClient,
  rawSignedIn,
  REFUSED,
  signedIn,
  soon,
  testSignIn,
} from "./Connections.test-support.ts";
import { Waited } from "./internal/wire.ts";
import { type Admissions, LedgerObject, type Sockets } from "./LedgerObject.ts";
import * as Reader from "./Reader.ts";
import { type StandIn, standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
/** A word for names, streams and ids. */
const word = textBetween(NAME_CHARS, 1, 10);

/** A new object over a new stand-in, with the test sign-in, for the scope. */
const fresh = Effect.gen(function* () {
  const standIn = yield* standInScoped();
  const made = testSignIn();
  const object = yield* connected(standIn, made.signIn);

  return { standIn, ...made, ...object };
});

/** An effect's exit within 2 seconds, or `hung`. */
const within = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(
    Effect.timeoutOption(Effect.exit(effect), "2 seconds"),
    Option.getOrElse(() => "hung" as const),
  );

/** Every entry of a stream through `ledger`, within 2 seconds, or `hung`. */
const readAll = (ledger: RemoteLedger["Service"], stream: string) =>
  within(Stream.runCollect(ledger.read(stream, Revision.make(0))));

/** The ids a stream holds in the object's own Ledger. */
const idsIn = (remote: RemoteLedger["Service"], stream: string) =>
  Effect.map(Effect.orDie(Stream.runCollect(remote.read(stream, Revision.make(0)))), (entries) =>
    entries.map((entry: Entry) => entry.id),
  );

// ---- S3, S4: the sign-in

// S3. Plant: run the shared step on a `Challenged` note (an admitted hello gets no answer); keep a refused connection open as a signed-in one (the frames
// after it append); close a hello that does not fit with 1000 (the code is red).
it.live.prop(
  "S3 sign-in on the class: an admitted hello gets the app's answer whole, and then Open and calls answer; a refused one gets the refusal answer, the socket closes with 1000, and no frame after it changes the ledger; a frame that is no hello closes with 4000 and the error's name, with no answer; no shared version is answered with NoSharedVersion and closed with 4000; a value frame before the hello closes with 4000",
  { name: word, id: word },
  ({ name, id }) =>
    Effect.gen(function* () {
      // Admitted: the answer whole, then calls.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { object, remote } = yield* fresh;
          const client = yield* signedIn(object, name);

          expect(client.answer, "admitted: the app's answer whole").toEqual({ _tag: "In", name });
          expect(
            answered(yield* Effect.exit(send(client.ledger, "s/in", id, { type: "T", body: {} }))),
            "a call answers",
          ).toBe("placed 1 1");
          expect(yield* idsIn(remote, "s/in"), "the entry is in the object's Ledger").toEqual([id]);
        }),
      );

      // Refused by the check, for a refused name and for a proof of another challenge: the refusal answer, a close with 1000, and nothing kept of the
      // frames sent right after the hello.
      for (const [label, who, echo] of [
        ["a refused name", `${REFUSED}-${name}`, undefined],
        ["another challenge", name, `x-${name}`],
      ] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { object, remote, checked } = yield* fresh;
            const client = yield* rawClient(object);
            const challenge = String((yield* Effect.orDie(client.next)).value);

            yield* client.send("hello", helloValue(who, echo ?? challenge));
            yield* client.send("value", { _tag: "Open", log: "app" });
            yield* client.send("value", {
              _tag: "Append",
              ref: 0,
              stream: "s/out",
              id,
              entry: { type: "T", body: {} },
            });

            expect(
              yield* soon(() => Option.isSome(client.ended())),
              `${label}: the connection ends`,
            ).toBe(true);
            expect(
              Option.map(client.ended(), (ended) => ended.code),
              `${label}: closed with 1000`,
            ).toEqual(Option.some(1000));
            expect(
              client.frames
                .filter((frame) => frame.method === "answer")
                .map((frame) => Result.getOrUndefined(answerOf(frame.value))),
              `${label}: the refusal answer`,
            ).toEqual([{ _tag: "Out" }]);
            expect(
              checked.map((each) => each.signedIn),
              `${label}: the check ran once and refused`,
            ).toEqual([false]);
            expect(
              yield* idsIn(remote, "s/out"),
              `${label}: no frame after it changed the ledger`,
            ).toEqual([]);
          }),
        );
      }

      // Frames that are no hello: text that is no frame, a value frame, a hello whose proof does not fit, and a hello with no shared version.
      for (const [label, sendIt, reason, answers] of [
        [
          "text that is no frame",
          (client: RawClient) => client.text(`{not ${name}`),
          "FormatError",
          false,
        ],
        [
          "a value frame before the hello",
          (client: RawClient) => client.send("value", { _tag: "Open", log: "app" }),
          "FormatError",
          false,
        ],
        [
          "a proof that does not fit",
          (client: RawClient) => client.send("hello", { versions: [1], features: [], proof: 7 }),
          "FormatError",
          false,
        ],
        [
          "no shared version",
          (client: RawClient) => client.send("hello", helloValue(name, "any", [2, 3])),
          "NoSharedVersion",
          true,
        ],
      ] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { object, checked } = yield* fresh;
            const client = yield* frameClient(object);

            yield* sendIt(client);

            expect(
              yield* soon(() => Option.isSome(client.ended())),
              `${label}: the connection ends`,
            ).toBe(true);
            expect(client.ended(), `${label}: closed with 4000 and the error's name`).toEqual(
              Option.some({ code: 4000, reason }),
            );
            expect(
              client.frames
                .filter((frame) => frame.method === "answer")
                .map((frame) =>
                  Predicate.isObject(frame.value) && "_tag" in frame.value
                    ? frame.value._tag
                    : undefined,
                ),
              `${label}: answered only for no shared version`,
            ).toEqual(answers ? ["NoSharedVersion"] : []);
            expect(checked, `${label}: no check ran`).toEqual([]);
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

/** A raw client end that has read the challenge. */
const frameClient = (object: Parameters<typeof rawClient>[0]) =>
  Effect.gen(function* () {
    const client = yield* rawClient(object);

    yield* Effect.orDie(client.next);

    return client;
  });

// S4. Plant: keep the challenge in the gateway's memory in place of the note (after a sleep the check gets none: the hello is refused).
it.live.prop(
  "S4 the challenge lives through 1 to 3 sleeps of the object between open and the hello: the check gets the challenge open issued, and the client is let in",
  { name: word, sleeps: between(1, 3) },
  ({ name, sleeps }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, checked, issued } = yield* fresh;
        const socket = yield* object.connect();

        for (let slept = 0; slept < sleeps; slept += 1) {
          yield* object.sleep;
        }

        const hello = yield* helloAs(name).pipe(
          Effect.provideService(Socket.Socket, socket),
          Effect.provide(Format.layerJsonRpc),
          Effect.orDie,
        );

        expect(hello.answer, "the client is let in").toEqual({ _tag: "In", name });
        expect(
          checked.map((each) => each.challenge),
          "the check got the challenge open issued",
        ).toEqual(issued);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S5: the suites through the class

// S5. Plant: a read ignores its after (A3 is red); push no Wake (the waits laws hang: the suite's clock never reaches a recheck). 40 runs at full, not 100: B4
// through the gateway takes about 220 s at 100 runs on a busy laptop.
const throughClass: LedgerTest.RemoteSubject<Failure> = {
  ledger: (settings) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { object } = yield* connected(standIn, testSignIn().signIn, { settings });
        const client = yield* signedIn(object, "suite");

        return Layer.succeed(RemoteLedger, client.ledger);
      }),
    ),
};
const suiteOptions = { runs: { fast: 3, full: 40 }, timeout: 300_000 };

LedgerTest.suite("S5 the class through a signed-in connection", throughClass, suiteOptions);
LedgerTest.waits("S5 the class through a signed-in connection", throughClass, suiteOptions);
LedgerTest.streams("S5 the class through a signed-in connection", throughClass, suiteOptions);

// U1 to U6 through the class (3224). Plant: take a follow's row out on its first delivery (U1, U2 and U6 never get the later entries: the law's timeout
// fires). A delivery that pushes one page only stays green here, since each later append carries the rest; S16 holds that one.
LedgerTest.follows("S5 the class through a signed-in connection", throughClass, {
  runs: { fast: 3, full: 30 },
  timeout: 300_000,
});

// ---- S6: admissions

/** A test admission that refuses every entry of a stream under `refused/`. */
class Refuses extends Context.Service<Refuses, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Connections.test/Refuses",
) {}

const refusesLayer = Layer.succeed(
  Refuses,
  Refuses.of({
    admit: (entry) =>
      entry.stream.startsWith("refused/") ? Result.fail("no entry here") : Result.void,
  }),
);

const STREAMS = ["a", "free/b", "refused/c"] as const;

/** The appends of (e), through the class with a list and through the memory ledger with the same list: the same answers, and nothing refused kept. */
const againstMemory = <const List extends ReadonlyArray<AnyAdmission>>(
  moves: ReadonlyArray<{ readonly stream: number; readonly id: number; readonly body: number }>,
  id: string,
  admissions: Admissions<List>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const standIn = yield* standInScoped();
      const { object } = yield* connected(standIn, testSignIn().signIn, { admissions });
      const client = yield* signedIn(object, "admitted");
      const memory = yield* Effect.provide(
        Effect.service(RemoteLedger),
        MemoryLedger.layer(undefined, admissions.list).pipe(Layer.provide(admissions.layer)),
      );

      for (const [at, move] of moves.entries()) {
        const stream = Arr.getUnsafe(STREAMS, move.stream);
        const entryId = `x-${move.id}`;
        const entry = { type: "T", body: { n: move.body } };

        expect(
          answered(yield* Effect.exit(send(client.ledger, stream, entryId, entry))),
          `${id}, append ${at}`,
        ).toBe(answered(yield* Effect.exit(send(memory, stream, entryId, entry))));
      }

      expect(yield* idsIn(client.ledger, "refused/c"), `${id}: nothing refused is kept`).toEqual(
        yield* idsIn(memory, "refused/c"),
      );
    }),
  );

// S6. Plant: run `answer` against a ledger built without the admissions (a refused entry is placed).
it.live.prop(
  "S6 a far append through the class passes the class's admissions, for each list of (e): none, one that admits, the first of two refuses, the second of two refuses; it answers as the memory ledger with the same list answers, AdmissionRefused with its key included, and nothing refused is kept",
  {
    moves: Arbitrary.array(
      Arbitrary.all({ stream: between(0, 2), id: between(0, 2), body: between(0, 3) }),
      {
        minLength: 1,
        maxLength: 6,
      },
    ),
  },
  ({ moves }) =>
    Effect.gen(function* () {
      const admits = Layer.succeed(RuleOne, RuleOne.of({ admit: () => Result.void }));

      yield* againstMemory(moves, "none", { list: [], layer: Layer.empty });
      yield* againstMemory(moves, "one that admits", { list: [RuleOne], layer: admits });
      yield* againstMemory(moves, "the first of two refuses", {
        list: [Refuses, RuleOne],
        layer: Layer.merge(refusesLayer, admits),
      });
      yield* againstMemory(moves, "the second of two refuses", {
        list: [RuleOne, Refuses],
        layer: Layer.merge(refusesLayer, admits),
      });
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S7: a far wait holds nothing

/** (c): who appends past a parked far wait. */
const WAKERS = [
  "the same connection",
  "another connection",
  "a program's stub",
  "a transaction",
] as const;

// S7. Plant: run the wait as `ledger.wait` inside the frame handler (the next frame never runs: the read on the same connection hangs); hand a
// connection's wake to the app's Waker (it reaches the program readers' Waker, and no Wake is pushed: the wait hangs, its recheck an hour away).
it.live.prop(
  "S7 a far wait that is not ready holds nothing: it parks one row for the connection's reader; on the same connection an append, a read and a list answer while it waits; then, for each waker of (c), an append past it ends the wait once, through the pushed Wake with a recheck of an hour, with a revision past its after; and no wake for a connection's reader reaches the app's Waker",
  { head: between(0, 3), id: word },
  ({ head, id }) =>
    Effect.gen(function* () {
      for (const waker of WAKERS) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { object, standIn, ledger, world, calls } = yield* fresh;
            const client = yield* signedIn(object, "waiter", "1 hour");
            const stream = "w/s";

            for (let at = 1; at <= head; at += 1) {
              yield* send(client.ledger, stream, `h-${at}`, { type: "T", body: {} });
            }

            const waiting = yield* Effect.forkChild(
              client.ledger.wait(stream, Revision.make(head)),
            );

            expect(
              yield* soon(() => connectionRows(standIn).length === 1),
              `${waker}: one row parked for the connection`,
            ).toBe(true);
            const appended = yield* within(
              send(client.ledger, "w/other", id, { type: "T", body: {} }),
            );

            expect(
              appended !== "hung" && Exit.isSuccess(appended),
              `${waker}: an append on the same connection answers`,
            ).toBe(true);

            const read = yield* readAll(client.ledger, stream);

            expect(
              read !== "hung" && Exit.isSuccess(read) ? read.value.length : read,
              `${waker}: a read answers`,
            ).toBe(head);

            const listed = yield* within(Stream.runCollect(client.ledger.streams("w/")));

            expect(listed !== "hung" && Exit.isSuccess(listed), `${waker}: a list answers`).toBe(
              true,
            );
            expect(waiting.pollUnsafe(), `${waker}: the wait still waits`).toBeUndefined();

            switch (waker) {
              case "the same connection":
                yield* send(client.ledger, stream, `past-${id}`, { type: "T", body: {} });
                break;
              case "another connection": {
                const other = yield* signedIn(object, "other");

                yield* send(other.ledger, stream, `past-${id}`, { type: "T", body: {} });
                break;
              }
              case "a program's stub": {
                const wire = yield* channel(calls, world);
                const program = yield* Effect.provide(
                  Effect.service(RemoteLedger),
                  stub(wire.namespace, "app").pipe(Layer.provide(wire.readers.reader("program-1"))),
                );

                yield* send(program, stream, `past-${id}`, { type: "T", body: {} });
                break;
              }
              case "a transaction":
                yield* Effect.orDie(
                  ledger.transaction((tx) =>
                    tx.append(stream, EntryId.make(`past-${id}`), { type: "T", body: {} }),
                  ),
                );
                break;
            }

            const answer = yield* within(Fiber.join(waiting));

            expect(
              answer !== "hung" && Exit.isSuccess(answer) ? answer.value : answer,
              `${waker}: the wait answers past its after`,
            ).toBe(head + 1);
            expect(
              world.handed.filter((wake) => wake.reader.startsWith("@kalfa/ledger/connection/")),
              `${waker}: no connection's wake reached the app's Waker`,
            ).toEqual([]);
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S8, S9: the pushed wake

// S8. Plant: keep a connection's waits in a Map in the gateway's memory in place of parked rows (a sleep drops the Map: no Wake is pushed, and the wait,
// its recheck an hour away, hangs).
it.live.prop(
  "S8 a parked far wait answers after the object sleeps 1 to 3 times, when another connection or a program's stub appends past it: the Wake is pushed to the waiting connection, with a recheck of an hour",
  { sleeps: between(1, 3), head: between(0, 3), byStub: between(0, 1) },
  ({ sleeps, head, byStub }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, standIn, world, calls } = yield* fresh;
        const client = yield* signedIn(object, "sleeper", "1 hour");
        const stream = "s8/s";

        for (let at = 1; at <= head; at += 1) {
          yield* send(client.ledger, stream, `h-${at}`, { type: "T", body: {} });
        }

        const waiting = yield* Effect.forkChild(client.ledger.wait(stream, Revision.make(head)));

        expect(yield* soon(() => connectionRows(standIn).length === 1), "the wait parked").toBe(
          true,
        );

        for (let slept = 0; slept < sleeps; slept += 1) {
          yield* object.sleep;
        }

        if (byStub === 1) {
          const wire = yield* channel(calls, world);
          const program = yield* Effect.provide(
            Effect.service(RemoteLedger),
            stub(wire.namespace, "app").pipe(Layer.provide(wire.readers.reader("program-8"))),
          );

          yield* send(program, stream, "past", { type: "T", body: {} });
        } else {
          const other = yield* signedIn(object, "other");

          yield* send(other.ledger, stream, "past", { type: "T", body: {} });
        }

        const answer = yield* within(Fiber.join(waiting));

        expect(
          answer !== "hung" && Exit.isSuccess(answer) ? answer.value : answer,
          "the wait answers past its after",
        ).toBe(head + 1);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

/** Whether a raw client read a `Wake` for this stream. */
const wokenOn = (client: RawClient, stream: string): boolean =>
  client.frames.some(
    (frame) =>
      frame.method === "value" &&
      Predicate.hasProperty(frame.value, "_tag") &&
      frame.value._tag === "Wake" &&
      Predicate.hasProperty(frame.value, "stream") &&
      frame.value.stream === stream,
  );

// S9. Plant: route a wake by `reader.startsWith("@")` (a program reader named with an @ is pushed to no one and never reaches the app's Waker); push to
// every connection in place of the one whose reader it is (the connection whose wait is not due reads a Wake).
it.live.prop(
  "S9 a wake for a connection's reader is pushed to that connection only and never reaches the app's Waker; a wake for any other reader of (d) reaches the app's Waker only, and no connection reads a Wake for it",
  { program: word, at: between(0, 1) },
  ({ program, at }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object, world, calls, ledger, standIn } = yield* fresh;
        const reader = Arr.getUnsafe([`program-${program}`, `@${program}`], at);
        const stream = "s9/s";
        const due = yield* rawSignedIn(object, "due");
        const notDue = yield* rawSignedIn(object, "not-due");

        yield* due.send("value", { _tag: "Open", log: "app" });
        yield* notDue.send("value", { _tag: "Open", log: "app" });
        yield* due.send("value", { _tag: "Wait", ref: 1, stream, after: 0 });
        yield* notDue.send("value", { _tag: "Wait", ref: 1, stream, after: 5 });
        expect(
          yield* soon(() => connectionRows(standIn).length === 2),
          "both connections parked",
        ).toBe(true);

        // The program reader parks through the object's own wait call, as its stub sends it.
        yield* Effect.promise(() => calls.wait({ stream, after: 0, reader }));
        yield* Effect.orDie(
          ledger.transaction((tx) =>
            tx.append(stream, EntryId.make("one"), { type: "T", body: {} }),
          ),
        );

        expect(yield* soon(() => wokenOn(due, stream)), "the due connection reads its Wake").toBe(
          true,
        );
        expect(
          yield* soon(() => world.handed.some((wake) => wake.reader === reader)),
          "the program reader's wake reaches the app's Waker",
        ).toBe(true);
        expect(wokenOn(notDue, stream), "the connection whose wait is not due reads no Wake").toBe(
          false,
        );
        expect(
          world.handed.map((wake) => wake.reader),
          "only the program reader's wake reaches the app's Waker",
        ).toEqual([reader]);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S10: the reserved reader

/** (d): reader names. */
const readerNames = (name: string) => [
  { id: "a connection's reader", name: `@kalfa/ledger/connection/${name}`, reserved: true },
  { id: "the prefix alone, with a dash", name: `@kalfa/ledger/connection/-`, reserved: true },
  { id: "a program's reader", name: `program-${name}`, reserved: false },
  {
    id: "the prefix with one character cut",
    name: `@kalfa/ledger/connection${name}`,
    reserved: false,
  },
  { id: "the prefix inside a name", name: `x@kalfa/ledger/connection/${name}`, reserved: false },
];

const decodeWaited = Schema.decodeUnknownSync(Waited);

// S10. Plant: drop the reserved check in the object's wait call (a program parks a connection's row); drop it in `Reader.layer`.
it.effect.prop(
  "S10 a stub's wait call or Reader.layer naming a reader that starts with the connections' prefix dies, naming the reader; every other name of (d) passes",
  { name: word },
  ({ name }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { calls, standIn } = yield* fresh;

        for (const each of readerNames(name)) {
          const exit = decodeWaited(
            yield* Effect.promise(() => calls.wait({ stream: "r/s", after: 0, reader: each.name })),
          );
          const built = yield* Effect.exit(Layer.build(Reader.layer(each.name)));

          if (each.reserved) {
            expect(
              defectText(exit) ?? "no defect",
              `${each.id}: the wait call dies naming the reader`,
            ).toContain(each.name);
            expect(
              defectText(built) ?? "no defect",
              `${each.id}: Reader.layer dies naming the reader`,
            ).toContain(each.name);
          } else {
            expect(
              Exit.isSuccess(exit) ? exit.value._tag : exit,
              `${each.id}: the wait call parks`,
            ).toBe("Parked");
            expect(Exit.isSuccess(built), `${each.id}: Reader.layer builds`).toBe(true);
          }
        }

        expect(
          standIn
            .parked()
            .map((row) => row["reader"])
            .filter((reader) => String(reader).startsWith("@kalfa/ledger/connection/")),
          "no reserved reader was parked",
        ).toEqual([]);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S11: a connection's rows go when it ends

/** (f): how a connection ends. */
const ENDS = [
  "the client closes with 1000",
  "the client closes with 4000",
  "an error event",
  "the app ends it: Open of the span log",
  "the app ends it: a refused sign-in",
] as const;

// S11. Plant: skip `leave` in `closed` (the rows stay); delete with LIKE on the reader as a prefix (the longer reader's row goes).
it.live.prop(
  "S11 however a connection ends, its reader has no parked row once it closed, and no other reader's row is touched: another connection's, a program's, and one whose reader starts with this connection's",
  { waits: Arbitrary.array(between(0, 1), { minLength: 0, maxLength: 3 }) },
  ({ waits }) =>
    Effect.gen(function* () {
      for (const end of ENDS) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { object, standIn } = yield* fresh;
            const other = yield* signedIn(object, "other", "1 hour");

            yield* Effect.forkChild(other.ledger.wait("e/keep", Revision.make(0)));
            expect(
              yield* soon(() => connectionRows(standIn).length === 1),
              `${end}: the other connection parked`,
            ).toBe(true);
            standIn.plant({ reader: "program-1", stream: "e/keep", after: 0 });

            const before = connectionRows(standIn);
            const parks = end.startsWith("the app ends it") ? [] : waits;
            let reader: string | undefined = undefined;

            if (end === "the app ends it: a refused sign-in") {
              const client = yield* rawClient(object);
              const challenge = String((yield* Effect.orDie(client.next)).value);

              yield* client.send("hello", helloValue(`${REFUSED}-x`, challenge));
              expect(yield* soon(() => Option.isSome(client.ended())), `${end}: ended`).toBe(true);
            } else if (end === "the app ends it: Open of the span log") {
              const client = yield* rawSignedIn(object, "spans");

              yield* client.send("value", { _tag: "Open", log: "spans" });
              expect(yield* soon(() => Option.isSome(client.ended())), `${end}: ended`).toBe(true);
            } else {
              const client = yield* signedIn(object, "leaving", "1 hour");

              for (const [at, stream] of parks.entries()) {
                yield* Effect.forkChild(client.ledger.wait(`e/${stream}`, Revision.make(at)));
              }

              const streams = new Set(parks.map((stream) => `e/${stream}`)).size;

              expect(
                yield* soon(() => connectionRows(standIn).length === 1 + streams),
                `${end}: the waits parked`,
              ).toBe(true);

              const mine = connectionRows(standIn).find(
                (row) => !before.some((kept) => kept["reader"] === row["reader"]),
              );

              reader = mine === undefined ? undefined : String(mine["reader"]);

              if (reader !== undefined) {
                standIn.plant({ reader: `${reader}x`, stream: "e/keep", after: 0 });
              }

              if (end === "an error event") {
                yield* object.drop(client.socket);
              } else {
                yield* client.close(end.endsWith("1000") ? 1000 : 4000);
              }
            }

            const gone = (row: Readonly<Record<string, unknown>>) =>
              reader !== undefined && row["reader"] === reader;

            expect(
              yield* soon(() => !standIn.parked().some(gone)),
              `${end}: its reader has no row`,
            ).toBe(true);
            expect(
              standIn.parked().map((row) => `${String(row["reader"])} ${String(row["stream"])}`),
              `${end}: every other row is kept`,
            ).toEqual(
              expect.arrayContaining([
                ...before.map((row) => `${String(row["reader"])} ${String(row["stream"])}`),
                "program-1 e/keep",
                ...(reader === undefined ? [] : [`${reader}x e/keep`]),
              ]),
            );
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S12: stopping a far call

// S12. Plant: close the connection on an Interrupt the class cannot honor (a later call fails Unreachable).
it.live.prop(
  "S12 stopping a far read after one line, and an Interrupt for a ref with no running call, change nothing: later reads, appends and lists answer, and the read's late lines are dropped by the command's half",
  { count: between(2, 6), ref: between(0, 1_000_000), id: word },
  ({ count, ref, id }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { object } = yield* fresh;
        const client = yield* signedIn(object, "reader");

        for (let at = 1; at <= count; at += 1) {
          yield* send(client.ledger, "r/s", `e-${at}`, { type: "T", body: {} });
        }

        expect(
          (yield* Stream.runCollect(Stream.take(client.ledger.read("r/s", Revision.make(0)), 1)))
            .length,
          "one line",
        ).toBe(1);

        const all = yield* readAll(client.ledger, "r/s");

        expect(
          all !== "hung" && Exit.isSuccess(all) ? all.value.length : all,
          "a later read answers whole",
        ).toBe(count);
        const appended = yield* within(send(client.ledger, "r/t", id, { type: "T", body: {} }));

        expect(appended !== "hung" && Exit.isSuccess(appended), "a later append answers").toBe(
          true,
        );

        const raw = yield* rawSignedIn(object, "raw");

        yield* raw.send("value", { _tag: "Open", log: "app" });
        yield* raw.send("value", { _tag: "Interrupt", ref });
        yield* raw.send("value", { _tag: "Streams", ref: ref + 1, prefix: "r/" });
        expect(
          yield* soon(() =>
            raw.frames.some(
              (frame) =>
                Predicate.hasProperty(frame.value, "ref") &&
                frame.value.ref === ref + 1 &&
                Predicate.hasProperty(frame.value, "_tag") &&
                frame.value._tag === "Ended",
            ),
          ),
          "after an Interrupt for no running call, a list answers to its end",
        ).toBe(true);
        expect(raw.ended(), "the connection still serves").toEqual(Option.none());
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S13, S14: spans and the span log

/** The names of the events a span holds. */
const eventsOf = (span: Tracer.Span): ReadonlyArray<string> =>
  Predicate.hasProperty(span, "events") && Array.isArray(span.events)
    ? span.events.flatMap((each) =>
        Array.isArray(each) && Predicate.isString(each[0]) ? [each[0]] : [],
      )
    : [];

const parentOf = (span: Tracer.Span): string | undefined =>
  Option.getOrUndefined(span.parent)?.spanId;

// S13. Plant: run the call under a new root span (the provider span is no child of the frame's); put the event on `transport.serve` itself.
it.live.prop(
  "S13 spans on the class: each call's provider ledger.<call> span is a child of its frame's transport.serve span, in the command's trace, whose parent is the command's client span; ledger.serve.refused and ledger.serve.dropped are events on a ledger.serve span under a frame's span; no transport.serve or ledger.serve span holds the stream, id, type or body",
  { stream: word, id: word, type: word, body: word },
  ({ stream, id, type, body }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { object } = yield* fresh;
          const client = yield* signedIn(object, "traced");

          yield* send(client.ledger, `t/${stream}`, `i-${id}`, {
            type: `T${type}`,
            body: { body },
          });

          const dropping = yield* rawSignedIn(object, "dropping");

          yield* dropping.send("value", { _tag: "Open", log: "app" });
          yield* dropping.send("value", { hello: body });

          const refusing = yield* rawSignedIn(object, "refusing");

          yield* refusing.send("value", { _tag: "Append", ref: 0 });
          expect(
            yield* soon(() => Option.isSome(refusing.ended())),
            "a call before Open ends the connection",
          ).toBe(true);
          expect(
            yield* soon(() =>
              watch.spans.some((span) => eventsOf(span).includes("ledger.serve.dropped")),
            ),
            "dropped",
          ).toBe(true);
        }),
      ).pipe(Effect.withTracer(watch.tracer));

      const spans = watch.spans;
      const byId = new Map(spans.map((span) => [span.spanId, span]));
      const client = spans.find((span) => span.name === "ledger.append" && span.kind === "client");
      const provider = spans.find(
        (span) => span.name === "ledger.append" && span.kind !== "client",
      );
      const frame = provider === undefined ? undefined : byId.get(parentOf(provider) ?? "");

      expect(frame?.name, "the provider span's parent is a transport.serve span").toBe(
        "transport.serve",
      );
      expect(
        frame === undefined ? undefined : parentOf(frame),
        "whose parent is the command's client span",
      ).toBe(client?.spanId);
      expect(provider?.traceId, "in the command's trace").toBe(client?.traceId);

      for (const name of ["ledger.serve.refused", "ledger.serve.dropped"]) {
        const holder = spans.find((span) => eventsOf(span).includes(name));

        expect(holder?.name, `${name}: on a ledger.serve span`).toBe("ledger.serve");
        expect(
          holder === undefined ? undefined : byId.get(parentOf(holder) ?? "")?.name,
          `${name}: under a frame's span`,
        ).toBe("transport.serve");
      }

      for (const span of spans.filter(
        (each) => each.name === "transport.serve" || each.name === "ledger.serve",
      )) {
        const text = JSON.stringify([...span.attributes]);

        for (const secret of [`t/${stream}`, `i-${id}`, `T${type}`, body]) {
          expect(text.includes(`"${secret}"`), `${span.name} holds no ${secret}`).toBe(false);
        }
      }
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// S14. Plant: serve the span log from the app's ledger (the append after the Open is kept).
it.live.prop(
  "S14 an Open of the span log on the class ends the connection with a ledger.serve.refused event, and nothing sent after it is appended",
  { id: word },
  ({ id }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { object, standIn } = yield* fresh;
          const client = yield* rawSignedIn(object, "spans");

          yield* client.send("value", { _tag: "Open", log: "spans" });
          yield* client.send("value", {
            _tag: "Append",
            ref: 0,
            stream: "spans/s",
            id,
            entry: { type: "T", body: {} },
          });

          expect(yield* soon(() => Option.isSome(client.ended())), "the connection ends").toBe(
            true,
          );
          expect(standIn.rows(), "nothing is appended").toEqual([]);
        }),
      ).pipe(Effect.withTracer(watch.tracer));

      expect(
        watch.spans.flatMap(eventsOf).filter((name) => name.startsWith("ledger.serve.")),
        "one refused event",
      ).toEqual(["ledger.serve.refused"]);
    }),
  draw({ fast: 3, full: 20 }, 120_000),
);

// ---- S15: the class's fetch

/** The platform's pair of an auto-response, which Node has none of: the class's gateway sets one at build. */
class Pair {
  readonly request: string;
  readonly response: string;

  constructor(request: string, response: string) {
    this.request = request;
    this.response = response;
  }
}

/** The stand-in's state, with the two socket calls of the platform's `ctx` the gateway reaches: an accepted socket is counted. */
const withSockets = (standIn: StandIn) => {
  const accepted: Array<unknown> = [];
  const state = Object.assign(Object.create(standIn.state), {
    acceptWebSocket: (socket: unknown) => {
      accepted.push(socket);
    },
    setWebSocketAutoResponse: () => undefined,
  });

  return { state, accepted };
};

/** A request as the platform hands one to `fetch`: Node's own, which holds every member the class reads. */
const platformRequest = (url: string, headers: Record<string, string>): cf.Request =>
  // oxlint-disable-next-line fabrika/no-type-assertions -- edge: Node's Request stands in for the platform's, whose extra members the class never reads
  new Request(url, { headers }) as unknown as cf.Request;

// S15. Plant: accept a socket with no sign-in (an unsigned client reads the ledger); answer a plain request with the gateway's upgrade.
it.effect.prop(
  "S15 the class's fetch: with no signIn it answers 404 for every request, an upgrade included, and accepts no socket; with one, a request with no Upgrade: websocket gets 426 and no socket is accepted",
  { path: word, upgrade: between(0, 2) },
  ({ path, upgrade }) =>
    Effect.scoped(
      Effect.gen(function* () {
        vi.stubGlobal("WebSocketRequestResponsePair", Pair);
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));

        const world = readers();
        const plain = withSockets(yield* standInScoped());
        const signing = withSockets(yield* standInScoped());
        const Unsigned = LedgerObject(defaults, { waker: () => world.waker });
        const Signed = LedgerObject(defaults, {
          waker: () => world.waker,
          signIn: testSignIn().signIn,
        });
        const unsigned = new Unsigned(plain.state, {});
        const signed = new Signed(signing.state, {});
        const url = `https://ledger.test/${path}`;
        const status = (object: Sockets, headers: Record<string, string>) =>
          Effect.promise(() => object.fetch(platformRequest(url, headers))).pipe(
            Effect.map((response) => response.status),
          );
        const header = Arr.getUnsafe(["", "h2c", "WebSocketx"], upgrade);

        expect(yield* status(unsigned, {}), "no sign-in: a plain request").toBe(404);
        expect(yield* status(unsigned, { Upgrade: "websocket" }), "no sign-in: an upgrade").toBe(
          404,
        );
        expect(plain.accepted, "no sign-in: no socket accepted").toEqual([]);
        expect(
          yield* status(signed, header === "" ? {} : { Upgrade: header }),
          "a sign-in: no websocket upgrade",
        ).toBe(426);
        expect(signing.accepted, "a sign-in: no socket accepted").toEqual([]);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);
