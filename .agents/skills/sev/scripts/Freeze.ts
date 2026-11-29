// Freeze: what a sev0 does to CI, as code (decision 0532). Today's lead tooling, run on our own
// laptop; it is not product.
//
//   loop   every beat, cancel each unfinished run that is not the merge queue's, not main's `check`
//          push run and not on a branch the allow list names, until the log says the sev0 closed. In a sev0 the owner has
//          emptied the queue, so its runs are none, and keeping them is harmless
//   ended  after a close, wait until the loop has said it ended, so no cancel comes after
//
// The loop reads the log again before each cancel, so a close, a `next` or an `allow` counts at
// once (on the GitHub issue store, within the time a read is kept). It never asks for a rerun: the
// service has none.
//
// The newest loop wins. A loop started again, from any session, writes its own `looping` line, and
// a loop that reads a newer one than its own ends at once, so the container a loop died in may
// still be alive and the two never cancel side by side. Each beat ends with a heartbeat in the log's
// store, which `status` prints, so a session can tell a live loop from a dead one.
//
// Every agent on the login shares GitHub's rate limit, so the loop spends it with care. A cancel
// GitHub answers with a 4xx that is not its rate limit is asked once a sev0: on 2026-11-18 twelve
// runs stuck in `queued` since 2026-11-11 answered every cancel with a 409, "has not been queued
// yet", and asking again each beat spent the whole limit. A 5xx or no answer at all is asked again
// next beat: GitHub may answer it then, as it did after a 502 that night. A rate limit ends the
// beat, and the loop asks nothing until GitHub takes calls again. Both are read from the log, so a
// loop started again keeps them too, and the next sev0 starts with neither.
import { Console, DateTime, Duration, Effect, Schema, Array as Arr, Option } from "effect";
import * as Level from "./Level.ts";
import { Log } from "./Log.ts";
import type { RateLimited, Run, WorkflowRunsError } from "./WorkflowRuns.ts";
import { WorkflowRuns } from "./WorkflowRuns.ts";

// ---------------------------------------------------------------- the deciding part

/** Why a run is kept: it is the merge queue's, its branch fixes the emergency, it is main's own `check` run, or a `survivors` run started on main. */
export const Verdict = Schema.TaggedUnion({
  keep: { reason: Schema.Literals(["queue", "allowed", "main", "survivors"]) },
  cancel: {},
});

export type Verdict = typeof Verdict.Type;

/**
 * What the freeze does with one unfinished run. A merge queue run is kept: in a sev0 the owner has
 * emptied the queue first, so there is none, and canceling one would take its pull request out of
 * the queue behind the owner's back. Main's own `check` run on a push is kept too, so a red main is
 * seen while the freeze holds (0611); main's full run (`scheduled`) is canceled, as every other push
 * run is, and `close` starts it again. A `survivors` run started by hand on main is kept too: the
 * mutation guard check of a fix's review runs only there (`survivors.yaml`), and on 2026-11-28 the
 * freeze canceled one.
 */
export const verdict = (run: Run, allow: ReadonlyArray<string>): Verdict =>
  run.event === "merge_group"
    ? Verdict.cases.keep.make({ reason: "queue" })
    : allow.includes(run.branch)
      ? Verdict.cases.keep.make({ reason: "allowed" })
      : run.workflow === "check" && run.event === "push" && run.branch === "main"
        ? Verdict.cases.keep.make({ reason: "main" })
        : run.workflow === "survivors" && run.event === "workflow_dispatch" && run.branch === "main"
          ? Verdict.cases.keep.make({ reason: "survivors" })
          : Verdict.cases.cancel.make({});

/**
 * How many cancel loops of the latest sev0 have not said they ended. A close that no loop answered
 * writes one `ended` by `close`, which ends them all.
 */
export const running = (entries: ReadonlyArray<Level.Entry>): number => {
  const from = Arr.findLastIndex(entries, (e) => e._tag === "opened");
  const latest = entries.slice(Option.getOrElse(from, () => 0));

  if (Arr.some(latest, (e) => e._tag === "ended" && e.by === "close")) {
    return 0;
  }

  return Arr.filter(latest, (e) => e._tag === "looping").length - Arr.filter(latest, (e) => e._tag === "ended").length;
};

/**
 * Whether GitHub gives the same answer to a cancel asked again: a 4xx (RFC 9110, section 15.5). A
 * rate limit is a 4xx too, but it comes as `RateLimited` and never reaches this.
 */
const refuses = (status: number | null): status is number => status !== null && status >= 400 && status < 500;

/** The runs a sev0's lines say GitHub refused to cancel. */
const refused = (lines: ReadonlyArray<Level.Entry>): ReadonlySet<number> =>
  new Set(Arr.flatMap(lines, (e) => (e._tag === "refused" ? [e.id] : [])));

