// Saved data from another version, and Undo where it meets the rest of the model.
import { Effect, Exit, Schema, Stream } from "effect";
import { Atom } from "effect/reactivity";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import * as Every from "../../contenders/atom/lib/every.ts";
import * as Undo from "../../contenders/atom/lib/undo.ts";
import { ids, Note, Notes, notes, save, Saved } from "../../contenders/atom/programs/notes.ts";
import { breaks, type Disk, life, makeDisk, rest } from "./claim.ts";

const empty = Schema.Struct({});
const text = Schema.Struct({ text: Schema.String });
const seed = (disk: Disk, ...all: ReadonlyArray<string>) =>
  life(disk, Effect.flatMap(Kalfa.open(Notes, "a"), (p) => Effect.forEach(all, (each, n) => p.send("save", { text: each }, { id: `m${n}` }))));
const outcome = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit) ? "ok" : exit.cause.reasons.some((reason) => reason._tag === "Die") ? "died" : "typed error";

// ---- T7 events, which the builder's report never mentions -------------------------------------------------------------------

// Version 2 says `kept` where version 1 said `saved`.
const Kept = Schema.TaggedStruct("kept", { text: Schema.String });
const v2 = Kalfa.make("notes", {
  events: Kept,
  inputs: { save: Kalfa.input(text, (input) => Kalfa.say(Kept.make(input))) },
});

breaks("T7f: version 2 renames an event. Its own new events can no longer be read, because an old one comes first", {
  law: ["ok", ["kept"]] as readonly [string, ReadonlyArray<string>],
  observed: ["died", []],
  body: () => {
    const disk = makeDisk();
    const heard: Array<string> = [];
    return Effect.gen(function* () {
      yield* seed(disk, "tea");
      return yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(v2, "a");
          yield* p.send("save", { text: "milk" });
          const exit = yield* Effect.exit(
            p.events().pipe(Stream.runForEach((said) => Effect.sync(() => heard.push(said.event._tag))), Effect.timeoutOption(30)),
          );
          return [outcome(exit), heard] as const;
        }),
      );
    });
  },
});

breaks("T6 with T7f: an old message comes again after the upgrade. It dies instead of being known", {
  law: "ok",
  observed: "died",
  body: () => {
    const disk = makeDisk();
    return Effect.andThen(
      seed(disk, "tea"),
      life(disk, Effect.map(Effect.flatMap(Kalfa.open(v2, "a"), (p) => Effect.exit(p.send("save", { text: "tea" }, { id: "m0" }))), outcome)),
    );
  },
});

// ---- T7e old code, new data, in the common case: a field was added ---------------------------------------------------------------

breaks("T7e: old code meets a note with a field it does not know. It saves, and the field is gone from every note", {
  law: { oldCode: "typed error", pinned: [true] as ReadonlyArray<boolean> },
  observed: { oldCode: "ok", pinned: [false, false] },
  body: () => {
    const disk = makeDisk();
    const Note2 = Schema.Struct({ ...Note.fields, pinned: Schema.Boolean.pipe(Schema.optional, Schema.withDecodingDefault(Effect.succeed(false))) });
    const notes2 = Atom.make<ReadonlyArray<typeof Note2.Type>>([]).pipe(Atom.serializable({ key: "notes", schema: Schema.Array(Note2) }));
    const newer = Kalfa.make("notes", {
      events: Notes.events,
      inputs: { pin: Kalfa.input(empty, () => Atom.set(notes2, [{ id: 1, text: "tea", archived: false, pinned: true }])) },
    });
    return Effect.gen(function* () {
      yield* life(disk, Effect.flatMap(Kalfa.open(newer, "a"), (p) => p.send("pin", {})));
      const exit = yield* Effect.exit(seed(disk, "milk")); // a rollback: version 1 runs again
      const pinned = yield* life(disk, Effect.map(Kalfa.open(newer, "a"), (p) => p.get(notes2).map((note) => note.pinned === true) as ReadonlyArray<boolean>));
      return { oldCode: outcome(exit), pinned };
    });
  },
});

// ---- T7b, T7c the builder's migration atom, with company -----------------------------------------------------------------------------

