// T8. Identity is a name in the database: a table name, a cell name, a row key. Never a position.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { Cell, type Library, OpenFailed, Process, Program, say } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import { tempFile } from "./support.ts";

const Got = Program.event("got", { a: Schema.Int, b: Schema.Int });
const Nothing = Schema.Struct({});

it.effect("T8: one library used twice: two sequences do not share a counter", () =>
  Effect.gen(function* () {
    const a = Sequence.make("a");
    const b = Sequence.make("b");
    const Two = Program.make("two", {
      uses: [a, b],
      inputs: {
        both: Program.input(Nothing, function* () {
          yield* a.next;
          yield* say(Got, { a: yield* a.next, b: yield* b.next });
        }),
      },
    });
    const two = yield* Process.open(Two, { filename: tempFile("twice") });
    expect(yield* two.send({ id: "1", input: "both", payload: {} })).toEqual([{ event: "got", payload: { a: 2, b: 1 } }]);
  }).pipe(Effect.scoped),
);

it.effect("T8: two libraries that picked the same table name, or the same library name: the open fails, loudly", () =>
  Effect.gen(function* () {
    const create = (table: string) => SqlClient.SqlClient.use((sql) => sql.unsafe(`CREATE TABLE ${table} (n INTEGER)`));
    const one: Library = { name: "one", migrations: { "0001_counter": create("counter") } };
    const other: Library = { name: "other", migrations: { "0001_counter": create("counter") } };
    const sameTable = yield* Effect.flip(
      Process.open(Program.make("p", { uses: [one, other], inputs: {} }), { filename: tempFile("same-table") }),
    );
    expect(sameTable).toBeInstanceOf(OpenFailed);
    const impostor: Library = { name: "one", migrations: { "0001_counter": create("mine") } };
    const sameName = yield* Effect.flip(
      Process.open(Program.make("p", { uses: [one, impostor], inputs: {} }), { filename: tempFile("same-name") }),
    );
    expect((sameName as OpenFailed).reason).toContain('both named "one"');
  }).pipe(Effect.scoped),
);

it.effect("T8 breaks: two libraries that picked the same cell name share the cell, silently, if the schemas agree", () =>
  Effect.gen(function* () {
    const mine = Cell.make("count", Schema.Int, { initial: 0 }); // library one
    const yours = Cell.make("count", Schema.Int, { initial: 0 }); // library two, written by someone else
    const theirs = Cell.make("count", Schema.String, { initial: "" }); // library three: same name, another type
    const Clash = Program.make("clash", {
      inputs: {
        both: Program.input(Nothing, function* () {
          yield* Cell.update(mine, (n) => n + 1);
          yield* say(Got, { a: yield* Cell.get(mine), b: yield* Cell.update(yours, (n) => n + 1) });
        }),
        typed: Program.input(Nothing, function* () {
          yield* Cell.get(theirs);
        }),
      },
    });
    const clash = yield* Process.open(Clash, { filename: tempFile("clash") });
    // Each library thinks it counted to 1. One sees 2.
    expect(yield* clash.send({ id: "1", input: "both", payload: {} })).toEqual([{ event: "got", payload: { a: 1, b: 2 } }]);
    // With different schemas the clash is at least seen: the read fails to decode, and the step fails whole.
    expect((yield* Effect.flip(clash.send({ id: "2", input: "typed", payload: {} })))._tag).toBe("StepFailed");
  }).pipe(Effect.scoped),
);

it.effect("T8: declarations reordered, a state used only in a branch, a state per key made in a loop", () =>
  Effect.gen(function* () {
    const filename = tempFile("order");
    const a = Sequence.make("a");
    const b = Sequence.make("b");
    const rare = Cell.make("rare", Schema.Int, { initial: 0 });
    const perPath = (path: string) => Cell.make(`seen/${path}`, Schema.Int, { initial: 0 });
    const Seen = Program.event("seen", { counts: Schema.Array(Schema.Int), rare: Schema.Int });
    const both = Program.input(Nothing, function* () {
      yield* say(Got, { a: yield* a.next, b: yield* b.next });
    });
    const paths = Program.input(Schema.Struct({ paths: Schema.Array(Schema.String), odd: Schema.Boolean }), function* (p) {
      const counts: Array<number> = [];
      for (const path of p.paths) counts.push(yield* Cell.update(perPath(path), (n) => n + 1)); // made in a loop
      if (p.odd) yield* Cell.update(rare, (n) => n + 1); // used only in this branch
      yield* say(Seen, { counts, rare: yield* Cell.get(rare) });
    });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* Process.open(Program.make("p", { uses: [a, b], inputs: { both, paths } }), { filename });
        yield* p.send({ id: "1", input: "both", payload: {} });
        yield* p.send({ id: "2", input: "paths", payload: { paths: ["x", "y"], odd: false } });
      }),
    );
    // The same program with everything declared in the other order.
    const p = yield* Process.open(Program.make("p", { uses: [b, a], inputs: { paths, both } }), { filename });
    expect(yield* p.send({ id: "3", input: "both", payload: {} })).toEqual([{ event: "got", payload: { a: 2, b: 2 } }]);
    expect(yield* p.send({ id: "4", input: "paths", payload: { paths: ["y", "z", "y"], odd: true } })).toEqual([
      { event: "seen", payload: { counts: [2, 1, 3], rare: 1 } },
    ]);
  }).pipe(Effect.scoped),
);
