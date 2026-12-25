/**
 * Two ways for Brief to put a changed path beside the notes about it, with no copy of the notes of its own.
 *
 * - `BriefLook` is handed the changes and a reading of the active notes together. Whoever hands them over read the notes.
 * - `BriefAsk` is handed the changes and asks for the notes itself. The reading is an answer saved in its own record.
 *
 * Neither imports the implementation of Notes or of Watch. Both import two schemas: `Note` and `Change`.
 */
import { Context, Effect, Schema } from "effect";

import { Command, Program, State } from "../../../candidates/joined/kalfa/index.ts";
import { Note } from "../../../candidates/joined/programs/Notes.ts";
import { Change } from "../../../candidates/joined/programs/Watch.ts";

export const events = {
  matched: { path: Schema.String, notes: Schema.Array(Note) },
  unmatched: { path: Schema.String },
  repeated: { path: Schema.String },
  /** The notes could not be read, so nothing can be said of these paths. It is not the same as no note. */
  unavailable: { paths: Schema.Array(Schema.String) },
};
export type Emit = (
  tag: "matched" | "unmatched" | "repeated",
  event: any,
) => Effect.Effect<void, never, any>;

/** Tells each change once for each set of notes about it. */
export const telling = (emit: Emit) =>
  Effect.gen(function* () {
    /** What was told last about each path: the change, and the ids of its notes. */
    const told = yield* State.family("told", { schema: Schema.String, defaultValue: () => "" });
    return Effect.fnUntraced(function* (
      changes: ReadonlyArray<Change>,
      notes: ReadonlyArray<Note>,
    ) {
      for (const { change, path } of changes) {
        const about = notes.filter((note) => note.text.includes(path));
        const key = JSON.stringify([change, about.map((note) => note.id)]);
        if ((yield* State.get(told(path))) === key) {
          yield* emit("repeated", { path });
          continue;
        }
        yield* State.set(told(path), key);
        yield* about.length === 0
          ? emit("unmatched", { path })
          : emit("matched", { path, notes: about });
      }
    });
  });

export const BriefLook = Program.make("brief", {
  inputs: {
    look: { changes: Schema.Array(Change), notes: Schema.optionalKey(Schema.Array(Note)) },
  },
  events,
});
export const BriefLookLayer = BriefLook.toLayer(
  Effect.gen(function* () {
    const tell = yield* telling(BriefLook.emit as Emit);
    return BriefLook.of({
      look: ({ changes, notes }) =>
        notes === undefined
          ? BriefLook.emit("unavailable", { paths: changes.map(({ path }) => path) })
          : tell(changes, notes),
    });
  }),
);

export class Unavailable extends Schema.TaggedError<Unavailable>()("Unavailable", {
  why: Schema.String,
}) {}
/** The notebook Brief was started with. The host gives it: a read of the active notes of whatever fills the role. */
export class Notebook extends Context.Service<
  Notebook,
  { readonly active: Effect.Effect<ReadonlyArray<Note>, Unavailable> }
>()("@kalfa/lab/replace/Notebook") {}

export const BriefAsk = Program.make("brief", {
  inputs: { scanned: { changes: Schema.Array(Change) } },
  events,
});
export const BriefAskLayer = BriefAsk.toLayer(
  Effect.gen(function* () {
    const tell = yield* telling(BriefAsk.emit as Emit);
    const read = yield* Command.make("read", {
      payload: { changes: Schema.Array(Change) },
      success: Schema.Array(Note),
      error: Unavailable,
      run: () => Notebook.use((notebook) => notebook.active),
      onSuccess: (notes, { changes }) => tell(changes, notes),
      onFailure: (_, { changes }) =>
        BriefAsk.emit("unavailable", { paths: changes.map(({ path }) => path) }),
    });
    return BriefAsk.of({ scanned: ({ changes }) => Command.request(read, { changes }) });
  }),
);
