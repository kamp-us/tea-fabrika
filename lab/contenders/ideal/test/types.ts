/**
 * T10 and the likely mistakes, as the compiler sees them. Each `@ts-expect-error` line is a mistake that does not
 * compile. `test/COMPILE-ERRORS.txt` holds the compiler's own words for each, made by `test/compile-errors.sh`.
 */
import { Duration, Effect, Schema } from "effect";
import { Journal, Process, Program, State, type Step } from "../kalfa/index.ts";
import { Brief } from "../programs/Brief.ts";
import { Found, Note, Notes, Saved, notes as notesState } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";

const journal = Journal.layerMemory();
const watching = Watch.make({ folder: ".", every: Duration.seconds(5) });

// 1. A missing requirement does not compile: Watch needs a Worktree, and none is provided.
// @ts-expect-error
Effect.runPromise(Process.make(watching, { id: "watch-1" }).pipe(Effect.provide(journal)));

export const typed = Effect.gen(function* () {
  const notes = yield* Process.make(Notes, { id: "notes-1" });
  const brief = yield* Process.make(Brief, { id: "brief-1" });
  const watch = yield* Process.make(watching, { id: "watch-1" });

  // 2. Read-only code cannot write.
  yield* notes.query(State.get(notesState));
  // @ts-expect-error
  yield* notes.query(State.set(notesState, []));
  // @ts-expect-error
  const reader: Effect.Effect<void, never, Step.Reads> = State.update(notesState, (all) => all);

  // 3. Errors are typed: a scan can fail with the host's error or a step error, and nothing else.
  const scan: Effect.Effect<ReadonlyArray<Watch.Scanned>, Watch.WorktreeError | Process.StepError> = watch.send.scan({});
  // @ts-expect-error
  const neverFails: Effect.Effect<ReadonlyArray<Watch.Scanned>, Process.StepError> = watch.send.scan({});

  // 4. A wrong payload, and an input that does not exist.
  // @ts-expect-error
  yield* notes.send.save({ txt: "tea" });
  // @ts-expect-error
  yield* notes.send.sav({ text: "tea" });

  // 5. A connection to an input that cannot take the event, and from an event the sender does not say.
  yield* Process.connect(notes, brief, { found: "heard" });
  // @ts-expect-error
  yield* Process.connect(notes, brief, { found: "changed" });
  // @ts-expect-error
  yield* Process.connect(notes, brief, { fond: "heard" });

  // 6. A state takes only values of its schema.
  // @ts-expect-error
  yield* notes.query(State.get(notesState)).pipe(Effect.map((all) => all.push(new Note({ id: 1, text: "x", archived: false }))));
  return [reader, scan, neverFails];
});

// 7. A handler that returns an event its input does not list.
export const wrongEvent = Program.input(
  { payload: Schema.Struct({ text: Schema.String }), says: [Saved] },
  // @ts-expect-error
  function* ({ text }) {
    return new Found({ text, notes: [] });
  },
);

// 8. A handler that forgets to return its event.
export const forgotten = Program.input(
  { payload: Schema.Struct({ text: Schema.NonEmptyString }), says: [Saved] },
  // @ts-expect-error
  function* ({ text }) {
    yield* State.update(notesState, (all) => [...all, new Note({ id: 1, text, archived: false })]);
  },
);

// 9. Note gains a field: every place that builds a Note stops compiling until it gives the field.
class Note2 extends Schema.Class<Note2>("Note2")({ ...Note.fields, color: Schema.String }) {}
// @ts-expect-error
export const built = new Note2({ id: 1, text: "tea", archived: false });

// 10. A state set to a value that is not of its schema.
// @ts-expect-error
export const wrongValue = State.set(notesState, "not a list");
