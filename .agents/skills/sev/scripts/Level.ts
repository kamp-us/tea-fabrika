import { Array as Arr, DateTime, Effect, Option, Order, Result, Schema } from "effect";
// Level: the level CI is in, as data (decision 0532 for sev0, 0542 for the two levels and sev1).
// Today's lead tooling, run on our own laptop; it is not product.
//
//   sev0   the owner called it; the log below holds it, from `opened` to `closed`
//   sev1   no sev0 is open, and at least one `ci-scheduled` issue is open: the full run is red,
//          or a CI speed number is over its goal. Nobody calls it. The issues are its record, and
//          the log holds only one fact: which branch is the fix now landing (0611)
//   none   neither
//
// The log is one line per fact, never rewritten, kept where Log.ts says: a GitHub issue when sev.ts
// runs, so any session reads the same log, and a file in a folder for the laws. The sev0 is folded from it, so two sev0s open at once cannot be written: `open` is
// refused while one is open. A line that does not follow (two sessions that close at once) is set
// aside on a read and named, so one stray line never stops every command.
import { Log } from "./Log.ts";
import { Run } from "./WorkflowRuns.ts";

/** A command was refused: the level does not stand the way it needs. The reason says how it does. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  reason: Schema.String,
}) {}

// ---------------------------------------------------------------- the log

const Branches = Schema.Array(Schema.String);

/** One line of the log. `at` is when it was written, `by` who made the call. */
export const Entry = Schema.TaggedUnion({
  /**
   * A sev0 began. Only the owner calls one, so `by` has one value. `issues` are the open
   * `ci-scheduled` issues it began over (a sev1 before it); `null` when they could not be read.
   */
  opened: {
    at: Schema.String,
    by: Schema.Literal("owner"),
    reason: Schema.String,
    allow: Branches,
    issues: Schema.NullOr(Schema.Array(Schema.Finite)),
  },
  allowed: { at: Schema.String, branch: Schema.String },
  /** The allow list became `branch` alone; `before` is the list it replaced. */
  next: { at: Schema.String, branch: Schema.String, before: Branches },
  /**
   * The lead named `branch` as the one fix of a sev1 now landing, or dropped it (`branch` is `null`).
   * `issues` are the open `ci-scheduled` issues it answers.
   */
  fix: { at: Schema.String, branch: Schema.NullOr(Schema.String), issues: Schema.Array(Schema.Finite) },
  /** A cancel loop started, in process `pid`. */
  /**
   * A cancel loop started, in process `pid`, beating every `every` seconds (left out by lines written
   * before it was kept), so a reader judges its heartbeat by its own beat.
   */
  looping: { at: Schema.String, pid: Schema.Finite, every: Schema.optional(Schema.Finite) },
  canceled: { at: Schema.String, run: Run },
  /**
   * A call to GitHub that failed, and is asked again next beat: no answer came, GitHub answered a
   * 5xx, or its answer was not one we read. `id` is the run it was for, `null` for a list. `log` is
   * a read of the sev log itself, which the loop goes on without, on the last log it read. Lines
   * written before `refused` and `limited` existed read the same way, whatever their reason says.
   */
  failed: {
    at: Schema.String,
    call: Schema.Literals(["unfinished", "cancel", "log"]),
    id: Schema.NullOr(Schema.Finite),
    reason: Schema.String,
  },
  /** GitHub answered the cancel of run `id` with `status`, a 4xx that is not its rate limit: not asked again in this sev0. */
  refused: { at: Schema.String, id: Schema.Finite, status: Schema.Int, reason: Schema.String },
  /** GitHub refused a call for its rate limit, so the loop asks it nothing until `until`. */
  limited: {
    at: Schema.String,
    call: Schema.Literals(["unfinished", "cancel"]),
    id: Schema.NullOr(Schema.Finite),
    until: Schema.DateTimeUtcFromString,
    reason: Schema.String,
  },
  /** The loop ended: it saw the close (`loop`), or no loop answered the close in time (`close`). */
  ended: { at: Schema.String, by: Schema.Literals(["loop", "close"]) },
  /** The sev0 ended: every fix merged (the lead says so), or the owner called it off. */
  closed: { at: Schema.String, by: Schema.Literals(["owner", "lead"]) },
  /** `sev.ts land` took pull request `pr` at head `sha` (its branch `branch`): its checks passed, and its merge is in flight. */
  landing: { at: Schema.String, pr: Schema.Finite, sha: Schema.String, branch: Schema.String },
  /** The land of `pr` merged; `merge` is the commit main holds for it. */
  landed: { at: Schema.String, pr: Schema.Finite, sha: Schema.String, merge: Schema.String },
  /** The land of `pr` ended with no merge, and why. */
  unlanded: { at: Schema.String, pr: Schema.Finite, reason: Schema.String },
});

export type Entry = typeof Entry.Type;

// ---------------------------------------------------------------- the level

