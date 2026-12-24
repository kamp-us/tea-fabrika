import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";
import { Cell, Process, Program } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { Notes, notes as notesV1 } from "../programs/Notes.ts";
import { Disk } from "./Disk.ts";

const Empty = Program.make("empty", { inputs: {} });

// Version 2 of Notes' state: a note has a color, and the notes are a map by id under a new name.
const NoteV2 = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  archived: Schema.Boolean,
  color: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("plain"))),
});
const notesWithColor = Cell.make("notes", { schema: Schema.Array(NoteV2), initial: [] });
const byId = Cell.make("notes/byId", {
  schema: Schema.Record(Schema.String, NoteV2),
  initial: {},
  from: [Cell.source(notesWithColor, (list) => Object.fromEntries(list.map((note) => [String(note.id), note])))],
});
const ids = Sequence.make("notes/ids");
const NotesV2 = Program.make("notes", {
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String, color: Schema.String }), ({ text, color }) =>
      Effect.gen(function* () {
        const id = yield* ids.next;
        yield* Cell.update(byId, (all) => ({ ...all, [String(id)]: { id, text, archived: false, color } }));
      }),
    ),
  },
});

const seed = Effect.fnUntraced(function* (disk: Disk) {
  yield* disk.life(
    Effect.gen(function* () {
      const process = yield* Process.open(Notes, "n");
      yield* process.send("save", { text: "a" });
      yield* process.send("save", { text: "b" });
    }),
  );
});

describe("T7 evolution", () => {
  it.effect("(a) Note gains a field: the schema's own decoding default reads the old notes", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* seed(disk);
      const woke = yield* disk.life(Effect.flatMap(Process.open(Empty, "n"), (p) => p.transact(Cell.get(notesWithColor))));
      expect(woke).toMatchObject({ value: [{ id: 1, color: "plain" }, { id: 2, color: "plain" }] });
    }),
  );

  it.effect("(b) (c) (f) a new name and a new shape, with `from`: the new Notes opens the old process, no copy step", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* seed(disk);
      yield* disk.life(Effect.flatMap(Process.open(NotesV2, "n"), (p) => p.send("save", { text: "c", color: "red" })));
      const woke = yield* disk.life(Effect.flatMap(Process.open(NotesV2, "n"), (p) => p.transact(Cell.get(byId))));
      expect(woke).toMatchObject({
        value: { 1: { text: "a", color: "plain" }, 2: { text: "b", color: "plain" }, 3: { text: "c", color: "red" } },
      });
      // The old name is gone from the store's view, so nothing reads stale data under it.
      const old = yield* disk.life(Effect.flatMap(Process.open(Empty, "n"), (p) => p.transact(Cell.get(notesV1))));
      expect(old).toMatchObject({ value: [] });
    }),
  );

  it.effect("(b) a step that only reads through `from` still stores the move, once", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* seed(disk);
      const sets = disk.data.size;
      const read = Effect.flatMap(Process.open(Empty, "n"), (p) => p.transact(Effect.map(Cell.get(byId), Object.keys)));
      expect(yield* disk.life(read)).toMatchObject({ value: ["1", "2"] });
      expect(disk.data.size).toBe(sets + 1); // reading through `from` is a write: the move is stored at once
      expect(yield* disk.life(read)).toMatchObject({ value: ["1", "2"] });
      expect(disk.data.size).toBe(sets + 1);
    }),
  );

  it.effect("(d) a state is removed from the code: its bytes stay and nothing reads them", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* seed(disk);
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "n"); // this code knows no `notes` cell at all
          yield* process.transact(Cell.set(Cell.make("other", { schema: Schema.Int, initial: 0 }), 1));
        }),
      );
      expect(woke._tag).toBe("Success");
      const back = yield* disk.life(Effect.flatMap(Process.open(Notes, "n"), (p) => p.transact(Cell.get(notesV1))));
      expect(back).toMatchObject({ value: [{ text: "a" }, { text: "b" }] });
    }),
  );

  it.effect("(e) old code meets a new shape: the step dies with a schema error and nothing is written", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const asMap = Cell.make("notes", { schema: Schema.Record(Schema.String, NoteV2), initial: {} });
      yield* disk.life(Effect.flatMap(Process.open(Empty, "n"), (p) => p.transact(Cell.set(asMap, { 1: { id: 1, text: "a", archived: false, color: "red" } }))));
      const size = disk.data.size;
      const old = yield* disk.life(Effect.flatMap(Process.open(Notes, "n"), (p) => Effect.exit(p.send("save", { text: "x" }))));
      expect(String((old as any).value)).toContain("Expected array");
      expect(disk.data.size).toBe(size);
    }),
  );

  it.effect("BREAKS: (e) old code meets a new field: it reads fine, and its next write drops the field", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* disk.life(
        Effect.flatMap(Process.open(Empty, "n"), (p) =>
          p.transact(Cell.set(notesWithColor, [{ id: 1, text: "a", archived: false, color: "red" }])),
        ),
      );
      yield* disk.life(Effect.flatMap(Process.open(Notes, "n"), (p) => p.send("archive", { id: 1 }))); // old code
      const woke = yield* disk.life(Effect.flatMap(Process.open(Empty, "n"), (p) => p.transact(Cell.get(notesWithColor))));
      expect(woke).toMatchObject({ value: [{ id: 1, archived: true, color: "plain" }] }); // "red" is lost
    }),
  );
});
