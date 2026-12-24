import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";
import { Cell, Process, Program } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { ids, Notes, notes } from "../programs/Notes.ts";
import { Disk } from "./Disk.ts";

// A program with a state of its own and a state of another library, and an undo that leaves nothing out.
const title = Cell.make("title", { schema: Schema.String, initial: "" });
const pages = Sequence.make("pages");
const undo = Undo.make("undo");
const Book = Program.make("book", {
  inputs: {
    write: Program.input(Schema.Struct({ title: Schema.String }), (input) =>
      Effect.andThen(Cell.set(title, input.title), pages.next).pipe(Effect.asVoid, undo.tracked),
    ),
    undo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.undo)),
    redo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.redo)),
  },
});
const book = (process: Process.Process<typeof Book>) => process.transact(Effect.all([Cell.get(title), Cell.get(pages.cell)]));

describe("T9 undo", () => {
  it.effect("undo takes back two states of two libraries, redo puts them back, both across restarts, undo twice", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const life = <A>(f: (process: Process.Process<typeof Book>) => Effect.Effect<A, unknown>) =>
        Effect.map(disk.life(Effect.flatMap(Process.open(Book, "b"), f)), (exit) => (exit._tag === "Success" ? exit.value : exit));
      expect(yield* life((p) => Effect.andThen(Effect.andThen(p.send("write", { title: "one" }), p.send("write", { title: "two" })), book(p)))).toEqual(["two", 3]);
      // undo after a restart
      expect(yield* life((p) => Effect.andThen(p.send("undo", {}), book(p)))).toEqual(["one", 2]);
      // undo twice, the second in another life
      expect(yield* life((p) => Effect.andThen(p.send("undo", {}), book(p)))).toEqual(["", 1]);
      // a third undo has nothing to do and says so
      expect(yield* life((p) => Effect.andThen(p.send("undo", {}), book(p)))).toEqual(["", 1]);
      expect(yield* life((p) => Effect.andThen(p.send("redo", {}), book(p)))).toEqual(["one", 2]);
      expect(yield* life((p) => Effect.andThen(p.send("redo", {}), book(p)))).toEqual(["two", 3]);
      // a new tracked step drops the redo list
      expect(yield* life((p) => Effect.andThen(Effect.andThen(p.send("undo", {}), p.send("write", { title: "three" })), Effect.andThen(p.send("redo", {}), book(p))))).toEqual(["three", 3]);
      const events = yield* life((p) => p.events);
      expect((events as Array<any>).map((event) => event._tag)).toEqual(["undone", "undone", "nothing", "redone", "redone", "undone", "nothing"]);
      expect((events as Array<any>)[0].cells.sort()).toEqual(["pages/next", "title"]);
    }),
  );

  it.effect("Notes: undo of a save takes the note back, keeps the id handed out, and keeps the `saved` event", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          yield* process.send("save", { text: "a" });
          yield* process.send("save", { text: "b" });
          yield* process.send("undo", {});
          yield* process.send("save", { text: "c" });
          const state = yield* process.transact(Effect.all([Cell.get(notes), Cell.get(ids.cell)]));
          return { ids: state[0].map((note) => note.id), next: state[1], events: (yield* process.events).map((e: any) => e._tag) };
        }),
      );
      expect(seen).toMatchObject({ value: { ids: [1, 3], next: 4, events: ["saved", "saved", "undone", "saved"] } });
    }),
  );

  it.effect("undo is one atomic step: killed at its storage call it is whole or absent", () =>
    Effect.gen(function* () {
      const start = new Disk();
      yield* start.life(Effect.flatMap(Process.open(Book, "b"), (p) => p.send("write", { title: "one" })));
      for (const when of ["before", "after"] as const) {
        const disk = start.copy();
        const died = yield* disk.life(Effect.flatMap(Process.open(Book, "b"), (p) => p.send("undo", {})), { call: 3, when });
        expect(died._tag).toBe("Failure");
        expect(disk.trace.at(-1)).toBe("set b/log/1");
        const woke = yield* disk.life(
          Effect.flatMap(Process.open(Book, "b"), (p) => Effect.all([book(p), Effect.map(p.events, (events) => events.length)])),
        );
        expect(woke).toMatchObject({ value: when === "before" ? [["one", 2], 0] : [["", 1], 1] });
      }
    }),
  );
});
