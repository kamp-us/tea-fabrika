// T9. Undo is a library that knows nothing of Notes.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { emit, event, fold, program, read, spawn, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";
import { active, noteIds, Notes, undo } from "../programs/notes.ts";
import { Schema } from "effect";

const names = (events: ReadonlyArray<{ name: string }>) =>
  events.map((e) => e.name);

it.effect(
  "T9 undo takes back a step that changed two states of two libraries, redo puts it back, both survive a restart",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const run = <A, E>(
        life: Effect.Effect<A, E, import("../kernel.ts").Journal>,
      ) => life.pipe(Effect.provide(layerDisk(d)));
      yield* run(
        Effect.gen(function* () {
          const notes = yield* spawn(Notes, "n");
          yield* notes.send("save", { text: "one" });
          yield* notes.send("save", { text: "two" }); // touches the sequence's fold and Notes' fold
          yield* notes.send("find", { text: "" }); // a question: not an undo target
          expect(names(yield* notes.send("undo", {}))).toEqual([
            "kalfa/retracted",
            "undo/undid",
          ]);
          expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
            "n1",
          ]);
        }),
      );
      yield* run(
        Effect.gen(function* () {
          // After a restart: the undo holds, and redo still knows what to put back.
          const notes = yield* spawn(Notes, "n");
          expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
            "n1",
          ]);
          // The sequence was left out on purpose: the undone id is spent.
          expect(yield* notes.query(read(noteIds.last))).toBe(2);
          yield* notes.send("redo", {});
          expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
            "n1",
            "n2",
          ]);
          // Undo twice walks back two steps. A third finds nothing.
          yield* notes.send("undo", {});
          yield* notes.send("undo", {});
          expect(yield* notes.query(read(active))).toEqual([]);
          expect(names(yield* notes.send("undo", {}))).toEqual([
            "undo/nothing",
          ]);
          // A new step after an undo clears redo, and gets a fresh id.
          yield* notes.send("save", { text: "three" });
          expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
            "n3",
          ]);
          expect(names(yield* notes.send("redo", {}))).toEqual([
            "undo/nothing",
          ]);
          expect(yield* notes.query(read(undo.stack))).toEqual({
            done: [8],
            undone: [],
          });
        }),
      );
      // What happened to the events the undone step said: they are still in the log, every one.
      const log = d.lines.get("n")!.map((line) => JSON.parse(line));
      expect(
        log.filter((c) =>
          c.events.some((e: { name: string }) => e.name === "notes/saved"),
        ).length,
      ).toBe(3);
    }),
);

it.effect(
  "T9 undo covers a second library's fold the program never named to it (a tally), and archive too",
  () =>
    Effect.gen(function* () {
      // A stranger's library with its own state.
      const Counted = event(
        "tally/counted",
        Schema.Struct({ by: Schema.Number }),
      );
      const tally = fold("tally", 0).on(Counted, (n, { by }) => n + by);
      const Put = event("shelf/put", Schema.Struct({ item: Schema.String }));
      const shelf = fold("shelf", [] as ReadonlyArray<string>).on(
        Put,
        (s, { item }) => [...s, item],
      );
      const ids = Sequence.make("shelf");
      const u = Undo.make();
      const Shelf = program("shelf", {
        put: step(Schema.Struct({ item: Schema.String }), ({ item }) =>
          Effect.gen(function* () {
            yield* ids.next;
            yield* emit(Put({ item }));
            yield* emit(Counted({ by: item.length }));
          }),
        ),
        ...u.steps,
      });
      const p = yield* spawn(Shelf, "s");
      yield* p.send("put", { item: "cup" });
      yield* p.send("put", { item: "kettle" });
      expect([
        yield* p.query(read(shelf)),
        yield* p.query(read(tally)),
      ]).toEqual([["cup", "kettle"], 9]);
      yield* p.send("undo", {});
      expect([
        yield* p.query(read(shelf)),
        yield* p.query(read(tally)),
      ]).toEqual([["cup"], 3]);
      yield* p.send("redo", {});
      expect([
        yield* p.query(read(shelf)),
        yield* p.query(read(tally)),
      ]).toEqual([["cup", "kettle"], 9]);
      // Time travel comes with the model: the state before any commit.
      expect(yield* p.stateAt(shelf, 1)).toEqual(["cup"]);
    }).pipe(Effect.provide(layerDisk(disk()))),
);
