/**
 * Candidate 2's pages: the contract stays apart from its code, and the rival's parts are taken in. Notes with three
 * libraries, Bank and Jobs.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import * as Fold from "../../candidate2/Fold.ts";
import { Program, State } from "../../candidate2/kalfa.ts";
import * as UndoContract from "../../candidate2/UndoContract.ts";

/**
 * Deletion 3: what is taken out of Undo. A test sets these before it opens a program. All `false` is candidate 2.
 * - `button`: the handlers ignore the edit a button names and take back whatever is next.
 * - `place`: an edit is named by its place in the record alone (the name before `origin`).
 * - `family`: Undo is not told of the family. `asks`: a step that asked outside is not blocked.
 * - `restores`: the local rule is not given, so Undo falls back to whole steps.
 */
export const cut = { button: false, place: false, family: false, asks: false, restores: false };
const undoLibrary = () =>
  Undo.make("edits", {
    ...(cut.place ? { identity: "place" as const } : {}),
    ...(cut.asks ? { asks: "keep" as const } : {}),
  });
type Over = ReturnType<Effect.Success<ReturnType<typeof Undo.make>>["over"]>;
/** With the button cut: the payload is not read. The handler presses whatever the output shows now. */
const unheld = (edits: Over): Over =>
  !cut.button
    ? edits
    : {
        ...edits,
        inputs: {
          undo: () =>
            Effect.flatMap(edits.choice, (next) =>
              next._tag === "Ready" ? edits.undoThe(next.edit) : Effect.succeed("blocked" as const),
            ),
          redo: () =>
            Effect.flatMap(edits.redoChoice, (next) =>
              next._tag === "Ready" ? edits.redoThe(next.edit) : Effect.succeed("blocked" as const),
            ),
        },
      };

