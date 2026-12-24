// T9, the other road: what an author must write when Undo works by compensating events.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { emit, event, fold, program, read, spawn, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as UndoInverse from "../lib/undo-inverse.ts";

const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
const Saved = event("n2/saved", Note);
// The author's extra work starts here.
const Unsaved = event("n2/unsaved", Schema.Struct({ id: Schema.String })); // 1. an inverse event
// 2. `archived` must now carry a before-image (the whole note): the id alone cannot bring the text back.
const Archived = event("n2/archived", Note);
const Unarchived = event("n2/unarchived", Note); // 3. another inverse event
const active = fold("n2/active", [] as ReadonlyArray<typeof Note.Type>)
  .on(Saved, (notes, note) => [...notes, note])
  .on(Archived, (notes, { id }) => notes.filter((n) => n.id !== id))
  .on(Unsaved, (notes, { id }) => notes.filter((n) => n.id !== id)) // 4. a fold case for each inverse
  .on(Unarchived, (notes, note) => [...notes, note]); // (and it comes back at the END of the list: order is lost)
const undo = UndoInverse.make([
  UndoInverse.inverse(Saved, ({ id }) => [Unsaved({ id })]), // 5. the table of inverses
  UndoInverse.inverse(Archived, (note) => [Unarchived(note)]),
]);
const ids = Sequence.make("n2"); // no inverse given: left alone by construction, no flag needed

const Notes = program("n2", {
  save: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function* () {
      yield* emit(Saved({ id: `n${yield* ids.next}`, text }));
    }),
  ),
  archive: step(Schema.Struct({ id: Schema.String }), ({ id }) =>
    Effect.gen(function* () {
      const note = (yield* read(active)).find((n) => n.id === id);
      if (note) yield* emit(Archived(note));
    }),
  ),
  ...undo.steps,
});

it.effect(
  "T9 by compensating events: it works with no kernel help, the author writes five extra things, and list order is lost",
  () =>
    Effect.gen(function* () {
      const d = disk();
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        yield* notes.send("save", { text: "one" });
        yield* notes.send("save", { text: "two" });
        yield* notes.send("archive", { id: "n1" });
        yield* notes.send("undo", {});
        // n1 is back, but behind n2: the inverse could not know where it stood. The retract road keeps the order.
        expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
          "n2",
          "n1",
        ]);
      }).pipe(Effect.provide(layerDisk(d)));
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n"); // after a restart
        yield* notes.send("redo", {});
        expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
          "n2",
        ]);
        yield* notes.send("undo", {});
        yield* notes.send("undo", {});
        expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
          "n1",
        ]);
        expect(yield* notes.query(read(ids.last))).toBe(2);
      }).pipe(Effect.provide(layerDisk(d)));
      // What the undone step said is answered by new events a listener can hear: "n2/unsaved", "n2/unarchived".
      const said = d.lines
        .get("n")!
        .flatMap((line) =>
          JSON.parse(line).events.map((e: { name: string }) => e.name),
        );
      expect(
        said.filter((name: string) => name === "n2/unarchived").length,
      ).toBe(2);
    }),
);
