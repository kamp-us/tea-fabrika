/**
 * THE SMALLEST VERSION's pages: Notes with Undo, Audit and Search, then Bank, then Jobs. Each is a contract (two
 * `RpcGroup`s and events) and its code (handlers and reads), against the callers and tests of candidate 2.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Fold from "../../candidate2/Fold.ts";
import { Program, State } from "./kalfa.ts";
import * as Undo from "./Undo.ts";
import * as UndoContract from "./UndoContract.ts";

// ---- Notes: the contract ----
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Trail = Schema.Struct({
  full: Schema.Boolean,
  lines: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      states: Schema.Array(Schema.String),
      away: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("find", { payload: { word: Schema.String }, success: Schema.Array(Schema.Number) }),
    Rpc.make("active", { success: List }),
    Rpc.make("trail", { success: Trail }),
    Rpc.make("behind", { success: Schema.Array(Schema.String) }),
  ).merge(UndoContract.reads),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
});

// ---- Notes: the code ----
/** A test sets this to make Audit's fold throw. */
export const fault = { die: false };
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
      for (const name of retired) if (name !== "search") yield* State.retire(name);
      // One line for each library. Search is not one: it is the read `find`, and it keeps nothing.
      const edits = lines.includes("undo") ? (yield* Undo.make("edits")).over([notes]) : Undo.none;
      const audit = lines.includes("audit")
        ? yield* Fold.make("audit", {
            schema: Trail,
            init: () => ({ full: false, lines: [] }),
            over: [notes],
            fold: (trail, step) => {
              if (fault.die) throw new Error("audit: a bug in the library");
              if (step.changed.length === 0) return trail;
              if (auditLimit !== undefined && trail.lines.length >= auditLimit)
                return { ...trail, full: true };
              const line = { name: step.name, states: step.changed.toSorted() };
              return {
                full: false,
                lines: [...trail.lines, step.away ? { ...line, away: true as const } : line],
              };
            },
          })
        : undefined;
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      return {
        reads: {
          active: () => active,
          find: ({ word }) =>
            Effect.map(active, (all) =>
              all
                .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
                .map((note) => note.id),
            ),
          trail: () => audit?.value ?? Effect.succeed({ full: false, lines: [] }),
          behind: () =>
            Effect.map(audit?.behind ?? Effect.succeed(false), (behind) =>
              behind ? ["audit"] : [],
            ),
          ...edits.reads,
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
          ...edits.inputs,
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
    Rpc.make("total", { success: Schema.Int }),
  ).merge(UndoContract.reads),
});
export const BankLive = Bank.toLayer(
  Effect.gen(function* () {
    // One state that holds a record. There is no family.
    const accounts = yield* State.make("accounts", {
      schema: Schema.Record(Schema.String, Schema.Int),
      defaultValue: () => ({}),
    });
    const edits = (yield* Undo.make("edits")).over([accounts]);
    const total = Effect.map(State.get(accounts), (all) =>
      Object.values(all).reduce((sum, amount) => sum + amount, 0),
    );
    return {
      reads: {
        balance: ({ id }) => Effect.map(State.get(accounts), (all) => all[id] ?? 0),
        total: () => total,
        ...edits.reads,
      },
      inputs: {
        open: Effect.fnUntraced(function* ({ amount, id }) {
          yield* State.update(accounts, (all) => ({ ...all, [id]: amount }));
          return amount;
        }),
        transfer: Effect.fnUntraced(function* ({ amount, from, to }) {
          const was = yield* State.get(accounts);
          if (!(from in was)) return yield* new NoAccount({ id: from });
          if (!(to in was)) return yield* new NoAccount({ id: to });
          const has = was[from]!;
          if (has < amount) return yield* new Short({ has });
          yield* State.update(accounts, (all) => ({
            ...all,
            [from]: bankFault.mints ? has : has - amount,
            [to]: all[to]! + amount,
          }));
          // A rule over the step: a failure drops everything the step wrote.
          const [before, now] = [Object.values(was).reduce((a, b) => a + b, 0), yield* total];
          if (now !== before)
            return yield* new Broken({
              rule: `a transfer changed the total from ${before} to ${now}`,
            });
          return has - amount;
        }),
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
  reads: RpcGroup.make(Rpc.make("jobs", { success: Schema.Array(Job) })).merge(UndoContract.reads),
  events: { done: Schema.Struct({ id: Schema.Int }) },
});
export const JobsLive = Jobs.toLayer(
  Effect.gen(function* () {
    const jobs = yield* State.make("jobs", { schema: Schema.Array(Job), defaultValue: () => [] });
    const ids = yield* Sequence.make("job-ids");
    const edits = (yield* Undo.make("edits")).over([jobs]);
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
      reads: { jobs: () => State.get(jobs), ...edits.reads },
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
