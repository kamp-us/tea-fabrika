// T5 restart during a host call, T11 a slow step, T12 time, plus Watch, Brief and the connections.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Ask, Cell, Connection, Process, Program, say } from "../kernel.ts";
import { Brief } from "../programs/brief.ts";
import { Found, Notes } from "../programs/notes.ts";
import { Changed, Folder, Watch } from "../programs/watch.ts";
import { saidBy, tempFile, turns } from "./support.ts";

type Changes = ReadonlyArray<{ readonly path: string; readonly change: string }>;
// The test host: a folder whose changes the test sets, and a count of how often it was asked.
const makeFolder = (options?: { readonly slow?: Effect.Effect<void> }) => {
  const state = { changes: [] as Changes, asked: 0 };
  const layer = Layer.succeed(Folder, {
    changes: () =>
      Effect.andThen(
        Effect.sync(() => void state.asked++),
        Effect.andThen(options?.slow ?? Effect.void, Effect.sync(() => state.changes)),
      ),
  });
  return { state, layer };
};
const TheWatch = Watch({ folder: "src", every: "30 seconds" });

it.effect("Watch: scan asks the host outside the step and says scanned with the changes", () =>
  Effect.gen(function* () {
    const folder = makeFolder();
    folder.state.changes = [{ path: "src/a.ts", change: "modified" }];
    const watch = yield* Process.open(TheWatch, { filename: tempFile("watch") }).pipe(Effect.provide(folder.layer));
    expect(yield* watch.send({ id: "1", input: "scan", payload: {} })).toEqual([]); // the step only asked
    yield* watch.settled;
    expect(yield* saidBy(watch)).toEqual([{ event: "scanned", payload: { changes: folder.state.changes } }]);
  }).pipe(Effect.scoped),
);

it.effect("T12: Watch by itself says each new change once, across a restart, with no repeat and no loss", () =>
  Effect.gen(function* () {
    const filename = tempFile("watch-time");
    const folder = makeFolder();
    const changedBy = (watch: Process<"watch", any>) =>
      Effect.map(saidBy(watch), (said) => said.filter((each) => each.event === "changed").map((each) => each.payload));
    const a = { path: "src/a.ts", change: "modified" };
    const b = { path: "src/b.ts", change: "added" };

    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(folder.layer));
        yield* turns; // the timer arms itself: due at 30s
        folder.state.changes = [a];
        yield* TestClock.adjust("30 seconds");
        yield* turns;
        yield* watch.settled;
        expect(yield* changedBy(watch)).toEqual([a]);
        yield* TestClock.adjust("30 seconds"); // the same change again: told once only
        yield* turns;
        yield* watch.settled;
        expect(yield* changedBy(watch)).toEqual([a]);
        expect(folder.state.asked).toBe(2);
        yield* TestClock.adjust("10 seconds"); // dies at 70s, 20s before the next tick
      }),
    );
    folder.state.changes = [a, b];
    yield* TestClock.adjust("5 seconds"); // down from 70s to 75s
    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(folder.layer));
        yield* turns;
        yield* TestClock.adjust("14 seconds"); // 89s: the due time was 90s before the restart, and still is
        yield* turns;
        yield* watch.settled;
        expect(folder.state.asked).toBe(2);
        yield* TestClock.adjust("1 seconds");
        yield* turns;
        yield* watch.settled;
        expect(folder.state.asked).toBe(3);
        expect(yield* changedBy(watch)).toEqual([a, b]); // a is not repeated, b is not lost
      }),
    );
    // Down across several due times: one tick when it comes back, not one for each it missed.
    yield* TestClock.adjust("5 minutes");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(folder.layer));
        yield* turns;
        yield* watch.settled;
        yield* turns;
        yield* watch.settled;
        expect(folder.state.asked).toBe(4);
      }),
    );
  }),
);

it.effect("T5: Watch dies while the host scans: the host is asked again, the answer is recorded once", () =>
  Effect.gen(function* () {
    const filename = tempFile("t5");
    const stuck = makeFolder({ slow: Effect.never });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(stuck.layer));
        yield* watch.send({ id: "1", input: "scan", payload: {} });
        yield* turns;
        expect(stuck.state.asked).toBe(1);
      }),
    ); // the process dies here, with the host call in flight
    const folder = makeFolder();
    folder.state.changes = [{ path: "src/a.ts", change: "modified" }];
    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(folder.layer));
        yield* watch.settled;
        expect(folder.state.asked).toBe(1); // asked again, by the restart alone
        const scanned = (yield* saidBy(watch)).filter((each) => each.event === "scanned");
        expect(scanned).toEqual([{ event: "scanned", payload: { changes: folder.state.changes } }]);
      }),
    );
    // A third start does not ask a third time: the answer is a handled input now.
    yield* Effect.scoped(
      Effect.gen(function* () {
        const watch = yield* Process.open(TheWatch, { filename }).pipe(Effect.provide(folder.layer));
        yield* watch.settled;
        expect(folder.state.asked).toBe(1);
        expect((yield* saidBy(watch)).length).toBe(1);
      }),
    );
  }),
);

// T11. A program with one slow host call and one quick input.
const Done = Program.event("done", { answer: Schema.String });
const Quick = Program.event("quick", { n: Schema.Int });
const count = Cell.make("slow/count", Schema.Int, { initial: 0 });
const work = Ask.make("slow/work", {
  request: Schema.Struct({}),
  answer: Schema.String,
  run: () => Effect.as(Effect.sleep("1 minute"), "finished"),
});
const Slow = Program.make("slow", {
  asks: [work],
  inputs: {
    start: Program.input(Schema.Struct({}), function* () {
      yield* work.ask({});
    }),
    quick: Program.input(Schema.Struct({}), function* () {
      yield* say(Quick, { n: yield* Cell.update(count, (n) => n + 1) });
    }),
    [work.answered]: work.onAnswer(function* ({ answer }) {
      yield* say(Done, { answer: `${answer} after ${yield* Cell.get(count)} quick inputs` });
    }),
  },
});