const ById = Schema.Record(Schema.String, Note);
const byId = Atom.writable(
  (get) => Object.fromEntries(get(notes).map((note) => [String(note.id), note])) as typeof ById.Type,
  (ctx, value: typeof ById.Type) => ctx.setSelf(value),
).pipe(Atom.serializable({ key: "notes/by-id", schema: ById }));
const undo = Undo.make("notes/undo", { except: [ids.state] });
const migrated = Kalfa.make("notes", {
  events: Schema.Union([Saved, Undo.Undone, Undo.Redone, Undo.NothingToUndo]),
  inputs: {
    rename: Kalfa.input(Schema.Struct({ id: Schema.Int, text: Schema.String }), ({ id, text }) =>
      undo.track(Atom.update(byId, (all) => ({ ...all, [String(id)]: { ...all[String(id)]!, text } }))),
    ),
    // One handler of version 1 that nobody moved over yet.
    save: Kalfa.input(text, save),
    undo: Kalfa.input(empty, () => undo.undo(Kalfa.say)),
  },
});
const names = (all: typeof ById.Type): ReadonlyArray<string> => Object.values(all).map((note) => note.text);

breaks("T7c with T9: the first step after a migration is undone. Every note is gone, durably", {
  law: ["tea", "milk"] as ReadonlyArray<string>,
  observed: [],
  body: () => {
    const disk = makeDisk();
    return Effect.gen(function* () {
      yield* seed(disk, "tea", "milk");
      yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(migrated, "a");
          yield* p.send("rename", { id: 2, text: "oat milk" });
          yield* p.send("undo", {});
        }),
      );
      return yield* life(disk, Effect.map(Kalfa.open(migrated, "a"), (p) => names(p.get(byId))));
    });
  },
});

breaks("T7c, law 1: one leftover write to the old state takes back the new state's changes in memory, and not on disk", {
  law: { live: ["tea", "oat milk"] as ReadonlyArray<string>, afterRestart: ["tea", "oat milk"] as ReadonlyArray<string> },
  observed: { live: ["tea", "milk", "bread"], afterRestart: ["tea", "oat milk"] },
  body: () => {
    const disk = makeDisk();
    return Effect.gen(function* () {
      yield* seed(disk, "tea", "milk");
      const live = yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(migrated, "a");
          p.get(byId); // a page is open
          yield* p.send("rename", { id: 2, text: "oat milk" });
          yield* p.send("save", { text: "bread" });
          return names(p.get(byId));
        }),
      );
      return { live, afterRestart: yield* life(disk, Effect.map(Kalfa.open(migrated, "a"), (p) => names(p.get(byId)))) };
    });
  },
});

breaks("T7 with T9: an undo entry from before a change of shape puts the old shape back. The state can never be read again", {
  law: "ok",
  observed: "typed error",
  body: () => {
    const disk = makeDisk();
    const level1 = Atom.make("low").pipe(Atom.serializable({ key: "level", schema: Schema.String }));
    // Version 2 reads both shapes' key, but its own saved shape is a number. The upgrade step below writes it.
    const level2 = Atom.make(0).pipe(Atom.serializable({ key: "level", schema: Schema.Int }));
    const program = (inputs: Record<string, Kalfa.Input<any, never, any>>) =>
      Kalfa.make("p", { events: Schema.Union([Undo.Undone, Undo.Redone, Undo.NothingToUndo]), inputs });
    const level = Undo.make("level/undo");
    return Effect.gen(function* () {
      yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program({}), "a");
          yield* p.step(level.track(Atom.set(level1, "high")));
          yield* p.step(level.track(Atom.set(level1, "top")));
        }),
      );
      // The upgrade, done by hand: replace the value on disk, as a copy step would.
      const last = JSON.parse(disk.bytes.get("p/a/step/2")!);
      last.changes = last.changes.map(([key, value]: [string, unknown]) => (key === "level" ? [key, 3] : [key, value]));
      disk.bytes.set("p/a/step/2", JSON.stringify(last));
      return yield* life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program({}), "a");
          yield* p.step(level.undo(Kalfa.say)); // succeeds: "undone"
          return outcome(yield* Effect.exit(p.step(Atom.update(level2, (n) => n + 1))));
        }),
      );
    });
  },
});

