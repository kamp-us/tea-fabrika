import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { Process } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { tempFile } from "./support.ts";

it.effect("Notes: save, find, archive, and the notes survive a restart", () =>
  Effect.gen(function* () {
    const filename = tempFile("notes");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, { filename });
        expect(yield* notes.send({ id: "1", input: "save", payload: { text: "buy tea" } })).toEqual([
          { event: "saved", payload: { note: { id: 1, text: "buy tea" } } },
        ]);
        yield* notes.send({ id: "2", input: "save", payload: { text: "fix src/a.ts" } });
        expect(yield* notes.send({ id: "3", input: "archive", payload: { id: 1 } })).toEqual([
          { event: "archived", payload: { note: { id: 1, text: "buy tea" } } },
        ]);
        expect(yield* notes.send({ id: "4", input: "archive", payload: { id: 9 } })).toEqual([
          { event: "missing", payload: { id: 9 } },
        ]);
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, { filename });
        expect(yield* notes.send({ id: "5", input: "find", payload: { text: "" } })).toEqual([
          { event: "found", payload: { text: "", notes: [{ id: 2, text: "fix src/a.ts" }] } },
        ]);
        const said = yield* notes.send({ id: "6", input: "save", payload: { text: "again" } });
        expect(said[0]?.payload).toEqual({ note: { id: 3, text: "again" } });
      }),
    );
  }),
);
