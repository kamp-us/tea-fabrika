// T1 all or nothing, T3 interruption, T4 concurrency, T6 the same message twice.
import { it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Cell, type Library, Process, Program, say, StepFailed } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { inbox, saidBy, tempFile, turns } from "./support.ts";

const a = Cell.make("probe/a", Schema.Int, { initial: 0 });
const b = Cell.make("probe/b", Schema.Int, { initial: 0 });
const Ping = Program.event("ping", {});
const Nothing = Schema.Struct({});

// A library with a fiber of its own. While a step runs, it wants to add one to `a`.
const beat: Library = {
  name: "beat",
  background: (process) =>
    Effect.andThen(
      Effect.sleep("500 millis"),
      process.sendEncoded({ id: "beat/1", input: "bump", payload: "{}" }),
    ),
};

const Probe = Program.make("probe", {
  inputs: {
    boom: Program.input(Nothing, function* () {
      yield* Cell.set(a, 1);
      yield* Cell.set(b, 1);
      yield* say(Ping, {});
      return yield* Effect.fail("boom");
    }),
    // Three places to stop: before the writes, between them, after them (before the commit).
    paced: Program.input(Nothing, function* () {
      yield* Effect.sleep("1 second");
      yield* Cell.set(a, 1);
      yield* Effect.sleep("1 second");
      yield* Cell.set(b, 1);
      yield* say(Ping, {});
      yield* Effect.sleep("1 second");
    }),
    // Reads, waits, writes: a lost update if anything else could write in between.
    slowBump: Program.input(Nothing, function* () {
      const seen = yield* Cell.get(a);
      yield* Effect.sleep("1 second");
      yield* Cell.set(a, seen + 1);
    }),
    bump: Program.input(Nothing, function* () {
      yield* Cell.update(a, (n) => n + 1);
    }),
  },
});

const ProbeWithBeat = Program.make("probe", { uses: [beat], inputs: Probe.inputs });

const cells = (process: { readonly query: Process<"probe", any>["query"] }) =>
  process.query(Effect.all([Cell.get(a), Cell.get(b)]));

it.effect("T1: a step that writes two states, says an event, then fails, leaves nothing but a failure note", () =>
  Effect.gen(function* () {
    const probe = yield* Process.open(Probe, { filename: tempFile("t1") });
    const error = yield* Effect.flip(probe.send({ id: "1", input: "boom", payload: {} }));
    expect(error).toBeInstanceOf(StepFailed);
    expect((error as StepFailed).error).toContain("boom");
    expect(yield* cells(probe)).toEqual([0, 0]);
    expect(yield* saidBy(probe)).toEqual([]);
    expect(yield* inbox(probe)).toEqual([{ id: "1", state: "failed" }]);
    // The failure is recorded once: the same message again fails the same way and runs nothing.
    expect(yield* Effect.flip(probe.send({ id: "1", input: "boom", payload: {} }))).toBeInstanceOf(StepFailed);
  }).pipe(Effect.scoped),
);

for (const [where, wait] of [
  ["before the writes", "500 millis"],
  ["between the writes", "1500 millis"],
  ["after the writes, before the commit", "2500 millis"],
] as const) {
  it.effect(`T3: interrupted ${where}: nothing is visible, the input stays, and it runs whole later`, () =>
    Effect.gen(function* () {
      const probe = yield* Process.open(Probe, { filename: tempFile("t3") });
      const fiber = yield* Effect.forkChild(probe.send({ id: "1", input: "paced", payload: {} }));
      yield* turns;
      yield* TestClock.adjust(wait);
      yield* Fiber.interrupt(fiber);
      expect(yield* cells(probe)).toEqual([0, 0]);
      expect(yield* saidBy(probe)).toEqual([]);
      expect((yield* inbox(probe)).find((row) => row.id === "1")).toEqual({ id: "1", state: "pending" });
      // The connection is not stuck in the dead transaction: the next drain runs the step again, whole.
      const again = yield* Effect.forkChild(probe.settled);
      yield* turns;
      yield* TestClock.adjust("3 seconds");
      yield* Fiber.join(again);
      expect(yield* cells(probe)).toEqual([1, 1]);
      expect(yield* saidBy(probe)).toEqual([{ event: "ping", payload: {} }]);
    }).pipe(Effect.scoped),
  );
}

it.effect("T3 probe: withTransaction rolls back on interruption and the client is usable at once", () =>
  Effect.gen(function* () {
    const probe = yield* Process.open(Probe, { filename: tempFile("t3-probe") });
    const sql = probe.sql;
    const fiber = yield* Effect.forkChild(
      sql.withTransaction(
        Effect.andThen(sql`INSERT INTO kalfa_cell (name, value) VALUES ('x', '1')`, Effect.never),
      ),
    );
    yield* turns;
    yield* Fiber.interrupt(fiber);
    expect(yield* sql`SELECT * FROM kalfa_cell`).toEqual([]);
    yield* sql.withTransaction(sql`INSERT INTO kalfa_cell (name, value) VALUES ('y', '2')`);
    expect(yield* sql`SELECT name FROM kalfa_cell`).toEqual([{ name: "y" }]);
  }).pipe(Effect.scoped),
);

