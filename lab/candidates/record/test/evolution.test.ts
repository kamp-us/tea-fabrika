/** Code that changes under saved data. Nothing here asks the author to remember a number. */
import { it } from "@effect/vitest";
import { Effect, Schema, SchemaTransformation, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import * as Every from "../lib/Every.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Process, Program } from "../program/index.ts";
import { Journal, State, Store } from "../state/index.ts";
import { life, quiet } from "./kit.ts";

class Said extends Schema.TaggedClass<Said>()("said", { n: Schema.Int }) {}
const V1 = Schema.Struct({ id: Schema.Int, text: Schema.String });
const V2 = Schema.Struct({ ...V1.fields, pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))) });
const notes1 = State.make("notes", { schema: Schema.Array(V1), defaultValue: () => [] });
const notes2 = State.make("notes", { schema: Schema.Array(V2), defaultValue: () => [] });

/** One life of code over a disk. */
const run = <const S extends ReadonlyArray<State.Source>, A, E>(
  disk: Store.Disk,
  states: S,
  body: (journal: Journal.Journal<State.NamesOf<S[number]>>) => Effect.Effect<A, E>,
  options: Pick<Journal.Options<S>, "renamed" | "retired"> = {},
) => life(disk, Effect.flatMap(Journal.open("j", { states, ...options }), body));
const fromNotes = { renamed: { notes: "entries" } } as const;
const refused = (reason: string, name: string) => ({ _tag: "Refused", reason, name });

const seeded = Effect.gen(function* () {
  const disk = new Store.Disk();
  yield* run(disk, [notes1], (journal) => journal.step(State.set(notes1, [{ id: 1, text: "tea" }])));
  return disk;
});

