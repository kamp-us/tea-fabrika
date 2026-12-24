import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import { active, Notes } from "../programs/notes.ts";
import { life, makeDisk } from "./harness.ts";

it.effect("Notes: save, find, archive, and the notes survive a process death", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, "a");
        const first = yield* notes.send("save", { text: "tea" });
        expect(first.events).toEqual([{ _tag: "saved", note: { id: 1, text: "tea", archived: false } }]);
        yield* notes.send("save", { text: "coffee" });
        const found = yield* notes.send("find", { text: "te" });
        expect(found.events).toEqual([{ _tag: "found", text: "te", notes: [{ id: 1, text: "tea", archived: false }] }]);
        expect((yield* notes.send("archive", { id: 1 })).events[0]?._tag).toBe("archived");
        expect((yield* notes.send("archive", { id: 1 })).events[0]?._tag).toBe("missing");
      }),
    );
    // The registry is gone. Only the bytes are left.
    yield* life(
      disk,
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, "a");
        expect(notes.get(active)).toEqual([{ id: 2, text: "coffee", archived: false }]);
        const third = yield* notes.send("save", { text: "milk" });
        expect(third.events).toEqual([{ _tag: "saved", note: { id: 3, text: "milk", archived: false } }]);
        const all = yield* notes.send("find", { text: "" });
        expect(all.events[0]).toMatchObject({ notes: [{ id: 2 }, { id: 3 }] });
      }),
    );
  }),
);