it.effect("T11: an input that takes a minute at the host does not stop other inputs", () =>
  Effect.gen(function* () {
    const slow = yield* Process.open(Slow, { filename: tempFile("t11") });
    yield* slow.send({ id: "1", input: "start", payload: {} });
    yield* turns;
    expect(yield* slow.send({ id: "2", input: "quick", payload: {} })).toEqual([{ event: "quick", payload: { n: 1 } }]);
    yield* TestClock.adjust("30 seconds");
    expect(yield* slow.send({ id: "3", input: "quick", payload: {} })).toEqual([{ event: "quick", payload: { n: 2 } }]);
    yield* TestClock.adjust("30 seconds");
    yield* turns;
    yield* slow.settled;
    expect((yield* saidBy(slow)).at(-1)).toEqual({
      event: "done",
      payload: { answer: "finished after 2 quick inputs" },
    });
  }).pipe(Effect.scoped),
);

it.live("T11 probe: an open transaction keeps every other connection from writing, so a step must not wait on a host", () =>
  Effect.gen(function* () {
    const filename = tempFile("t11-lock");
    const one = yield* SqliteClient.make({ filename });
    const two = yield* SqliteClient.make({ filename, busyTimeout: "50 millis" });
    yield* one`CREATE TABLE t (n INTEGER)`;
    const release = yield* Deferred.make<void>();
    const holder = yield* Effect.forkChild(
      one.withTransaction(Effect.andThen(one`INSERT INTO t VALUES (1)`, Deferred.await(release))),
    );
    yield* Effect.sleep("20 millis");
    const error = yield* Effect.flip(two`INSERT INTO t VALUES (2)`);
    expect(error.reason._tag).toBe("LockTimeoutError");
    expect(yield* two`SELECT * FROM t`).toEqual([]); // readers are not blocked (WAL), and see nothing uncommitted
    // On the same client the second transaction just waits its turn, with no error.
    const waiter = yield* Effect.forkChild(one.withTransaction(one`INSERT INTO t VALUES (3)`));
    yield* Effect.sleep("20 millis");
    expect(waiter.pollUnsafe()).toBeUndefined();
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(holder);
    yield* Fiber.join(waiter);
    expect(yield* two`SELECT n FROM t ORDER BY n`).toEqual([{ n: 1 }, { n: 3 }]);
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
);

it.effect("Connections: notes.found -> brief.heard and watch.changed -> brief.changed, with the receiver down", () =>
  Effect.gen(function* () {
    const folder = makeFolder();
    const briefFile = tempFile("brief");
    // A connection is data. It compiles only if the event's payload fits the input.
    const heard = Connection.make({ from: Notes, event: Found, to: Brief, input: "heard" });
    const changed = Connection.make({ from: TheWatch, event: Changed, to: Brief, input: "changed" });

    const notes = yield* Process.open(Notes, { filename: tempFile("c-notes") });
    const watch = yield* Process.open(TheWatch, { filename: tempFile("c-watch") }).pipe(Effect.provide(folder.layer));
    yield* turns;
    yield* notes.send({ id: "1", input: "save", payload: { text: "fix src/a.ts soon" } });
    yield* notes.send({ id: "2", input: "find", payload: { text: "" } });
    folder.state.changes = [
      { path: "src/a.ts", change: "modified" },
      { path: "src/z.ts", change: "added" },
    ];
    yield* TestClock.adjust("30 seconds");
    yield* turns;
    yield* watch.settled;

    // The receiver is down. Nothing can be delivered, and nothing is lost: the events wait in the senders' outboxes.
    expect((yield* saidBy(watch)).filter((each) => each.event === "changed").length).toBe(2);

    yield* Effect.scoped(
      Effect.gen(function* () {
        const brief = yield* Process.open(Brief, { filename: briefFile });
        expect(yield* Connection.deliver(heard, notes, brief)).toBe(1);
        expect(yield* Connection.deliver(changed, watch, brief)).toBe(2);
        expect(yield* Connection.deliver(changed, watch, brief)).toBe(0); // the mark moved
        expect(yield* saidBy(brief)).toEqual([
          { event: "matched", payload: { path: "src/a.ts", change: "modified", notes: [{ id: 1, text: "fix src/a.ts soon" }] } },
          { event: "unmatched", payload: { path: "src/z.ts", change: "added" } },
        ]);
        // The delivery dies after the receiver took the message and before the mark moved: the next pass sends it
        // again under the same id, and the receiver handles it once.
        yield* watch.sql`DELETE FROM kalfa_delivery`;
        expect(yield* Connection.deliver(changed, watch, brief)).toBe(2);
        expect((yield* saidBy(brief)).length).toBe(2);
        // The same change told again by hand, as a new message: Brief says `repeated`.
        expect(
          yield* brief.send({ id: "again", input: "changed", payload: { path: "src/a.ts", change: "modified" } }),
        ).toEqual([{ event: "repeated", payload: { path: "src/a.ts", change: "modified" } }]);
      }),
    );
  }).pipe(Effect.scoped),
);

// Kept here so the unused import is a real use: read-only code gets the read-only connection.
it.effect("query: read-only code cannot write, and it is SQLite that says no", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: tempFile("readonly") });
    const error = yield* Effect.flip(
      notes.query(SqlClient.SqlClient.use((sql) => sql`INSERT INTO note (id, text) VALUES (9, 'sneaky')`)),
    );
    expect(String(error.reason.cause)).toContain("readonly");
  }).pipe(Effect.scoped),
);
