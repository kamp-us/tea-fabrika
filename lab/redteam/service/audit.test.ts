/** The stranger's library at work, beside Undo, on both prototypes. */
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { Journal, Process as IdealProcess } from "../../contenders/ideal/kalfa/index.ts";
import { Notes as IdealNotes } from "../../contenders/ideal/programs/Notes.ts";
import { Process, Program, Store } from "../../contenders/service/kernel/index.ts";
import * as Undo from "../../contenders/service/lib/Undo.ts";
import { ids, Notes, notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import * as Audit from "./lib/Audit.ts";
import * as IdealAudit from "./lib/IdealAudit.ts";
import { life, why } from "./kit.ts";

const audit = Audit.make("audit");
/** The builder's Undo again, since `programs/notes.ts` does not export its own. Same name, so the handlers' undo is this one. */
const undo = Undo.make("notes/undo", { except: [ids.state] });
const run = (around: Program.Around) =>
  life(
    Store.makeDisk(),
    Effect.gen(function* () {
      const process = yield* Process.make(Program.implement(Notes, { inputs: NotesLive.inputs, around }), "n");
      yield* process.call("save", { text: "one" }, { id: "m1" });
      yield* process.call("save", { text: "two" }, { id: "m2" });
      yield* process.call("undo", {}, { id: "m3" });
      return { notes: (yield* process.read(notes)).length, audit: yield* process.read(audit.lines) };
    }),
  );

it.effect("the order in which two wrappers are nested decides whether undo erases the audit trail", () =>
  Effect.gen(function* () {
    const outside = yield* run((step) => audit.track(undo.track(step)));
    expect(outside.notes).toBe(1);
    expect(outside.audit.map((line) => line.input)).toEqual(["m1", "m2", "m3"]);
    expect(outside.audit[0]?.states).toContain("notes/undo/stacks"); // and it sees the other library's own book-keeping

    const inside = yield* run((step) => undo.track(audit.track(step)));
    expect(inside.notes).toBe(1);
    expect(inside.audit.map((line) => line.input)).toEqual(["m1", "m3"]); // the line for m2 is gone. Both orders compile
  }),
);

it.effect("a failed or refused input leaves no line", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const live = Program.implement(Notes, { inputs: NotesLive.inputs, around: audit.track });
        const process = yield* Process.make(live, "n");
        const exit = yield* Effect.exit(process.call("nope" as "find", { text: "" }).pipe(Effect.catchDefect(() => Effect.fail("defect"))));
        expect(why(exit)).toBeDefined();
        expect(yield* process.read(audit.lines)).toEqual([]);
      }),
    );
  }),
);

it.effect("the ideal prototype: the same trail is a view of the history. No wrapper, no order, no second copy", () =>
  Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const process = yield* IdealProcess.make(IdealNotes, { id: "n" });
      yield* process.send.save({ text: "one" }, { id: "m1" });
      yield* process.send.save({ text: "two" }, { id: "m2" });
      yield* process.send.undo({}, { id: "m3" });
      const lines = yield* process.query(IdealAudit.lines);
      expect(lines.map((line) => [line.input, line.id])).toEqual([["save", "m1"], ["save", "m2"], ["undo", "m3"]]);
      expect(lines[1]).toMatchObject({ payload: { text: "two" }, events: [{ _tag: "saved" }] });
    }).pipe(Effect.scoped, Effect.provide(Journal.layerMemory()));
  }),
);
