/** Cross-checks that the study's chiefs asked for. "holds" and "SHOWS" say which way each one went. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { Command, Connection, Process, Program } from "../../../candidates/record/program/index.ts";
import { Brief, BriefImpl } from "../../../candidates/record/programs/Brief.ts";
import { NotesImpl } from "../../../candidates/record/programs/Notes.ts";
import { State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet, said } from "../kit.ts";

const about = (brief: Process.Process<typeof Brief, any>, change: string) =>
  Effect.map(brief.send("changed", { path: "a.ts", change }), ([event]) => [event!._tag, ((event as any).notes ?? []).map((note: any) => note.text)]);
const world = Effect.gen(function* () {
  const notes = yield* Process.make(NotesImpl, { id: "notes" });
  const brief = yield* Process.make(BriefImpl, { id: "brief" });
  yield* Connection.make(notes, brief, { found: "heard" });
  yield* notes.send("save", { text: "see a.ts" });
  yield* notes.send("save", { text: "also a.ts" });
  yield* notes.send("find", { text: "" });
  yield* quiet;
  return { notes, brief };
});

it.effect("B1 holds: a filtered `find` leaves Brief's view as it was", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const { brief, notes } = yield* world;
    yield* notes.send("find", { text: "also" });
    yield* quiet;
    expect(yield* about(brief, "1")).toEqual(["matched", ["see a.ts", "also a.ts"]]);
  })));

it.effect("B2 SHOWS: Brief learns of no save, archive or undo by itself. The caller must send `find` with empty text after each", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const { brief, notes } = yield* world;
    const refresh = Effect.andThen(notes.send("find", { text: "" }), quiet);
    yield* notes.send("archive", { id: 2 });
    yield* quiet;
    expect(yield* about(brief, "1")).toEqual(["matched", ["see a.ts", "also a.ts"]]); // stale: the second is put away
    yield* refresh;
    expect(yield* about(brief, "2")).toEqual(["matched", ["see a.ts"]]);
    yield* notes.send("undo", {});
    yield* quiet;
    expect(yield* about(brief, "3")).toEqual(["matched", ["see a.ts"]]); // stale again: it is back
    yield* refresh;
    expect(yield* about(brief, "4")).toEqual(["matched", ["see a.ts", "also a.ts"]]);
  })));

const texts = State.make("texts", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
class Done extends Schema.TaggedClass<Done>()("done", { run: Schema.Int }) {}
it.effect("R1 holds: a repeat of an accepted id is a second run and never a second result: no record, no event, no new request, and the first answer comes back, over a restart and from another copy", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let runs = 0;
    const asked: Array<string> = [];
    const work = Command.make("work", { payload: {}, success: Schema.Void, run: (_, { id }) => Effect.sync(() => void asked.push(id)), onSuccess: () => Effect.succeed([]) });
    // The handler answers something else at each run, on purpose.
    const impl = Program.implement(Program.make("p", { inputs: { go: { text: Schema.String } }, events: [Done] }), {
      uses: [texts, work],
      handlers: { go: ({ text }) => Effect.gen(function* () { const run = ++runs; yield* State.update(texts, (all) => [...all, `${text} ${run}`]); yield* Command.request(work, {}); return new Done({ run }); }) },
    });
    const go = (p: any, id?: string) => p.send("go", { text: "tea" }, { id }) as Effect.Effect<ReadonlyArray<any>>;
    const check = Effect.gen(function* () {
      const one = yield* Process.make(impl, { id: "p" }), two = yield* Process.make(impl, { id: "p" });
      for (const copy of [one, two, one]) expect(yield* go(copy, "m1")).toMatchObject([{ run: 1 }]);
      yield* Effect.all([go(one, "m1"), go(two, "m1"), go(one, "m1")], { concurrency: "unbounded" });
      yield* quiet;
      return one;
    });
    yield* life(disk, check);
    yield* life(disk, Effect.gen(function* () {
      const p = yield* check;
      expect([(yield* said(p)).length, yield* p.query(State.get(texts)), new Set(asked).size]).toEqual([1, ["tea 1"], 1]);
      expect(asked.length).toBeLessThanOrEqual(2); // one request, and each of the two live copies may run it: not the repeat's doing
      expect(runs).toBeGreaterThan(5);
      // A person who tries again on purpose sends another id, or none. That is a second result.
      yield* go(p, "m2");
      yield* go(p);
      expect((yield* said(p)).length).toBe(3);
    }));
  }));

class No extends Schema.TaggedError<No>()("No", {}) {}
it.effect("R2 SHOWS: an id whose first try was refused with a typed error is not spent: a transport's late copy may be accepted after the sender was told no", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const impl = Program.implement(Program.make("p", { inputs: { open: {}, take: {} }, error: No }), {
      uses: [texts],
      handlers: { open: () => Effect.as(State.set(texts, ["open"]), []), take: () => Effect.flatMap(State.get(texts), (all) => (all.length === 0 ? Effect.fail(new No()) : Effect.as(State.set(texts, [...all, "taken"]), []))) },
    });
    const p = yield* Process.make(impl, { id: "p" });
    yield* Effect.flip(p.send("take", {}, { id: "m1" }));
    yield* p.send("open", {});
    yield* p.send("take", {}, { id: "m1" });
    expect(yield* p.query(State.get(texts))).toEqual(["open", "taken"]);
  })));

it.effect("K1 holds: a waiting command is saved as data. A restart with a handler that would ask otherwise runs the old request, with its old arguments and id. K2 SHOWS: what `run` closes over is the new code's", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const seen: Array<ReadonlyArray<unknown>> = [];
    const make = (folder: string, city: string, answer: Effect.Effect<void>) => {
      const work = Command.make("work", { payload: { city: Schema.String }, success: Schema.Void, run: (payload, { id }) => Effect.andThen(Effect.sync(() => void seen.push([payload.city, folder, id])), answer), onSuccess: () => Effect.succeed([]) });
      return Program.implement(Program.make("p", { inputs: { go: {} } }), { uses: [work], handlers: { go: () => Effect.as(Command.request(work, { city }), []) } });
    };
    yield* life(disk, Effect.gen(function* () {
      yield* (yield* Process.make(make("src", "Izmir", Effect.never), { id: "p" })).send("go", {});
      yield* quiet;
    }));
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(make("lib", "Van", Effect.void), { id: "p" });
      yield* quiet;
      expect(yield* p.waiting).toEqual([]);
    }));
    expect(seen.map(([city, folder]) => [city, folder])).toEqual([["Izmir", "src"], ["Izmir", "lib"]]);
    expect(seen[0]![2]).toBe(seen[1]![2]);
  }));

it.effect("K3 SHOWS: a waiting command whose payload gained a needed field stops the start, and says so", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const make = (payload: any) => {
      const work = Command.make("work", { payload, success: Schema.Void, run: () => Effect.never, onSuccess: () => Effect.succeed([]) });
      return Program.implement(Program.make("p", { inputs: { go: {} } }), { uses: [work], handlers: { go: () => Effect.as(Command.request(work, { city: "Van" } as any), []) } } as any) as any;
    };
    yield* life(disk, Effect.flatMap(Process.make(make({ city: Schema.String }), { id: "p" }) as any, (p: any) => p.send("go", {})) as any);
    expect(yield* Effect.flip(life(disk, Process.make(make({ city: Schema.String, day: Schema.String }), { id: "p" }) as any) as any)).toMatchObject({ _tag: "Refused", reason: "unreadable" });
  }) as any);

it.effect("K4 holds: one undo takes back an input with the answer it caused, also when a later input stands between on another state", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const undo = Undo.make("u");
    const [title, other] = [State.make("title", { schema: Schema.String }), State.make("other", { schema: Schema.String })];
    const ask = Command.make("ask", { payload: {}, success: Schema.String, run: () => Effect.as(Effect.sleep("10 seconds"), "a title"), onSuccess: (text) => Effect.as(State.set(title, text), []) });
    const impl = Program.implement(Program.make("p", { inputs: { save: {}, note: {} } }).pipe(Program.include(Undo.Protocol)), {
      uses: [texts, title, other, ask, undo],
      handlers: { save: () => Effect.as(Effect.andThen(State.set(texts, ["tea"]), Command.request(ask, {})), []), note: () => Effect.as(State.set(other, "x"), []), ...undo.handlers },
    });
    const p = yield* Process.make(impl, { id: "p" });
    yield* p.send("save", {});
    yield* p.send("note", {});
    yield* TestClock.adjust("11 seconds");
    yield* quiet;
    const see = p.query(Effect.all([State.get(texts), State.get(title), State.get(other)]));
    expect(yield* see).toEqual([["tea"], "a title", "x"]);
    expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "undone", input: "note" }]); // the person's last act, not the answer
    expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "undone", input: "save" }]);
    expect(yield* see).toEqual([[], undefined, undefined]);
  })));


class Kept extends Schema.TaggedClass<Kept>()("kept", { all: Schema.Array(Schema.String) }) {}
it.effect("B3 holds: a program that says the whole active set after each change, undo and redo included, needs no refresh. The library's handler can be wrapped", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const undo = Undo.make("u");
    const tell = Effect.map(State.get(texts), (all) => new Kept({ all }));
    const then = <A, R>(first: () => Effect.Effect<A, never, R>) => () => Effect.gen(function* () { const said = yield* first(); return [said, yield* tell] as const; });
    const impl = Program.implement(Program.make("n", { inputs: { save: { text: Schema.String } }, events: [Kept] }).pipe(Program.include(Undo.Protocol)), {
      uses: [texts, undo],
      handlers: { save: ({ text }) => Effect.andThen(State.update(texts, (all) => [...all, text]), tell), undo: then(undo.handlers.undo), redo: then(undo.handlers.redo) },
    });
    const view = State.make("view", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const reader = Program.implement(Program.make("r", { inputs: { kept: { all: Schema.Array(Schema.String) } } }), { uses: [view], handlers: { kept: ({ all }) => Effect.as(State.set(view, all), []) } });
    const notes = yield* Process.make(impl, { id: "n" }), brief = yield* Process.make(reader, { id: "r" });
    yield* Connection.make(notes, brief, { kept: "kept" });
    const seen: Array<ReadonlyArray<string>> = [];
    for (const step of [notes.send("save", { text: "a" }), notes.send("save", { text: "b" }), notes.send("undo", {}), notes.send("redo", {})]) {
      yield* step;
      yield* quiet;
      seen.push(yield* brief.query(State.get(view)));
    }
    expect(seen).toEqual([["a"], ["a", "b"], ["a"], ["a", "b"]]);
  })));
