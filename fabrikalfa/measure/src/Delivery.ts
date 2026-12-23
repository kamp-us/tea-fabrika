/**
 * The one place that calculates how work moves. Pure: no clock, no network, no file. The words are in `GLOSSARY.md`.
 *
 * `DeliveryAnswer` is what the command prints and what the page draws. In it `null` always means unknown, and
 * `unknown` counts each gap and names the pull requests behind it.
 */
import { DateTime, Option, Record, Schema } from "effect";

import {
  type Answered,
  type Build,
  type Check,
  type Checked,
  Ending,
  type Job,
  type Known,
  type Merged,
  type Open,
  type QueueEvent,
  type Snapshot,
  type Ticket,
  Time,
} from "./Snapshot.ts";
import { resolve, type Window } from "./Window.ts";

/** Minutes to four places: a second is 0.0167, so no second is lost. */
const Minutes = Schema.Finite;
const Numbers = Schema.Array(Schema.Int);

/**
 * The nearest-rank middle and 90th percentile. Under 10 values there is no 90th, and `values` holds them all. All of it
 * is null when the file holds no part of the window.
 */
const Spread = Schema.Struct({
  n: Schema.NullOr(Schema.Int),
  middle: Schema.NullOr(Minutes),
  slowestTenth: Schema.NullOr(Minutes),
  longest: Schema.NullOr(Minutes),
  values: Schema.NullOr(Schema.Array(Minutes)),
  unit: Schema.Literal("minutes"),
});
type Spread = typeof Spread.Type;

/** Where a pull request is between two events. */
export const PARTS = [
  "before-the-first-answer",
  "after-changes",
  "reviewed-checks-running",
  "reviewed-nothing-running",
  "in-the-queue",
  "out-of-the-queue",
] as const;
export const Part = Schema.Literals(PARTS);
export type Part = typeof Part.Type;

const WAITS = ["queue", "conflict", "changes", "checks", "review", "nobody", "unknown"] as const;
export const WaitsFor = Schema.Literals(WAITS);
export type WaitsFor = typeof WaitsFor.Type;

const link = { number: Schema.Int, title: Schema.String, url: Schema.String };

export const DeliveryAnswer = Schema.Struct({
  version: Schema.Literal(1),
  repository: Schema.String,
  window: Schema.Struct({
    from: Time,
    to: Time,
    /**
     * False when the file reaches over only a part of the window. Then `holds` is that part, or null for none. With none,
     * everything about merged pull requests is null: that there were none is not known either.
     */
    covered: Schema.Boolean,
    holds: Schema.NullOr(Schema.Struct({ from: Time, to: Time })),
  }),
  read: Schema.Struct({
    at: Time,
    lastTry: Schema.Struct({ at: Time, failed: Schema.NullOr(Schema.String) }),
  }),
  /** Open pull requests as they stood at `read.at`, whatever the window. */
  open: Schema.Struct({
    count: Schema.Int,
    waits: Schema.Array(Schema.Struct({ for: WaitsFor, count: Schema.Int, pullRequests: Numbers })),
    pullRequests: Schema.Array(
      Schema.Struct({
        ...link,
        openedAt: Time,
        age: Minutes,
        draft: Schema.Boolean,
        waitsFor: WaitsFor,
        since: Schema.NullOr(Time),
        why: Schema.String,
        /** The review answer the row rests on. */
        answer: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  merged: Schema.Struct({
    openedToMerged: Spread,
    pullRequests: Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          ...link,
          openedAt: Time,
          mergedAt: Time,
          minutes: Minutes,
          parts: Schema.NullOr(Schema.Record(Part, Minutes)),
          answers: Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                at: Time,
                says: Schema.Literals(["merge-ready", "changes"]),
                /** The commit it says it read. Null when its text leaves a doubt. */
                commit: Schema.NullOr(Schema.String),
                url: Schema.String,
              }),
            ),
          ),
          tries: Schema.NullOr(
            Schema.Array(Schema.Struct({ from: Time, to: Time, ended: Ending, minutes: Minutes })),
          ),
          machineWait: Schema.NullOr(Minutes),
          build: Schema.NullOr(Schema.String),
        }),
      ),
    ),
  }),
  /**
   * All of it is over the merged pull requests whose parts are known, and all of it is null when none are. `share` is
   * of their whole open time, and `n` is how many had any time in the part.
   */
  parts: Schema.Array(
    Schema.Struct({
      part: Part,
      minutes: Schema.NullOr(Minutes),
      share: Schema.NullOr(Schema.Finite),
      n: Schema.NullOr(Schema.Int),
    }),
  ),
  /** Tries are over the pull requests whose queue events are known. The others are a gap in `unknown`. */
  queue: Schema.Struct({
    tries: Schema.NullOr(Schema.Int),
    left: Schema.NullOr(
      Schema.Array(Schema.Struct({ reason: Ending, count: Schema.Int, pullRequests: Numbers })),
    ),
    queueTime: Spread,
    machineWait: Spread,
  }),
  /**
   * Tickets a merge closed. `links` counts every ticket a merged pull request links to, also those that do not fit.
   * Pull requests whose links are not known are a gap in `unknown`.
   */
  tickets: Schema.Struct({
    links: Schema.NullOr(Schema.Int),
    filedToMerged: Spread,
    closed: Schema.NullOr(
      Schema.Array(Schema.Struct({ ...link, by: Schema.Int, minutes: Minutes })),
    ),
  }),
  unknown: Schema.Array(
    Schema.Struct({
      what: Schema.String,
      count: Schema.NullOr(Schema.Int),
      pullRequests: Schema.NullOr(Numbers),
    }),
  ),
});
export type DeliveryAnswer = typeof DeliveryAnswer.Type;

