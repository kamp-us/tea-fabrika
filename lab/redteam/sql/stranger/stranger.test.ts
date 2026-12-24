import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { conformance } from "../../../conformance/suite.ts";
import { Cell, Process, Program, say } from "../../../contenders/sql/kernel.ts";
import * as Undo from "../../../contenders/sql/lib/undo.ts";
import { Archived, Found, Missing, Saved } from "../../../contenders/sql/programs/notes.ts";
import { make } from "../adapter.ts";
import { Brief } from "../cells/brief.ts";
import { Watch } from "../cells/watch.ts";
import { file, rows, said, sqlText } from "../support.ts";
import * as Audit from "./audit.ts";
import * as History from "./history.ts";
import * as Limit from "./limit.ts";

const Kept = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const notesWithHistory = () => {
  const history = History.make("notes", { limit: 100 });
  const notes = history.cell("notes", Schema.Array(Kept), { initial: [] });
  const last = Cell.make("notes/last", Schema.Int, { initial: 0 }); // not made by `history`, so never undone
  return Program.make("notes", {
    inputs: {
      save: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
        const id = yield* Cell.update(last, (n) => n + 1);
        yield* notes.update((all) => [...all, { id, text, archived: false }]);
        yield* say(Saved, { note: { id, text } });
      }),
      find: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
        const all = yield* notes.get;
        yield* say(Found, { text, notes: all.filter((n) => !n.archived && n.text.includes(text)).map(({ id, text }) => ({ id, text })) });
      }),
      archive: Program.input(Schema.Struct({ id: Schema.Int }), function* ({ id }) {
        const note = (yield* notes.get).find((each) => each.id === id && !each.archived);
        if (note === undefined) return yield* say(Missing, { id });
        yield* notes.update((all) => all.map((each) => (each.id === id ? { ...each, archived: true } : each)));
        yield* say(Archived, { note: { id, text: note.text } });
      }),
      ...history.inputs,
    },
  });
};

// Undo and ids together, which no choice of tables gives a program made of cells: C1 to C6 with undo on.
conformance(make("history", { notes: notesWithHistory(), found: Found, brief: Brief, watch: Watch }), { seeds: 6 });

it.effect("history: an old image goes back through today's Schema, so undo works across an upgrade", () =>
  Effect.gen(function* () {
    const filename = file("history-upgrade");
    const program = (schema: Schema.Codec<any, any>, value: unknown) => {
      const history = History.make("h", { limit: 10 });
      const cell = history.cell("note", Schema.NullOr(schema), { initial: null });
      return { cell, program: Program.make("p", { inputs: { put: Program.input(Schema.Struct({}), function* () { yield* cell.update(() => value); }), ...history.inputs } }) };
    };
    const v1 = program(Schema.Struct({ text: Schema.String }), { text: "tea" });
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(v1.program, { filename });
      yield* p.send({ id: "1", input: "put", payload: {} });
    }));
    const v2 = program(Schema.Struct({ text: Schema.String, tag: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) }), { text: "milk", tag: "home" });
    const p = yield* Process.open(v2.program, { filename });
    yield* p.send({ id: "2", input: "put", payload: {} });
    yield* p.send({ id: "3", input: "undo", payload: {} });
    expect(yield* rows(p, "SELECT value FROM kalfa_cell WHERE name = 'history/h/note'")).toEqual([{ value: '{"text":"tea","tag":"none"}' }]);
  }).pipe(Effect.scoped));

it.effect("limit: it composes, but a step that refuses by failing cannot also count the refusal", () =>
  Effect.gen(function* () {
    const limit = Limit.make("login", { most: 3, window: "1 minute" });
    const Locked = Program.event("locked", {});
    const program = (typed: boolean) => Program.make("login", {
      inputs: {
        login: Program.input(Schema.Struct({ password: Schema.String }), function* ({ password }) {
          if (!(yield* limit.take("ada"))) return yield* say(Locked, {});
          if (password !== "right" && typed) return yield* Effect.fail("wrong password"); // the natural way to say no
        }),
      },
    });
    const tries = (typed: boolean) =>
      Effect.gen(function* () {
        const p = yield* Process.open(program(typed), { filename: file("limit") });
        for (let i = 0; i < 10; i++) yield* Effect.exit(p.send({ id: `t${i}`, input: "login", payload: { password: "guess" } }));
        const before = (yield* said(p)).length;
        yield* TestClock.adjust("1 minute");
        yield* p.send({ id: "later", input: "login", payload: { password: "right" } });
        return [before, (yield* said(p)).length];
      });
    expect(yield* tries(false)).toEqual([7, 7]); // three tries, seven refusals, and the window opens again
    expect(yield* tries(true)).toEqual([0, 0]); // ten free guesses: each failure took its own count back
  }).pipe(Effect.scoped));

it.effect("audit: it works beside Undo, but an undo is laid to `undo` alone, and one trigger library sees the other's tables", () =>
  Effect.gen(function* () {
    const undo = Undo.make({ tables: ["note"] });
    const p = yield* Process.open(Program.make("p", {
      migrations: { "0001_note": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)") },
      uses: [undo, Audit.make({ tables: ["note"] })],
      inputs: {
        save: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) { const sql = yield* SqlClient.SqlClient; yield* sql`INSERT INTO note (text) VALUES (${text})`; }),
        ...undo.inputs,
      },
    }), { filename: file("audit") });
    yield* p.send({ id: "1", input: "save", payload: { text: "tea" } });
    yield* p.send({ id: "2", input: "undo", payload: {} });
    yield* p.send({ id: "3", input: "redo", payload: {} });
    expect(yield* rows(p, "SELECT input, op FROM audit")).toEqual([{ input: "save", op: "INSERT" }, { input: "undo", op: "DELETE" }, { input: "redo", op: "INSERT" }]);
  }).pipe(Effect.scoped));

it.effect("audit BREAKS when it is on Undo's list too: undoing a step rewrites the audit trail", () =>
  Effect.gen(function* () {
    const undo = Undo.make({ tables: ["note", "audit"] });
    const p = yield* Process.open(Program.make("p", {
      migrations: { "0001_note": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)") },
      uses: [undo, Audit.make({ tables: ["note"] })],
      inputs: { save: Program.input(Schema.Struct({}), function* () { yield* sqlText("INSERT INTO note (text) VALUES ('tea')"); }), ...undo.inputs },
    }), { filename: file("audit-undo") });
    yield* p.send({ id: "1", input: "save", payload: {} });
    yield* p.send({ id: "2", input: "undo", payload: {} });
    expect(yield* rows(p, "SELECT input, op FROM audit")).toEqual([{ input: "undo", op: "DELETE" }]); // who saved the note is gone
  }).pipe(Effect.scoped));
