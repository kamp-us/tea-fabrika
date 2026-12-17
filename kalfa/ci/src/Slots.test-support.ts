// What the laws of the pure core share: the histories `Slots` folds, the endings and the asks, the plan's classes (c) to (i) and (ab) to (ae), walked against the
// test's own model of the glossary's rules (a higher class first, the oldest first within a class, a free slot to seat into), written as plain rows
// and no Slots, so a history is valid whatever the code under test does.
import { Arbitrary, Array as Arr, Effect, Match, Option, Result, Schema } from "effect";

import { type Build, PriorityClass, type RequestId } from "./Build.ts";
import {
  DIGITS,
  HEX,
  ID_CHARS,
  asBuildId,
  between,
  buildText,
  pick,
  text,
  verdicts,
} from "./BuildHost.test-support.ts";
import { Canceled, type Fact, Seated, Ended, Requested } from "./Fact.ts";
import type { RawJob, RawSettings } from "./Settings.test-support.ts";
import { settingsFrom, settingsTexture, startedValues } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";
import type { Slots } from "./Slots.ts";

/** What an id holds in every id a law draws, so every one of the four kinds of mark is reached. */
const MARKS = [":", ".", "-", "_"];

/** The values of each distinct settings of some histories, made once each, and the function that gives a history its own. */
export const valuesFor = (
  list: ReadonlyArray<History>,
): Effect.Effect<(history: History) => Settings.Values> =>
  Effect.gen(function* () {
    const made = new Map<RawSettings, Settings.Values>();

    for (const history of list) {
      if (!made.has(history.raw)) {
        made.set(history.raw, yield* startedValues(history.raw));
      }
    }

    return (history) =>
      Option.getOrThrowWith(
        Option.fromNullishOr(made.get(history.raw)),
        () => new Error(`no values for ${history.name}`),
      );
  });

// ---- histories: the plan's class (c), (d) and (e), walked against a model

/** One build as the model keeps it: where it stands, and what rank and place in line it has. */
export interface Row {
  readonly build: string;
  readonly request: string;
  readonly commit: string;
  readonly class: string;
  readonly rank: number;
  readonly age: number;
  readonly jobs: ReadonlyArray<RawJob>;
  readonly state: "waiting" | "running" | "ended" | "canceled";
  readonly report: Readonly<Record<string, "passed" | "failed">>;
}

/** One fact of a history, with the model before it and after it. */
interface Step {
  readonly fact: Fact;
  readonly before: ReadonlyArray<Row>;
  readonly after: ReadonlyArray<Row>;
  /** Whether the fact changes what the model holds: a repeat of a request on record does not. */
  readonly changed: boolean;
}

/** A history the model walked: a name for the class it is of, its settings, and each fact with the model beside it. */
interface History {
  readonly name: string;
  readonly raw: RawSettings;
  readonly steps: ReadonlyArray<Step>;
  readonly rows: ReadonlyArray<Row>;
}

/** What the histories of one run are made from: two settings (the second has two classes or more), a roll of numbers and a pool of id text. */
export const historyTexture = Arbitrary.all({
  settings: settingsTexture,
  ranked: between(2, 5),
  rolls: Arbitrary.array(between(0, 1_073_741_823), { minLength: 120, maxLength: 120 }),
  pool: text(ID_CHARS, 340, 340),
  extra: between(0, 3),
  count: between(0, 8),
});

export type HistoryTexture = typeof historyTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

const decodeCommit = Schema.decodeUnknownSync(Requested.fields.commit);

const decodeRequest = Schema.decodeUnknownSync(Requested.fields.request);

const decodeClass = Schema.decodeUnknownSync(PriorityClass);

const decodeJobs = Schema.decodeUnknownSync(Requested.fields.jobs);

const decodeReport = Schema.decodeUnknownSync(Ended.fields.jobs);

/** A request fact from plain data: the ids and names go through their schemas, so a made fact is a real one. */
export const requestFact = (
  request: string,
  commit: string,
  klass: string,
  jobs: ReadonlyArray<RawJob>,
): Fact =>
  Requested.make({
    request: decodeRequest(request),
    commit: decodeCommit(commit),
    class: decodeClass(klass),
    jobs: decodeJobs(jobs),
  });