/** The names of the gaps, in the order `unknown` lists them. */
export const GAPS = {
  noTicket: "merged pull requests that close no ticket",
  parts: "merged pull requests whose parts are not known",
  tries: "merged pull requests whose tries in the queue are not known",
  machineWait: "merged pull requests whose machine wait is not known",
  tickets: "merged pull requests whose ticket links are not known",
  commit: "merged pull requests with a review answer that does not say which commit it read",
  openCommit: "open pull requests with a review answer that does not say which commit it read",
  waitsFor: "open pull requests where it is not known what they wait for",
  since: "open pull requests where it is not known since when they wait",
} as const;

type Row<K extends "merged" | "open"> = NonNullable<DeliveryAnswer[K]["pullRequests"]>[number];

const millis = DateTime.toEpochMillis;
const total = (values: ReadonlyArray<number>) => values.reduce((sum, each) => sum + each, 0);

/** Times are whole seconds, so nothing is lost here, and sums are made before this. */
const inMinutes = (milliseconds: number) => Math.round(milliseconds / 6) / 10_000;

const spread = (milliseconds: ReadonlyArray<number>): Spread => {
  const sorted = milliseconds.toSorted((a, b) => a - b);
  const n = sorted.length;
  const rank = (percent: number) => {
    const value = sorted[Math.ceil((percent * n) / 100) - 1];
    return value === undefined ? null : inMinutes(value);
  };
  const few = n < 10;
  return {
    n,
    middle: rank(50),
    slowestTenth: few ? null : rank(90),
    longest: rank(100),
    values: few ? sorted.map(inMinutes) : null,
    unit: "minutes",
  };
};

interface Between {
  readonly from: number;
  readonly to: number;
}

/** How long the builds ran inside a stretch. Builds that overlap count once. */
const running = (ran: ReadonlyArray<Between>, { from, to }: Between): number => {
  let covered = from;
  let time = 0;
  for (const each of ran.toSorted((a, b) => a.from - b.from)) {
    const start = Math.max(each.from, covered);
    const end = Math.min(each.to, to);
    if (end > start) {
      time += end - start;
      covered = end;
    }
  }
  return time;
};

/** Where a pull request is, before "reviewed" is told apart by what its checks did. */
type Place = Exclude<Part, "reviewed-checks-running" | "reviewed-nothing-running"> | "reviewed";

interface QueueTry extends Between {
  readonly ended: Ending;
}

/**
 * One walk over the events of a merged pull request. Every moment from opened to merged is in one place, so the parts
 * add up. In one second an answer comes before the queue's own event, and the queue's events keep GitHub's order.
 */
