// C0 to C8, the runner's laws on real workerd (ticket 2146), and C9, its output stream (ticket 3226), through Alchemy's local dev, with the plain module Worker of
// `runner-worker.test-support.ts`, its classes bound in `env`. The Node side reaches the Ledger through `stub` over a namespace that posts the
// wire to a caller object of the Worker (`http-calls.test-support.ts`), so every call crosses a real object call inside workerd; it starts, probes
// and reads the runner objects over the Worker's routes. Each law has a Ledger object of its own, told apart by name. It starts workerd and binds
// a port on 127.0.0.1, so it never runs on the laptop; it runs in the lead's proof run, on main's full run and in the scheduled run.
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { afterAll, expect, it } from "@effect/vitest";
import { EntryId, type Entry, RemoteLedger, Revision } from "@kalfa/ledger";
import { Reader, stub } from "@kalfa/ledger/cloudflare";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Result,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { vi } from "vitest";

import { Process, Program, State } from "../index.ts";
import { openLedgerJournal } from "../internal/ledger.ts";
import { partsOf } from "../internal/parts.ts";
import { bootLife } from "../internal/process.ts";
import { journalOn, standIn } from "../JournalLedger.test-support.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { counting, live, makeWorld, Move, runsOf } from "../laws/support.test-support.ts";
import { JournalLedger } from "../ledger.ts";
import { suite } from "../ProgramTest.test-support.ts";
import { decodeEntry, define } from "../view.ts";
import { Deployed, deployed } from "./deploy.test-support.ts";
import { httpNamespace } from "./http-calls.test-support.ts";

