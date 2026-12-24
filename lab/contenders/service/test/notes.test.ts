import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { Process, Store } from "../kernel/index.ts";
import { active, NotesLive } from "../programs/notes.ts";
import { life } from "./support.ts";

it.effect("Notes: save, find, archive, and the notes survive a restart", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.make(NotesLive, "notes-1");
        expect(yield* notes.call("save", { text: "Buy oat milk" })).toEqual([
          { name: "saved", payload: { id: 1, text: "Buy oat milk", archived: false } },
        ]);
        yield* notes.call("save", { text: "README.md needs a setup part" });
        expect(yield* notes.call("archive", { id: 1 })).toMatchObject([{ name: "archived" }]);
        expect(yield* notes.call("archive", { id: 1 })).toEqual([{ name: "missing", payload: { id: 1 } }]);
      }),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.make(NotesLive, "notes-1");
        expect(yield* notes.call("find", { text: "SETUP" })).toMatchObject([
          { name: "found", payload: { notes: [{ id: 2 }] } },
        ]);
        expect(yield* notes.call("save", { text: "third" })).toMatchObject([{ payload: { id: 3 } }]);
        expect((yield* notes.read(active)).map((note) => note.id)).toEqual([2, 3]);
      }),
    );
  }),
);
