import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { spawn } from "../kernel.ts";
import { active, Found, Notes } from "../programs/notes.ts";

const names = (events: ReadonlyArray<{ name: string }>) =>
  events.map((e) => e.name);

it.effect(
  "Notes: save, find, archive, missing, and a restart that folds the log again",
  () =>
    Effect.gen(function* () {
      const d = disk();
      const life1 = Effect.gen(function* () {
        const notes = yield* spawn(Notes, "notes-1");
        expect(names(yield* notes.send("save", { text: "green tea" }))).toEqual(
          ["sequence/noteIds/took", "notes/saved"],
        );
        yield* notes.send("save", { text: "black tea" });
        yield* notes.send("save", { text: "coffee" });
        expect(names(yield* notes.send("archive", { id: "n2" }))).toEqual([
          "notes/archived",
        ]);
        expect(names(yield* notes.send("archive", { id: "n9" }))).toEqual([
          "notes/missing",
        ]);
      });
      yield* life1.pipe(Effect.provide(layerDisk(d)));
      // The process is gone. Only the disk is left.
      const life2 = Effect.gen(function* () {
        const notes = yield* spawn(Notes, "notes-1");
        const [found] = yield* notes.send("find", { text: "tea" });
        expect(Found.decode(found!).notes).toEqual([
          { id: "n1", text: "green tea" },
        ]);
        const [all] = yield* notes.send("find", { text: "" });
        expect(Found.decode(all!).notes.map((n) => n.id)).toEqual(["n1", "n3"]);
        // The archived id is not reused after the restart.
        yield* notes.send("save", { text: "mate" });
        expect((yield* notes.stateAt(active, 99)).map((n) => n.id)).toEqual([
          "n1",
          "n3",
          "n4",
        ]);
      });
      yield* life2.pipe(Effect.provide(layerDisk(d)));
      expect(d.lines.get("notes-1")!.length).toBe(8);
    }),
);