/** A seat fact for the build with this id. */
export const seatFact = (build: string): Fact => Seated.make({ build: asBuildId(build) });

/** An ending fact for the build with this id, with the host's report. */
export const endFact = (
  build: string,
  report: Readonly<Record<string, "passed" | "failed">>,
): Fact => Ended.make({ build: asBuildId(build), jobs: decodeReport(report) });

/** A cancel fact for the build with this id: a person stopped it. */
export const cancelFact = (build: string): Fact =>
  Canceled.make({ build: asBuildId(build), canceler: "person" });

type Mode =
  | { readonly kind: "mixed" }
  | { readonly kind: "one"; readonly index: number }
  | { readonly kind: "cycle" };

/** The walker: it keeps the model, and each move is resolved against what is possible there. */
const walker = (raw: RawSettings, rolls: ReadonlyArray<number>, pool: string, start: number) => {
  let cursor = start;
  let made = 0;
  let rows: ReadonlyArray<Row> = [];
  const steps: Array<Step> = [];

  const roll = (): number => rolls[cursor++ % rolls.length] ?? 0;

  const record = (fact: Fact, after: ReadonlyArray<Row>): void => {
    steps.push({ fact, before: rows, after, changed: after !== rows });
    rows = after;
  };

  const running = (): number => rows.filter((row) => row.state === "running").length;

  /** The model's rule: with a free slot, the waiting build of the highest class, and the oldest of that class. */
  const next = (): Row | undefined =>
    running() >= raw.slots
      ? undefined
      : rows
          .filter((row) => row.state === "waiting")
          .toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0];

  const move = (row: Row, state: Row["state"], report: Row["report"] = {}): ReadonlyArray<Row> =>
    rows.map((each) => (each === row ? { ...each, state, report } : each));

  return {
    steps: () => steps,
    rows: () => rows,
    roll,
    request: (classIndex: number): void => {
      const lengths = [8, 20, 60, 100, 255];
      const length = Arr.getUnsafe(lengths, roll() % lengths.length);
      const offset = roll() % 80;
      const suffix = `.${made}`;
      const id = `${pool.slice(offset, offset + length).slice(0, length - suffix.length)}${suffix}`;
      made += 1;
      const mask = roll();
      const first = raw.jobs.find((job) => job.counts);
      const picked = raw.jobs.filter((_, index) => ((mask >> index) & 1) === 1);

      // A request names at least one job that counts, so what it asks for can pass or fail.
      const jobs = picked.some((job) => job.counts)
        ? picked
        : raw.jobs.filter((job, index) => ((mask >> index) & 1) === 1 || job === first);

      const commit = [roll(), roll(), roll(), roll(), roll()]
        .map((part) => part.toString(16).padStart(8, "0"))
        .join("");

      const klass = Arr.getUnsafe(raw.classes, classIndex % raw.classes.length);

      record(requestFact(id, commit, klass, jobs), [
        ...rows,
        {
          build: buildText(id),
          request: id,
          commit,
          class: klass,
          rank: classIndex % raw.classes.length,
          age: rows.length,
          jobs,
          state: "waiting",
          report: {},
        },
      ]);
    },
    repeat: (): void => {
      const row = rows[roll() % Math.max(1, rows.length)];

      if (row === undefined) {
        return;
      }

      record(requestFact(row.request, row.commit, row.class, row.jobs), rows);
    },
    seat: (): boolean => {
      const row = next();

      if (row === undefined) {
        return false;
      }

      record(seatFact(row.build), move(row, "running"));

      return true;
    },
    end: (index: number): boolean => {
      const live = rows.filter((row) => row.state === "running");
      const row = live[index % Math.max(1, live.length)];

      if (row === undefined) {
        return false;
      }

      const report = Object.fromEntries(
        row.jobs.flatMap((job) => {
          const word = roll();

          return word % 9 === 0 ? [] : [[job.name, Arr.getUnsafe(verdicts, word % 2)] as const];
        }),
      );

      record(endFact(row.build, report), move(row, "ended", report));

      return true;
    },
    cancel: (index: number): boolean => {
      const live = rows.filter((row) => row.state === "running");
      const row = live[index % Math.max(1, live.length)];

      if (row === undefined) {
        return false;
      }

      record(cancelFact(row.build), move(row, "canceled"));

      return true;
    },
    pick: (): number => roll(),
  };
};

