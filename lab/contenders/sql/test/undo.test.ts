// T9. Undo is a stranger's library: triggers on the tables the program lists, and two inputs.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Cell, Process, Program, say } from "../kernel.ts";
import * as Every from "../lib/every.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";
import { Notes } from "../programs/notes.ts";
import { saidBy, tempFile, turns } from "./support.ts";

// A second stranger's library, with its state in a cell: it counts.
const Tally = {
  make: (name: string) => {
    const cell = Cell.make(`tally/${name}`, Schema.Int, { initial: 0 });
    return { name: "tally", add: Cell.update(cell, (n) => n + 1), count: Cell.get(cell) };
  },
};

const ids = Sequence.make("journal/ids");
const saves = Tally.make("saves");
const undo = Undo.make({ tables: ["entry", Cell.table] }); // the program's table and every cell. Not `sequence`.
const Wrote = Program.event("wrote", { id: Schema.Int });

const Journal = Program.make("journal", {
  migrations: {
    "0001_entry": SqlClient.SqlClient.use((sql) => sql`CREATE TABLE entry (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`),
  },
  uses: [ids, saves, undo],
  inputs: {
    write: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
      const sql = yield* SqlClient.SqlClient;
      const id = yield* ids.next; // library one: a row in `sequence`
      yield* sql`INSERT INTO entry (id, text) VALUES (${id}, ${text})`; // the program's own table
      yield* saves.add; // library two: a cell
      yield* say(Wrote, { id });
    }),
    ...undo.inputs,
  },
});

const look = (journal: Process<"journal", any>) =>
  journal.query(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entries = yield* sql<{ id: number; text: string }>`SELECT id, text FROM entry ORDER BY id`;
      const sequence = yield* sql<{ last: number }>`SELECT last FROM sequence WHERE name = 'journal/ids'`;
      return { entries: entries.map((each) => `${each.id}:${each.text}`), tally: yield* saves.count, last: sequence[0]?.last };
    }),
  );

it.effect("T9: undo takes back a step across two libraries' states, redo puts it back, both survive a restart", () =>
  Effect.gen(function* () {
    const filename = tempFile("undo");
    let n = 0;
    const send = (journal: Process<"journal", typeof Journal.inputs>, input: "undo" | "redo") =>
      journal.send({ id: `u${n++}`, input, payload: {} });

    yield* Effect.scoped(
      Effect.gen(function* () {
        const journal = yield* Process.open(Journal, { filename });
        yield* journal.send({ id: "a", input: "write", payload: { text: "A" } });
        yield* journal.send({ id: "b", input: "write", payload: { text: "B" } });
        expect(yield* look(journal)).toEqual({ entries: ["1:A", "2:B"], tally: 2, last: 2 });

        expect(yield* send(journal, "undo")).toEqual([{ event: "undone", payload: { step: 2 } }]);
        // The table and the cell went back. The sequence did not, on purpose: an id is never reused.
        expect(yield* look(journal)).toEqual({ entries: ["1:A"], tally: 1, last: 2 });

        expect(yield* send(journal, "redo")).toEqual([{ event: "redone", payload: { step: 2 } }]);
        expect(yield* look(journal)).toEqual({ entries: ["1:A", "2:B"], tally: 2, last: 2 });
        yield* send(journal, "undo");
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const journal = yield* Process.open(Journal, { filename });
        expect(yield* look(journal)).toEqual({ entries: ["1:A"], tally: 1, last: 2 });
        yield* send(journal, "redo"); // redo after a restart
        expect(yield* look(journal)).toEqual({ entries: ["1:A", "2:B"], tally: 2, last: 2 });
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const journal = yield* Process.open(Journal, { filename });
        yield* send(journal, "undo"); // undo after a restart
        yield* send(journal, "undo"); // undo twice: the step before
        expect(yield* look(journal)).toEqual({ entries: [], tally: 0, last: 2 });
        expect(yield* send(journal, "undo")).toEqual([{ event: "nothing-to-undo", payload: {} }]);

        // A new step after an undo: a fresh id, and the undone steps can no longer be redone.
        yield* journal.send({ id: "c", input: "write", payload: { text: "C" } });
        expect(yield* look(journal)).toEqual({ entries: ["3:C"], tally: 1, last: 3 });
        expect(yield* send(journal, "redo")).toEqual([{ event: "nothing-to-redo", payload: {} }]);

        // The events of the undone steps stay said. Undo adds its own, it takes none back.
        expect((yield* saidBy(journal)).map((each) => each.event)).toEqual([
          "wrote", "wrote", "undone", "redone", "undone", "redone", "undone", "undone", "nothing-to-undo", "wrote",
          "nothing-to-redo",
        ]);
      }),
    );
  }),
);

it.effect("T9: undo of an update and of a failed step's neighbor, in Notes itself", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: tempFile("undo-notes") });
    yield* notes.send({ id: "1", input: "save", payload: { text: "keep" } });
    yield* notes.send({ id: "2", input: "archive", payload: { id: 1 } });
    const found = (id: string) =>
      Effect.map(notes.send({ id, input: "find", payload: { text: "" } }), (said) => (said[0]!.payload as any).notes);
    expect(yield* found("3")).toEqual([]);
    yield* notes.send({ id: "4", input: "undo", payload: {} }); // `find` changed nothing, so the last change is the archive
    expect(yield* found("5")).toEqual([{ id: 1, text: "keep" }]);
  }).pipe(Effect.scoped),
);

// A counterexample. Undo sees rows, not meaning.
const tick = Every.make("pulse", { every: "30 seconds" });
const pulses = Cell.make("pulses", Schema.Int, { initial: 0 });
const greedy = Undo.make({ tables: [Cell.table] }); // "undo all my cells" also means the timer's cell
const Pulse = Program.make("pulse", {
  uses: [tick, greedy],
  inputs: {
    ...tick.on(function* () {
      yield* Cell.update(pulses, (n) => n + 1);
    }),
    ...greedy.inputs,
  },
});

it.effect("T9 breaks: undo over the shared cell table takes back another library's bookkeeping, and the timer stops", () =>
  Effect.gen(function* () {
    const pulse = yield* Process.open(Pulse, { filename: tempFile("undo-timer") });
    const count = pulse.query(Cell.get(pulses));
    yield* turns;
    yield* TestClock.adjust("30 seconds");
    yield* turns;
    expect(yield* count).toBe(1);
    yield* pulse.send({ id: "u", input: "undo", payload: {} }); // takes back the pulse and the timer's due time
    expect(yield* count).toBe(0);
    for (let i = 0; i < 10; i++) {
      yield* TestClock.adjust("30 seconds");
      yield* turns;
    }
    // Five minutes later there is still no pulse: the timer asks for a tick the inbox has already handled.
    expect(yield* count).toBe(0);
  }).pipe(Effect.scoped),
);
