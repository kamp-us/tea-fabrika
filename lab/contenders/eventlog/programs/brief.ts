import { Effect, Schema } from "effect";
import { emit, event, fold, program, read, step } from "../kernel.ts";
import { Found, Note } from "./notes.ts";
import { Change } from "./watch.ts";

export const Heard = event(
  "brief/heard",
  Schema.Struct({ notes: Schema.Array(Note) }),
);
const Told = Schema.Struct({
  path: Schema.String,
  change: Schema.String,
  notes: Schema.Array(Note),
});
export const Matched = event("brief/matched", Told);
export const Unmatched = event("brief/unmatched", Change);
export const Repeated = event("brief/repeated", Change);

const notes = fold("brief/notes", [] as ReadonlyArray<Note>).on(
  Heard,
  (_, heard) => heard.notes,
);
/** What was told for each path: the change and the ids of the notes, as one string. */
const told = fold("brief/told", {} as Readonly<Record<string, string>>)
  .on(Matched, (map, t) => ({ ...map, [t.path]: key(t.change, t.notes) }))
  .on(Unmatched, (map, t) => ({ ...map, [t.path]: key(t.change, []) }));
const key = (change: string, about: ReadonlyArray<Note>) =>
  `${change}|${about.map((n) => n.id).join(",")}`;

export const Brief = program("brief", {
  // The payload of Notes' `found` fits this input as it is.
  heard: step(Found.schema, (found) => emit(Heard({ notes: found.notes }))),
  changed: step(Change, ({ path, change }) =>
    Effect.gen(function* () {
      const about = (yield* read(notes)).filter((note) =>
        note.text.includes(path),
      );
      if ((yield* read(told))[path] === key(change, about))
        return yield* emit(Repeated({ path, change }));
      yield* emit(
        about.length > 0
          ? Matched({ path, change, notes: about })
          : Unmatched({ path, change }),
      );
    }),
  ),
});
