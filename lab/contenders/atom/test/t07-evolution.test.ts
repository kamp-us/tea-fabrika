import { it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import { Notes, notes } from "../programs/notes.ts";
import { life, makeDisk } from "./harness.ts";

const Nothing = Schema.TaggedStruct("nothing", {});
const empty = Schema.Struct({});

// Version 1 wrote this, with the real Notes program.
const seed = (disk: ReturnType<typeof makeDisk>) =>
  life(
    disk,
    Effect.gen(function* () {
      const process = yield* Process.open(Notes, "a");
      yield* process.send("save", { text: "tea" });
      yield* process.send("save", { text: "milk" });
    }),
  );

it.effect("T7a Note gains a field: the schema gives old notes a default. No copy step", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* seed(disk);
    const Note2 = Schema.Struct({
      id: Schema.Int,
      text: Schema.String,
      archived: Schema.Boolean,
      pinned: Schema.Boolean.pipe(Schema.optional, Schema.withDecodingDefault(Effect.succeed(false))),
    });
    const notes2 = Atom.make<ReadonlyArray<typeof Note2.Type>>([]).pipe(
      Atom.serializable({ key: "notes", schema: Schema.Array(Note2) }),
    );
    const v2 = Process.make("notes", {
      events: Nothing,
      inputs: { pin: Process.input(empty, () => Atom.update(notes2, (all) => all.map((note) => ({ ...note, pinned: note.id === 1 })))) },
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(v2, "a");
        expect(process.get(notes2).map((note) => note.pinned)).toEqual([false, false]);
        yield* process.send("pin", {});
        expect(process.get(notes2).map((note) => note.pinned)).toEqual([true, false]);
      }),
    );
  }),
);

it.effect("T7b a state gets a new name, T7c a list becomes a map by id: a new atom that starts from the old one", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* seed(disk);
    const Note = Notes.inputs.archive.schema; // any schema would do here
    void Note;
    const ById = Schema.Record(Schema.String, Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean }));
    // The whole migration: the new state reads the old one until it is first saved under its own key.
    const byId = Atom.writable(
      (get) => Object.fromEntries(get(notes).map((note) => [String(note.id), note])) as typeof ById.Type,
      (ctx, value: typeof ById.Type) => ctx.setSelf(value),
    ).pipe(Atom.serializable({ key: "notes/by-id", schema: ById }));
    const v2 = Process.make("notes", {
      events: Nothing,
      inputs: {
        rename: Process.input(Schema.Struct({ id: Schema.Int, text: Schema.String }), ({ id, text }) =>
          Atom.update(byId, (all) => ({ ...all, [String(id)]: { ...all[String(id)]!, text } })),
        ),
      },
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(v2, "a");
        expect(Object.keys(process.get(byId))).toEqual(["1", "2"]); // read through, nothing saved yet
        yield* process.send("rename", { id: 2, text: "oat milk" });
        expect(process.get(byId)["2"]?.text).toBe("oat milk");
      }),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(v2, "a");
        expect(process.get(byId)["2"]?.text).toBe("oat milk"); // its own key now holds it
        expect(process.get(byId)["1"]?.text).toBe("tea");
        // T7d: the old state is still in the store. Nothing reads it, nothing removes it, nothing complains.
        expect(process.get(notes).map((note) => note.text)).toEqual(["tea", "milk"]);
      }),
    );
  }),
);

it.effect("T7e old code meets new data: a step that touches it fails with a typed error and saves nothing", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    // "New" code saved notes as a map under the key "notes". Then the old Notes program is started on it.
    const asMap = Atom.make<Record<string, string>>({}).pipe(
      Atom.serializable({ key: "notes", schema: Schema.Record(Schema.String, Schema.String) }),
    );
    const newer = Process.make("notes", {
      events: Nothing,
      inputs: { put: Process.input(empty, () => Atom.set(asMap, { "1": "tea" })) },
    });
    yield* life(disk, Effect.flatMap(Process.open(newer, "a"), (process) => process.send("put", {})));
    const bytes = new Map(disk.bytes);
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const saved = yield* Effect.exit(process.send("save", { text: "x" }));
        expect(Exit.isFailure(saved) && String(saved.cause)).toContain("StateUnreadable");
        const found = yield* Effect.exit(process.send("find", { text: "" })); // a step that only reads fails too
        expect(Exit.isFailure(found) && String(found.cause)).toContain("StateUnreadable");
        expect(disk.bytes).toEqual(bytes);
        // BREAKS on the read side: outside a step the kernel has no check, and upstream gives the default.
        expect(process.get(notes)).toEqual([]);
      }),
    );
  }),
);

it("T7e COUNTEREXAMPLE without the kernel: upstream drops a value it cannot decode and uses the default", () => {
  const registry = AtomRegistry.make();
  registry.setSerializable("notes", { "1": "tea" }); // new data
  expect(registry.get(notes)).toEqual([]); // old code sees "no notes" and would save over the real ones
});

it.effect("T7f Notes becomes a new version: v2 opens v1's records as they are. There is no copy step to write", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* seed(disk);
    const before = new Map(disk.bytes);
    const stars = Atom.make<ReadonlyArray<number>>([]).pipe(
      Atom.serializable({ key: "notes/stars", schema: Schema.Array(Schema.Int) }),
    );
    const v2 = Process.make("notes", {
      events: Notes.events,
      inputs: { ...Notes.inputs, star: Process.input(Schema.Struct({ id: Schema.Int }), ({ id }) => Atom.update(stars, (all) => [...all, id])) },
    });
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(v2, "a");
        yield* process.send("star", { id: 2 });
        expect((yield* process.send("save", { text: "three" })).events).toMatchObject([{ note: { id: 3 } }]);
        expect(process.get(stars)).toEqual([2]);
      }),
    );
    for (const [key, value] of before) expect(disk.bytes.get(key)).toBe(value); // v1's records were not rewritten
  }),
);
