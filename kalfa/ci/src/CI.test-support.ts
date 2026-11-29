// What the laws of `@kalfa/ci` share: the generators and the model the laws of the pure core are read against. The model is the test's own copy of
// the glossary's rules (a higher class first, the oldest first within a class, a free slot to admit into), written as plain rows and no Slots, so a
// history is valid whatever the code under test does. Each law applies, to each value it draws, one made for every class the plan names, so every
// class is reached in every run and no run can pass on less.
import { SettingGroup } from "@kalfa/config";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Match,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import { type Build, BuildId, PriorityClass } from "./Build.ts";
import type { Fact } from "./Fact.ts";
import { Admitted, Ended, Requested } from "./Fact.ts";
import * as Settings from "./Settings.ts";
import type { Slots } from "./Slots.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 119120;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** Between `minLength` and `maxLength` characters, each one of `alphabet`. */
const text = (alphabet: ReadonlyArray<string>, minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(Arbitrary.map((drawn) => drawn.join("")));

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

/** The characters a priority class holds after its first, which is a lowercase letter. */
const CLASS_REST = [...LOWER, ...DIGITS, "-"];

/** The characters a job name holds, and the ones it may start with. */
const JOB_FIRST = [...UPPER, ...LOWER, ...DIGITS];

const JOB_REST = [...JOB_FIRST, "_", ".", "-"];

/** The characters of an entry id: letters, digits, `-`, `_`, `.` and `:`. */
const ID_CHARS = [...JOB_FIRST, "-", "_", ".", ":"];

/** What an id holds in every id a law draws, so every one of the four kinds of mark is reached. */
const MARKS = [":", ".", "-", "_"];

// ---- settings: the plan's classes (a) and (b)

interface RawJob {
  readonly name: string;
  readonly counts: boolean;
}

/** The four settings as the plain data a file holds. */
interface RawSettings {
  readonly classes: ReadonlyArray<string>;
  readonly slots: number;
  readonly jobs: ReadonlyArray<RawJob>;
  readonly conflicts: number;
}

/** What a law draws once to make settings: the sizes and the pieces of names, so a failure shrinks to small settings. */
export const settingsTexture = Arbitrary.all({
  classCount: between(1, 5),
  slots: between(1, 4),
  jobCount: between(1, 5),
  conflicts: between(1, 40),
  classTails: Arbitrary.array(text(CLASS_REST, 0, 62), { minLength: 5, maxLength: 5 }),
  longClass: text(CLASS_REST, 62, 62),
  jobTails: Arbitrary.array(text(JOB_REST, 0, 99), { minLength: 5, maxLength: 5 }),
  longJob: text(JOB_REST, 99, 99),
  counts: Arbitrary.array(pick([true, false]), { minLength: 5, maxLength: 5 }),
  forced: between(0, 4),
  offset: between(0, 61),
  inherited: pick([true, false]),
});

type SettingsTexture = typeof settingsTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A class name: its first letter is the one place a name differs from the others, so the names are distinct by construction. */
const className = (index: number, tail: string): string => `${Arr.getUnsafe(LOWER, (index * 5 + 3) % 26)}${tail}`;

/** A job name, distinct from the others in the same way. */
const jobName = (index: number, offset: number, tail: string): string =>
  `${Arr.getUnsafe(JOB_FIRST, (index * 13 + offset) % 62)}${tail}`;

/** The settings a texture makes: 1 to 5 classes, 1 to 4 slots and 1 to 5 jobs, at least one of which counts. */
export const settingsFrom = (texture: SettingsTexture): RawSettings => {
  const jobs = Arr.makeBy(texture.jobCount, (index) => ({
    name: jobName(index, texture.offset, Arr.getUnsafe(texture.jobTails, index)),
    counts: index === texture.forced % texture.jobCount || Arr.getUnsafe(texture.counts, index),
  }));

  // A class named like a key every object inherits, in half the settings: code that keeps classes in a plain object finds it there already.
  const classes = Arr.makeBy(texture.classCount, (index) => className(index, Arr.getUnsafe(texture.classTails, index)));

  return {
    classes: texture.inherited ? [...classes.slice(0, -1), "constructor"] : classes,
    slots: texture.slots,
    jobs,
    conflicts: texture.conflicts,
  };
};

/** A case the settings must take or refuse: the words a failure names it by. */
interface Case<A> {
  readonly label: string;
  readonly value: A;
}

/** Settings the schema takes: one made for each kind of the plan's (a), the edges included. */
export const acceptedSettings = (texture: SettingsTexture): ReadonlyArray<Case<RawSettings>> => {
  const drawn = settingsFrom(texture);

  const five = Arr.makeBy(5, (index) =>
    className(index, index === 0 ? texture.longClass : Arr.getUnsafe(texture.classTails, index)),
  );

  const fiveJobs = Arr.makeBy(5, (index) => ({
    name: jobName(index, texture.offset, texture.longJob),
    counts: index === 0,
  }));

  return [
    { label: "drawn", value: drawn },
    { label: "the fewest", value: { classes: ["a"], slots: 1, jobs: [{ name: "0", counts: true }], conflicts: 1 } },
    {
      label: "the most, with the longest names",
      value: { classes: five, slots: 4, jobs: fiveJobs, conflicts: 2_000_000_000 },
    },
    { label: "every job counts", value: { ...drawn, jobs: drawn.jobs.map((job) => ({ ...job, counts: true })) } },
    {
      label: "one job counts and the rest do not",
      value: {
        ...drawn,
        jobs: drawn.jobs.map((job, index) => ({ ...job, counts: index === texture.forced % drawn.jobs.length })),
      },
    },
    { label: "five slots, the default's count", value: { ...drawn, slots: 5 } },
  ];
};

/** A refused value: the setting it is for, as the key a person writes, and the file's settings with the bad value put in. */
interface Refusal {
  readonly label: string;
  readonly key: "ci.classes" | "ci.slots" | "ci.jobs" | "ci.conflicts";
  readonly settings: FileSettings;
}

const BAD_CLASSES: ReadonlyArray<readonly [string, string]> = [
  ["an uppercase letter", "Fix"],
  ["a digit first", "1fix"],
  ["a hyphen first", "-fix"],
  ["an underscore", "fix_a"],
  ["a space", "fix a"],
  ["a letter past ASCII", "fiş"],
  ["empty", ""],
  ["64 characters", `a${"b".repeat(63)}`],
];

const BAD_JOBS: ReadonlyArray<readonly [string, string]> = [
  ["a hyphen first", "-check"],
  ["a dot first", ".check"],
  ["an underscore first", "_check"],
  ["a space", "check it"],
  ["a letter past ASCII", "çheck"],
  ["empty", ""],
  ["101 characters", `a${"b".repeat(100)}`],
];

/** Settings the schema refuses, each with the key it must name: the plan's (b), and a name that breaks its own pattern. */
export const refusedSettings = (texture: SettingsTexture): ReadonlyArray<Refusal> => {
  const base = settingsFrom(texture);
  const first = Arr.getUnsafe(base.classes, 0);
  const firstJob = Arr.getUnsafe(base.jobs, 0);
  // Each file holds valid jobs unless the jobs are what is refused, so the one fault is the one the file is made to have.
  const valid = { jobs: base.jobs };

  return [
    {
      label: "a class twice, next to itself",
      key: "ci.classes",
      settings: { ...valid, classes: [first, first, ...base.classes.slice(1)] },
    },
    { label: "a class twice, far apart", key: "ci.classes", settings: { ...valid, classes: [...base.classes, first] } },
    { label: "no class", key: "ci.classes", settings: { ...valid, classes: [] } },
    ...BAD_CLASSES.map(([label, bad]): Refusal => ({
      label: `a class with ${label}`,
      key: "ci.classes",
      settings: { ...valid, classes: [bad, ...base.classes.slice(1)] },
    })),
    {
      label: "a job twice, next to itself",
      key: "ci.jobs",
      settings: { jobs: [firstJob, { ...firstJob, counts: !firstJob.counts }, ...base.jobs.slice(1)] },
    },
    {
      label: "a job twice, far apart",
      key: "ci.jobs",
      settings: { jobs: [...base.jobs, { name: firstJob.name, counts: true }] },
    },
    { label: "no job", key: "ci.jobs", settings: { jobs: [] } },
    {
      label: "no job that counts",
      key: "ci.jobs",
      settings: { jobs: base.jobs.map((job) => ({ ...job, counts: false })) },
    },
    ...BAD_JOBS.map(([label, bad]): Refusal => ({
      label: `a job with ${label}`,
      key: "ci.jobs",
      settings: { jobs: [{ name: bad, counts: true }, ...base.jobs.slice(1)] },
    })),
    ...([0, -1, 1.5] as const).flatMap((bad): ReadonlyArray<Refusal> => [
      { label: `${bad} slots`, key: "ci.slots", settings: { ...valid, slots: bad } },
      { label: `${bad} conflicts`, key: "ci.conflicts", settings: { ...valid, conflicts: bad } },
    ]),
  ];
};

// ---- a settings file, and the values a group starts from it

const quote = (value: string): string => JSON.stringify(value);

/** The settings a file holds, as the plain data a person writes: any key may be left out, and a value may be one the settings refuse. */
interface FileSettings {
  readonly classes?: ReadonlyArray<string>;
  readonly slots?: number;
  readonly jobs?: ReadonlyArray<RawJob>;
  readonly conflicts?: number;
}

const job = (each: RawJob): string => `{ name = ${quote(each.name)}, counts = ${each.counts} }`;

/** The text of a repo configuration file that holds these settings under `[ci]`. A key left out is left out of the file. */
export const toToml = (settings: FileSettings): string =>
  [
    "[ci]",
    ...(settings.classes === undefined ? [] : [`classes = [${settings.classes.map(quote).join(", ")}]`]),
    ...(settings.slots === undefined ? [] : [`slots = ${settings.slots}`]),
    ...(settings.jobs === undefined ? [] : [`jobs = [${settings.jobs.map(job).join(", ")}]`]),
    ...(settings.conflicts === undefined ? [] : [`conflicts = ${settings.conflicts}`]),
    "",
  ].join("\n");

const group = SettingGroup.make("demo", ...Settings.all);

/** A group started on a file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(SettingGroup.layer(group, { version: "1.0.0", repo: "/work" })),
    Effect.provide(
      Layer.merge(
        Layer.succeed(FileSystem.FileSystem)(
          FileSystem.makeNoop({
            exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
            readFileString: (path) =>
              path === "/work/.demo/demo.toml" ? Effect.succeed(toml) : Effect.die(`no file at ${path}`),
          }),
        ),
        Path.layer,
      ),
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
    Effect.exit,
  );

/** The values the settings give for settings the schema takes: a start that fails here is a bug of the generator, so it is a defect. */
export const startedValues = (raw: RawSettings): Effect.Effect<Settings.Values> =>
  Effect.flatMap(started(toToml(raw)), (exit) =>
    Exit.isSuccess(exit)
      ? Effect.succeed(exit.value)
      : Effect.die(`settings the generator made were refused: ${String(exit.cause)}`),
  );

/** The values of each distinct settings of some histories, made once each, and the function that gives a history its own. */
export const valuesFor = (list: ReadonlyArray<History>): Effect.Effect<(history: History) => Settings.Values> =>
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
  readonly state: "waiting" | "running" | "ended";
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

type HistoryTexture = typeof historyTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

const buildName = Schema.decodeUnknownSync(EntryName)("build");

const decodeId = Schema.decodeUnknownSync(EntryId);

/** The build id of a request id, by the Ledger's own `child`: the test's oracle for the id, so the code under test is not asked what its ids are. */
export const buildText = (request: string): string => child(buildName, decodeId(request));

const decodeCommit = Schema.decodeUnknownSync(Requested.fields.commit);

const decodeRequest = Schema.decodeUnknownSync(Requested.fields.request);

const decodeClass = Schema.decodeUnknownSync(PriorityClass);

const decodeJobs = Schema.decodeUnknownSync(Requested.fields.jobs);

const decodeReport = Schema.decodeUnknownSync(Ended.fields.jobs);

/** A request fact from plain data: the ids and names go through their schemas, so a made fact is a real one. */
export const requestFact = (request: string, commit: string, klass: string, jobs: ReadonlyArray<RawJob>): Fact =>
  Requested.make({
    request: decodeRequest(request),
    commit: decodeCommit(commit),
    class: decodeClass(klass),
    jobs: decodeJobs(jobs),
  });

/** An admit fact for the build with this id. */
export const admitFact = (build: string): Fact => Admitted.make({ build: asBuildId(build) });

/** An ending fact for the build with this id, with the host's report. */
export const endFact = (build: string, report: Readonly<Record<string, "passed" | "failed">>): Fact =>
  Ended.make({ build: asBuildId(build), jobs: decodeReport(report) });

const verdicts = ["passed", "failed"] as const;

type Mode = { readonly kind: "mixed" } | { readonly kind: "one"; readonly index: number } | { readonly kind: "cycle" };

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
      : rows.filter((row) => row.state === "waiting").toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0];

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
    admit: (): boolean => {
      const row = next();

      if (row === undefined) {
        return false;
      }

      record(admitFact(row.build), move(row, "running"));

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

/** Moves resolved against the model: a request (when the recipe allows), an admit, an end, or a repeat of a request on record. */
const moves = (w: Walker, most: number, withRequests: boolean, mode: Mode): void => {
  for (let tries = 0; tries < most * 3 && w.steps().length < most; tries += 1) {
    const word = w.pick() % 12;

    if (word < 3 && withRequests) {
      w.request(mode.kind === "one" ? mode.index : w.pick());
    } else if (word < 8) {
      w.admit();
    } else if (word < 11) {
      w.end(w.pick());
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
const rankedSettings = (texture: HistoryTexture): RawSettings => {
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
    freed.admit();
  }

  const high = freed.pick() % (ranked.classes.length - 1);
  const low = high + 1 + (freed.pick() % (ranked.classes.length - 1 - high));
  freed.request(low);
  freed.request(high);
  freed.end(freed.pick());
  freed.admit();
  freed.end(freed.pick());
  freed.admit();
  out.push(finish("an ending frees the last slot", ranked, freed));

  // (e): one build ended, one running, one waiting.
  const held = walker(raw, rolls, pool, 90);
  requests(held, 3, { kind: "mixed" });
  held.admit();
  held.end(0);
  held.admit();
  out.push(finish("a build in each state", raw, held));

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
  const job = Arr.getUnsafe(history.raw.jobs, 0);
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
    missing("an admit of a build that is not on record", admitFact(stranger), stranger),
    missing("an admit of a running build", admitFact(live.build), live.build),
    missing("an admit of an ended build", admitFact(ended.build), ended.build),
    missing("an ending of a build that is not on record", endFact(stranger, finished), stranger),
    missing("an ending of a waiting build", endFact(waiting.build, finished), waiting.build),
    missing("an ending of an ended build", endFact(ended.build, finished), ended.build),
  ];
};

// ---- what a fold of a history says, read through the public calls only

const decodeBuildId = Schema.decodeUnknownSync(BuildId);

const known = new Map<string, BuildId>();

/** A build id from its text, decoded once for each text, since a law asks for the same few hundred ids thousands of times. */
export const asBuildId = (text: string): BuildId => {
  const found = known.get(text);

  if (found !== undefined) {
    return found;
  }

  const made = decodeBuildId(text);
  known.set(text, made);

  return made;
};

/** One answer of `build`, as text: the state, the commit and the class, and the report of an ended build. */
const described = (answer: Option.Option<Build>): string =>
  Option.match(answer, {
    onNone: () => "none",
    onSome: (build) =>
      `${build._tag}|${build.commit}|${build.class}|${"jobs" in build ? JSON.stringify(build.jobs) : ""}`,
  });

/** What a value of `Slots` answers for the builds of a model and for a build it has never heard of, and what it would admit: the whole of what a caller can see. */
export const observe = (
  slots: Slots,
  rows: ReadonlyArray<Row>,
  strangers: ReadonlyArray<string> = [],
): ReadonlyArray<string> => [
  ...[...rows.map((row) => row.build), ...strangers].map((id) => `${id} ${described(slots.build(asBuildId(id)))}`),
  `admit ${Option.match(slots.admit(), { onNone: () => "none", onSome: (admitted) => admitted.build })}`,
];

/** Folds facts into a value, stopping at the first refusal. */
export const fold = (start: Slots, facts: ReadonlyArray<Fact>): Result.Result<Slots, unknown> =>
  facts.reduce<Result.Result<Slots, unknown>>(
    (slots, fact) => Result.flatMap(slots, (each) => Result.map(each.apply(fact), (applied) => applied.slots)),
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
  const base = settingsFrom({ ...texture.settings, jobCount: Math.max(2, texture.settings.jobCount) });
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
  const inherited = jobs.find((job) => job.name === Arr.getUnsafe(INHERITED, texture.special)) ?? counting[0];

  if (some === undefined || inherited === undefined) {
    return [];
  }

  const report = (entries: ReadonlyArray<readonly [string, "passed" | "failed"]>) => Object.fromEntries(entries);
  const allPass = counting.map((job) => [job.name, "passed"] as const);
  const others = (word: "passed" | "failed") => rest.map((job) => [job.name, word] as const);
  const without = (name: string) => allPass.filter(([each]) => each !== name);

  const drawn = report(
    jobs.flatMap((job, index) => (bit(index + 1) ? [[job.name, bit(index) ? "passed" : "failed"] as const] : [])),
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
      report: report([...counting.map((job) => [job.name, "failed"] as const), ...others("failed")]),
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

const isAdmitted = Schema.is(Admitted);

const isEnded = Schema.is(Ended);

/** Why a history is not of the class its name says, or none. A law asserts it is none, so a class that is never reached fails loudly. */
export const missed = (history: History): string | undefined => {
  const lead = history.steps.findIndex((step) => !isRequested(step.fact));
  const waiting = lead === -1 ? history.steps.length : lead;
  const slots = history.raw.slots;
  const requested = history.steps.flatMap((step) => (isRequested(step.fact) ? [step.fact.class] : []));

  switch (history.name) {
    case "empty":
      return history.steps.length === 0 ? undefined : "an empty history holds facts";
    case "one class":
      return new Set(requested).size === 1 ? undefined : "requests of more than one class";
    case "a class after another":
      return requested.slice(0, history.raw.classes.length).every((each, index) => each === history.raw.classes[index])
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
      const admit = history.steps[freed + 1];

      if (ending === undefined || admit === undefined || !isAdmitted(admit.fact)) {
        return "no admit after the first ending";
      }

      const chosen = admit.before.find((row) => row.build === (isAdmitted(admit.fact) ? admit.fact.build : ""));
      const full = ending.before.filter((row) => row.state === "running").length === slots;

      const outranked = admit.before.some(
        (row) => row.state === "waiting" && chosen !== undefined && row.age < chosen.age && row.rank > chosen.rank,
      );

      return full && outranked
        ? undefined
        : "the ending did not free the last slot while a higher class waited behind a lower one";
    }

    case "a build in each state":
      return (["waiting", "running", "ended"] as const).every((state) =>
        history.rows.some((row) => row.state === state),
      )
        ? undefined
        : "a state that no build is in";
    default:
      return undefined;
  }
};

// ---- asks: the plan's class (i), request ids of every length that changes how an id is made

/** The lengths of a request id: the short ones, the longest, and each edge where a build's id, an admit's id or an ending's id stops fitting and is hashed. */
const ID_LENGTHS: ReadonlyArray<number> = [1, 60, 240, 241, 243, 244, 249, 250, 255];

const HEX = [...DIGITS, ..."abcdef"];

/** What a law draws once to make asks. */
export const askTexture = Arbitrary.all({
  pool: text(ID_CHARS, 300, 300),
  place: between(0, 1000),
  commit: text(HEX, 40, 40),
  settings: settingsTexture,
  bits: Arbitrary.array(pick([true, false]), { minLength: 8, maxLength: 8 }),
});

type AskTexture = typeof askTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One request id and the facts that follow from it: the request, the admit and the ending of its build. */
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
  const chars = [...texture.pool.slice(start, start + length)];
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
        admitFact(build),
        endFact(
          build,
          Object.fromEntries(
            settings.jobs.map(
              (job, index) =>
                [job.name, texture.bits[index % texture.bits.length] === true ? "passed" : "failed"] as const,
            ),
          ),
        ),
      ],
    };
  });
};
