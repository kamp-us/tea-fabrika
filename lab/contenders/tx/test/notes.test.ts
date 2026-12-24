import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { Process } from "../kernel/index.ts";
import { Notes } from "../programs/Notes.ts";
import { Disk } from "./Disk.ts";

it.effect("Notes: save, find, archive, missing, and the notes survive a restart", () =>
  Effect.gen(function* () {
    const disk = new Disk();
    yield* disk.life(
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, "n1");
        yield* notes.send("save", { text: "tea" });
        yield* notes.send("save", { text: "team" });
        yield* notes.send("save", { text: "coffee" });
        yield* notes.send("archive", { id: 2 });
        yield* notes.send("archive", { id: 9 });
      }),
    );
    const exit = yield* disk.life(
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, "n1");
        yield* notes.send("find", { text: "tea" });
        yield* notes.send("find", { text: "" });
        yield* notes.send("save", { text: "new" });
        return yield* notes.events;
      }),
    );
    expect(exit._tag).toBe("Success");
    if (exit._tag !== "Success") return;
    expect(exit.value.map((event: any) => event._tag)).toEqual(
      ["saved", "saved", "saved", "archived", "missing", "found", "found", "saved"],
    );
    expect((exit.value[5] as any).notes.map((note: any) => note.id)).toEqual([1]);
    expect((exit.value[6] as any).notes.map((note: any) => note.id)).toEqual([1, 3]);
    expect((exit.value[7] as any).note.id).toBe(4);
  }),
);
