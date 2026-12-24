// T7 and T8: saved data from another version, and names that meet.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { Ask, Cell, type Library, Process, Program, say } from "../../contenders/sql/kernel.ts";
import { file, inbox, rows, said, sqlText, turns } from "./support.ts";

const None = Schema.Struct({});
const Old = Schema.Struct({ id: Schema.Int, text: Schema.String });
const New = Schema.Struct({ id: Schema.Int, text: Schema.String, tag: Schema.optionalKey(Schema.String) });
const notes = <N extends typeof Old | typeof New>(schema: N, name = "notes") => {
  const cell = Cell.make<ReadonlyArray<any>>(name, Schema.Array(schema) as any, { initial: [] });
  return Program.make("notes", {
    inputs: { save: Program.input(schema as any, function* (note: any) { yield* Cell.update(cell, (all) => [...all, note]); }) },
  });
};
const save = (id: string, note: unknown) => ({ id, input: "save", payload: JSON.stringify(note) });
const cells = (p: Process<any, any>) => Effect.map(rows(p, "SELECT name, value FROM kalfa_cell ORDER BY name"), (all) => all.map((row) => `${row["name"]}=${row["value"]}`));

it.effect("T7e BREAKS for cells: old code opens newer data, and drops the field it does not know at its next write", () =>
  Effect.gen(function* () {
    const filename = file("old-new");
    yield* Effect.scoped(Effect.flatMap(Process.open(notes(New), { filename }), (p) => p.sendEncoded(save("1", { id: 1, text: "tea", tag: "home" }))));
    const p = yield* Process.open(notes(Old), { filename }); // no refusal: a cell has no version
    yield* p.sendEncoded(save("2", { id: 2, text: "milk" }));
    expect(yield* cells(p)).toEqual(['notes=[{"id":1,"text":"tea"},{"id":2,"text":"milk"}]']);
  }).pipe(Effect.scoped));

it.effect("T7b BREAKS for cells: a renamed cell starts empty, with no error", () =>
  Effect.gen(function* () {
    const filename = file("rename");
    yield* Effect.scoped(Effect.flatMap(Process.open(notes(Old), { filename }), (p) => p.sendEncoded(save("1", { id: 1, text: "tea" }))));
    const p = yield* Process.open(notes(Old, "memos"), { filename });
    yield* p.sendEncoded(save("2", { id: 2, text: "milk" }));
    expect(yield* cells(p)).toEqual(['memos=[{"id":2,"text":"milk"}]', 'notes=[{"id":1,"text":"tea"}]']);
  }).pipe(Effect.scoped));

it.effect("T7 BREAKS: an input accepted before a stop and handled by the next version is marked failed for good", () =>
  Effect.gen(function* () {
    const filename = file("pending");
    const Done = Program.event("done", {});
    const v1 = Program.make("p", { inputs: { go: Program.input(None, function* () { yield* Effect.never; }) } });
    const v2 = Program.make("p", { inputs: { go: Program.input(Schema.Struct({ why: Schema.String }), function* () { yield* say(Done, {}); }) } });
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(v1, { filename });
      yield* Effect.forkChild(p.sendEncoded({ id: "1", input: "go", payload: "{}" }));
      yield* turns;
    }));
    const p = yield* Process.open(v2, { filename });
    expect(yield* inbox(p)).toEqual(["1 failed"]);
  }).pipe(Effect.scoped));

it.effect("T7 BREAKS: a host request written by the old version is never asked and never reported by the new one", () =>
  Effect.gen(function* () {
    const filename = file("pending-ask");
    const Done = Program.event("done", {});
    let asked = 0;
    const version = (request: Schema.Codec<any, any>, run: Effect.Effect<string>, value: unknown) => {
      const host = Ask.make("host", { request, answer: Schema.String, run: () => Effect.andThen(Effect.sync(() => void asked++), run) });
      return Program.make("p", {
        asks: [host],
        inputs: { go: Program.input(None, function* () { yield* host.ask(value); }), [host.answered]: host.onAnswer(function* () { yield* say(Done, {}); }) },
      });
    };
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(version(None, Effect.never, {}), { filename });
      yield* p.sendEncoded({ id: "1", input: "go", payload: "{}" });
      yield* turns;
    }));
    expect(asked).toBe(1);
    const p = yield* Process.open(version(Schema.Struct({ folder: Schema.String }), Effect.succeed("x"), { folder: "src" }), { filename });
    yield* p.settled; // it says all is settled
    expect(asked).toBe(1);
    expect(yield* rows(p, "SELECT state FROM kalfa_ask")).toEqual([{ state: "pending" }]);
    expect(yield* said(p)).toEqual([]);
  }).pipe(Effect.scoped));

it.effect("T8 BREAKS: a parameterized library with one fixed name, as Sequence has, starts only its first fiber", () =>
  Effect.gen(function* () {
    const beats: Array<string> = [];
    const make = (which: string): Library => ({ name: "heartbeat", background: () => Effect.sync(() => void beats.push(which)) });
    yield* Process.open(Program.make("p", { uses: [make("a"), make("b")], inputs: {} }), { filename: file("fibers") });
    yield* turns;
    expect(beats).toEqual(["a"]);
  }).pipe(Effect.scoped));

it.effect("T8 BREAKS: libraries `a/b` and `a-b` share one migration table, and the second one's tables are never made", () =>
  Effect.gen(function* () {
    const library = (name: string, table: string): Library => ({ name, migrations: { "0001_x": sqlText(`CREATE TABLE ${table} (n INTEGER)`) } });
    const p = yield* Process.open(Program.make("p", { uses: [library("a/b", "one"), library("a-b", "two")], inputs: {} }), { filename: file("names") });
    expect(yield* rows(p, "SELECT name FROM sqlite_master WHERE name IN ('one', 'two')")).toEqual([{ name: "one" }]);
  }).pipe(Effect.scoped));

it.effect("T8 BREAKS: two libraries that both bring an input of one name: the last spread wins, in types and at run time", () =>
  Effect.gen(function* () {
    const ran: Array<string> = [];
    const library = (which: string) => ({ clear: Program.input(None, function* () { yield* Effect.sync(() => void ran.push(which)); }) });
    const p = yield* Process.open(Program.make("p", { inputs: { ...library("cache"), ...library("notes") } }), { filename: file("inputs") });
    yield* p.send({ id: "1", input: "clear", payload: {} });
    expect(ran).toEqual(["notes"]);
  }).pipe(Effect.scoped));

it.effect("Pattern 1 in its sharp form: a program cell and a library cell of one name, with no error at open", () =>
  Effect.gen(function* () {
    const mine = Cell.make("count", Schema.Int, { initial: 0 });
    const theirs = Cell.make("count", Schema.Int, { initial: 100 });
    const p = yield* Process.open(Program.make("p", { inputs: { go: Program.input(None, function* () { yield* Cell.set(mine, 1); }) } }), { filename: file("cell") });
    expect(yield* p.query(Cell.get(theirs))).toBe(100);
    yield* p.send({ id: "1", input: "go", payload: {} });
    expect(yield* p.query(Cell.get(theirs))).toBe(1);
  }).pipe(Effect.scoped));