// ---- T9 on its own ---------------------------------------------------------------------------------------------------------------

const withUndo = Kalfa.make("notes", {
  events: Schema.Union([...Notes.events.members, Undo.Undone, Undo.Redone, Undo.NothingToUndo]),
  inputs: {
    save: Kalfa.input(text, (input) => undo.track(save(input))),
    import: Kalfa.input(text, save), // an input whose author did not opt in
    undo: Kalfa.input(empty, () => undo.undo(Kalfa.say)),
  },
});

breaks("T9: undo takes back a step, and with it every later change to the same state that Undo did not see", {
  law: ["imported"] as ReadonlyArray<string>,
  observed: [],
  body: () =>
    life(
      makeDisk(),
      Effect.gen(function* () {
        const p = yield* Kalfa.open(withUndo, "a");
        yield* p.send("save", { text: "typed" });
        yield* p.send("import", { text: "imported" });
        yield* p.send("undo", {}); // says `undone: notes`, and does not say that an import went with it
        return p.get(notes).map((note) => note.text);
      }),
    ),
});

breaks("T9 with T12: undo takes back Every's clock, then a restart. The timer sends a message that is already known, without end", {
  law: { ticksAfterUndo: "a few", clockMoved: true },
  observed: { ticksAfterUndo: "over 100 in 50 ms", clockMoved: false },
  body: () => {
    const nextAt = Atom.make(0).pipe(Atom.serializable({ key: "nextAt", schema: Schema.Number }));
    const last = Atom.make(0).pipe(Atom.serializable({ key: "last", schema: Schema.Number }));
    const all = Undo.make("undo");
    const program = Kalfa.make("p", {
      events: Schema.Union([Undo.Undone, Undo.Redone, Undo.NothingToUndo]),
      inputs: {
        tick: Kalfa.input(Schema.Struct({ at: Schema.Number }), ({ at }) =>
          all.track(Effect.andThen(Atom.set(last, at), Atom.set(nextAt, at + 20))),
        ),
        undo: Kalfa.input(empty, () => all.undo(Kalfa.say)),
      },
    });
    const disk = makeDisk();
    let sent = 0;
    const run = <A>(body: (p: Kalfa.Process<typeof program.events, typeof program.inputs>) => Effect.Effect<A, unknown>) =>
      life(
        disk,
        Effect.gen(function* () {
          const p = yield* Kalfa.open(program, "a");
          yield* Every.drive({ get: p.get, send: (tag, payload, options) => (sent++, p.send(tag, payload, options)) }, nextAt);
          yield* rest(5);
          return yield* body(p);
        }),
      );
    return Effect.gen(function* () {
      yield* run((p) => p.send("undo", {})); // one tick ran, and is undone
      return yield* run((p) =>
        Effect.gen(function* () {
          const before = sent;
          const clock = p.get(nextAt);
          yield* rest(50);
          return { ticksAfterUndo: sent - before > 100 ? "over 100 in 50 ms" : "a few", clockMoved: p.get(nextAt) !== clock };
        }),
      );
    });
  },
});

// ---- T8: whoever touches a shared key first decides how it is read ------------------------------------------------------------------------

breaks("T8: two libraries share a key with different types. Which one works depends on which is touched first in the step", {
  law: ["typed error", "typed error"] as ReadonlyArray<string>,
  observed: ["ok", "typed error"],
  body: () => {
    const asNumber = Atom.make(7).pipe(Atom.serializable({ key: "thing", schema: Schema.Int }));
    const asText = Atom.make("seven").pipe(Atom.serializable({ key: "thing", schema: Schema.String }));
    return life(
      makeDisk(),
      Effect.gen(function* () {
        const p = yield* Kalfa.open(Kalfa.make("p", { events: Saved, inputs: {} }), "a");
        yield* p.step(Atom.set(asNumber, 8));
        const touch = (first: Atom.Atom<any>, second: Atom.Atom<any>) =>
          Effect.map(Effect.exit(p.step(Effect.asVoid(Effect.andThen(Atom.get(first), Atom.get(second))))), outcome);
        return [yield* touch(asNumber, asText), yield* touch(asText, asNumber)];
      }),
    );
  },
});
