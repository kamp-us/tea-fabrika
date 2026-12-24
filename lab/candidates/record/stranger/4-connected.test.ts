import { Effect } from "effect";
import { expect, test } from "vitest";
import { Connection, Process } from "../program/index.ts";
import { NotesImpl } from "../programs/Notes.ts";
import { State } from "../state/index.ts";
import { lab, mailHost, pass, settle, tags } from "./host.ts";
import { agenda, RemindersImpl } from "./Reminders2.ts";

const openNotes = Process.make(NotesImpl, { id: "notes" });
const openReminders = Process.make(RemindersImpl({ every: "1 minute", noteAfter: "1 hour" }), { id: "reminders" });

test("each saved note makes one reminder, also a note from before the wire, and over a restart", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.gen(function* () {
      const notes = yield* openNotes;
      yield* notes.send("save", { text: "before the wire" });
    }));
    yield* Effect.scoped(Effect.gen(function* () {
      const notes = yield* openNotes;
      const reminders = yield* openReminders;
      yield* Connection.make(notes, reminders, { saved: "noted" });
      yield* notes.send("save", { text: "tea" });
      yield* settle;
      expect(yield* tags(reminders)).toEqual(["scheduled", "scheduled"]);
    }));
    const notes = yield* openNotes;
    yield* notes.send("save", { text: "while reminders is down" });
    const reminders = yield* openReminders;
    yield* Connection.make(notes, reminders, { saved: "noted" });
    yield* settle;
    expect(yield* reminders.query(State.entries(agenda))).toMatchObject([
      [1, { text: "before the wire", at: 3_600_000 }],
      [2, { text: "tea", at: 3_600_000 }],
      [3, { text: "while reminders is down", at: 3_600_000 }],
    ]);
    yield* pass("62 minutes");
    expect(host.texts()).toEqual(["before the wire", "tea", "while reminders is down"]);
  }), host);
});

test("undo in Notes does not reach Reminders; undo in Reminders takes back what the wire brought", () => {
  const host = mailHost();
  return lab(Effect.gen(function* () {
    const notes = yield* openNotes;
    const reminders = yield* openReminders;
    yield* Connection.make(notes, reminders, { saved: "noted" });
    yield* notes.send("save", { text: "tea" });
    yield* settle;
    yield* notes.send("undo", {});
    yield* settle;
    expect(yield* reminders.query(State.entries(agenda))).toHaveLength(1);
    expect(yield* reminders.send("undo", {})).toMatchObject([{ _tag: "undone", input: "noted" }]);
    yield* notes.send("redo", {});
    yield* settle;
    expect(yield* reminders.query(State.entries(agenda))).toHaveLength(0);
  }), host);
});