type Walker = ReturnType<typeof walker>;

/** Requests of a mode: all one class, each of a class after the last, or any. */
const requests = (w: Walker, count: number, mode: Mode): void => {
  for (let index = 0; index < count; index += 1) {
    // A class chosen by the mode: the one, the next in turn, or whichever a roll gives.
    const chosen = Match.value(mode).pipe(
      Match.when({ kind: "one" }, (each) => each.index),
      Match.when({ kind: "cycle" }, () => index),
      Match.orElse(() => w.pick()),
    );

    w.request(chosen);
  }
};

/** Moves resolved against the model: a request (when the recipe allows), a seat, an end, a cancel, or a repeat of a request on record. */
const moves = (w: Walker, most: number, withRequests: boolean, mode: Mode): void => {
  for (let tries = 0; tries < most * 3 && w.steps().length < most; tries += 1) {
    const word = w.pick() % 13;

    if (word < 3 && withRequests) {
      w.request(mode.kind === "one" ? mode.index : w.pick());
    } else if (word < 8) {
      w.seat();
    } else if (word < 11) {
      w.end(w.pick());
    } else if (word < 12) {
      w.cancel(w.pick());
    } else if (withRequests) {
      w.repeat();
    }
  }
};

const finish = (name: string, raw: RawSettings, w: Walker): History => ({
  name,
  raw,
  steps: w.steps(),
  rows: w.rows(),
});

/** The settings with two classes at least, for the history in which a higher class and a lower one wait. */
export const rankedSettings = (texture: HistoryTexture): RawSettings => {
  const base = settingsFrom({ ...texture.settings, classCount: texture.ranked });

  return { ...base, slots: Math.min(base.slots, 4) };
};

/**
 * Every history of the plan's classes (c), (d) and (e), made from one texture: empty, mixed, one class, a class after another, fewer, as many and more
 * waiting builds than slots, a long one, the one in which an ending frees the last slot while a higher and a lower class wait (the lower one asked
 * first), and the one that holds a build in each of the three states for a refused fact to meet.
 */
export const histories = (texture: HistoryTexture): ReadonlyArray<History> => {
  const raw = settingsFrom(texture.settings);
  const ranked = rankedSettings(texture);
  const { rolls, pool } = texture;
  const at = (index: number) => walker(raw, rolls, pool, index * 7);
  const out: Array<History> = [];

  out.push(finish("empty", raw, at(0)));

  const mixed = at(1);
  requests(mixed, texture.count, { kind: "mixed" });
  moves(mixed, 40, true, { kind: "mixed" });
  out.push(finish("mixed", raw, mixed));

  const one = at(2);
  requests(one, texture.count + 1, { kind: "one", index: one.pick() });
  moves(one, 30, false, { kind: "one", index: 0 });
  out.push(finish("one class", raw, one));

  const cycle = at(3);
  requests(cycle, Math.max(raw.classes.length, texture.count), { kind: "cycle" });
  moves(cycle, 30, false, { kind: "cycle" });
  out.push(finish("a class after another", raw, cycle));

  for (const [name, count] of [
    ["fewer waiting than slots", raw.slots - 1],
    ["as many waiting as slots", raw.slots],
    ["more waiting than slots", raw.slots + 1 + texture.extra],
  ] as const) {
    const w = at(4 + out.length);
    requests(w, count, { kind: "mixed" });
    moves(w, 40, false, { kind: "mixed" });
    out.push(finish(name, raw, w));
  }

  const long = at(9);
  requests(long, 10, { kind: "mixed" });
  moves(long, 40, true, { kind: "mixed" });
  out.push(finish("long", raw, long));

  // (d): the slots are full, the lower class waits first and the higher class after it, and an ending frees one slot.
  const freed = walker(ranked, rolls, pool, 70);
  requests(freed, ranked.slots, { kind: "mixed" });

  for (let index = 0; index < ranked.slots; index += 1) {
    freed.seat();
  }

  const high = freed.pick() % (ranked.classes.length - 1);
  const low = high + 1 + (freed.pick() % (ranked.classes.length - 1 - high));
  freed.request(low);
  freed.request(high);
  freed.end(freed.pick());
  freed.seat();
  freed.end(freed.pick());
  freed.seat();
  out.push(finish("an ending frees the last slot", ranked, freed));

  // (e): one build ended, one canceled, one running, one waiting.
  const held = walker(raw, rolls, pool, 90);
  requests(held, 4, { kind: "mixed" });
  held.seat();
  held.end(0);
  held.seat();
  held.cancel(0);
  held.seat();
  out.push(finish("a build in each state", raw, held));

  // (ab): builds end in another order than they were asked in, endings and cancels mixed, with requests and seats between them. The newest running
  // build ends first but for the second ending; the first ending is a cancel and the second an end.
  const settings = { ...raw, slots: Math.max(2, raw.slots) };
  const order = walker(settings, rolls, pool, 110);
  requests(order, 4 + texture.count, { kind: "mixed" });

  while (order.seat()) {
    // Fill every slot.
  }

  for (let ended = 0; ended < 12; ended += 1) {
    const newest = order.rows().filter((row) => row.state === "running").length - 1;
    const word = order.pick();

    if (newest < 0) {
      break;
    }

    // The second ending is of the oldest running build, asked before the first ending's.
    if (ended === 0 || (ended > 1 && word % 3 === 0)) {
      order.cancel(newest);
    } else {
      order.end(ended === 1 ? 0 : newest);
    }

    if (ended === 1 || word % 4 === 0) {
      order.request(order.pick());
    }

    while (order.seat()) {
      // Seat into the freed slot.
    }
  }

  out.push(finish("endings out of order", settings, order));

  return out;
};