// ---- Notes: the contract ----
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Line = Schema.Struct({
  name: Schema.String,
  states: Schema.Array(Schema.String),
  away: Schema.optionalKey(Schema.Literal(true)),
});
const Trail = Schema.Struct({ full: Schema.Boolean, lines: Schema.Array(Line) });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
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
export const fault = { die: false };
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
export type Line = "undo" | "audit" | "search";
export const notesLayer = (
  lines: ReadonlyArray<Line> = ["undo", "audit", "search"],
  {
    auditLimit,
    retired = [],
  }: { readonly auditLimit?: number; readonly retired?: ReadonlyArray<string> } = {},
) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      for (const name of retired) yield* State.retire(name);
      let edits: ReturnType<Effect.Success<ReturnType<typeof Undo.make>>["over"]> | undefined;
      let audit: Effect.Success<ReturnType<typeof Fold.make<typeof Trail>>> | undefined;
      let search: Effect.Success<ReturnType<typeof Fold.make<typeof Index>>> | undefined;
      for (const line of lines) {
        // One line for each library.
        if (line === "undo")
          edits = unheld(
            (yield* undoLibrary()).over([notes], cut.restores ? {} : { restores: [] }),
          );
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
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(notes, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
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

// ---- Bank ----
export class Short extends Schema.TaggedError<Short>()("Short", { has: Schema.Int }) {}
export class NoAccount extends Schema.TaggedError<NoAccount>()("NoAccount", {
  id: Schema.String,
}) {}
export class Broken extends Schema.TaggedError<Broken>()("Broken", { rule: Schema.String }) {}
export const bankFault = { mints: false };
export const Bank = Program.make("bank", {
  inputs: RpcGroup.make(
    Rpc.make("open", { payload: { id: Schema.String, amount: Schema.Int }, success: Schema.Int }),
    Rpc.make("transfer", {
      payload: { from: Schema.String, to: Schema.String, amount: Schema.Int },
      success: Schema.Int,
      error: Schema.Union([Short, NoAccount, Broken]),
    }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("balance", { payload: { id: Schema.String }, success: Schema.Int }),
  ),
  outputs: { total: Schema.Int, ...UndoContract.outputs },
});
export const BankLive = Bank.toLayer(
  Effect.gen(function* () {
    const account = yield* State.family("accounts", { schema: Schema.Int, defaultValue: () => 0 });
    const ids = yield* State.make("ids", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const edits = unheld(
      (yield* undoLibrary()).over([ids], {
        ...(cut.restores ? {} : { restores: [] }),
        ...(cut.family ? {} : { family: [account] }),
      }),
    );
    const total = Effect.flatMap(State.get(ids), (all) =>
      Effect.map(
        Effect.forEach(all, (id) => State.get(account(id))),
        (amounts) => amounts.reduce((sum, amount) => sum + amount, 0),
      ),
    );
    /** A rule over one input, as a function around its handler. It reads the total before and after, inside the step. */
    const keepsTotal =
      <P, A, E, R>(handler: (payload: P) => Effect.Effect<A, E, R>) =>
      (payload: P) =>
        Effect.gen(function* () {
          const was = yield* total;
          const answer = yield* handler(payload);
          const now = yield* total;
          if (now !== was)
            return yield* new Broken({
              rule: `a transfer changed the total from ${was} to ${now}`,
            });
          return answer;
        });
    return {
      outputs: { total, ...edits.outputs },
      reads: { balance: ({ id }) => State.get(account(id)) },
      inputs: {
        open: Effect.fnUntraced(function* ({ amount, id }) {
          yield* State.update(ids, (all) => (all.includes(id) ? all : [...all, id]));
          yield* State.set(account(id), amount);
          return amount;
        }),
        transfer: keepsTotal(
          Effect.fnUntraced(function* ({
            amount,
            from,
            to,
          }: {
            readonly amount: number;
            readonly from: string;
            readonly to: string;
          }) {
            const all = yield* State.get(ids);
            if (!all.includes(from)) return yield* new NoAccount({ id: from });
            if (!all.includes(to)) return yield* new NoAccount({ id: to });
            const has = yield* State.get(account(from));
            if (has < amount) return yield* new Short({ has });
            if (!bankFault.mints) yield* State.set(account(from), has - amount);
            yield* State.update(account(to), (n) => n + amount);
            return has - amount;
          }),
        ),
        ...edits.inputs,
      },
    };
  }),
);

// ---- Jobs ----
const Job = Schema.Struct({
  id: Schema.Int,
  url: Schema.String,
  status: Schema.Literals(["running", "done"]),
  size: Schema.optionalKey(Schema.Int),
});
export const outside: { hold: Promise<void> | undefined } = { hold: undefined };
export const Jobs = Program.make("jobs", {
  inputs: RpcGroup.make(
    Rpc.make("start", { payload: { url: Schema.String }, success: Schema.Int }),
  ).merge(UndoContract.inputs),
  events: { done: Schema.Struct({ id: Schema.Int }) },
  outputs: { jobs: Schema.Array(Job), ...UndoContract.outputs },
});
export const JobsLive = Jobs.toLayer(
  Effect.gen(function* () {
    const jobs = yield* State.make("jobs", { schema: Schema.Array(Job), defaultValue: () => [] });
    const ids = yield* Sequence.make("job-ids");
    const edits = unheld((yield* undoLibrary()).over([jobs], cut.restores ? {} : { restores: [] }));
    const fetch = yield* Command.make("fetch", {
      payload: { id: Schema.Int, url: Schema.String },
      success: Schema.Struct({ size: Schema.Int }),
      run: () =>
        Effect.as(
          Effect.promise(() => outside.hold ?? Promise.resolve()),
          { size: 100 },
        ),
      onSuccess: ({ size }, { id }) =>
        Effect.andThen(
          State.update(jobs, (all) =>
            all.map((job) => (job.id === id ? { ...job, status: "done" as const, size } : job)),
          ),
          Jobs.emit("done", { id }),
        ),
    });
    return {
      outputs: { jobs: State.get(jobs), ...edits.outputs },
      reads: {},
      inputs: {
        start: Effect.fnUntraced(function* ({ url }) {
          const id = yield* ids.next;
          yield* State.update(jobs, (all) => [...all, { id, url, status: "running" as const }]);
          yield* Command.request(fetch, { id, url });
          return id;
        }),
        ...edits.inputs,
      },
    };
  }),
);
