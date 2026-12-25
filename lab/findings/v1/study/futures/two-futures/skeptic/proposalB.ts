/**
 * Proposal B (spell checker) as a plain copy of `Notes` from `../../../../candidate2/pages.ts`. Proposal A adds `pin`.
 * Proposal B asks an outside spell checker on each save. The checker is an inert recorder that only counts.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../../../edits/lib/Scoped.ts";
import * as Fold from "../../../../candidate2/Fold.ts";
import { Program, State } from "../../../../candidate2/kalfa.ts";
import * as UndoContract from "../../../../candidate2/UndoContract.ts";

/** The outside spell checker: a fake. It keeps each request it was sent and does nothing else. */
export const recorder = { requests: [] as Array<string> };

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  archived: Schema.Boolean,
  spelling: Schema.optionalKey(Schema.String),
});
const List = Schema.Array(Note);
const Line = Schema.Struct({
  name: Schema.String,
  states: Schema.Array(Schema.String),
  away: Schema.optionalKey(Schema.Literal(true)),
});
const Trail = Schema.Struct({ full: Schema.Boolean, lines: Schema.Array(Line) });
class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const NotesB = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("find", { payload: { word: Schema.String }, success: Schema.Array(Schema.Number) }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: {
    active: List,
    trail: Trail,
    behind: Schema.Array(Schema.String),
    ...UndoContract.outputs,
  },
});

// ---- Notes: the code ----
/** A test sets this to make Audit's fold throw. */
const fault = { die: false };
const wordsOf = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((word) => word !== ""),
  ),
];
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Number));
const index = (all: ReadonlyArray<typeof Note.Type>) => {
  const words: Record<string, Array<number>> = {};
  for (const note of all)
    if (!note.archived) for (const word of wordsOf(note.text)) (words[word] ??= []).push(note.id);
  return words;
};
type Line = "undo" | "audit" | "search";
export const notesLayerB = (
  lines: ReadonlyArray<Line> = ["undo", "audit", "search"],
  {
    auditLimit,
    retired = [],
  }: { readonly auditLimit?: number; readonly retired?: ReadonlyArray<string> } = {},
) =>
  NotesB.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      for (const name of retired) yield* State.retire(name);
      let edits: ReturnType<Effect.Success<ReturnType<typeof Undo.make>>["over"]> | undefined;
      let audit: Effect.Success<ReturnType<typeof Fold.make<typeof Trail>>> | undefined;
      let search: Effect.Success<ReturnType<typeof Fold.make<typeof Index>>> | undefined;
      for (const line of lines) {
        // One line for each library.
        if (line === "undo") edits = (yield* Undo.make("edits")).over([notes], { restores: [] });
        if (line === "audit")
          audit = yield* Fold.make("audit", {
            schema: Trail,
            init: () => ({ full: false, lines: [] }),
            over: [notes],
            fold: (trail, step) => {
              if (fault.die) throw new Error("audit: a bug in the library");
              if (step.changed.length === 0) return trail;
              if (auditLimit !== undefined && trail.lines.length >= auditLimit)
                return { ...trail, full: true };
              return {
                full: false,
                lines: [
                  ...trail.lines,
                  {
                    name: step.name,
                    states: step.changed.toSorted(),
                    ...(step.away ? { away: true as const } : {}),
                  },
                ],
              };
            },
          });
        if (line === "search")
          search = yield* Fold.make("search", {
            schema: Index,
            init: () => ({}),
            over: [notes],
            fold: (_, step) => index(step.after.notes as ReadonlyArray<typeof Note.Type>),
          });
      }
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      const none = Effect.succeed({ _tag: "Empty" as const });
      return {
        outputs: {
          active,
          trail: audit?.value ?? Effect.succeed({ full: false, lines: [] }),
          behind: Effect.map(audit?.behind ?? Effect.succeed(false), (behind) =>
            behind ? ["audit"] : [],
          ),
          // Undo's two outputs and two handlers, by a spread each.
          ...(edits?.outputs ?? { nextUndo: none, nextRedo: none }),
        },
        reads: {
          // An index that is not up to date is not trusted: the read looks at the list itself.
          find: ({ word }) =>
            Effect.gen(function* () {
              const words =
                search !== undefined && (yield* search.fresh)
                  ? yield* search.value
                  : index(yield* State.get(notes));
              return words[word.toLowerCase()] ?? [];
            }),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            // Proposal B: ask the outside spell checker and keep its answer.
            const spelling = yield* Effect.sync(() => {
              recorder.requests.push(text);
              return "ok";
            });
            const note = { id: yield* ids.next, text, archived: false, spelling };
            yield* State.update(notes, (all) => [...all, note]);
            yield* NotesB.emit("saved", { id: note.id });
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
          ...(edits?.inputs ?? {
            undo: () => Effect.succeed("blocked" as const),
            redo: () => Effect.succeed("blocked" as const),
          }),
        },
      };
    }),
  );