const walk = ({ openedAt, mergedAt }: Merged, events: ReadonlyArray<Answered | QueueEvent>) => {
  const end = millis(mergedAt);
  const stays: Array<Between & { readonly place: Place }> = [];
  const tries: Array<QueueTry> = [];
  const now: { place: Place; since: number } = {
    place: "before-the-first-answer",
    since: millis(openedAt),
  };

  const move = (next: Place, time: number) => {
    stays.push({ place: now.place, from: now.since, to: time });
    now.place = next;
    now.since = time;
  };

  const ordered = events
    .filter(({ at }) => millis(at) <= end)
    .toSorted(
      (a, b) =>
        millis(a.at) - millis(b.at) ||
        Number(b._tag === "Answered") - Number(a._tag === "Answered"),
    );

  for (const event of ordered) {
    const time = Math.max(millis(event.at), now.since);
    if (event._tag === "Answered") {
      if (now.place !== "in-the-queue") {
        move(event.says === "changes" ? "after-changes" : "reviewed", time);
      }
    } else if (event._tag === "Queued") {
      if (now.place !== "in-the-queue") {
        move("in-the-queue", time);
      }
    } else if (now.place === "in-the-queue" && event.reason !== "merged") {
      tries.push({ from: now.since, to: time, ended: event.reason });
      move("out-of-the-queue", time);
    }
  }

  if (now.place === "in-the-queue") {
    tries.push({ from: now.since, to: end, ended: "merged" });
  }
  move(now.place, end);

  return { stays, tries };
};

type Parts = Readonly<Record<Part, number>>;

/** The milliseconds in each part, or null when the checks of a reviewed stretch were not all read. */
const partsOf = (
  stays: ReturnType<typeof walk>["stays"],
  checked: Known<Checked>,
): Parts | null => {
  const reviewed = stays.filter(({ place, from, to }) => place === "reviewed" && to > from);
  const time = (place: Place) =>
    total(stays.filter((stay) => stay.place === place).map(({ from, to }) => to - from));
  let ran = 0;

  if (reviewed.length > 0) {
    if (checked._tag === "Unknown") {
      return null;
    }
    const { seenFrom, ran: builds } = checked.value;
    if (Option.isSome(seenFrom) && reviewed.some(({ from }) => from < millis(seenFrom.value))) {
      return null;
    }
    const spans = builds.map(({ from, to }) => ({ from: millis(from), to: millis(to) }));
    ran = total(reviewed.map((stay) => running(spans, stay)));
  }

  return {
    "before-the-first-answer": time("before-the-first-answer"),
    "after-changes": time("after-changes"),
    "reviewed-checks-running": ran,
    "reviewed-nothing-running": time("reviewed") - ran,
    "in-the-queue": time("in-the-queue"),
    "out-of-the-queue": time("out-of-the-queue"),
  };
};

/**
 * Back from the job that ended last, along the job each one waited on longest: the time between "it could start" and
 * "it started". Null for a build with no jobs.
 */
const machineWait = ({ createdAt, jobs }: Build): number | null => {
  const latest = (of: ReadonlyArray<Job>) =>
    of.reduce<Job | undefined>(
      (last, job) =>
        last === undefined || millis(job.endedAt) > millis(last.endedAt) ? job : last,
      undefined,
    );
  let job = latest(jobs);
  if (job === undefined) {
    return null;
  }
  let wait = 0;
  for (let steps = 0; job !== undefined && steps < jobs.length; steps += 1) {
    const { after, startedAt }: Job = job;
    const before: Job | undefined = latest(jobs.filter(({ name }) => after.includes(name)));
    wait += Math.max(0, millis(startedAt) - millis(before?.endedAt ?? createdAt));
    job = before;
  }
  return wait;
};

/** How a total is made: null when what it would rest on is not known. */
interface Totals {
  readonly resting: <A>(rest: ReadonlyArray<unknown>, value: A) => A | null;
  readonly spreadOf: (milliseconds: ReadonlyArray<number>) => Spread;
}

/** How long after a merge its tickets may close and still count as closed by it. */
const CLOSES_WITHIN = 120_000;

const tickets = (
  merged: ReadonlyArray<Merged>,
  { resting, spreadOf }: Totals,
): DeliveryAnswer["tickets"] => {
  const linked = merged.filter(({ closes }) => closes._tag === "Known");
  const links = new Set<number>();
  const closed = new Map<number, { readonly ticket: Ticket; readonly by: Merged }>();

  for (const by of merged) {
    for (const ticket of by.closes._tag === "Known" ? by.closes.value : []) {
      links.add(ticket.number);
      const after = Option.map(ticket.closedAt, (at) => millis(at) - millis(by.mergedAt));
      const fits =
        ticket.completed && Option.exists(after, (time) => time >= 0 && time <= CLOSES_WITHIN);
      const other = closed.get(ticket.number);
      // Two merges in the same two minutes may both link it: the later one closed it.
      if (fits && (other === undefined || millis(other.by.mergedAt) <= millis(by.mergedAt))) {
        closed.set(ticket.number, { ticket, by });
      }
    }
  }

  const each = [...closed.values()].map(({ ticket, by }) => ({
    ticket,
    by,
    time: millis(by.mergedAt) - millis(ticket.openedAt),
  }));

  return {
    links: resting(linked, links.size),
    filedToMerged: spreadOf(each.map(({ time }) => time)),
    closed: resting(
      linked,
      each.map(({ ticket: { number, title, url }, by, time }) => ({
        number,
        title,
        url,
        by: by.number,
        minutes: inMinutes(time),
      })),
    ),
  };
};

