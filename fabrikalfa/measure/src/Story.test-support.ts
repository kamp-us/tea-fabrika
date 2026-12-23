// A pull request's life told as stretches of time in one part each, and the snapshot rows that GitHub's events for that
// life would leave. A law's expected numbers are sums over the stretches, never read back from the events.
import { Array as Arr, DateTime, Option, Schema } from "effect";

import type { Part } from "./Delivery.ts";
import {
  type Answered,
  type Build,
  type Ending,
  type Job,
  known,
  type Merged,
  type QueueEvent,
  type Snapshot,
  type Ticket,
} from "./Snapshot.ts";

const START = DateTime.makeUnsafe("2026-12-22T08:00:00Z");

/** The time this many seconds after `START`. */
export const at = (seconds: number): DateTime.Utc => DateTime.add(START, { seconds });

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

export const Seconds = between(0, 20_000);

const Endings = Schema.Literals(["failed-checks", "conflict", "by-hand", "other"]);

/** One drawn step. `pick` chooses among the parts that may come next. */
const Step = Schema.Struct({
  pick: between(0, 2),
  seconds: Schema.Union([Schema.Literal(0), Seconds]),
  running: Schema.Array(Schema.Union([Schema.Literal(0), Seconds])).check(Schema.isMaxLength(4)),
  answerInQueue: Schema.Boolean,
  buildElsewhere: Schema.Boolean,
  reason: Endings,
});

export const Life = Schema.Struct({
  first: Seconds,
  steps: Schema.Array(Step).check(Schema.isMaxLength(9)),
  /** GitHub may write the last "removed, merged" event a moment after the merge, or we may not have it. */
  lastEvent: Schema.Literals(["with the merge", "2 seconds later", "missing"]),
});
type Life = typeof Life.Type;

interface TryTold {
  readonly from: number;
  readonly to: number;
  readonly ended: Ending;
}

interface Told {
  readonly answers: ReadonlyArray<Answered>;
  readonly queue: ReadonlyArray<QueueEvent>;
  readonly ran: ReadonlyArray<{ readonly from: DateTime.Utc; readonly to: DateTime.Utc }>;
  /** Seconds in each part. */
  readonly parts: Readonly<Record<Part, number>>;
  readonly tries: ReadonlyArray<TryTold>;
  /** From opened to merged. */
  readonly length: number;
  /** When the first stretch of being reviewed began that lasted at all. */
  readonly firstReviewed: Option.Option<number>;
}

export const answered = (
  seconds: number,
  says: Answered["says"],
  commit: Option.Option<string> = Option.none(),
): Answered => ({
  _tag: "Answered",
  at: at(seconds),
  says,
  commit,
  url: `https://github.com/o/r/pull/1#issuecomment-${seconds}`,
});

/** Tells a drawn life that starts `opened` seconds after `START`. At most four tries in the queue. */
export const tell = (life: Life, opened: number): Told => {
  const parts: Record<Part, number> = {
    "before-the-first-answer": life.first,
    "after-changes": 0,
    "reviewed-checks-running": 0,
    "reviewed-nothing-running": 0,
    "in-the-queue": 0,
    "out-of-the-queue": 0,
  };
  const answers: Array<Answered> = [];
  const queue: Array<QueueEvent> = [];
  const ran: Array<{ from: DateTime.Utc; to: DateTime.Utc }> = [];
  const tries: Array<TryTold> = [];
  let firstReviewed = Option.none<number>();
  let now = opened + life.first;
  let queued: number | undefined;
  let count = 0;

  for (const step of life.steps) {
    if (queued !== undefined) {
      queue.push({ _tag: "Left", at: at(now), reason: step.reason });
      tries.push({ from: queued, to: now, ended: step.reason });
      queued = undefined;
      // An answer in the same second as the leaving could be read either way, so at least one second passes.
      parts["out-of-the-queue"] += step.seconds + 1;
      now += step.seconds + 1;
    } else if (step.pick === 0 && count < 4) {
      queue.push({ _tag: "Queued", at: at(now) });
      queued = now;
      count += 1;
      if (step.answerInQueue) {
        answers.push(answered(now + Math.floor(step.seconds / 2), "changes"));
      }
      parts["in-the-queue"] += step.seconds + 1;
      now += step.seconds + 1;
    } else if (step.pick === 1) {
      answers.push(answered(now, "changes"));
      if (step.buildElsewhere) {
        ran.push({ from: at(now), to: at(now + step.seconds) });
      }
      parts["after-changes"] += step.seconds;
      now += step.seconds;
    } else {
      answers.push(answered(now, "merge-ready"));
      if (step.seconds + step.running.reduce((sum, each) => sum + each, 0) > 0) {
        firstReviewed = Option.orElse(firstReviewed, () => Option.some(now));
      }
      // Running and not running take turns. Each running stretch is told as two builds that overlap.
      for (const [index, seconds] of step.running.entries()) {
        if (index % 2 === 0) {
          const third = Math.floor(seconds / 3);
          ran.push({ from: at(now), to: at(now + seconds - third) });
          ran.push({ from: at(now + third), to: at(now + seconds) });
          parts["reviewed-checks-running"] += seconds;
        } else {
          parts["reviewed-nothing-running"] += seconds;
        }
        now += seconds;
      }
      parts["reviewed-nothing-running"] += step.seconds;
      now += step.seconds;
    }
  }

  if (queued !== undefined) {
    tries.push({ from: queued, to: now, ended: "merged" });
    if (life.lastEvent !== "missing") {
      const late = life.lastEvent === "2 seconds later" ? 2 : 0;
      queue.push({ _tag: "Left", at: at(now + late), reason: "merged" });
    }
  }

  // A comment after the merge changes nothing.
  answers.push(answered(now + 60, "changes"));

  return {
    answers,
    queue,
    ran: ran.toReversed(),
    parts,
    tries,
    length: now - opened,
    firstReviewed,
  };
};