describe("states", () => {
  it.effect("T7a a field is added, with a default for old data", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      expect(yield* run(disk, [notes2], (journal) => journal.query(State.get(notes2)))).toEqual([{ id: 1, text: "tea", pinned: false }]);
    }));

  it.effect("T7e old code meets the new field: it is refused before its first step, and nothing is dropped", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      yield* run(disk, [notes2], (journal) => journal.step(State.update(notes2, (all) => all.map((note) => ({ ...note, pinned: true })))));
      const before = JSON.stringify([...disk.records]);
      const error = yield* Effect.flip(run(disk, [notes1], (journal) => journal.step(State.update(notes1, (all) => all))));
      expect(error).toMatchObject(refused("would-drop", "notes"));
      expect(String(error.message)).toContain("pinned");
      expect(JSON.stringify([...disk.records])).toBe(before);
    }));

  it.effect("T7e old code that is still running is refused at its next step, and at its next look", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      yield* run(disk, [notes1], (old) =>
        Effect.gen(function* () {
          yield* run(disk, [notes2], (journal) => journal.step(State.update(notes2, (all) => all.map((note) => ({ ...note, pinned: true })))));
          expect(yield* Effect.flip(old.step(State.update(notes1, (all) => [...all, { id: 2, text: "milk" }])))).toMatchObject(refused("would-drop", "notes"));
          expect(yield* Effect.flip(old.query(State.get(notes1)))).toMatchObject(refused("would-drop", "notes"));
        }));
    }));

  it.effect("T7b a state that is renamed and says so keeps its value; one that forgets is refused, not empty", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const forgot = State.make("entries", { schema: Schema.Array(V1), defaultValue: () => [] });
      const entries = State.make("entries", { schema: Schema.Array(V1), defaultValue: () => [] });
      const error = yield* Effect.flip(run(disk, [forgot], (journal) => journal.query(State.get(forgot))));
      expect(error).toMatchObject(refused("unknown", "notes"));
      expect(String(error.message)).toContain('renamed: { "notes": ');
      yield* run(disk, [entries], (journal) => journal.step(State.update(entries, (all) => [...all, { id: 2, text: "milk" }])), fromNotes);
      expect((yield* run(disk, [entries], (journal) => journal.query(State.get(entries)), fromNotes)).length).toBe(2);
      // And the old code cannot go on with the old name as if nothing had been written since.
      expect(yield* Effect.flip(run(disk, [notes1], (journal) => journal.query(State.get(notes1))))).toMatchObject(refused("unknown", "entries"));
    }));

  it.effect("a rename is a fact of the journal: once a step was kept under the new name, `renamed` can go, with a snapshot or without", () =>
    Effect.gen(function* () {
      for (const snapshotEvery of [1, 1000]) {
        const disk = yield* seeded;
        const moved = State.make("entries", { schema: Schema.Array(V1), defaultValue: () => [] });
        yield* life(disk, Effect.gen(function* () {
          const journal = yield* Journal.open("j", { states: [moved], ...fromNotes, settings: { snapshotEvery } });
          yield* journal.step(State.update(moved, (all) => [...all, { id: 2, text: "milk" }]));
        }));
        expect((yield* run(disk, [moved], (journal) => journal.query(State.get(moved)))).length).toBe(2);
        // The old name is free again, and another state may take it.
        const notes = State.make("notes", { schema: Schema.String, defaultValue: () => "" });
        yield* run(disk, [moved, notes], (journal) => journal.step(State.set(notes, "new")));
        expect(yield* run(disk, [moved, notes], (journal) => journal.query(Effect.all([State.get(notes), Effect.map(State.get(moved), (all) => all.length)])))).toEqual(["new", 2]);
      }
    }));

  it.effect("a live old copy is refused when the new code kept a rename in a step that never touched that state", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const other = State.make("other", { schema: Schema.Int, defaultValue: () => 0 });
      const moving = State.make("entries", { schema: Schema.Array(V1), defaultValue: () => [] });
      yield* run(disk, [notes1, other], (old) =>
        Effect.gen(function* () {
          yield* run(disk, [moving, other], (journal) => journal.step(State.set(other, 1)), fromNotes);
          expect(yield* Effect.flip(old.query(State.get(notes1)))).toMatchObject(refused("unknown", "entries"));
        }));
    }));

  it.effect("a snapshot older than the last change of shape is no reason to refuse", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const both = State.make("doc", { schema: Schema.Union([Schema.Int, Schema.String]), defaultValue: () => "" });
      const text = State.make("doc", { schema: Schema.String, defaultValue: () => "" });
      yield* life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("j", { states: [both], settings: { snapshotEvery: 2 } });
        for (const value of [1, 2, "three"]) yield* journal.step(State.set(both, value));
      }));
      expect(yield* run(disk, [text], (journal) => journal.query(State.get(text)))).toBe("three");
    }));

  it.effect("tx finding 1: a failed first step after a rename loses nothing", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const entries = State.make("entries", { schema: Schema.Array(V1), defaultValue: () => [] });
      yield* run(disk, [entries], (journal) =>
        Effect.gen(function* () {
          yield* Effect.exit(journal.step(Effect.andThen(State.get(entries), Effect.fail("not allowed"))));
          yield* journal.step(State.update(entries, (all) => [...all, { id: 2, text: "milk" }]));
          expect((yield* journal.query(State.get(entries))).map((note) => note.text)).toEqual(["tea", "milk"]);
        }), fromNotes);
    }));

  it.effect("tx: a family can be renamed like any other state", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const told = State.family("told", { schema: Schema.Int });
      const said = State.family("said", { schema: Schema.Int });
      yield* run(disk, [told], (journal) => journal.step(State.set(told("a"), 7)));
      expect(yield* run(disk, [said], (journal) => journal.query(State.get(said("a"))), { renamed: { told: "said" } })).toBe(7);
    }));

  it("service, tx: an old name cannot be taken by a new state while the renamed one still claims it", () => {
    const entries = State.make("entries", { schema: Schema.Array(V1) });
    expect(() => Journal.declare([entries, notes1], [], { notes: "entries" })).toThrow(/old name of the state "entries"/);
    expect(() => Journal.declare([entries], [], { notes: "entires" })).toThrow(/no state is named that/);
  });

  it.effect("T7c a list becomes a map by id, in the schema alone; old code is refused after the first write", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const Map = Schema.Record(Schema.String, V1);
      const List = Schema.Array(V1).pipe(Schema.decodeTo(Schema.toType(Map), SchemaTransformation.transform({
        decode: (list) => Object.fromEntries(list.map((note) => [String(note.id), note])),
        encode: (map) => Object.values(map),
      })));
      const byId = State.make("notes", { schema: Schema.Union([Map, List]), defaultValue: () => ({}) });
      yield* run(disk, [byId], (journal) => journal.step(State.update(byId, (all) => ({ ...all, 2: { id: 2, text: "milk" } }))));
      expect(Object.keys(yield* run(disk, [byId], (journal) => journal.query(State.get(byId))))).toEqual(["1", "2"]);
      expect(yield* Effect.flip(run(disk, [notes1], () => Effect.void))).toMatchObject(refused("unreadable", "notes"));
    }));

  it.effect("a field is renamed inside a value: a union that reads the old shape needs no version", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const Body = Schema.Struct({ id: Schema.Int, body: Schema.String });
      const Old = V1.pipe(Schema.decodeTo(Schema.toType(Body), SchemaTransformation.transform({
        decode: ({ id, text }) => ({ id, body: text }),
        encode: ({ body, id }) => ({ id, text: body }),
      })));
      const notes = State.make("notes", { schema: Schema.Array(Schema.Union([Body, Old])), defaultValue: () => [] });
      expect(yield* run(disk, [notes], (journal) => journal.query(State.get(notes)))).toEqual([{ id: 1, body: "tea" }]);
    }));

  it.effect("the key of a family changes: `start` moves the entries once, and the old family can be retired after", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const byPath = State.family("told", { schema: Schema.Int });
      const byBoth = State.family("told-by-kind", { key: Schema.Struct({ kind: Schema.String, path: Schema.String }), schema: Schema.Int });
      const P = Program.make("p", { inputs: { put: { path: Schema.String } } });
      const v1 = Program.implement(P, { uses: [byPath], handlers: { put: ({ path }) => Effect.as(State.set(byPath(path), 1), []) } });
      const handlers = { put: ({ path }: { readonly path: string }) => Effect.as(State.set(byBoth({ kind: "file", path }), 2), []) };
      const move = Effect.gen(function* () {
        for (const [path, value] of yield* State.entries(byPath)) {
          yield* State.set(byBoth({ kind: "file", path }), value);
          yield* State.remove(byPath(path));
        }
        return [];
      });
      const v2 = Program.implement(P, { uses: [byPath, byBoth], handlers, start: move });
      const v3 = Program.implement(P, { uses: [byBoth], handlers, retired: ["told"] });
      yield* life(disk, Effect.flatMap(Process.make(v1, { id: "p" }), (p) => p.send("put", { path: "a" })));
      yield* life(disk, Effect.flatMap(Process.make(v2, { id: "p" }), (p) => p.send("put", { path: "b" })));
      const seen = yield* life(disk, Effect.flatMap(Process.make(v3, { id: "p" }), (p) => p.query(State.entries(byBoth))));
      expect(seen).toEqual([[{ kind: "file", path: "a" }, 1], [{ kind: "file", path: "b" }, 2]]);
    }));

  it.effect("T7d a state is removed on purpose: say so. Its data stays, and the old code can come back", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      expect(yield* Effect.flip(run(disk, [], () => Effect.void))).toMatchObject(refused("unknown", "notes"));
      yield* run(disk, [], () => Effect.void, { retired: ["notes"] });
      expect(yield* run(disk, [notes1], (journal) => journal.query(State.get(notes1)))).toEqual([{ id: 1, text: "tea" }]);
    }));

  it.effect("a field is dropped on purpose, or a value gets a new meaning: the author says once how to go on", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const Short = Schema.Array(Schema.Struct({ id: Schema.Int }));
      const quietly = State.make("notes", { schema: Short, defaultValue: () => [] });
      const aloud = State.make("notes", { schema: Short, defaultValue: () => [], migrate: [(all: ReadonlyArray<{ id: number }>) => all.map(({ id }) => ({ id }))] });
      expect(yield* Effect.flip(run(disk, [quietly], () => Effect.void))).toMatchObject(refused("would-drop", "notes"));
      yield* run(disk, [aloud], (journal) => journal.step(State.update(aloud, (all) => [...all, { id: 2 }])));
      const same = State.make("notes", { schema: Short, defaultValue: () => [] });
      expect(yield* Effect.flip(run(disk, [same], () => Effect.void))).toMatchObject(refused("newer", "notes"));
    }));

  it.effect("what a state held on the way may be of any age: only what it holds now must be read", () =>
    Effect.gen(function* () {
      const disk = yield* seeded;
      const wide = State.make("notes", { schema: Schema.Union([Schema.Array(V1), Schema.String]), defaultValue: () => "" });
      const text = State.make("notes", { schema: Schema.String, defaultValue: () => "" });
      yield* run(disk, [wide], (journal) => journal.step(State.set(wide, "one text")));
      expect(yield* run(disk, [text], (journal) => journal.query(State.get(text)))).toBe("one text");
    }));

  it.effect("ideal change 4: a library instance gets a better name, with its state and its command: no id twice, no second clock", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const Ids = Program.make("ids", { inputs: { next: {} }, events: [Said] });
      const make = <const Name extends string>(name: Name, renamed: Record<string, any> = {}) => {
        const ids = Sequence.make(name);
        const next = Effect.map(Sequence.next(ids), (n) => new Said({ n }));
        return Program.implement(Ids, { uses: [ids, Every.make(name, "1 minute", next)], handlers: { next: () => next }, renamed });
      };
      const said = (impl: Program.Implementation<typeof Ids, any, never>, minutes: number) =>
        life(disk, Effect.gen(function* () {
          const process = yield* Process.make(impl, { id: "p" });
          yield* quiet;
          for (let n = 0; n < minutes; n++) yield* Effect.andThen(TestClock.adjust("1 minute"), quiet);
          return (yield* Stream.runCollect(process.events())).map(({ event }) => (event as Said).n);
        }));
      expect(yield* said(make("ids"), 1)).toEqual([1, 2]);
      expect(yield* Effect.flip(said(make("better"), 0))).toMatchObject({ _tag: "Refused", reason: "unknown" });
      const renamed = { "Sequence/ids": "Sequence/better", "Every/ids": "Every/better" };
      expect(yield* said(make("better", renamed), 2)).toEqual([1, 2, 3, 4]);
      expect(yield* said(make("better", renamed), 1)).toEqual([1, 2, 3, 4, 5]);
    }));
});