/** The newest run of each check. A run that has not started is newer than any that has. */
const newestRuns = (checks: ReadonlyArray<Check>): ReadonlyMap<string, Check> => {
  const age = ({ startedAt, ended }: Check): readonly [number, number] => [
    Option.match(startedAt, { onNone: () => Infinity, onSome: millis }),
    Option.match(ended, { onNone: () => Infinity, onSome: ({ at }) => millis(at) }),
  ];
  const newest = new Map<string, Check>();
  for (const check of checks) {
    const other = newest.get(check.name);
    const [start, end] = age(check);
    const [otherStart, otherEnd] = other === undefined ? [-1, -1] : age(other);
    if (start > otherStart || (start === otherStart && end >= otherEnd)) {
      newest.set(check.name, check);
    }
  }
  return newest;
};

type Waiting = Pick<Row<"open">, "waitsFor" | "since" | "why" | "answer">;

const first = (times: ReadonlyArray<Time>): Time | null =>
  times.reduce<Time | null>(
    (least, at) => (least === null || millis(at) < millis(least) ? at : least),
    null,
  );

const last = (times: ReadonlyArray<Time>): Time | null =>
  times.reduce<Time | null>(
    (most, at) => (most === null || millis(at) > millis(most) ? at : most),
    null,
  );

const latestAnswer = (answers: ReadonlyArray<Answered>): Answered | undefined =>
  answers.reduce<Answered | undefined>(
    (latest, each) =>
      latest === undefined || millis(each.at) >= millis(latest.at) ? each : latest,
    undefined,
  );

/** What an open pull request needs next. The first rule that fits wins, in the order of `GLOSSARY.md`. */
const waits = (open: Open, required: ReadonlyArray<string>): Waiting => {
  const say = (
    waitsFor: WaitsFor,
    since: Time | null,
    why: string,
    answer?: Answered,
  ): Waiting => ({ waitsFor, since, why, answer: answer?.url ?? null });

  if (Option.isSome(open.queuedAt)) {
    return say("queue", open.queuedAt.value, "It is in the merge queue.");
  }
  if (open.conflict._tag === "Unknown") {
    return say("unknown", null, "GitHub has not said whether it conflicts with main.");
  }
  if (open.conflict.value) {
    return say("conflict", null, "GitHub says that it conflicts with main.");
  }

  const runs = open.checks._tag === "Known" ? newestRuns(open.checks.value) : undefined;
  const gates = required.map((name) => ({ name, run: runs?.get(name) }));
  const ends = gates.flatMap(({ name, run }) =>
    run === undefined || Option.isNone(run.ended) ? [] : [{ name, ...run.ended.value }],
  );
  const failed = ends.filter(({ result }) => result === "failed" || result === "cancelled");
  const answers = open.answers._tag === "Known" ? open.answers.value : undefined;
  const latest = latestAnswer(answers ?? []);
  const named = latestAnswer(
    (answers ?? []).filter(({ commit }) =>
      Option.exists(commit, (each) => open.newest.startsWith(each)),
    ),
  );
  // The last answer may be about the newest commit without saying so. Then an older one is sure to stand only when no
  // such answer after it says another word: whichever of them read the newest commit, the word is the same.
  const isUnsettled =
    latest !== undefined &&
    Option.isNone(latest.commit) &&
    (named === undefined ||
      (answers ?? []).some(
        ({ at, commit, says }) =>
          Option.isNone(commit) && millis(at) >= millis(named.at) && says !== named.says,
      ));
  const newest = isUnsettled ? undefined : named;
  const changes = newest?.says === "changes" ? newest : undefined;

  if (failed.length > 0 || changes !== undefined) {
    const names = failed.map(({ name }) => name).join(", ");
    const why = [
      ...(changes === undefined
        ? []
        : ["The review answer for the newest commit asks for changes."]),
      ...(failed.length === 0 ? [] : [`A required check did not pass: ${names}.`]),
    ].join(" ");
    const since = first([...failed.map(({ at }) => at), ...(changes ? [changes.at] : [])]);
    return say("changes", since, why, changes);
  }
  if (answers === undefined || open.checks._tag === "Unknown") {
    return say("unknown", null, "GitHub cut the list of its comments or checks short.");
  }

  const pending = gates.filter(({ name }) => !ends.some((end) => end.name === name));
  if (pending.length > 0) {
    const names = pending.map(({ name }) => name).join(", ");
    const starts = open.checks.value.flatMap(({ startedAt }) => Option.toArray(startedAt));
    return say("checks", first(starts), `A required check has not finished: ${names}.`);
  }

  const passed = last(ends.map(({ at }) => at));
  if (newest === undefined) {
    return isUnsettled
      ? say("unknown", null, "The last review answer does not say which commit it read.", latest)
      : say(
          "review",
          passed,
          "No review answer for the newest commit. Checks passed. Its author may still be working.",
        );
  }

  const since = last([newest.at, ...(passed === null ? [] : [passed])]);
  return open.autoMerge
    ? say("queue", since, "Reviewed, checks passed, and auto-merge is on.", newest)
    : say("nobody", since, "Reviewed, checks passed, no conflict, and in no queue.", newest);
};

