/**
 * What one read of GitHub saves: the open pull requests as they stood, and every merge of one unbroken stretch of time.
 * The saved file is this and nothing else. It holds no comment or description text, no person's name and no token.
 */
import { Schema } from "effect";

/** A time in UTC, as GitHub writes it: whole seconds. */
export const Time = Schema.DateTimeUtcFromString;
export type Time = typeof Time.Type;

/** A value GitHub gave whole, or the reason it is not known. A reader has to handle both. */
export const Known = <S extends Schema.Top>(value: S) =>
  Schema.Union([
    Schema.TaggedStruct("Known", { value }),
    Schema.TaggedStruct("Unknown", { reason: Schema.String }),
  ]);
export type Known<A> =
  | { readonly _tag: "Known"; readonly value: A }
  | { readonly _tag: "Unknown"; readonly reason: string };

export const known = <A>(value: A): Known<A> => ({ _tag: "Known", value });
export const unknown = (reason: string): Known<never> => ({ _tag: "Unknown", reason });

/** A member's comment that starts with `merge-ready` or `changes: <n>`. `commit` is the one it says it read. */
export const Answered = Schema.TaggedStruct("Answered", {
  at: Time,
  says: Schema.Literals(["merge-ready", "changes"]),
  commit: Schema.OptionFromNullOr(Schema.String),
  url: Schema.String,
});
export type Answered = typeof Answered.Type;

/** How one try in the queue ended, in GitHub's own reasons. */
export const Ending = Schema.Literals(["merged", "failed-checks", "conflict", "by-hand", "other"]);
export type Ending = typeof Ending.Type;

/** What moves a pull request from one part of its life to the next. */
export const Event = Schema.Union([
  Answered,
  Schema.TaggedStruct("Queued", { at: Time }),
  Schema.TaggedStruct("Left", { at: Time, reason: Ending }),
]);
export type Event = typeof Event.Type;

/** A ticket that a pull request has a closing link to. */
export const Ticket = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  openedAt: Time,
  closedAt: Schema.OptionFromNullOr(Time),
  /** Closed as completed, not as "not planned" or as a duplicate. */
  completed: Schema.Boolean,
});
export type Ticket = typeof Ticket.Type;

/** One job of a queue build, and the names of the jobs it waited on. */
export const Job = Schema.Struct({
  name: Schema.String,
  after: Schema.Array(Schema.String),
  startedAt: Time,
  endedAt: Time,
});
export type Job = typeof Job.Type;

/** The queue build that merged a pull request. */
export const Build = Schema.Struct({
  url: Schema.String,
  createdAt: Time,
  jobs: Schema.Array(Job),
});
export type Build = typeof Build.Type;

/**
 * When a required check of any of the pull request's commits had not finished: from the start of that build to the
 * check's end. `seenFrom` is null when every commit was read, else nothing before it is known.
 */
export const Checked = Schema.Struct({
  seenFrom: Schema.OptionFromNullOr(Time),
  ran: Schema.Array(Schema.Struct({ from: Time, to: Time })),
});
export type Checked = typeof Checked.Type;

export const Merged = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  openedAt: Time,
  mergedAt: Time,
  events: Known(Schema.Array(Event)),
  checked: Known(Checked),
  closes: Known(Schema.Array(Ticket)),
  build: Known(Build),
});
export type Merged = typeof Merged.Type;

/** One check of the newest commit. No `startedAt` when it waits for a machine, no `ended` while it runs. */
export const Check = Schema.Struct({
  name: Schema.String,
  startedAt: Schema.OptionFromNullOr(Time),
  ended: Schema.OptionFromNullOr(
    Schema.Struct({
      at: Time,
      result: Schema.Literals(["passed", "skipped", "failed", "cancelled"]),
    }),
  ),
});
export type Check = typeof Check.Type;

export const Open = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  openedAt: Time,
  draft: Schema.Boolean,
  /** The newest commit's full id. */
  newest: Schema.String,
  conflict: Known(Schema.Boolean),
  queuedAt: Schema.OptionFromNullOr(Time),
  autoMerge: Schema.Boolean,
  checks: Known(Schema.Array(Check)),
  answers: Known(Schema.Array(Answered)),
});
export type Open = typeof Open.Type;

/** One try to read GitHub: when, what it cost, and why it stopped early if it did. */
export const Try = Schema.Struct({
  at: Time,
  points: Schema.Int,
  failed: Schema.NullOr(Schema.String),
});
export type Try = typeof Try.Type;

const head = {
  version: Schema.Literal(1),
  repository: Schema.String,
  tries: Schema.Array(Try),
};

/** `open` is as it stood at `at`. `merged` is every merge at or after `from` and before `at`, with no hole. */
export const Snapshot = Schema.TaggedStruct("Snapshot", {
  ...head,
  at: Time,
  from: Time,
  /** The names of the checks main requires. */
  required: Schema.Array(Schema.String),
  merged: Schema.Array(Merged),
  open: Schema.Array(Open),
});
export type Snapshot = typeof Snapshot.Type;

/** What the file holds: a snapshot, or only the tries when none has been read whole yet. */
export const Saved = Schema.Union([Snapshot, Schema.TaggedStruct("NothingRead", head)]);
export type Saved = typeof Saved.Type;