class Spoke extends Schema.TaggedClass<Spoke>()("spoke", { n: Schema.Int }) {}
const talker = <E extends typeof Said | typeof Spoke>(Event: E, renamedEvents?: Record<string, "spoke">) =>
  Program.implement(Program.make("talker", { inputs: { say: { n: Schema.Int } }, events: [Event], ...(renamedEvents ? { renamedEvents: renamedEvents as any } : {}) }), {
    uses: [],
    handlers: { say: ({ n }: { n: number }) => Effect.succeed(new Event({ n }) as any) },
  });

describe("events and requests that were kept", () => {
  it.effect("atom, service, eventlog: a renamed event is one value a reader can see, and the rest of the stream lives", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      yield* life(disk, Effect.flatMap(Process.make(talker(Said), { id: "t" }), (talks) => talks.send("say", { n: 1 }, { id: "m1" })));
      const seen = (impl: ReturnType<typeof talker<typeof Spoke>>) =>
        life(disk, Effect.gen(function* () {
          const talks = yield* Process.make(impl, { id: "t" });
          const again = yield* Effect.exit(talks.send("say", { n: 1 }, { id: "m1" }));
          yield* talks.send("say", { n: 2 }, { id: "m2" });
          return [again._tag, (yield* Stream.runCollect(talks.events())).map(({ event }) => event._tag)];
        }));
      expect(yield* seen(talker(Spoke))).toEqual(["Failure", ["UnreadableEvent", "spoke"]]);
      expect(yield* seen(talker(Spoke, { said: "spoke" }))).toEqual(["Success", ["spoke", "spoke"]]);
    }));

  it.effect("sql, service, workflow: a request of the old version is refused by name at the start, never forgotten", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const Asks = Program.make("asks", { inputs: { go: {} }, events: [Said] });
      const impl = (name: string, retired?: ReadonlyArray<string>) => {
        const fetch = Command.make(name, { payload: {}, success: Schema.Int, run: () => Effect.never, onSuccess: (n) => Effect.succeed(new Said({ n })) });
        return Program.implement(Asks, { uses: [fetch], handlers: { go: () => Effect.as(Command.request(fetch, {}), []) }, ...(retired ? { retired } : {}) });
      };
      yield* life(disk, Effect.flatMap(Process.make(impl("fetch"), { id: "a" }), (asks) => asks.send("go", {})));
      expect(yield* Effect.flip(life(disk, Process.make(impl("load"), { id: "a" })))).toMatchObject(refused("unknown", "fetch"));
      yield* life(disk, Effect.gen(function* () {
        const asks = yield* Process.make(impl("load", ["fetch"]), { id: "a" });
        expect(yield* asks.waiting).toEqual([]);
      }));
    }));
});

