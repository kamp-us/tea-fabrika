/** The rival's pages: Notes, Bank and Jobs, each one object. */
import { Effect, Schema } from "effect";

import * as Machine from "./Machine.ts";
import { audit, search } from "./Others.ts";
import * as Undo from "./Undo.ts";

// ---- Notes ----
export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
  pinned: Schema.Boolean,
});
const List = Schema.Array(Note);
export class EmptyNote extends Schema.TaggedError<EmptyNote>()("EmptyNote", {}) {}
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}
/** A test sets this: saving the text `b` then answers with a bad id, or throws. */
export const fault: { kind: "value" | "die" | "mended" } = { kind: "mended" };

const N = Machine.model({ notes: List, next: Schema.Int });
const change = (
  model: { readonly notes: ReadonlyArray<typeof Note.Type> },
  id: number,
  to: Partial<typeof Note.Type>,
) => {
  const note = model.notes.find((note) => note.id === id && !note.archived);
  if (note === undefined) return Machine.fail(new Missing({ id }));
  const next = { ...note, ...to };
  return {
    model: { notes: model.notes.map((each) => (each.id === id ? next : each)) },
    answer: next,
  };
};
export type Line = "undo" | "audit" | "search";
export const notes = (
  lines: ReadonlyArray<Line> = ["undo"],
  {
    auditLimit,
    retired,
  }: { readonly auditLimit?: number; readonly retired?: ReadonlyArray<string> } = {},
) =>
  Machine.make("notes", {
    ...(retired === undefined ? {} : { retired }),
    model: N.fields,
    init: () => ({ notes: [], next: 1 }),
    inputs: {
      save: N.input({
        payload: { text: Schema.String },
        success: Note,
        error: EmptyNote,
        run: (model, { text }) => {
          if (text.trim() === "") return Machine.fail(new EmptyNote());
          if (text === "b" && fault.kind === "die") throw new Error("a bug");
          const note = { id: model.next, text, archived: false, pinned: false };
          return {
            model: { notes: [...model.notes, note], next: model.next + 1 },
            answer: text === "b" && fault.kind === "value" ? { ...note, id: note.id + 0.5 } : note,
            events: [["saved", { id: note.id }]],
          };
        },
      }),
      archive: N.input({
        payload: { id: Schema.Int },
        success: Note,
        error: Missing,
        run: (model, { id }) => {
          const next = change(model, id, { archived: true });
          return next instanceof Machine.Failed
            ? next
            : { ...next, events: [["archived", { id }]] };
        },
      }),
      pin: N.input({
        payload: { id: Schema.Int, pinned: Schema.Boolean },
        success: Note,
        error: Missing,
        run: (model, { id, pinned }) => change(model, id, { pinned }),
      }),
    },
    outputs: { active: N.output(List, (model) => model.notes.filter((note) => !note.archived)) },
    events: {
      saved: Schema.Struct({ id: Schema.Int }),
      archived: Schema.Struct({ id: Schema.Int }),
    },
    uses: lines.map((line) =>
      line === "undo"
        ? Undo.use("edits", { over: ["notes"] })
        : line === "audit"
          ? audit("audit", auditLimit === undefined ? {} : { limit: auditLimit })
          : search<typeof Note.Type>("search", {
              of: "notes",
              id: (note) => note.id,
              text: (note) => (note.archived ? undefined : note.text),
            }),
    ),
  });

// ---- Bank ----
export class Short extends Schema.TaggedError<Short>()("Short", { has: Schema.Int }) {}
export class NoAccount extends Schema.TaggedError<NoAccount>()("NoAccount", {
  id: Schema.String,
}) {}
export class Broken extends Schema.TaggedError<Broken>()("Broken", { rule: Schema.String }) {}
export const bankFault = { mints: false };
const B = Machine.model({ accounts: Schema.Record(Schema.String, Schema.Int) });
type Accounts = { readonly accounts: Readonly<Record<string, number>> };
const total = (model: Accounts) =>
  Object.values(model.accounts).reduce((sum, amount) => sum + amount, 0);
/** A rule over one input, written by the author as a plain function around the handler. Its failure is declared. */
const keepsTotal =
  <P>(
    run: (
      model: Accounts,
      payload: P,
    ) => Machine.Next<Accounts, number> | Machine.Failed<Short | NoAccount>,
  ) =>
  (model: Accounts, payload: P) => {
    const next = run(model, payload);
    if (next instanceof Machine.Failed) return next;
    const [was, now] = [total(model), total({ ...model, ...next.model })];
    return now === was
      ? next
      : Machine.fail(new Broken({ rule: `a transfer changed the total from ${was} to ${now}` }));
  };