/** When GitHub takes calls again, by a sev0's latest rate limit; `null` when it hit none. */
const retryAt = (lines: ReadonlyArray<Level.Entry>): DateTime.Utc | null =>
  Option.match(Arr.findLast(lines, Level.Entry.guards.limited), { onNone: () => null, onSome: (e) => e.until });

/** How long the loop rests: one beat, or until GitHub takes calls again when that is later. */
export const delay = (every: Duration.Duration, until: DateTime.Utc | null, now: DateTime.Utc): Duration.Duration =>
  until === null ? every : Duration.max(every, DateTime.distance(now, until));

// ---------------------------------------------------------------- the loop

/** A loop's own `looping` line, by which it knows whether a newer loop took over. */
type Me = { readonly at: string; readonly pid: number };

/** The newest `looping` line of a sev0's lines is not `me`: a loop started after it took over. */
export const supersedes = (lines: ReadonlyArray<Level.Entry>, me: Me): boolean =>
  Option.exists(Arr.findLast(lines, Level.Entry.guards.looping), (e) => e.at !== me.at || e.pid !== me.pid);

/** The open sev0 as the loop holds it between reads. */
type Open = {
  readonly allow: ReadonlyArray<string>;
  readonly refused: ReadonlySet<number>;
  readonly retryAt: DateTime.Utc | null;
};

/** A loop's last good read of the log, and whether the reads since have failed. */
type Held = { last: Open | null; failing: boolean };

/**
 * The open sev0 as the loop reads it before each call; `null` once it closed, or once a newer loop
 * took over from `me`. When the log cannot be read (GitHub fails, or its limit is spent) the loop
 * goes on with `held`, its last good read, and says so once, with a `failed` line: only a log that
 * reads closed, or a newer loop, ends it.
 */
const open = Effect.fnUntraced(function* (home: string, me: Me | null = null, held: Held | null = null) {
  const got = yield* Effect.result(Level.read(home));

  if (got._tag === "Failure") {
    const error = got.failure;

    if (error._tag !== "LogError" || held === null || held.last === null) {
      return yield* error;
    }

    if (!held.failing) {
      held.failing = true;
      yield* note(
        home,
        Level.Entry.cases.failed.make({ at: yield* Level.now, call: "log", id: null, reason: error.reason }),
      );
      yield* Console.log(`sev: could not read the sev log: ${error.reason}; going on with the last one read`);
    }

    return held.last;
  }

  const { entries, sev0 } = got.success;

  if (sev0._tag === "closed") {
    return null;
  }

  const lines = entries.slice(sev0.index);

  if (me !== null && supersedes(lines, me)) {
    return null;
  }

  const now: Open = { allow: sev0.allow, refused: refused(lines), retryAt: retryAt(lines) };

  if (held !== null) {
    held.last = now;
    held.failing = false;
  }

  return now;
});

const runLine = (run: Run) => `${run.id} ${run.workflow} ${run.event} ${run.branch}`;

/** Adds a line the loop writes; those follow any log, so this never refuses. */
const note = (home: string, entry: Level.Entry) => Effect.asVoid(Level.write(home, entry));

/**
 * Logs one failed call: the list when `run` is `null`, else that run's cancel. A rate limit is
 * `limited`, so the loop waits it out. A cancel GitHub refuses is `refused`, logged once and not
 * asked again in this sev0. Anything else is `failed`, and asked again next beat.
 */
const failed = Effect.fnUntraced(function* (home: string, run: Run | null, error: WorkflowRunsError | RateLimited) {
  const at = yield* Level.now;
  const call = run === null ? "unfinished" : "cancel";
  const id = run === null ? null : run.id;
  const tried = run === null ? "list the runs" : `cancel ${runLine(run)}`;

  if (error._tag === "RateLimited") {
    yield* note(home, Level.Entry.cases.limited.make({ at, call, id, until: error.until, reason: error.reason }));

    return yield* Console.log(
      `sev: could not ${tried}: GitHub's rate limit; nothing is asked before ${DateTime.formatIso(error.until)}`,
    );
  }

  if (run !== null && refuses(error.status)) {
    yield* note(home, Level.Entry.cases.refused.make({ at, id: run.id, status: error.status, reason: error.reason }));

    return yield* Console.log(`sev: could not ${tried}: ${error.reason}; not asked again in this sev0`);
  }

  yield* note(home, Level.Entry.cases.failed.make({ at, call, id, reason: error.reason }));
  yield* Console.log(`sev: could not ${tried}: ${error.reason}`);
});

/**
 * One beat: list what has not finished, then cancel each run the verdict cancels and GitHub has not
 * refused. A rate limit ends the beat at once.
 */
