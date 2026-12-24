import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Program from "../kernel.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
export const Matched = Schema.TaggedStruct("matched", { path: Schema.String, change: Schema.String, notes: Schema.Array(Note) });
export const Unmatched = Schema.TaggedStruct("unmatched", { path: Schema.String, change: Schema.String });
export const Repeated = Schema.TaggedStruct("repeated", { path: Schema.String, change: Schema.String });

export const notes = Atom.make<ReadonlyArray<typeof Note.Type>>([]).pipe(
  Atom.serializable({ key: "brief/notes", schema: Schema.Array(Note) }),
);
export const told = Atom.family((path: string) =>
  Atom.make("").pipe(Atom.serializable({ key: `brief/told/${path}`, schema: Schema.String })),
);
// A view over a family: what Brief told for each of the given paths.
export const toldFor = (paths: ReadonlyArray<string>) =>
  Atom.make((get) => Object.fromEntries(paths.map((path) => [path, get(told(path))])));

const heard = Effect.fnUntraced(function* (input: { readonly notes: ReadonlyArray<typeof Note.Type> }) {
  yield* Atom.set(notes, input.notes);
});

const changed = Effect.fnUntraced(function* ({ path, change }: { readonly path: string; readonly change: string }) {
  const about = (yield* Atom.get(notes)).filter((note) => note.text.includes(path));
  const telling = JSON.stringify([change, about.map((note) => note.id)]);
  if ((yield* Atom.get(told(path))) === telling) return yield* Program.say(Repeated.make({ path, change }));
  yield* Atom.set(told(path), telling);
  yield* Program.say(about.length > 0 ? Matched.make({ path, change, notes: about }) : Unmatched.make({ path, change }));
});

export const Brief = Program.make("brief", {
  events: Schema.Union([Matched, Unmatched, Repeated]),
  inputs: {
    heard: Program.input(Schema.Struct({ notes: Schema.Array(Note) }), heard),
    changed: Program.input(Schema.Struct({ path: Schema.String, change: Schema.String }), changed),
  },
});