/** The pull requests of each word, in the words' own order. */
const grouped = <W extends string>(
  words: ReadonlyArray<W>,
  rows: ReadonlyArray<{ readonly word: W; readonly number: number }>,
) =>
  words.map((word) => {
    const mine = rows.filter((row) => row.word === word);
    return {
      word,
      count: mine.length,
      pullRequests: [...new Set(mine.map(({ number }) => number))],
    };
  });

/** Answers from the snapshot alone, for one window. */
export const answer = (snapshot: Snapshot, window: Window): DeliveryAnswer => {
  const { from, to } = resolve(window, snapshot.at);
  const low = DateTime.max(from, snapshot.from);
  const high = DateTime.min(to, snapshot.at);
  const inWindow = snapshot.merged.filter(
    ({ mergedAt }) => millis(mergedAt) >= millis(from) && millis(mergedAt) < millis(to),
  );

  const rows = inWindow.map((merged) => {
    const { answers, queue } = merged;
    // An answer never starts or ends a try, so the tries stand without the answers. The parts do not.
    const walked =
      queue._tag === "Known"
        ? walk(merged, [...(answers._tag === "Known" ? answers.value : []), ...queue.value])
        : null;
    return {
      merged,
      time: millis(merged.mergedAt) - millis(merged.openedAt),
      walked,
      parts: walked && answers._tag === "Known" ? partsOf(walked.stays, merged.checked) : null,
      wait: merged.build._tag === "Known" ? machineWait(merged.build.value) : null,
    };
  });
  const known = <A>(values: ReadonlyArray<A | null>): ReadonlyArray<A> =>
    values.filter((value) => value !== null);
  const isHeld = millis(low) < millis(high);
  /** What is said of merged work. When the file holds no part of the window, nothing is. */
  const ofMerged = <A>(value: A): A | null => (isHeld ? value : null);
  /** A total over the rows that are known. When there are rows and none is known, it is unknown, never 0. */
  const resting: Totals["resting"] = (rest, value) =>
    rows.length > 0 && rest.length === 0 ? null : ofMerged(value);
  const spreadOf: Totals["spreadOf"] = (values) => ({
    ...spread(values),
    ...(isHeld ? {} : { n: null, values: null }),
  });

  const parts = known(rows.map((each) => each.parts));
  const allTime = total(parts.flatMap((each) => Object.values(each)));
  const queued = rows.flatMap(({ merged: { number }, walked }) =>
    walked === null ? [] : [{ number, tries: walked.tries }],
  );
  const left = queued.flatMap(({ number, tries }) =>
    tries.flatMap(({ ended }) => (ended === "merged" ? [] : [{ word: ended, number }])),
  );

  const open = snapshot.open.map((each): Row<"open"> => ({
    number: each.number,
    title: each.title,
    url: each.url,
    openedAt: each.openedAt,
    age: inMinutes(Math.max(0, millis(snapshot.at) - millis(each.openedAt))),
    draft: each.draft,
    ...waits(each, snapshot.required),
  }));

  const gap = (what: string, pullRequests: ReadonlyArray<number> | null) => ({
    what,
    count: pullRequests === null ? null : pullRequests.length,
    pullRequests,
  });
  const missing = (test: (row: (typeof rows)[number]) => boolean) =>
    ofMerged(rows.filter(test).map(({ merged }) => merged.number));
  const unsettled = ({ answers }: Pick<Merged, "answers">) =>
    answers._tag === "Known" && answers.value.some(({ commit }) => Option.isNone(commit));
  const stuck = (test: (row: Row<"open">) => boolean) =>
    open.filter(test).map(({ number }) => number);
  const lastTry = snapshot.tries.at(-1);

  return {
    version: 1,
    repository: snapshot.repository,
    window: {
      from,
      to,
      covered: millis(low) === millis(from) && millis(high) === millis(to),
      holds: isHeld ? { from: low, to: high } : null,
    },
    read: {
      at: snapshot.at,
      lastTry: { at: lastTry?.at ?? snapshot.at, failed: lastTry?.failed ?? null },
    },
    open: {
      count: open.length,
      waits: grouped(
        WAITS,
        open.map(({ waitsFor, number }) => ({ word: waitsFor, number })),
      ).map(({ word, ...rest }) => ({ for: word, ...rest })),
      pullRequests: open,
    },
    merged: {
      openedToMerged: spreadOf(rows.map(({ time }) => time)),
      pullRequests: ofMerged(
        rows.map(({ merged, time, walked, parts: mine, wait }): Row<"merged"> => ({
          number: merged.number,
          title: merged.title,
          url: merged.url,
          openedAt: merged.openedAt,
          mergedAt: merged.mergedAt,
          minutes: inMinutes(time),
          parts: mine && Record.map(mine, inMinutes),
          answers:
            merged.answers._tag === "Known"
              ? merged.answers.value.map(({ at, says, commit, url }) => ({
                  at,
                  says,
                  commit: Option.getOrNull(commit),
                  url,
                }))
              : null,
          tries:
            walked &&
            walked.tries.map((each) => ({
              from: DateTime.makeUnsafe(each.from),
              to: DateTime.makeUnsafe(each.to),
              ended: each.ended,
              minutes: inMinutes(each.to - each.from),
            })),
          machineWait: wait === null ? null : inMinutes(wait),
          build: merged.build._tag === "Known" ? merged.build.value.url : null,
        })),
      ),
    },
    parts: PARTS.map((part) => {
      const times = parts.map((each) => each[part]);
      const time = total(times);
      return {
        part,
        minutes: resting(parts, inMinutes(time)),
        share: allTime === 0 ? null : Math.round((time / allTime) * 100_000) / 100_000,
        n: resting(parts, times.filter((each) => each > 0).length),
      };
    }),
    queue: {
      tries: resting(queued, total(queued.map(({ tries }) => tries.length))),
      left: resting(
        queued,
        grouped(Ending.literals, left)
          .filter(({ count }) => count > 0)
          .map(({ word, ...rest }) => ({ reason: word, ...rest })),
      ),
      queueTime: spreadOf(
        queued.map(({ tries }) => total(tries.map((each) => each.to - each.from))),
      ),
      machineWait: spreadOf(known(rows.map(({ wait }) => wait))),
    },
    tickets: tickets(inWindow, { resting, spreadOf }),
    unknown: [
      gap(
        GAPS.noTicket,
        missing(({ merged: { closes } }) => closes._tag === "Known" && closes.value.length === 0),
      ),
      gap(
        GAPS.parts,
        missing((row) => row.parts === null),
      ),
      gap(
        GAPS.tries,
        missing(({ walked }) => walked === null),
      ),
      gap(
        GAPS.machineWait,
        missing(({ wait }) => wait === null),
      ),
      gap(
        GAPS.tickets,
        missing(({ merged: { closes } }) => closes._tag === "Unknown"),
      ),
      gap(
        GAPS.commit,
        missing(({ merged }) => unsettled(merged)),
      ),
      gap(
        GAPS.openCommit,
        snapshot.open.filter(unsettled).map(({ number }) => number),
      ),
      gap(
        GAPS.waitsFor,
        stuck(({ waitsFor }) => waitsFor === "unknown"),
      ),
      gap(
        GAPS.since,
        stuck(({ waitsFor, since }) => waitsFor !== "unknown" && since === null),
      ),
    ],
  };
};
