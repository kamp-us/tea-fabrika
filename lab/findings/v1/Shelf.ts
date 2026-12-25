/**
 * Q4. One page that takes Undo, Audit and Search, three libraries that do not import each other. The page is made from
 * a list of lines, so a test can change their order, leave one out, or retire one. The declaration never changes: a
 * caller sees the same inputs and outputs whichever libraries are in.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../author/kalfa.ts";
import * as Undo from "../edits/lib/Scoped.ts";
import * as Audit from "./lib/Audit.ts";
import * as Search from "./lib/Search.ts";
import * as Tally from "./lib/Tally.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Shelf = Program.make("shelf", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
    Rpc.make("find", { payload: { word: Schema.String }, success: Schema.Array(Schema.Number) }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
    Rpc.make("redo", { payload: Undo.Edit, success: Undo.Redone }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: {
    active: List,
    nextUndo: Undo.Choice,
    nextRedo: Undo.Choice,
    trail: Audit.Trail,
    saves: Schema.Int,
  },
});

export type Line = "undo" | "audit" | "search";
export interface Options {
  /** The lines that make the libraries, in the order they are written. */
  readonly lines: ReadonlyArray<Line>;
  /** The names of libraries that were here before and are gone on purpose. */
  readonly retired?: ReadonlyArray<string>;
  readonly auditLimit?: number;
  readonly searchChecked?: boolean;
  /** The names the libraries are made under. A test gives two the same name. */
  readonly names?: Partial<Record<Line, string>>;
  /** Tally counts saves inside the handler. `hidden`: Undo is not told of its state. `named`: the author names it to Undo. */
  readonly tally?: "hidden" | "named";
}

export const shelfLayer = ({
  auditLimit,
  lines,
  names = {},
  retired = [],
  searchChecked,
  tally: counted,
}: Options) =>
  Shelf.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      for (const name of retired) yield* State.retire(name);
      const tally = counted === undefined ? undefined : yield* Tally.make("tally");

      let edits: ReturnType<Effect.Success<ReturnType<typeof Undo.make>>["over"]> | undefined;
      let audit: Effect.Success<ReturnType<typeof Audit.make>> | undefined;
      let search:
        | {
            readonly find: (
              word: string,
            ) => Effect.Effect<ReadonlyArray<number>, never, State.CurrentProcess>;
          }
        | undefined;
      for (const line of lines) {
        if (line === "undo")
          edits = (yield* Undo.make(names.undo ?? "edits")).over([notes], {
            restores: counted === "named" ? [tally!.state] : [],
          });
        if (line === "audit")
          audit = yield* Audit.make(
            names.audit ?? "audit",
            auditLimit === undefined ? {} : { limit: auditLimit },
          );
        if (line === "search")
          search = yield* Search.make(names.search ?? "search", {
            of: notes,
            key: (note) => note.id,
            text: (note) => (note.archived ? undefined : note.text),
            ...(searchChecked === undefined ? {} : { checked: searchChecked }),
          });
      }
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      const none = Effect.succeed({ _tag: "Empty" as const });

      return {
        outputs: {
          active,
          nextUndo: edits?.choice ?? none,
          nextRedo: edits?.redoChoice ?? none,
          trail: audit?.trail ?? Effect.succeed([]),
          saves: tally?.count ?? Effect.succeed(0),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(notes, (all) => [...all, note]);
            if (tally !== undefined) yield* tally.bump;
            yield* Shelf.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const note = (yield* active).find((note) => note.id === id);
            if (note === undefined) return yield* new Missing({ id });
            yield* State.update(notes, (all) =>
              all.map((each) => (each.id === id ? { ...each, archived: true } : each)),
            );
            return { ...note, archived: true };
          }),
          // With no Search, the page reads the list itself. A caller cannot tell.
          find: ({ word }) =>
            search?.find(word) ??
            Effect.map(active, (all) =>
              all
                .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
                .map((note) => note.id),
            ),
          undo: ({ edit }) => edits?.undoThe(edit) ?? Effect.succeed("blocked" as const),
          redo: ({ edit }) => edits?.redoThe(edit) ?? Effect.succeed("blocked" as const),
        },
      };
    }),
  );
