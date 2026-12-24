// Are typed cells enough? The three programs without a table, under the same suite, and what evolution costs them.
import { it as effect } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";

import { conformance, sweep } from "../../../conformance/suite.ts";
import { Cell, Process, Program } from "../../../contenders/sql/kernel.ts";
import { Folder } from "../../../contenders/sql/programs/watch.ts";
import { make } from "../adapter.ts";
import { file, rows, said, turns } from "../support.ts";
import { Brief } from "./brief.ts";
import { Found, Notes } from "./notes.ts";
import { Watch } from "./watch.ts";

const driver = make("cells-only", { notes: Notes, found: Found, brief: Brief, watch: Watch });

// C6 (no id twice) is a fact to report. With one Undo switch for all cells it fails, so undo is off in the full suite
// and is run by itself below.
conformance({ ...driver, can: { ...driver.can, undo: false } }, { seeds: 6 });

it("BREAKS: Undo cannot leave one cell out, so a note id is given twice, and an old id then names another note", async () => {
  const failures = await sweep(driver, 10, 40, () => ({ name: "no kill", plan: {} }));
  if (process.env["SHOW"] !== undefined) process.stderr.write(`${failures.length} of 10 seeds part: ${failures[0]}\n`);
  // Seeds 3, 9 and 10: archiving a note that was undone archives a newer note that got its id.
  expect(failures.length).toBeGreaterThan(0);
  for (const failure of failures) expect(failure).toMatch(/wanted {"tag":"missing".* got {"tag":"archived"/);
  const seen = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const p = yield* Process.open(Notes, { filename: file("cells-undo") });
    const ids: Array<unknown> = [];
    const save = (id: string) => Effect.map(p.send({ id, input: "save", payload: { text: id } }), (all) => void ids.push((all[0]!.payload as any).note.id));
    yield* save("1");
    yield* p.send({ id: "2", input: "undo", payload: {} });
    yield* save("3");
    return ids;
  })));
  expect(seen).toEqual([1, 1]);
}, 60_000);

effect.effect("Watch with one question at a time tells each change once, though the host is slower than the timer", () =>
  Effect.gen(function* () {
    let call = 0;
    let now = [{ path: "a", change: "v1" }];
    const folder = Layer.succeed(Folder, {
      changes: () => Effect.suspend(() => { const seen = now; return ++call === 1 ? Effect.as(Effect.sleep("70 seconds"), seen) : Effect.succeed(seen); }),
    });
    const watch = yield* Process.open(Watch({ folder: "src", every: "30 seconds" }), { filename: file("watch") }).pipe(Effect.provide(folder));
    yield* turns;
    yield* TestClock.adjust("30 seconds");
    yield* turns;
    now = [{ path: "a", change: "v2" }];
    for (let i = 0; i < 6; i++) { yield* TestClock.adjust("30 seconds"); yield* turns; }
    yield* watch.settled;
    expect((yield* said(watch)).map((each: any) => each.payload.change)).toEqual(["v1", "v2"]);
  }).pipe(Effect.scoped));

// T7 with cells only: each change is a line in a Schema, and none is a migration.
const Id = Schema.Int;
const list = Schema.Array(Schema.Struct({ id: Id, text: Schema.String }));
const read = <A>(cell: Cell<A>, filename: string) => Effect.scoped(Effect.flatMap(Process.open(Program.make("p", { inputs: {} }), { filename }), (p) => p.query(Cell.get(cell))));

effect.effect("T7 a and c with cells: a new field with a default, and a list that becomes a record, need no migration", () =>
  Effect.gen(function* () {
    const filename = file("cells-evolve");
    const v1 = Cell.make("notes", list, { initial: [] });
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(Program.make("p", { inputs: { go: Program.input(Schema.Struct({}), function* () { yield* Cell.set(v1, [{ id: 1, text: "tea" }]); }) } }), { filename });
      yield* p.send({ id: "1", input: "go", payload: {} });
    }));
    // (a) a field with a default for old rows.
    const tagged = Schema.Array(Schema.Struct({ id: Id, text: Schema.String, tag: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) }));
    expect(yield* read(Cell.make("notes", tagged as any, { initial: [] as any }), filename)).toEqual([{ id: 1, text: "tea", tag: "none" }]);
    // (c) the reader takes either shape, and the next write is a record.
    const Rows = Schema.Record(Schema.String, Schema.Struct({ id: Id, text: Schema.String }));
    const either = Schema.Union([list, Rows]);
    const old = yield* read(Cell.make("notes", either as any, { initial: {} as any }), filename);
    expect(Array.isArray(old)).toBe(true); // the program folds the old shape by hand, once, at its first write
    // (e) nothing says which version wrote the cell.
    const p = yield* Process.open(Program.make("p", { inputs: {} }), { filename });
    expect(Object.keys((yield* rows(p, "SELECT * FROM kalfa_cell"))[0]!)).toEqual(["name", "value"]);
  }).pipe(Effect.scoped));
