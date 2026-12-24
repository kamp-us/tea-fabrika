// T7. Evolution: only events are stored, so only events can go stale.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { emit, event, fold, program, read, spawn, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import { active, Notes } from "../programs/notes.ts";

/** A log written by today's Notes: three notes, n2 archived. */
const oldLog = Effect.gen(function* () {
  const d = disk();
  yield* Effect.gen(function* () {
    const notes = yield* spawn(Notes, "n");
    yield* notes.send("save", { text: "green tea" });
    yield* notes.send("save", { text: "black tea" });
    yield* notes.send("save", { text: "coffee" });
    yield* notes.send("archive", { id: "n2" });
  }).pipe(Effect.provide(layerDisk(d)));
  return d;
});

// ---- Notes, version 2. Written as a new file would be: no copy step, no migration script.
const Note2 = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  // (a) a new field. Old events have no such key: the schema fills it in on read. This is the whole upcast.
  pinned: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
});
// (b) the event has a new name. `was` keeps the old name readable.
const Kept = event("notes/kept", Note2, { was: ["notes/saved"] });
const Archived2 = event("notes/archived", Schema.Struct({ id: Schema.String }));
// (b) the state has a new name too, and (c) it is now a map by id, not a list. Neither was ever stored.
const byId = fold(
  "notes/byId",
  {} as Readonly<Record<string, typeof Note2.Type>>,
)
  .on(Kept, (notes, note) => ({ ...notes, [note.id]: note }))
  .on(Archived2, (notes, { id }) => {
    const { [id]: _, ...rest } = notes;
    return rest;
  });
const ids2 = Sequence.make("noteIds");
const Notes2 = program("notes", {
  save: step(
    Schema.Struct({ text: Schema.String, pinned: Schema.Boolean }),
    ({ text, pinned }) =>
      Effect.gen(function* () {
        yield* emit(Kept({ id: `n${yield* ids2.next}`, text, pinned }));
      }),
  ),
});

it.effect(
  "T7 a,b,c,f: a field is added, event and state are renamed, a list becomes a map, with no copy step",
  () =>
    Effect.gen(function* () {
      const d = yield* oldLog;
      const before = d.lines.get("n")!.slice();
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes2, "n");
        expect(yield* notes.query(read(byId))).toEqual({
          n1: { id: "n1", text: "green tea", pinned: false },
          n3: { id: "n3", text: "coffee", pinned: false },
        });
        yield* notes.send("save", { text: "mate", pinned: true });
        expect(Object.keys(yield* notes.query(read(byId)))).toEqual([
          "n1",
          "n3",
          "n4",
        ]);
      }).pipe(Effect.provide(layerDisk(d)));
      // The old lines were not touched: nothing was rewritten.
      expect(d.lines.get("n")!.slice(0, 4)).toEqual(before);
    }),
);

it.effect(
  "T7 d: a removed state is just a fold nobody runs. Its events stay and hurt nothing",
  () =>
    Effect.gen(function* () {
      const d = yield* oldLog;
      // A program that dropped the notes state and kept only the id counter.
      const ids = Sequence.make("noteIds");
      const Slim = program("notes", {
        tick: step(Schema.Struct({}), () => Effect.asVoid(ids.next)),
      });
      yield* Effect.gen(function* () {
        const p = yield* spawn(Slim, "n");
        yield* p.send("tick", {});
        expect(yield* p.query(read(ids.last))).toBe(4);
      }).pipe(Effect.provide(layerDisk(d)));
    }),
);

it.effect(
  "T7 e: old code meets new data. A new field is fine, a new event name is skipped in silence, a changed shape fails loudly",
  () =>
    Effect.gen(function* () {
      const d = yield* oldLog;
      yield* Effect.gen(function* () {
        const v2 = yield* spawn(Notes2, "n");
        yield* v2.send("save", { text: "mate", pinned: true });
      }).pipe(Effect.provide(layerDisk(d)));
      yield* Effect.gen(function* () {
        const v1 = yield* spawn(Notes, "n");
        // BREAKS, in silence: old code does not know "notes/kept", so it never sees note n4.
        expect((yield* v1.query(read(active))).map((n) => n.id)).toEqual([
          "n1",
          "n3",
        ]);
        // ...and the id counter (shared library, unchanged) still knows n4 was handed out.
        yield* v1.send("save", { text: "old code saves" });
        expect((yield* v1.query(read(active))).map((n) => n.id)).toEqual([
          "n1",
          "n3",
          "n5",
        ]);
      }).pipe(Effect.provide(layerDisk(d)));

      // A changed shape under the same name: the fold fails with a typed error, it does not guess.
      const d2 = yield* oldLog;
      const Saved3 = event(
        "notes/saved",
        Schema.Struct({ id: Schema.Number, body: Schema.String }),
      );
      const strict = fold("notes/strict", 0).on(Saved3, (n) => n + 1);
      const error = yield* Effect.gen(function* () {
        const p = yield* spawn(program("notes", {}), "n");
        return yield* Effect.flip(p.query(read(strict)));
      }).pipe(Effect.provide(layerDisk(d2)));
      expect(error._tag).toBe("FoldFailed");
    }),
);

it.effect(
  "T7 worst case: an event whose MEANING changes cannot be upcast by schema alone",
  () =>
    Effect.gen(function* () {
      // v1 stored a price in cents. v2 wants the same field in dollars. Old and new lines look the same.
      const Priced = event(
        "shop/priced",
        Schema.Struct({ amount: Schema.Number }),
      );
      const d = disk();
      yield* Effect.gen(function* () {
        const v1 = yield* spawn(
          program("shop", {
            price: step(Schema.Struct({ cents: Schema.Number }), ({ cents }) =>
              emit(Priced({ amount: cents })),
            ),
          }),
          "s",
        );
        yield* v1.send("price", { cents: 250 });
      }).pipe(Effect.provide(layerDisk(d)));
      const total = fold("shop/total", 0).on(
        Priced,
        (sum, { amount }) => sum + amount,
      );
      yield* Effect.gen(function* () {
        const v2 = yield* spawn(
          program("shop", {
            price: step(
              Schema.Struct({ dollars: Schema.Number }),
              ({ dollars }) => emit(Priced({ amount: dollars })),
            ),
          }),
          "s",
        );
        yield* v2.send("price", { dollars: 3 });
        // 250 cents and 3 dollars were added as if they were the same unit. Nothing in the log can tell them apart.
        expect(yield* v2.query(read(total))).toBe(253);
      }).pipe(Effect.provide(layerDisk(d)));
      // The cure is the author's: a new event name ("shop/priced.v2") and a fold case for each. Old names live forever.
    }),
);

it.effect(
  "T7 e with the guard: a program that raises its version makes older code refuse the log, loudly",
  () =>
    Effect.gen(function* () {
      const d = yield* oldLog;
      const Notes3 = program("notes", Notes2.steps, { version: 2 });
      yield* Effect.gen(function* () {
        const v2 = yield* spawn(Notes3, "n"); // new code reads the old log
        yield* v2.send("save", { text: "mate", pinned: true });
      }).pipe(Effect.provide(layerDisk(d)));
      const error = yield* Effect.flip(spawn(Notes, "n")).pipe(
        Effect.provide(layerDisk(d)),
      );
      expect(error).toMatchObject({ _tag: "TooNew", found: 2, understands: 1 });
      // The price: there is no going back to the old code once the new one has written, without a hand-made repair.
    }),
);