export const bank = Machine.make("bank", {
  model: B.fields,
  init: () => ({ accounts: {} }),
  inputs: {
    open: B.input({
      payload: { id: Schema.String, amount: Schema.Int },
      success: Schema.Int,
      run: (model, { amount, id }) => ({
        model: { accounts: { ...model.accounts, [id]: amount } },
        answer: amount,
      }),
    }),
    transfer: B.input({
      payload: { from: Schema.String, to: Schema.String, amount: Schema.Int },
      success: Schema.Int,
      error: Schema.Union([Short, NoAccount, Broken]),
      run: keepsTotal(
        (model, { amount, from, to }: { amount: number; from: string; to: string }) => {
          const [has, into] = [model.accounts[from], model.accounts[to]];
          if (has === undefined) return Machine.fail(new NoAccount({ id: from }));
          if (into === undefined) return Machine.fail(new NoAccount({ id: to }));
          if (has < amount) return Machine.fail(new Short({ has }));
          return {
            model: {
              accounts: {
                ...model.accounts,
                [from]: bankFault.mints ? has : has - amount,
                [to]: into + amount,
              },
            },
            answer: has - amount,
          };
        },
      ),
    }),
  },
  outputs: {
    total: B.output(Schema.Int, total),
    balance: B.output(Schema.UndefinedOr(Schema.Int), (model, id: string) => model.accounts[id]),
  },
  uses: [Undo.use("edits", { over: ["accounts"] })],
});

// ---- Jobs ----
const Job = Schema.Struct({
  id: Schema.Int,
  url: Schema.String,
  status: Schema.Literals(["running", "done", "failed", "cancelled"]),
  size: Schema.optionalKey(Schema.Int),
});
export class FetchFailed extends Schema.TaggedError<FetchFailed>()("FetchFailed", {
  message: Schema.String,
}) {}
export class NoJob extends Schema.TaggedError<NoJob>()("NoJob", { id: Schema.Int }) {}
export const outside: {
  size: number;
  fails: boolean;
  hold: Promise<void> | undefined;
  runs: Array<string>;
} = { size: 100, fails: false, hold: undefined, runs: [] };
const J = Machine.model({ jobs: Schema.Array(Job), next: Schema.Int });
type JobsModel = { readonly jobs: ReadonlyArray<typeof Job.Type>; readonly next: number };
const settle = (
  model: JobsModel,
  id: number,
  to: Partial<typeof Job.Type>,
  event: readonly [string, unknown],
) =>
  model.jobs.some((job) => job.id === id && job.status === "running")
    ? {
        model: { jobs: model.jobs.map((job) => (job.id === id ? { ...job, ...to } : job)) },
        events: [event],
      }
    : {};
export const jobs = Machine.make("jobs", {
  model: J.fields,
  init: () => ({ jobs: [], next: 1 }),
  inputs: {
    start: J.input({
      payload: { url: Schema.String },
      success: Schema.Int,
      run: (model, { url }) => ({
        model: {
          jobs: [...model.jobs, { id: model.next, url, status: "running" as const }],
          next: model.next + 1,
        },
        answer: model.next,
        asks: [["fetch", { id: model.next, url }]],
      }),
    }),
    cancel: J.input({
      payload: { id: Schema.Int },
      success: Schema.String,
      error: NoJob,
      run: (model, { id }) => {
        const job = model.jobs.find((job) => job.id === id);
        if (job === undefined) return Machine.fail(new NoJob({ id }));
        return {
          model: {
            jobs: model.jobs.map((each) =>
              each.id === id && each.status === "running"
                ? { ...each, status: "cancelled" as const }
                : each,
            ),
          },
          answer: job.status === "running" ? "cancelled" : job.status,
        };
      },
    }),
  },
  outputs: { jobs: J.output(Schema.Array(Job), (model) => model.jobs) },
  events: {
    done: Schema.Struct({ id: Schema.Int, size: Schema.Int }),
    failed: Schema.Struct({ id: Schema.Int }),
  },
  outside: {
    fetch: J.outside({
      payload: { id: Schema.Int, url: Schema.String },
      success: Schema.Struct({ size: Schema.Int }),
      error: FetchFailed,
      run: ({ url }, request) =>
        Effect.gen(function* () {
          outside.runs.push(`${url} ${request.id}`);
          if (outside.hold !== undefined) yield* Effect.promise(() => outside.hold!);
          if (outside.fails) return yield* new FetchFailed({ message: "no answer" });
          return { size: outside.size };
        }),
      onSuccess: (model, { size }, { id }) =>
        settle(model, id, { status: "done", size }, ["done", { id, size }]),
      onFailure: (model, _, { id }) => settle(model, id, { status: "failed" }, ["failed", { id }]),
    }),
  },
  uses: [Undo.use("edits", { over: ["jobs"] })],
});