const beat = Effect.fn("Freeze.beat")(function* (home: string, me: Me, held: Held) {
  const github = yield* WorkflowRuns;
  const listed = yield* Effect.result(github.unfinished);

  if (listed._tag === "Failure") {
    return yield* failed(home, null, listed.failure);
  }

  for (const run of listed.success) {
    const sev0 = yield* open(home, me, held);

    if (sev0 === null) {
      return;
    }

    if (verdict(run, sev0.allow)._tag === "keep" || sev0.refused.has(run.id)) {
      continue;
    }

    const done = yield* Effect.result(github.cancel(run.id));

    if (done._tag === "Success") {
      yield* note(home, Level.Entry.cases.canceled.make({ at: yield* Level.now, run }));
      yield* Console.log(`sev: canceled ${runLine(run)}`);
      continue;
    }

    yield* failed(home, run, done.failure);

    if (done.failure._tag === "RateLimited") {
      return;
    }
  }
});

/**
 * Waits one beat, or until GitHub takes calls again when that is later, a second at a time, and
 * ends early once the sev0 closed. A wait longer than a beat beats once a beat, so a loop waiting out
 * a rate limit still reads as alive.
 */
const rest = Effect.fn("Freeze.rest")(function* (home: string, every: Duration.Duration, me: Me, held: Held) {
  const sev0 = yield* open(home, me, held);

  if (sev0 === null) {
    return;
  }

  const wait = Duration.toSeconds(delay(every, sev0.retryAt, yield* DateTime.now));
  const beatEvery = Math.max(1, Duration.toSeconds(every));

  for (let waited = 1; waited <= wait; waited += 1) {
    yield* Effect.sleep(Duration.seconds(1));

    if ((yield* open(home, me, held)) === null) {
      return;
    }

    if (waited < wait && waited % beatEvery === 0) {
      yield* (yield* Log).beat(home, yield* Level.now);
    }
  }
});

/** Reads the log until it answers, a beat apart: a loop started while GitHub fails waits for it. */
const firstRead = Effect.fnUntraced(function* (home: string, every: Duration.Duration) {
  for (;;) {
    const got = yield* Effect.result(open(home));

    if (got._tag === "Success") {
      return got.success;
    }

    if (got.failure._tag !== "LogError") {
      return yield* got.failure;
    }

    yield* Console.log(`sev: could not read the sev log: ${got.failure.reason}; asking again in a beat`);
    yield* Effect.sleep(Duration.max(every, Duration.seconds(1)));
  }
});

/**
 * Cancels every run the verdict cancels, a beat at a time, until the sev0 closes or a newer loop
 * takes over. Each beat ends with a heartbeat.
 */
export const loop = Effect.fn("Freeze.loop")(function* (home: string, every: Duration.Duration, pid: number) {
  if ((yield* firstRead(home, every)) === null) {
    return yield* Level.Refused.make({ reason: "no sev0 is open" });
  }

  const me: Me = { at: yield* Level.now, pid };
  const held: Held = { last: null, failing: false };
  yield* note(home, Level.Entry.cases.looping.make({ ...me, every: Duration.toSeconds(every) }));
  yield* Console.log("sev: the cancel loop started; a loop started after it takes over");
  // A loop started again inside a rate limit waits it out before its first call.
  yield* rest(home, Duration.zero, me, held);

  while ((yield* open(home, me, held)) !== null) {
    yield* beat(home, me, held);
    yield* (yield* Log).beat(home, yield* Level.now);
    yield* rest(home, every, me, held);
  }

  yield* note(home, Level.Entry.cases.ended.make({ at: yield* Level.now, by: "loop" }));
  const after = yield* Effect.result(Level.read(home));
  yield* Console.log(
    after._tag === "Success" && after.success.sev0._tag === "open"
      ? "sev: the cancel loop ended: a newer loop took over"
      : "sev: the cancel loop ended",
  );
});

/** How the wait after a close ended: every loop said it ended, or one did not in time. */
export const Ended = Schema.Literals(["answered", "unanswered"]);

export type Ended = typeof Ended.Type;

/**
 * After a close: waits up to `wait` for each loop of this sev0 to say it ended. When one does not
 * (it died with its shell), this writes the end itself: a late loop reads the log before each
 * cancel, so it cancels nothing more.
 */
export const ended = Effect.fn("Freeze.ended")(function* (home: string, wait: Duration.Duration) {
  const left = Effect.map(Level.log(home), running);

  for (let seconds = Duration.toSeconds(wait); seconds > 0 && (yield* left) > 0; seconds -= 1) {
    yield* Effect.sleep(Duration.seconds(1));
  }

  if ((yield* left) <= 0) {
    return "answered" satisfies Ended;
  }

  yield* note(home, Level.Entry.cases.ended.make({ at: yield* Level.now, by: "close" }));

  return "unanswered" satisfies Ended;
});