describe("undo across a change of code", () => {
  const Undoes = Program.make("n", { inputs: { add: { text: Schema.String }, fail: {} } }).pipe(Program.include(Undo.Protocol));
  const impl = (name: string, renamed: Record<string, string> = {}) => {
    const list = State.make(name, { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const undo = Undo.make("n");
    return {
      list,
      impl: Program.implement(Undoes, {
        uses: [list, undo],
        renamed,
        handlers: {
          add: ({ text }) => Effect.as(State.update(list, (all) => [...all, text]), []),
          fail: () => Effect.andThen(State.get(list), Effect.die("no")),
          ...undo.handlers,
        },
      }),
    };
  };
  for (const restart of [true, false])
    it.effect(`U-g, tx, service, atom: undo and redo across a renamed state, ${restart ? "with a restart after each step" : "with none"}`, () =>
      Effect.gen(function* () {
        const disk = new Store.Disk();
        const old = impl("notes");
        const now = impl("entries", { notes: "entries" });
        yield* life(disk, Effect.gen(function* () {
          const process = yield* Process.make(old.impl, { id: "n" });
          yield* process.send("add", { text: "one" });
          yield* process.send("add", { text: "two" });
        }));
        const seen: Array<string> = [];
        const steps = ["add", "undo", "undo", "undo", "redo", "redo", "redo"] as const;
        const take = (process: Process.Process<typeof Undoes, any>, step: (typeof steps)[number]) =>
          Effect.gen(function* () {
            yield* step === "add" ? process.send("add", { text: "three" }) : process.send(step, {});
            seen.push((yield* process.query(State.get(now.list))).join(" "));
          });
        const start = Process.make(now.impl, { id: "n" });
        if (restart) for (const step of steps) yield* life(disk, Effect.flatMap(start, (process) => take(process, step)));
        else yield* life(disk, Effect.flatMap(start, (process) => Effect.forEach(steps, (step) => take(process, step))));
        expect(seen).toEqual(["one two three", "one two", "one", "", "one", "one two", "one two three"]);
        yield* quiet;
      }));

  it.effect("atom, cluster: an undo that would bring back a shape today's code cannot read is refused, and nothing is written", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const undo = Undo.make("n");
      const make = <S extends Schema.Codec<any, any>>(schema: S, first: S["Type"]) => {
        const doc = State.make("doc", { schema, defaultValue: () => first });
        const P = Program.make("p", { inputs: { put: { json: Schema.Json } }, events: [] }).pipe(Program.include(Undo.Protocol));
        return Program.implement(P, { uses: [doc, undo], handlers: { put: ({ json }) => Effect.as(State.set(doc, json as any), []), ...undo.handlers } });
      };
      yield* life(disk, Effect.flatMap(Process.make(make(Schema.Json, 0), { id: "p" }), (p) => Effect.andThen(p.send("put", { json: 1 }), p.send("put", { json: "text" }))));
      yield* life(disk, Effect.gen(function* () {
        const p = yield* Process.make(make(Schema.String, ""), { id: "p" });
        expect(yield* p.send("undo", {})).toMatchObject([{ _tag: "cannot-undo", state: "doc", reason: "unreadable" }]);
        yield* p.send("put", { json: "still works" });
      }));
    }));
});