/** The sev0, as the log folds to it. */
export const Sev0 = Schema.TaggedUnion({
  closed: {},
  /** `index` is the line of the log its `opened` is on, so a summary reads only this sev0. */
  open: { since: Schema.String, reason: Schema.String, allow: Branches, index: Schema.Finite },
});

export type Sev0 = typeof Sev0.Type;

/** One open `ci-scheduled` issue: what keeps a sev1 on. `since` is when it was opened. */
export const Alert = Schema.Struct({ number: Schema.Finite, title: Schema.String, since: Schema.String });

export type Alert = typeof Alert.Type;

/** The level CI is in now. A sev1's `fix` is the branch named as its fix now landing, or `null`. */
export const Level = Schema.TaggedUnion({
  none: {},
  sev1: { issues: Schema.Array(Alert), fix: Schema.NullOr(Schema.String) },
  sev0: { since: Schema.String, reason: Schema.String, allow: Branches },
});

export type Level = typeof Level.Type;

/** The level from the sev0 and the open issues: an open sev0 wins, then any open issue. */
export const level = (sev0: Sev0, issues: ReadonlyArray<Alert>, fix: string | null = null): Level =>
  sev0._tag === "open"
    ? Level.cases.sev0.make({ since: sev0.since, reason: sev0.reason, allow: sev0.allow })
    : issues.length > 0
      ? Level.cases.sev1.make({ issues, fix })
      : Level.cases.none.make({});

/**
 * The branch named as the sev1's fix: the newest `fix` line, unless it is a drop, or none of the
 * issues it answered is open any more, or an open issue opened after it was named. Issue numbers
 * only grow, so an issue opened after the fix is one above every number the fix answered: the clock
 * plays no part (0611).
 */
export const sev1Fix = (entries: ReadonlyArray<Entry>, issues: ReadonlyArray<Alert>): string | null => {
  const named = Arr.findLast(entries, Entry.guards.fix);

  if (Option.isNone(named) || named.value.branch === null) {
    return null;
  }

  const answered = named.value.issues;
  const answersOpen = Arr.some(issues, (i) => answered.includes(i.number));
  const newest = Math.max(...answered);
  const newer = Arr.some(issues, (i) => i.number > newest);

  return answersOpen && !newer ? named.value.branch : null;
};

/**
 * The branches an open sev0 holds as fixes: those `open --allow` and `next` named, which `allow`
 * (a ready pull request, 0603) did not. `lines` are the log from the sev0's `opened` on.
 */
export const sev0Fixes = (lines: ReadonlyArray<Entry>): ReadonlyArray<string> => {
  let named: ReadonlyArray<string> = [];

  for (const e of lines) {
    named = e._tag === "opened" ? e.allow : e._tag === "next" ? [e.branch] : named;
  }

  return named;
};

/**
 * The admin route the log gives, as the lead's merge reads it (0611): an open sev0 lists its branches
 * and which of them are fixes, and names no sev1 fix; with none open, the one fix `sev.ts fix` named,
 * while an issue it answers is open. A branch the log does not name is no fix. The open issues are
 * `Result`: when they did not read, no sev1 fix is named (fail closed), and the rest of the route is
 * still given, so a docs-only merge needs no fix (0183).
 */
export const routeFromLog = (
  entries: ReadonlyArray<Entry>,
  sev0: Sev0,
  issues: Result.Result<ReadonlyArray<Alert>, string>,
): { readonly sev0: Array<string>; readonly sev0Fixes: Array<string>; readonly sev1: string | null } =>
  sev0._tag === "open"
    ? { sev0: [...sev0.allow], sev0Fixes: [...sev0Fixes(entries.slice(sev0.index))], sev1: null }
    : { sev0: [], sev0Fixes: [], sev1: Result.isSuccess(issues) ? sev1Fix(entries, issues.success) : null };

/** The sev0 after one more line at `index`; a line that does not follow is refused with why. */
export const step = (sev0: Sev0, entry: Entry, index: number): Result.Result<Sev0, string> => {
  switch (entry._tag) {
    case "opened":
      return sev0._tag === "open"
        ? Result.fail(`a sev0 is open already, since ${sev0.since}`)
        : Result.succeed(Sev0.cases.open.make({ since: entry.at, reason: entry.reason, allow: entry.allow, index }));
    case "allowed":
      return sev0._tag === "closed"
        ? Result.fail("no sev0 is open")
        : Result.succeed(
            sev0.allow.includes(entry.branch)
              ? sev0
              : Sev0.cases.open.make({ ...sev0, allow: [...sev0.allow, entry.branch] }),
          );
    case "next":
      return sev0._tag === "closed"
        ? Result.fail("no sev0 is open")
        : Result.succeed(Sev0.cases.open.make({ ...sev0, allow: [entry.branch] }));
    case "closed":
      return sev0._tag === "closed" ? Result.fail("no sev0 is open") : Result.succeed(Sev0.cases.closed.make({}));
    // What the loop writes and the sev1's fix change no sev0; a late cancel may follow a close.
    case "fix":
    case "landing":
    case "landed":
    case "unlanded":
    case "looping":
    case "canceled":
    case "failed":
    case "refused":
    case "limited":
    case "ended":
      return Result.succeed(sev0);
  }
};