/** The Worker, built and run once for this file, and the HTTP client the Node side calls it with. */
const world = ManagedRuntime.make(
  Layer.merge(
    deployed("program-runner-laws", async ({ Alchemy, Cloudflare, port }) =>
      Alchemy.Stack(
        "program-runner-laws",
        { providers: Cloudflare.providers(), state: Alchemy.localState() },
        // A plain module Worker: Alchemy bundles `main` as it is, keeping its classes, and binds each as a SQLite Durable Object.
        Cloudflare.Worker("RunnerLawHost", {
          main: join(import.meta.dirname, "runner-worker.test-support.ts"),
          dev: { host: "127.0.0.1", port, strictPort: true },
          compatibility: { date: "2026-10-12", flags: ["nodejs_compat"] },
          env: {
            LEDGERS: Cloudflare.DurableObject("LedgerHost"),
            RUNNERS: Cloudflare.DurableObject("TestRunner"),
            THROWING: Cloudflare.DurableObject("ThrowingRunner"),
            CALLERS: Cloudflare.DurableObject("Callers"),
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

/** The stub of the Ledger object `object`, as the Node side reaches it through the caller object `caller`. */
const remoteLayer = (object: string, caller = "c1") =>
  Layer.unwrap(
    inWorld(
      Effect.gen(function* () {
        const { origin } = yield* Deployed;

        // The Node side's own reader is never woken: no law here waits from Node.
        return stub(httpNamespace(origin, caller, "ledgers"), object).pipe(
          Layer.provide(Reader.layer(`node-${caller}`)),
        );
      }),
      // A Worker that would not start is a fault of the set-up, not an answer of the Ledger.
    ).pipe(Effect.orDie),
  );

/** The RemoteLedger of the Ledger object `object`. */
const remote = (object: string, caller = "c1") =>
  Effect.provide(Effect.service(RemoteLedger), remoteLayer(object, caller));

/** A POST of `body` to the Worker's `path`, and the JSON it answered. */
const post = (path: string, body: unknown) =>
  inWorld(
    Effect.gen(function* () {
      const { origin } = yield* Deployed;
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(
        HttpClientRequest.post(`${origin}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
      );

      return { status: response.status, body: yield* response.json };
    }),
  ).pipe(Effect.orDie);

/** A GET of the Worker's `path`, and the JSON it answered. */
const get = (path: string) =>
  inWorld(
    Effect.gen(function* () {
      const { origin } = yield* Deployed;
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(HttpClientRequest.get(`${origin}${path}`));

      return yield* response.json;
    }),
  ).pipe(Effect.orDie);

/** A Ledger object's name no other run has. */
const fresh = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;

/** The place `<ledger>:<label>`. */
const placeIn = (ledger: string, label: string) => `${ledger}:${label}`;

const path = (...parts: ReadonlyArray<string>) => `/${parts.map(encodeURIComponent).join("/")}`;

/** A start of the counter as `name` at `place`, and its answer. */
const startCounter = (place: string, name: string) =>
  Effect.map(
    post(path("start", place), { process: name, program: "counter" }),
    (answer) => answer.body,
  );

/** A probe of the runner object at `place`. */
const probe = (place: string, body: unknown) =>
  Effect.map(post(path("probe", place), body), (answer) => answer.body);

const ModelShape = Schema.Struct({ states: Schema.Record(Schema.String, Schema.Json) });

/** The states of `name` hosted at `place`, read through its row's own open; none when it has no row. */
const statesOf = (place: string, name: string) =>
  Effect.map(get(path("state", place, name)), (found) =>
    found === null ? undefined : Schema.decodeUnknownSync(ModelShape)(found).states,
  );

/** An entry on `name`'s inbox, appended through the stub: Program's admission keeps it only for a live name. */
const send = (ledger: RemoteLedger["Service"], name: string, id: string, body: Schema.Json) =>
  ledger.append(`inbox/${name}`, EntryId.make(id), { type: "message", body });

/** Every entry of `stream`. */
const entriesOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Effect.map(
    Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie),
    (all): ReadonlyArray<Entry> => Array.from(all),
  );

/** Asks `read` again every 250 millis until `done` holds of its answer, up to `seconds`; the last answer either way. */
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean, seconds: number) =>
  Effect.gen(function* () {
    let last = yield* read;

    for (let tick = 0; tick < seconds * 4 && !done(last); tick += 1) {
      yield* Effect.sleep("250 millis");
      last = yield* read;
    }

    return last;
  });

/** A number a state holds, or 0. */
const numberOf = (states: Readonly<Record<string, unknown>> | undefined, key: string): number => {
  const value = states?.[key];

  return typeof value === "number" ? value : 0;
};

const LONG = 180_000;

// Every call here crosses HTTP into workerd and back, as the Ledger's own laws on workerd allow: the shared suite of C1 takes no timeout of its own,
// so the file's default is the same bound.
vi.setConfig({ testTimeout: LONG });

// ---- C0: the platform

// C0. No plant: it proves the platform, not product code, and runs first so a red here names the platform.
it.live(
  "C0 scenario: in workerd, the runner class's storage kv round-trips a row, setAlarm and getAlarm agree, and after the object is reset the row is still there",
  () =>
    Effect.gen(function* () {
      // scenario: one platform probe; a stand-in cannot say what workerd gives.
      const place = placeIn(fresh("c0"), "probe");
      const row = { a: 1, b: ["x", null] };
      const at = Date.now() + 3_600_000;

      yield* probe(place, { _tag: "put", key: "probe/row", value: row });
      expect(yield* probe(place, { _tag: "get", key: "probe/row" }), "the row reads back").toEqual(
        row,
      );
      yield* probe(place, { _tag: "setAlarm", at });
      expect(yield* probe(place, { _tag: "getAlarm" }), "the alarm reads back").toBe(at);
      yield* Effect.exit(probe(place, { _tag: "abort" }));
      expect(
        yield* probe(place, { _tag: "get", key: "probe/row" }),
        "the row outlives a reset",
      ).toEqual(row);
      yield* probe(place, { _tag: "clearAlarm" });
    }),
  LONG,
);

// ---- C1 and C2: the journal over a stub inside workerd

// C1. Plant: send `append` with no `expectedRevision` over the stub (J1 and the conflict laws are red).
suite(
  "C1 the journal through the stub inside workerd",
  { journal: () => JournalLedger.layer().pipe(Layer.provide(remoteLayer(fresh("c1")))) },
  { runs: 3 },
);

/** Three moves of the counting program that end well. */
const MOVES: ReadonlyArray<Move> = [1, 2, 3].map((id) =>
  Move.make({ id, ops: [], ending: "ok", at: new Date(0) }),
);

/** An empty context, typed as one that holds what an erased life needs. */
const erased: Context.Context<unknown> = Context.makeUnsafe<unknown>(new Map());

/** A life's work with its erased requirements said met: the law gives the scope, and the adder needs nothing more. */
const closed = <A, E>(effect: Effect.Effect<A, E, unknown>): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.updateContext((given: Context.Context<never>) => Context.merge(erased, given)),
  );

// C2. Plant: skip the read after a conflict in the guard (the conflicted save is never kept, or kept twice).
it.live(
  "C2 scenario: conflicts from the stub are read again and retried as in memory, every body running once; a newer open through a second stub in another caller object takes the older open over at its next save, which is refused with TakenOver and writes nothing",
  () =>
    Effect.gen(function* () {
      // scenario: two fixed troubles over the real stub; the in-memory laws L7 and JO1 draw them.
      const object = fresh("c2");
      const first = yield* remote(object, "c2-a");
      const stand = standIn(first, { _tag: "Conflicts", at: 1, times: 2 });
      const lab = yield* makeWorld;
      const ran = yield* live(counting(lab)(), journalOn(stand.service), MOVES);

      expect(Exit.isSuccess(ran.exit), "the life ends well").toBe(true);
      expect(
        MOVES.map((move) => runsOf(lab, "counting", move.id)),
        "every body ran once",
      ).toEqual(MOVES.map(() => 1));
      expect(
        stand.calls.some((call) => call.answer === "RevisionConflict"),
        "a conflict was answered",
      ).toBe(true);

      const second = yield* remote(object, "c2-b");
      const key = "taken:1";
      const unavailable = (reason: ProgramUnavailable["reason"]) =>
        new ProgramUnavailable({ reason });
      const older = yield* openLedgerJournal(first, key, "older", 5, unavailable);

      yield* openLedgerJournal(second, key, "newer", 5, unavailable);

      const before = (yield* entriesOf(first, `journal/${key}`)).length;
      const Sum = State.make("sum", { schema: Schema.Int, defaultValue: () => 0 });
      const adder = Program.make("adder").pipe(
        Program.inputs(Schema.Int, (n) => Sum.update((sum) => sum + n)),
      );
      const exit = yield* Effect.exit(
        Effect.scoped(
          closed(
            Effect.flatMap(
              bootLife(partsOf(adder), { args: undefined, hasArgs: false }, older, {
                self: { name: Process.Name.make(key), pid: Process.Pid.make("older") },
                ready: Effect.void,
              }),
              (life) => life.handle(1),
            ),
          ),
        ),
      );

      expect(
        Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "saved",
        "the older open is refused",
      ).toContain("TakenOver");
      expect((yield* entriesOf(first, `journal/${key}`)).length, "and wrote nothing").toBe(before);
    }),
  LONG,
);

// ---- C3 to C8: the runner in workerd

// C3. Plant: mint a fresh open id per wake (the journal holds an `opened` per wake).
it.live(
  "C3 scenario: a counter in a runner object: start, three appends through the Ledger, each waking the runner through the real Waker, a reset, three more: the states equal the fold and the journal holds one opened entry",
  () =>
    Effect.gen(function* () {
      // scenario: one small script; the in-memory laws R1 and R2 draw them.
      const ledgerName = fresh("c3");
      const place = placeIn(ledgerName, "p");
      const ledger = yield* remote(ledgerName, "c3");

      expect(yield* startCounter(place, "c:3"), "started").toMatchObject({ _tag: "started" });

      for (const n of [1, 2, 3]) {
        yield* send(ledger, "c:3", `a-${n}`, { _tag: "add", n });
      }

      const firstHalf = yield* until(
        statesOf(place, "c:3"),
        (states) => numberOf(states, "total") === 6,
        20,
      );

      expect(numberOf(firstHalf, "total"), "the first three").toBe(6);
      yield* Effect.exit(probe(place, { _tag: "abort" }));

      for (const n of [4, 5, 6]) {
        yield* send(ledger, "c:3", `a-${n}`, { _tag: "add", n });
      }

      const states = yield* until(
        statesOf(place, "c:3"),
        (found) => numberOf(found, "total") === 21,
        20,
      );
      const [row] = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ journal: Schema.String })),
      )(yield* probe(place, { _tag: "rows" }));
      const journal = yield* entriesOf(ledger, `journal/${row?.journal ?? ""}`);

      expect(numberOf(states, "total"), "the fold").toBe(21);
      expect(journal.filter((entry) => entry.type === "opened").length, "one opened entry").toBe(1);
    }),
  LONG,
);

// C4. Plant: set the alarm from `recheck` only (the alarm is 2 s out, not the timer's 1.5 s).
it.live(
  "C4 scenario: a timer 1.5 s out: getAlarm equals its time; after a reset its timeout is handled once, late",
  () =>
    Effect.gen(function* () {
      // scenario: one timer, real time.
      const ledgerName = fresh("c4");
      const place = placeIn(ledgerName, "p");
      const ledger = yield* remote(ledgerName, "c4");

      yield* startCounter(place, "t:4");
      yield* send(ledger, "t:4", "arm", { _tag: "arm", after: 1_500 });

      const Earliest = Schema.Array(Schema.Struct({ earliest: Schema.NullOr(Schema.Finite) }));
      const rows = yield* until(
        Effect.map(probe(place, { _tag: "rows" }), Schema.decodeUnknownSync(Earliest)),
        (found) => found[0]?.earliest !== null && found[0]?.earliest !== undefined,
        20,
      );

      expect(yield* probe(place, { _tag: "getAlarm" }), "the alarm is the timer's time").toBe(
        rows[0]?.earliest,
      );
      yield* Effect.exit(probe(place, { _tag: "abort" }));
      yield* Effect.sleep("3 seconds");

      const states = yield* until(
        statesOf(place, "t:4"),
        (found) => numberOf(found, "fired") >= 1,
        20,
      );

      expect(numberOf(states, "fired"), "handled once").toBe(1);
    }),
  LONG,
);

// C5. Plant: arm the in-memory sleeper in the wake (a timer handle stays alive).
it.live(
  "C5 scenario: after a start, appends and an alarm wake, no timer handle is alive in the runner's isolate",
  () =>
    Effect.gen(function* () {
      // scenario: one fixed run.
      const ledgerName = fresh("c5");
      const place = placeIn(ledgerName, "p");
      const ledger = yield* remote(ledgerName, "c5");

      yield* startCounter(place, "t:5");
      yield* send(ledger, "t:5", "arm", { _tag: "arm", after: 500 });
      yield* send(ledger, "t:5", "add", { _tag: "add", n: 1 });
      yield* until(statesOf(place, "t:5"), (found) => numberOf(found, "fired") === 1, 20);
      // Settle: the last wake's own calls end.
      yield* Effect.sleep("500 millis");

      expect(yield* get(path("timers", place)), "no timer handle alive").toBe(0);
    }),
  LONG,
);

// C6. Plant: leave the recheck out of the alarm (a lost wake waits for ever).
it.live(
  "C6 scenario: an append made while the Waker drops this place's wakes is handled at the next alarm",
  () =>
    Effect.gen(function* () {
      // scenario: one fixed run; the recheck is 2 s.
      const ledgerName = fresh("c6");
      const place = placeIn(ledgerName, "drop");
      const ledger = yield* remote(ledgerName, "c6");

      yield* startCounter(place, "c:6");
      yield* send(ledger, "c:6", "lost", { _tag: "add", n: 4 });

      const states = yield* until(
        statesOf(place, "c:6"),
        (found) => numberOf(found, "total") === 4,
        20,
      );

      expect(numberOf(states, "total"), "handled at the recheck").toBe(4);
    }),
  LONG,
);

// C7. Plant: have the Waker await the reader without dropping its failure (Ledger side: the append fails).
it.live(
  "C7 scenario: a runner whose woken throws never fails the append that woke it, and its entry is handled at the recheck",
  () =>
    Effect.gen(function* () {
      // scenario: one fixed run.
      const ledgerName = fresh("c7");
      const place = placeIn(ledgerName, "throw");
      const ledger = yield* remote(ledgerName, "c7");

      yield* startCounter(place, "c:7");

      const appended = yield* Effect.exit(send(ledger, "c:7", "woke", { _tag: "add", n: 5 }));

      expect(Exit.isSuccess(appended), "the append is kept").toBe(true);

      const states = yield* until(
        statesOf(place, "c:7"),
        (found) => numberOf(found, "total") === 5,
        20,
      );

      expect(numberOf(states, "total"), "handled at the recheck").toBe(5);
    }),
  LONG,
);

// C8. Plant: append with no admission check (a send to a name never started is kept, and `missed` stays 0).
it.live(
  "C8 scenario: a step's Process.send to a process in another runner object reaches its inbox and wakes that runner; a send to a name never started fails NoProcess through the live-name admission",
  () =>
    Effect.gen(function* () {
      // scenario: one fixed run.
      const ledgerName = fresh("c8");
      const from = placeIn(ledgerName, "p1");
      const to = placeIn(ledgerName, "p2");
      const ledger = yield* remote(ledgerName, "c8");

      yield* startCounter(from, "s:1");
      yield* startCounter(to, "r:1");
      yield* send(ledger, "s:1", "send", { _tag: "sendTo", to: "r:1", n: 7 });

      const reached = yield* until(
        statesOf(to, "r:1"),
        (found) => numberOf(found, "total") === 7,
        20,
      );

      expect(numberOf(reached, "total"), "the send reached the other runner").toBe(7);

      yield* send(ledger, "s:1", "ghost", { _tag: "sendTo", to: "ghost:1", n: 1 });

      const missed = yield* until(
        statesOf(from, "s:1"),
        (found) => numberOf(found, "missed") === 1,
        20,
      );

      expect(numberOf(missed, "missed"), "a send to no process fails NoProcess").toBe(1);
      expect(yield* entriesOf(ledger, "inbox/ghost:1"), "and nothing is kept").toEqual([]);
    }),
  LONG,
);

// ---- C9: the output stream in workerd (ticket 3226)

/** The shower of the test Worker, with the same name and output schema: a page's view of it, read in Node. */
const shower = Program.make("shower").pipe(
  Program.inputs(
    Schema.Union([Schema.TaggedStruct("add", { n: Schema.Int }), Schema.TaggedStruct("fail", {})]),
    () => Effect.void,
  ),
  Program.outputs(Schema.Struct({ total: Schema.Int }), function* () {
    return { total: yield* State.make("total", { schema: Schema.Int, defaultValue: () => 0 }) };
  }),
);

const readOutput = decodeEntry(define(shower, { render: () => null }));

// C9. Plants: drop the write in `lifeOnce` (the stream stays empty); per-tag ids (red on the ids).
it.live(
  "C9 scenario: a shower in a runner object, three presses appended through the Ledger, add, fail and add, with a reset after the first: its output stream holds shown, refused and shown, in order, each decoding and answering its press",
  () =>
    Effect.gen(function* () {
      // scenario: one platform run; the in-memory laws O1 to O7 draw the rules, this proves the bodies cross a real object call.
      const ledgerName = fresh("c9");
      const place = placeIn(ledgerName, "p");
      const ledger = yield* remote(ledgerName, "c9");
      const stream = "outputs/s:9";

      expect(
        yield* post(path("start", place), { process: "s:9", program: "shower" }),
        "started",
      ).toMatchObject({
        body: { _tag: "started" },
      });
      yield* send(ledger, "s:9", "press-1", { _tag: "add", n: 2 });
      yield* until(entriesOf(ledger, stream), (found) => found.length === 1, 20);
      yield* Effect.exit(probe(place, { _tag: "abort" }));
      yield* send(ledger, "s:9", "press-2", { _tag: "fail" });
      yield* send(ledger, "s:9", "press-3", { _tag: "add", n: 3 });

      const entries = yield* until(entriesOf(ledger, stream), (found) => found.length === 3, 20);
      const read = entries.map((entry) => Result.getOrThrow(readOutput(entry.body)));

      expect(
        entries.map((entry) => entry.type),
        "shown, refused, shown",
      ).toEqual(["shown", "refused", "shown"]);
      expect(
        entries.map((entry) => entry.id),
        "each is kept under end:<its press>",
      ).toEqual(["end:press-1", "end:press-2", "end:press-3"]);
      expect(read, "each decodes and answers its press").toEqual([
        { _tag: "shown", answers: ["press-1"], value: { total: 2 } },
        { _tag: "refused", answers: "press-2", error: "Refused" },
        { _tag: "shown", answers: ["press-3"], value: { total: 5 } },
      ]);
    }),
  LONG,
);