/** A fact the code under test must refuse, with the error it must answer and the field of it that names what was wrong. */
interface Refused {
  readonly label: string;
  readonly fact: Fact;
  readonly error: "UnknownClass" | "NoSuchBuild";
  readonly field: "class" | "build";
  readonly value: string;
}

/** The six facts of the plan's (e), each refused after a history that holds a build in each state, and a request of a class that is not listed. */
export const refusedFacts = (history: History, texture: HistoryTexture): ReadonlyArray<Refused> => {
  const waiting = history.rows.find((row) => row.state === "waiting");
  const live = history.rows.find((row) => row.state === "running");
  const ended = history.rows.find((row) => row.state === "ended");

  if (waiting === undefined || live === undefined || ended === undefined) {
    return [];
  }

  let unlisted = `x${texture.pool.slice(0, 6).replaceAll(/[^a-z0-9]/gu, "q")}`;

  while (history.raw.classes.includes(unlisted)) {
    unlisted = `${unlisted}x`;
  }

  const stranger = buildText(`${texture.pool.slice(10, 30)}.stranger`);
  // A job that counts, so the unlisted class is the one thing wrong with the request.
  const job = history.raw.jobs.find((each) => each.counts) ?? Arr.getUnsafe(history.raw.jobs, 0);
  const finished = { [job.name]: "passed" } as const;

  const missing = (label: string, fact: Fact, build: string): Refused => ({
    label,
    fact,
    error: "NoSuchBuild",
    field: "build",
    value: build,
  });

  return [
    {
      label: "a request of a class that is not listed",
      fact: requestFact(`${texture.pool.slice(40, 60)}.new`, "a".repeat(40), unlisted, [job]),
      error: "UnknownClass",
      field: "class",
      value: unlisted,
    },
    missing("a seat of a build that is not on record", seatFact(stranger), stranger),
    missing("a seat of a running build", seatFact(live.build), live.build),
    missing("a seat of an ended build", seatFact(ended.build), ended.build),
    missing("an ending of a build that is not on record", endFact(stranger, finished), stranger),
    missing("an ending of a waiting build", endFact(waiting.build, finished), waiting.build),
    missing("an ending of an ended build", endFact(ended.build, finished), ended.build),
  ];
};

/** The cancels of the plan's (ac) a fold must refuse, after the history that holds a build in each state: of a waiting, an ended, a canceled and an unknown build. */
export const refusedCancels = (
  history: History,
  texture: HistoryTexture,
): ReadonlyArray<Refused> => {
  const of = (state: Row["state"]) => history.rows.find((row) => row.state === state)?.build;
  const stranger = buildText(`${texture.pool.slice(10, 30)}.stranger`);

  return [
    ["a cancel of a waiting build", of("waiting")],
    ["a cancel of an ended build", of("ended")],
    ["a cancel of a canceled build", of("canceled")],
    ["a cancel of a build that is not on record", stranger],
  ].flatMap(([label, build]) =>
    label === undefined || build === undefined
      ? []
      : [
          {
            label,
            fact: cancelFact(build),
            error: "NoSuchBuild" as const,
            field: "build" as const,
            value: build,
          },
        ],
  );
};