/** The sev0 the whole log folds to; the first line that does not follow fails it. */
export const fold = (entries: ReadonlyArray<Entry>): Result.Result<Sev0, string> => {
  let sev0: Sev0 = Sev0.cases.closed.make({});

  for (const [index, entry] of entries.entries()) {
    const next = step(sev0, entry, index);

    if (Result.isFailure(next)) {
      return Result.fail(`line ${index + 1} of the log (${entry._tag}): ${next.failure}`);
    }

    sev0 = next.success;
  }

  return Result.succeed(sev0);
};

// ---------------------------------------------------------------- the log file

const EntryJson = Schema.fromJsonString(Entry);

/** Now, as the log writes it. */
export const now = Effect.map(DateTime.now, DateTime.formatIso);

/** The lines a cancel loop writes: they follow any log, so they are added without a read (`step`). */
const LOOP_LINES: ReadonlyArray<Entry["_tag"]> = ["looping", "canceled", "failed", "refused", "limited", "ended"];

/** One line the log holds that is set aside: it is not one this script wrote, or it does not follow. */
export type Skipped = { readonly line: number; readonly reason: string };

/**
 * The sev0 the log folds to, setting aside each line that does not follow and saying why. Two
 * sessions that close at once both write a close; the second is set aside, so one stray line never
 * stops every command. `fold` stays the strict check of a log one writer made.
 */
export const settle = (
  entries: ReadonlyArray<Entry>,
): { readonly sev0: Sev0; readonly kept: Array<Entry>; readonly skipped: Array<Skipped> } => {
  let sev0: Sev0 = Sev0.cases.closed.make({});
  // The lines that follow, so every reader of the log (the summary, the walk, the loops' count) sees
  // only what the level was settled from; the sev0's `index` counts among them.
  const kept: Array<Entry> = [];
  const skipped: Array<Skipped> = [];

  for (const [index, entry] of entries.entries()) {
    const next = step(sev0, entry, kept.length);

    if (Result.isFailure(next)) {
      skipped.push({ line: index + 1, reason: `${entry._tag}: ${next.failure}` });
    } else {
      sev0 = next.success;
      kept.push(entry);
    }
  }

  return { sev0, kept, skipped };
};

/** The log's lines as entries, and the lines that do not read as one; `fresh` asks the store anew. */
const decoded = Effect.fn("Level.entries")(function* (home: string, fresh: boolean) {
  const lines = yield* (yield* Log).lines(home, fresh);

  const read = yield* Effect.forEach(lines, (line) => Effect.result(Schema.decodeEffect(EntryJson)(line)), {
    concurrency: "unbounded",
  });

  const entries: Array<Entry> = [];
  // Where each entry stands among all the log's lines, so a line set aside is named by its place there.
  const places: Array<number> = [];
  const unread: Array<Skipped> = [];

  for (const [index, r] of read.entries()) {
    if (Result.isSuccess(r)) {
      entries.push(r.success);
      places.push(index + 1);
    } else {
      unread.push({ line: index + 1, reason: "not a line this script wrote" });
    }
  }

  return { entries, places, unread };
});

/** Every line of the log of `home` that reads as an entry and follows, oldest first; none before the first sev0. */
export const log = Effect.fn("Level.log")(function* (home: string) {
  return settle((yield* decoded(home, false)).entries).kept;
});

/**
 * The log's lines that follow, the sev0 they settle to, and each line set aside (named by its place
 * among all the log's lines); `fresh` reads the store anew, past any kept read.
 */
export const read = Effect.fn("Level.read")(function* (home: string, fresh = false) {
  const { entries, places, unread } = yield* decoded(home, fresh);
  const { sev0, kept, skipped } = settle(entries);
  const named = Arr.map(skipped, (s) => ({ ...s, line: places[s.line - 1] ?? s.line }));

  return {
    entries: kept,
    sev0,
    skipped: Arr.sort(
      [...unread, ...named],
      Order.mapInput(Order.Number, (s: Skipped) => s.line),
    ),
  };
});

/**
 * Adds one line to the log once it follows the log as it stands, read anew, so no command writes a
 * second sev0 or a close with none open. A loop's line follows any log and is added without a read,
 * so a loop that cannot read the log can still say so.
 */
export const write = Effect.fn("Level.write")(function* (home: string, entry: Entry) {
  if (LOOP_LINES.includes(entry._tag)) {
    yield* (yield* Log).append(home, Schema.encodeSync(EntryJson)(entry), entry._tag);

    return null;
  }

  const { entries, sev0 } = yield* read(home, true);
  const next = step(sev0, entry, entries.length);

  if (Result.isFailure(next)) {
    return yield* Refused.make({ reason: next.failure });
  }

  yield* (yield* Log).append(home, Schema.encodeSync(EntryJson)(entry), entry._tag);

  return next.success;
});