it.effect("T4: 100 saves at once give 100 notes with 100 ids, and two processes share nothing", () =>
  Effect.gen(function* () {
    const one = yield* Process.open(Notes, { filename: tempFile("t4-one") });
    const two = yield* Process.open(Notes, { filename: tempFile("t4-two") });
    const said = yield* Effect.forEach(
      Array.from({ length: 100 }, (_, i) => i),
      (i) => one.send({ id: `m${i}`, input: "save", payload: { text: `note ${i}` } }),
      { concurrency: "unbounded" },
    );
    const ids = said.map((events) => (events[0]!.payload as { note: { id: number } }).note.id);
    expect(new Set(ids).size).toBe(100);
    expect([...ids].sort((x, y) => x - y)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    const count = (process: typeof one) =>
      process.query(SqlClient.SqlClient.use((sql) => sql<{ n: number }>`SELECT count(*) AS n FROM note`));
    expect(yield* count(one)).toEqual([{ n: 100 }]);
    expect(yield* count(two)).toEqual([{ n: 0 }]);
    const first = yield* two.send({ id: "m0", input: "save", payload: { text: "mine" } });
    expect(first[0]?.payload).toEqual({ note: { id: 1, text: "mine" } });
  }).pipe(Effect.scoped),
);

it.effect("T4: a library's own fiber writes the same state while a step runs: no lost update", () =>
  Effect.gen(function* () {
    const probe = yield* Process.open(ProbeWithBeat, { filename: tempFile("t4-fiber") });
    const fiber = yield* Effect.forkChild(probe.send({ id: "1", input: "slowBump", payload: {} }));
    yield* turns;
    yield* TestClock.adjust("500 millis"); // the library's fiber sends `bump` now, in the middle of the step
    yield* turns;
    expect(yield* cells(probe)).toEqual([0, 0]); // neither is visible: the step holds the only writer
    yield* TestClock.adjust("500 millis");
    yield* Fiber.join(fiber);
    yield* probe.settled;
    expect(yield* cells(probe)).toEqual([2, 0]);
  }).pipe(Effect.scoped),
);

it.effect("T6: the same message twice under one id is handled once and answers the same", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: tempFile("t6") });
    const first = yield* notes.send({ id: "same", input: "save", payload: { text: "once" } });
    const second = yield* notes.send({ id: "same", input: "save", payload: { text: "once" } });
    expect(second).toEqual(first);
    expect((yield* saidBy(notes)).length).toBe(1);
    // Two copies racing each other: still once.
    yield* Effect.all(
      [1, 2, 3].map(() => notes.send({ id: "race", input: "save", payload: { text: "race" } })),
      { concurrency: "unbounded" },
    );
    expect((yield* saidBy(notes)).length).toBe(2);
  }).pipe(Effect.scoped),
);

it.effect("probe: a library may use withTransaction inside a step: it is a savepoint, and only its part rolls back", () =>
  Effect.gen(function* () {
    const Try = Program.make("try", {
      inputs: {
        attempt: Program.input(Nothing, function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* Cell.set(a, 1);
          yield* sql
            .withTransaction(Effect.andThen(Cell.set(b, 1), Effect.fail("inner")))
            .pipe(Effect.catch(() => Effect.void));
          yield* say(Ping, {});
        }),
      },
    });
    const probe = yield* Process.open(Try, { filename: tempFile("savepoint") });
    yield* probe.send({ id: "1", input: "attempt", payload: {} });
    expect(yield* probe.query(Effect.all([Cell.get(a), Cell.get(b)]))).toEqual([1, 0]);
    expect((yield* saidBy(probe)).length).toBe(1);
  }).pipe(Effect.scoped),
);

it.live("fact: time to open a process and to handle 1,000 inputs on this box", () =>
  Effect.gen(function* () {
    const t0 = performance.now();
    const notes = yield* Process.open(Notes, { filename: tempFile("speed") });
    const t1 = performance.now();
    for (let i = 0; i < 1000; i++) yield* notes.send({ id: `m${i}`, input: "save", payload: { text: `note ${i}` } });
    const t2 = performance.now();
    console.log(`open: ${(t1 - t0).toFixed(1)} ms, 1000 saves: ${(t2 - t1).toFixed(0)} ms`);
    expect((yield* saidBy(notes)).length).toBe(1000);
  }).pipe(Effect.scoped),
);