/** A merged pull request that was opened and merged at these seconds, with nothing else known to have happened. */
export const merged = (
  number: number,
  opened: number,
  mergedAt: number,
  more: Partial<Merged> = {},
): Merged => ({
  number,
  title: `Change ${number}`,
  url: `https://github.com/o/r/pull/${number}`,
  openedAt: at(opened),
  mergedAt: at(mergedAt),
  answers: known([]),
  queue: known([]),
  checked: known({ seenFrom: Option.none(), ran: [] }),
  closes: known([]),
  build: known({ url: "https://github.com/o/r/actions/runs/1", createdAt: at(opened), jobs: [] }),
  ...more,
});

/** Later than any drawn life ends: ten steps of a few 20,000 seconds each. */
const END = 10_000_000;

export const snapshot = (more: Partial<Snapshot> = {}): Snapshot => ({
  _tag: "Snapshot",
  version: 1,
  repository: "o/r",
  at: at(END),
  from: at(-END),
  required: ["ci-required", "gitleaks"],
  merged: [],
  open: [],
  tries: [{ at: at(END), points: 9, failed: null }],
  ahead: Option.none(),
  ...more,
});

export const everything = {
  _tag: "Between",
  from: at(-END),
  to: at(END),
} as const;

export const ticket = (number: number, more: Partial<Ticket> = {}): Ticket => ({
  number,
  title: `Ticket ${number}`,
  url: `https://github.com/o/r/issues/${number}`,
  openedAt: at(-3600),
  closedAt: Option.none(),
  completed: true,
  ...more,
});

/** A drawn build: a chain of jobs, each with the seconds it waited for a machine and ran, and shorter jobs beside it. */
export const Chain = Schema.Array(
  Schema.Struct({ wait: Seconds, run: Seconds, beside: Schema.Boolean, early: between(1, 500) }),
).check(Schema.isMinLength(1), Schema.isMaxLength(6));

export const build = (chain: typeof Chain.Type, created: number): Build => {
  const jobs: Array<Job> = [];
  let ready = created;

  for (const [index, { wait, run, beside, early }] of chain.entries()) {
    const before = jobs.filter((job) => job.name.endsWith(` ${index - 1}`)).map(({ name }) => name);
    const ends = ready + wait + run;
    jobs.push({
      name: `chain ${index}`,
      after: before,
      startedAt: at(ready + wait),
      endedAt: at(ends),
    });
    // A job beside the chain ends earlier, so it is on no longest path, whatever it waited.
    if (beside) {
      const ended = Math.max(ready, ends - early);
      if (ended < ends) {
        jobs.push({
          name: `beside ${index}`,
          after: before,
          startedAt: at(Math.max(ready, ended - 1)),
          endedAt: at(ended),
        });
      }
    }
    ready = ends;
  }

  return {
    url: "https://github.com/o/r/actions/runs/7",
    createdAt: at(created),
    jobs: jobs.toReversed(),
  };
};

/** The middle by its meaning: the smallest value that at least this share of all values does not pass. */
export const reached = (values: ReadonlyArray<number>, share: number): number | undefined =>
  Arr.sort(values, (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0)).find(
    (value) => values.filter((other) => other <= value).length >= share * values.length,
  );

/** Minutes of the answer back to whole seconds. */
export const seconds = (minutes: number): number => {
  const whole = Math.round(minutes * 60);
  if (Math.abs(minutes * 60 - whole) > 0.01) {
    throw new Error(`${minutes} minutes is no whole number of seconds`);
  }
  return whole;
};