// ---- what a fold of a history says, read through the public calls only

/** One answer of `build`, as text: the state, the commit and the class, and the report of an ended build. */
const described = (answer: Option.Option<Build>): string =>
  Option.match(answer, {
    onNone: () => "none",
    onSome: (build) =>
      `${build._tag}|${build.commit}|${build.class}|${"jobs" in build ? JSON.stringify(build.jobs) : ""}`,
  });

/** What a value of `Slots` answers for the builds of a model and for a build it has never heard of, and what it would seat: the whole of what a caller can see. */
export const observe = (
  slots: Slots,
  rows: ReadonlyArray<Row>,
  strangers: ReadonlyArray<string> = [],
): ReadonlyArray<string> => [
  ...[...rows.map((row) => row.build), ...strangers].map(
    (id) => `${id} ${described(slots.build(asBuildId(id)))}`,
  ),
  `seat ${Option.match(slots.seat(), { onNone: () => "none", onSome: (seated) => seated.build })}`,
];

/** Folds facts into a value, stopping at the first refusal. */
export const fold = (start: Slots, facts: ReadonlyArray<Fact>): Result.Result<Slots, unknown> =>
  facts.reduce<Result.Result<Slots, unknown>>(
    (slots, fact) =>
      Result.flatMap(slots, (each) => Result.map(each.apply(fact), (applied) => applied.slots)),
    Result.succeed(start),
  );

// ---- endings: the plan's classes (f), (g) and (h)

/** What the endings of a run are made from: settings with a job that counts and one that does not, and the verdicts to give. */
export const endingTexture = Arbitrary.all({
  settings: settingsTexture,
  bits: Arbitrary.array(pick([true, false]), { minLength: 8, maxLength: 8 }),
  which: between(0, 4),
  special: between(0, 6),
  pool: text(ID_CHARS, 60, 60),
  commit: text([...DIGITS, ..."abcdef"], 40, 40),
});

type EndingTexture = typeof endingTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One ending: the report the host gave, and the verdict the plan says it makes. */
interface Ending {
  readonly label: string;
  readonly report: Readonly<Record<string, "passed" | "failed">>;
  readonly verdict: "Passed" | "Failed";
}

/** The names of keys every object inherits: a job may be named like one, and a report that does not hold the job must not find it there. */
const INHERITED = [
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
];

/** The settings of an ending law: 2 to 5 jobs, one at least that counts (named like an inherited key) and one at least that does not. */
export const endingSettings = (texture: EndingTexture): RawSettings => {
  const base = settingsFrom({
    ...texture.settings,
    jobCount: Math.max(2, texture.settings.jobCount),
  });
  const hold = texture.which % base.jobs.length;

  return {
    ...base,
    jobs: base.jobs.map((job, index) => ({
      name: index === hold ? Arr.getUnsafe(INHERITED, texture.special) : job.name,
      counts: index === hold || (index !== (hold + 1) % base.jobs.length && job.counts),
    })),
  };
};

