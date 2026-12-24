/**
 * What a long life costs. `node redteam/ideal/growth/bench.ts <part>`, from `lab/`. Each part prints one JSON line.
 *   save <notes>          one more save when the list already holds <notes> notes (median of 15), and the line it writes
 *   life <steps>          lives <steps> one-note edits over 100 notes, and leaves the journal in the temp folder
 *   start <steps>         opens that journal in this fresh node process: time, memory, undo
 *   idle <days>           Watch polled once a second with nothing due
 *   finds <notes> <n>     <n> full listings of <notes> notes
 *   sql <steps>           one append at the end of a journal of <steps> lines in SQLite, by the builder's INSERT
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Duration, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Journal, Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as JournalSql from "../../../contenders/ideal/kalfa/JournalSql.ts";
import * as Undo from "../../../contenders/ideal/lib/Undo.ts";
import { Note, Notes, notes } from "../../../contenders/ideal/programs/Notes.ts";
import * as Watch from "../../../contenders/ideal/programs/Watch.ts";

/** An in-memory journal that appends in place, so that the lab's own copy-per-append is not what is measured. */
const fast = (store: Map<string, Array<string>>) =>
  Layer.succeed(
    Journal.Journal,
    Journal.Journal.of({
      read: (process) => Effect.sync(() => [...(store.get(process) ?? [])]),
      append: (process, _seq, line) =>
        Effect.sync(() => {
          const lines = store.get(process);
          if (lines === undefined) store.set(process, [line]);
          else lines.push(line);
        }),
    }),
  );
const median = (all: Array<number>) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)]!;
const time = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const t0 = performance.now();
    const value = yield* effect;
    return [performance.now() - t0, value] as const;
  });
const times = <E, R>(n: number, effect: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const all: Array<number> = [];
    for (let i = 0; i < n; i++) all.push((yield* time(effect))[0]);
    return Number(median(all).toFixed(2));
  });
const heap = () => {
  (globalThis as { gc?: () => void }).gc?.();
  return Math.round(process.memoryUsage().heapUsed / 1048576);
};
const bytes = (lines: ReadonlyArray<string>) => Number((lines.reduce((sum, line) => sum + line.length, 0) / 1048576).toFixed(2));

/** Seeds a list of notes in one step, and changes one note's text in each later step. */
const Living = Program.make("living", {
  seed: Program.input({ payload: Schema.Struct({ count: Schema.Int }), says: [] }, function* ({ count }) {
    yield* State.set(notes, Array.from({ length: count }, (_, i) => new Note({ id: i + 1, text: `note ${i + 1} about src/file-${i}.ts`, archived: false })));
  }),
  edit: Program.input({ payload: Schema.Struct({ at: Schema.Int, text: Schema.String }), says: [] }, function* ({ at, text }) {
    yield* State.update(notes, (all) => all.map((note, i) => (i === at ? new Note({ ...note, text }) : note)));
  }),
  save: Notes.inputs.save,
  find: Notes.inputs.find,
  ...Undo.inputs(),
});
const open = (store: Map<string, Array<string>>) => Process.make(Living, { id: "p" }).pipe(Effect.provide(fast(store)));

const parts: Record<string, (...args: ReadonlyArray<number>) => Effect.Effect<unknown, unknown>> = {
  save: (count = 0) =>
    Effect.gen(function* () {
      const store = new Map<string, Array<string>>();
      const process = yield* open(store);
      yield* process.send.seed({ count });
      const ms = yield* times(15, process.send.save({ text: "one more note" }));
      return { notes: count, saveMs: ms };
    }),
  life: (steps = 0) =>
    Effect.gen(function* () {
      const store = new Map<string, Array<string>>();
      const process = yield* open(store);
      yield* process.send.seed({ count: 100 });
      const [lived] = yield* time(Effect.forEach(Array.from({ length: steps - 1 }, (_, i) => i), (i) => process.send.edit({ at: i % 100, text: `text ${i}` }), { discard: true }));
      writeFileSync(join(tmpdir(), `life-${steps}.jsonl`), store.get("p")!.join("\n"));
      return { steps, msPerStep: Number((lived / steps).toFixed(3)), journalMiB: bytes(store.get("p")!) };
    }),
  start: (steps = 0) =>
    Effect.gen(function* () {
      const store = new Map([["p", readFileSync(join(tmpdir(), `life-${steps}.jsonl`), "utf8").split("\n")]]);
      const before = heap();
      const [startMs, process] = yield* time(open(store));
      const processHeapMiB = heap() - before;
      const oneUndoMs = yield* times(15, process.send.undo({}));
      const [deep] = yield* time(Effect.forEach(Array.from({ length: 2000 }), () => process.send.undo({}), { discard: true }));
      return { steps, startMs: Math.round(startMs), processHeapMiB, oneUndoMs, msPerUndoOver2000InARow: Number((deep / 2000).toFixed(2)) };
    }),
  idle: (days = 1) =>
    Effect.gen(function* () {
      const store = new Map<string, Array<string>>();
      const host = Layer.succeed(Watch.Worktree, Watch.Worktree.of({ changes: () => Effect.succeed([]) }));
      const watch = yield* Process.make(Watch.make({ folder: ".", every: Duration.days(365) }), { id: "p" }).pipe(Effect.provide(Layer.mergeAll(fast(store), host)));
      const polls = days * 86_400;
      for (let i = 0; i < polls; i++) yield* watch.send.poll({});
      const lines = store.get("p")!;
      return { days, polls, lines: lines.length, linesThatSayOrChangeAnything: lines.filter((line) => !line.includes('"writes":[],"events":[]')).length, journalMiB: bytes(lines) };
    }),
  finds: (count = 0, n = 0) =>
    Effect.gen(function* () {
      const store = new Map<string, Array<string>>();
      const process = yield* open(store);
      yield* process.send.seed({ count });
      const before = bytes(store.get("p")!);
      for (let i = 0; i < n; i++) yield* process.send.find({ text: "" });
      return { notes: count, finds: n, stateMiB: before, journalMiB: bytes(store.get("p")!) };
    }),
  sql: (steps = 0) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const journal = yield* Journal.Journal;
      yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${steps}) INSERT INTO journal SELECT 'p', i, 'a line of about the size that a small step writes to the journal, some 200 bytes or so, xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' FROM n`;
      let seq = steps;
      const appendMs = yield* times(15, Effect.suspend(() => journal.append("p", ++seq, "x")));
      const maxMs = yield* times(15, sql`SELECT MAX(seq) FROM journal WHERE process = 'p'`);
      return { lines: steps, appendMs, sameCheckWithMaxMs: maxMs };
    }).pipe(
      Effect.provide(
        JournalSql.layer.pipe(Layer.provideMerge(SqliteClient.layer({ filename: join(mkdtempSync(join(tmpdir(), "growth-")), "j.db") }))),
      ),
    ),
};

const [part = "", ...args] = process.argv.slice(2);
console.log(part, JSON.stringify(await Effect.runPromise(parts[part]!(...args.map(Number)) as Effect.Effect<unknown>)));