/** The reports of one build that ran every job: (f) every counting job passed, (g) a counting job failed, (h) a counting job missing, and a drawn one. */
export const endings = (texture: EndingTexture): ReadonlyArray<Ending> => {
  const jobs = endingSettings(texture).jobs;
  const counting = jobs.filter((job) => job.counts);
  const rest = jobs.filter((job) => !job.counts);
  const bit = (index: number): boolean => texture.bits[index % texture.bits.length] === true;
  const some = counting[texture.which % counting.length] ?? counting[0];
  const inherited =
    jobs.find((job) => job.name === Arr.getUnsafe(INHERITED, texture.special)) ?? counting[0];

  if (some === undefined || inherited === undefined) {
    return [];
  }

  const report = (entries: ReadonlyArray<readonly [string, "passed" | "failed"]>) =>
    Object.fromEntries(entries);
  const allPass = counting.map((job) => [job.name, "passed"] as const);
  const others = (word: "passed" | "failed") => rest.map((job) => [job.name, word] as const);
  const without = (name: string) => allPass.filter(([each]) => each !== name);

  const drawn = report(
    jobs.flatMap((job, index) =>
      bit(index + 1) ? [[job.name, bit(index) ? "passed" : "failed"] as const] : [],
    ),
  );

  return [
    {
      label: "(f) every counting job passed, and a job that does not count failed",
      report: report([...allPass, ...others("failed")]),
      verdict: "Passed",
    },
    {
      label: "(f) every counting job passed, and a job that does not count is missing",
      report: report(allPass),
      verdict: "Passed",
    },
    {
      label: "(f) every counting job passed, and so did the others",
      report: report([...allPass, ...others("passed")]),
      verdict: "Passed",
    },
    {
      label: "(g) one counting job failed",
      report: report([...without(some.name), [some.name, "failed"], ...others("passed")]),
      verdict: "Failed",
    },
    {
      label: "(g) every job failed",
      report: report([
        ...counting.map((job) => [job.name, "failed"] as const),
        ...others("failed"),
      ]),
      verdict: "Failed",
    },
    {
      label: "(h) one counting job is missing, and the others passed",
      report: report([...without(some.name), ...others("passed")]),
      verdict: "Failed",
    },
    { label: "(h) the report is empty", report: {}, verdict: "Failed" },
    {
      label: "(h) the counting job named like an inherited key is missing, and the others passed",
      report: report([...allPass.filter(([each]) => each !== inherited.name), ...others("passed")]),
      verdict: "Failed",
    },
    {
      label: "a drawn report",
      report: drawn,
      verdict: counting.every((job) => drawn[job.name] === "passed") ? "Passed" : "Failed",
    },
  ];
};

// ---- the generator's own check that it reached the class it names

const isRequested = Schema.is(Requested);

const isSeated = Schema.is(Seated);

const isEnded = Schema.is(Ended);

export const isCanceled = Schema.is(Canceled);

/** Why a history is not of the class its name says, or none. A law asserts it is none, so a class that is never reached fails loudly. */
export const missed = (history: History): string | undefined => {
  const lead = history.steps.findIndex((step) => !isRequested(step.fact));
  const waiting = lead === -1 ? history.steps.length : lead;
  const slots = history.raw.slots;
  const requested = history.steps.flatMap((step) =>
    isRequested(step.fact) ? [step.fact.class] : [],
  );

  switch (history.name) {
    case "empty":
      return history.steps.length === 0 ? undefined : "an empty history holds facts";
    case "one class":
      return new Set(requested).size === 1 ? undefined : "requests of more than one class";
    case "a class after another":
      return requested
        .slice(0, history.raw.classes.length)
        .every((each, index) => each === history.raw.classes[index])
        ? undefined
        : "requests that do not take each class in turn";
    case "fewer waiting than slots":
      return waiting < slots ? undefined : `${waiting} waiting for ${slots} slots`;
    case "as many waiting as slots":
      return waiting === slots ? undefined : `${waiting} waiting for ${slots} slots`;
    case "more waiting than slots":
      return waiting > slots ? undefined : `${waiting} waiting for ${slots} slots`;
    case "an ending frees the last slot": {
      const freed = history.steps.findIndex((step) => isEnded(step.fact));
      const ending = history.steps[freed];
      const seat = history.steps[freed + 1];

      if (ending === undefined || seat === undefined || !isSeated(seat.fact)) {
        return "no seat after the first ending";
      }

      const chosen = seat.before.find(
        (row) => row.build === (isSeated(seat.fact) ? seat.fact.build : ""),
      );
      const full = ending.before.filter((row) => row.state === "running").length === slots;

      const outranked = seat.before.some(
        (row) =>
          row.state === "waiting" &&
          chosen !== undefined &&
          row.age < chosen.age &&
          row.rank > chosen.rank,
      );

      return full && outranked
        ? undefined
        : "the ending did not free the last slot while a higher class waited behind a lower one";
    }

    case "a build in each state":
      return (["waiting", "running", "ended", "canceled"] as const).every((state) =>
        history.rows.some((row) => row.state === state),
      )
        ? undefined
        : "a state that no build is in";
    case "endings out of order": {
      const over = history.steps.flatMap((step) =>
        isEnded(step.fact) || isCanceled(step.fact) ? [step.fact.build] : [],
      );

      const asked = history.steps.flatMap((step) =>
        isRequested(step.fact) ? [buildText(step.fact.request)] : [],
      );
      const places = over.map((build) => asked.indexOf(build));
      const kinds = new Set(
        history.steps.flatMap((step) =>
          isEnded(step.fact) || isCanceled(step.fact) ? [step.fact._tag] : [],
        ),
      );
      const between = history.steps.some(
        (step, index) =>
          isRequested(step.fact) &&
          history.steps.slice(0, index).some((each) => isEnded(each.fact) || isCanceled(each.fact)),
      );

      const outOfOrder = places.some(
        (place, index) => index > 0 && place < (places[index - 1] ?? 0),
      );

      return outOfOrder && kinds.size === 2 && between && over.length <= 12
        ? undefined
        : `endings out of order ${outOfOrder}, kinds ${[...kinds].join(",")}, a request between ${between}, ${over.length} endings`;
    }
    default:
      return undefined;
  }
};

// ---- asks: the plan's class (i), request ids of every length that changes how an id is made

/** The lengths of a request id: the short ones, the longest, and each edge where a build's id, a seat's id or an ending's id stops fitting and is hashed. */
const ID_LENGTHS: ReadonlyArray<number> = [1, 60, 240, 241, 243, 244, 249, 250, 255];

/** What a law draws once to make asks. */
export const askTexture = Arbitrary.all({
  pool: text(ID_CHARS, 300, 300),
  place: between(0, 1000),
  commit: text(HEX, 40, 40),
  settings: settingsTexture,
  bits: Arbitrary.array(pick([true, false]), { minLength: 8, maxLength: 8 }),
});

type AskTexture = typeof askTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One request id and the facts that follow from it: the request, the seat and the ending of its build. */
interface Ask {
  readonly label: string;
  readonly id: string;
  readonly facts: ReadonlyArray<Fact>;
}

/** An id of `length` characters from the pool that holds each of `:`, `.`, `-` and `_` at a place the draw picks (a one-character id is one of them). */
const idText = (texture: AskTexture, length: number): string => {
  if (length < 4) {
    return Arr.getUnsafe(MARKS, texture.place % MARKS.length);
  }

  const start = texture.place % 40;
  const chars = Array.from(texture.pool.slice(start, start + length));
  const gap = Math.floor(length / 4);

  for (const [index, mark] of MARKS.entries()) {
    chars[(texture.place + index * gap) % length] = mark;
  }

  return chars.join("");
};

/** The asks of one run: an id of each length, with the three facts of its build. */
export const asks = (texture: AskTexture): ReadonlyArray<Ask> => {
  const settings = settingsFrom(texture.settings);
  const klass = Arr.getUnsafe(settings.classes, 0);

  return ID_LENGTHS.map((length) => {
    const id = idText(texture, length);
    const build = buildText(id);

    return {
      label: `a request id of ${length} characters`,
      id,
      facts: [
        requestFact(id, texture.commit, klass, settings.jobs),
        seatFact(build),
        endFact(
          build,
          Object.fromEntries(
            settings.jobs.map(
              (job, index) =>
                [
                  job.name,
                  texture.bits[index % texture.bits.length] === true ? "passed" : "failed",
                ] as const,
            ),
          ),
        ),
      ],
    };
  });
};

// ---- requests with no job that counts: the plan's class (ae)

/** The requests of (ae), each of a valid shape but with no job that counts: one job, and several. */
export const uncounted = (
  texture: AskTexture,
): ReadonlyArray<{ readonly label: string; readonly jobs: ReadonlyArray<RawJob> }> => {
  const settings = settingsFrom({
    ...texture.settings,
    jobCount: Math.max(2, texture.settings.jobCount),
  });
  const none = settings.jobs.map((job) => ({ ...job, counts: false }));

  return [
    { label: "one job that does not count", jobs: none.slice(0, 1) },
    { label: "several jobs, none that counts", jobs: none },
  ];
};

/** A request id from its text. */
export const toRequest = (text: string): RequestId => decodeRequest(text);

/** A priority class from its text. */
export const toClass = (text: string): PriorityClass => decodeClass(text);
