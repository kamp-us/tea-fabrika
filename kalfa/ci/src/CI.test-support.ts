// What the laws of `@kalfa/ci` share: the generators and the model the laws of the pure core are read against. The model is the test's own copy of
// the glossary's rules (a higher class first, the oldest first within a class, a free slot to admit into), written as plain rows and no Slots, so a
// history is valid whatever the code under test does. Each law applies, to each value it draws, one made for every class the plan names, so every
// class is reached in every run and no run can pass on less.
import { SettingGroup } from "@kalfa/config";
import type { CommitId } from "@kalfa/git/CommitId";
import {
  BadRow,
  child,
  type Entry,
  EntryId,
  EntryName,
  type Failure,
  Ledger,
  type NewEntry,
  type Refusal as LedgerRefusal,
  Revision,
  type Settings as LedgerSettings,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  ConfigProvider,
  Context,
  Effect,
  Exit,
  FileSystem,
  Inspectable,
  Layer,
  Logger,
  Match,
  Option,
  Path,
  Predicate,
  Redacted,
  Ref,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import {
  type Build,
  BuildId,
  buildFor,
  BuildRequest,
  JobName,
  PriorityClass,
  type Report,
  Repository,
  type RequestId,
} from "./Build.ts";
import type { Fact } from "./Fact.ts";
import { Admitted, Ended, fromEntry, Requested, toEntry } from "./Fact.ts";
import * as Settings from "./Settings.ts";
import { Slots } from "./Slots.ts";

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

// ======================================================================================================================================================
// Slice 2: the host, the Ledger around CI, and what a run of CI saw. The laws of the host (`BuildHostTest.ts`, the `/test` entry point) and of CI
// (`CI.test.ts`) read these. Every value goes through its schema, so a made id, commit or name is a real one.
// ======================================================================================================================================================

const decodeJob = Schema.decodeUnknownSync(JobName);

const decodeRepository = Schema.decodeUnknownSync(Repository);

/** A commit id from its text. */
export const toCommit = (text: string): CommitId => decodeCommit(text);

/** A request id from its text. */
export const toRequest = (text: string): RequestId => decodeRequest(text);

/** A priority class from its text. */
export const toClass = (text: string): PriorityClass => decodeClass(text);

/** A job name from its text. */
export const toJob = (text: string): JobName => decodeJob(text);

/** A repository from its text. */
export const toRepository = (text: string): Repository => decodeRepository(text);

/** The Ledger stream CI keeps the facts of a repository on: part of the stored shape, so a law may name it. */
export const streamFor = (repository: string): string => `ci/${repository}`;

/** `count` distinct commits made from a pool of hex text: each is 40 characters, and its index is written into its last characters. */
export const commitsFrom = (pool: string, count: number, from = 0): ReadonlyArray<CommitId> =>
  Arr.makeBy(count, (index) => {
    const mark = (from + index).toString(16).padStart(6, "0");
    const start = (from + index) % Math.max(1, pool.length - 34);

    return toCommit(`${pool.slice(start, start + 34)}${mark}`);
  });

/** Waits for something a fiber does: reads again after `Effect.yieldNow`, at most 100 times, then fails the law loudly. No real time passes. */
export const eventually = <E, R>(check: Effect.Effect<boolean, E, R>, goal: string): Effect.Effect<void, E, R> =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 100; tries += 1) {
      if (yield* check) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return yield* Effect.die(new Error(`${goal}: not so after 100 yields`));
  });

// ---- hosts: the plan's classes (s) to (w)

/** What a host law draws once: a pool of commit text, how many commits are held, not held and held later, how often one build is started, and the moves. */
export const hostTexture = Arbitrary.all({
  pool: text(HEX, 120, 120),
  ids: text(ID_CHARS, 80, 80),
  held: between(1, 4),
  unheld: between(1, 4),
  later: between(1, 3),
  inTurn: between(1, 5),
  atOnce: between(1, 5),
  builds: between(2, 5),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 16, maxLength: 16 }),
  gaps: Arbitrary.array(between(0, 3), { minLength: 16, maxLength: 16 }),
  join: between(1, 1_000),
  verdicts: Arbitrary.array(pick(verdicts), { minLength: 6, maxLength: 6 }),
});

type HostTexture = typeof hostTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One move on a host: start a build (new, or one it started before), end a running one with a report, or cancel a running one. */
type HostMove =
  | { readonly kind: "start"; readonly build: BuildId; readonly commit: CommitId; readonly again: boolean }
  | { readonly kind: "end"; readonly build: BuildId; readonly jobs: Report }
  | { readonly kind: "cancel"; readonly build: BuildId };

/** A host scene: the commits held, not held and held later, the build started in turn and the one started at once, the moves, and the jobs builds run. */
export interface HostScene {
  readonly held: ReadonlyArray<CommitId>;
  /** A held commit, for builds whose commit does not matter. */
  readonly commit: CommitId;
  readonly unheld: ReadonlyArray<CommitId>;
  readonly later: ReadonlyArray<CommitId>;
  readonly jobs: Arr.NonEmptyReadonlyArray<JobName>;
  readonly inTurn: { readonly build: BuildId; readonly times: number };
  readonly atOnce: { readonly build: BuildId; readonly times: number };
  readonly moves: ReadonlyArray<HostMove>;
  /** How long the clock moves before each move, in milliseconds: 0 makes two changes at the same time. */
  readonly gaps: ReadonlyArray<number>;
  /** How many moves a late subscriber misses: at least one, and fewer than all of them. */
  readonly join: number;
  /** A fresh build id for each probe a law sends: a law tells its subscriber has joined by the first probe it sees. */
  readonly probe: (index: number) => BuildId;
}

/** The host scene a texture makes, walked against a model of the host: an end or a cancel only of a running build, and a cancel of a running build always. */
export const hostScene = (texture: HostTexture): HostScene => {
  const commits = commitsFrom(texture.pool, texture.held + texture.unheld + texture.later);
  const held = commits.slice(0, texture.held);
  const unheld = commits.slice(texture.held, texture.held + texture.unheld);
  const later = commits.slice(texture.held + texture.unheld);
  const build = (name: string) => asBuildId(buildText(`${texture.ids.slice(0, 20)}.${name}`));
  const jobs: Arr.NonEmptyReadonlyArray<JobName> = [toJob("check"), toJob("lint"), toJob("e2e.0")];
  const state = new Map<BuildId, "running" | "ended" | "canceled">();
  // A host serves one repository, so a build is started again only under the commit it was started under.
  const startedUnder = new Map<BuildId, CommitId>();
  const moves: Array<HostMove> = [];
  let made = 0;
  let roll = 0;
  const next = (): number => texture.rolls[roll++ % texture.rolls.length] ?? 0;
  const commit = (): CommitId => Arr.getUnsafe(held, next() % held.length);

  const startNew = (): void => {
    const id = build(`b${made}`);
    const under = commit();
    made += 1;
    state.set(id, "running");
    startedUnder.set(id, under);
    moves.push({ kind: "start", build: id, commit: under, again: false });
  };

  const running = (): ReadonlyArray<BuildId> => [...state].flatMap(([id, now]) => (now === "running" ? [id] : []));

  for (let index = 0; index < 12; index += 1) {
    const word = next() % 4;
    const live = running();
    const some = live[next() % Math.max(1, live.length)];

    if (some === undefined || (word === 0 && made < texture.builds)) {
      startNew();
    } else if (word === 1) {
      const known = [...state.keys()];
      const again = Arr.getUnsafe(known, next() % known.length);
      moves.push({ kind: "start", build: again, commit: startedUnder.get(again) ?? commit(), again: true });
    } else if (word === 2) {
      const report = Object.fromEntries(
        jobs.flatMap((job, at) => (next() % 5 === 0 ? [] : [[job, Arr.getUnsafe(texture.verdicts, at)] as const])),
      );

      state.set(some, "ended");
      moves.push({ kind: "end", build: some, jobs: decodeReport(report) });
    } else {
      state.set(some, "canceled");
      moves.push({ kind: "cancel", build: some });
    }
  }

  // (w): a cancel of a running build, in every scene.
  if (!moves.some((move) => move.kind === "cancel")) {
    startNew();
    const last = Arr.getUnsafe(running(), 0);
    state.set(last, "canceled");
    moves.push({ kind: "cancel", build: last });
  }

  return {
    held,
    commit: Arr.getUnsafe(held, 0),
    unheld,
    later,
    jobs,
    inTurn: { build: build("in-turn"), times: texture.inTurn },
    atOnce: { build: build("at-once"), times: texture.atOnce },
    moves,
    gaps: Arr.makeBy(moves.length, (index) => texture.gaps[index % texture.gaps.length] ?? 1),
    join: 1 + (texture.join % (moves.length - 1)),
    probe: (index) => build(`probe${index}`),
  };
};

/** The tag of the change a move makes, or none for a start of a build the host already has. */
export const changeFor = (move: HostMove): "HostRunning" | "HostEnded" | "HostCanceled" | undefined =>
  Match.value(move).pipe(
    Match.when({ kind: "start" }, (each) => (each.again ? undefined : ("HostRunning" as const))),
    Match.when({ kind: "end" }, () => "HostEnded" as const),
    Match.when({ kind: "cancel" }, () => "HostCanceled" as const),
    Match.exhaustive,
  );

// ---- a Ledger around the memory ledger, which lets a law put trouble in CI's way and see what CI wrote: the plan's classes (n) to (q)

/** One call CI made on the Ledger, as the wrapper saw it: a read and the head it gave, or an append, its expected revision and how it ended. */
interface Logged {
  readonly kind: "read" | "append";
  readonly stream: string;
  readonly head: number;
  readonly id?: string;
  readonly type?: string;
  readonly expected?: number;
  readonly outcome: string;
  /** How many calls the memory host had been asked when the call ended: a law reads the order of an append and a start from it. */
  readonly hostCalls: number;
}

/**
 * What goes wrong from now on: rivals before CI's admits, a failing read, an append of one type that fails or is refused, or a foreign entry written
 * once, right after CI's next kept append of one type, so it is the head CI reads next.
 */
export interface Trouble {
  /** `times` rivals before CI's admits, one before each; with `afterwards`, one admit lands after them and `afterwards` more rivals follow, in a second stretch. */
  readonly rivals?: { readonly times: number; readonly kind: "request" | "admit"; readonly afterwards?: number };
  readonly foreign?: { readonly after: string; readonly id: string; readonly entry: NewEntry };
  readonly read?: Failure;
  readonly append?: { readonly type: string; readonly error: Failure | LedgerRefusal };
}

/** The wrapper's own service: the memory ledger under it, what CI did, and the trouble to put in its way. */
export class Watched extends Context.Service<
  Watched,
  {
    readonly inner: Ledger["Service"];
    readonly log: Effect.Effect<ReadonlyArray<Logged>>;
    readonly trouble: (trouble: Trouble) => Effect.Effect<void>;
    /** How many rivals have been written so far. */
    readonly rivals: Effect.Effect<number>;
  }
>()("@kalfa/ci/test/Watched") {}

/** Every entry a stream holds now, read from a Ledger with no trouble. */
export const entriesIn = (ledger: Ledger["Service"], stream: string): Effect.Effect<ReadonlyArray<Entry>> =>
  ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect, Effect.orDie);

/** The fold of a stream's facts by the law itself, from `Slots.empty`: a broken row is a bug of the law's setup, so it dies. */
export const foldEntries = (entries: ReadonlyArray<Entry>, values: Settings.Values): Slots =>
  entries.reduce((slots, entry) => {
    if (!["Requested", "Admitted", "Ended"].includes(entry.type)) {
      return slots;
    }

    const fact = Result.getOrThrow(fromEntry(entry));

    return Result.getOrThrowWith(
      slots.apply(fact),
      (error) => new Error(`the stream holds a fact Slots refuses: ${error._tag}`),
    ).slots;
  }, Slots.empty(values));

/** The build an admit's body names, when it names one. */
const admittedBody = Schema.decodeUnknownOption(Schema.Struct({ build: Schema.String }));

/**
 * A Ledger around a new memory ledger: it passes CI's calls through, logs each, and puts the trouble a law sets in their way. Its rivals write real facts
 * to CI's stream on the memory ledger, as another writer would, before CI's append of an admit: another request, or another waiting build's admit into a
 * free slot.
 */
export const watchedLedger = <R>(
  values: Settings.Values,
  stream: string,
  hostCalls: Effect.Effect<Effect.Effect<number>, never, R>,
  settings?: LedgerSettings,
): Layer.Layer<Ledger | Watched, never, R> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const inner = yield* Effect.provide(
        Ledger.useSync((each) => each),
        MemoryLedger.layer(settings),
      );

      const calls = yield* hostCalls;
      const log = yield* Ref.make<ReadonlyArray<Logged>>([]);
      const trouble = yield* Ref.make<Trouble>({});
      const rivals = yield* Ref.make(0);

      const headIn = (name: string) => Effect.map(entriesIn(inner, name), (entries) => entries.length);

      const note = (logged: Omit<Logged, "hostCalls">) =>
        Effect.flatMap(calls, (count) => Ref.update(log, (all) => [...all, { ...logged, hostCalls: count }]));

      // A rival writes one real fact: another waiting build's admit into a free slot when there is one, and else another request.
      const rival = (target: string, kind: "request" | "admit") =>
        Effect.gen(function* () {
          const made = yield* Ref.getAndUpdate(rivals, (count) => count + 1);
          const entries = yield* entriesIn(inner, stream);
          const slots = foldEntries(entries, values);

          const states = entries.flatMap((entry) => {
            const fact = Result.getOrUndefined(fromEntry(entry));

            return fact !== undefined && Predicate.isTagged(fact, "Requested")
              ? [[buildFor(fact.request), Option.getOrUndefined(slots.build(buildFor(fact.request)))] as const]
              : [];
          });

          const running = states.filter(([, now]) => now !== undefined && Predicate.isTagged(now, "Running")).length;

          const other = states.find(
            ([build, now]) => build !== target && now !== undefined && Predicate.isTagged(now, "Waiting"),
          )?.[0];

          const fact: Fact =
            kind === "admit" && other !== undefined && running < values.slots
              ? Admitted.make({ build: other })
              : Requested.make({
                  request: toRequest(`rival.${made}`),
                  commit: toCommit("f".repeat(40)),
                  class: Arr.getUnsafe(values.classes, values.classes.length - 1),
                  jobs: values.jobs,
                });

          const { id, entry } = toEntry(fact);

          yield* Effect.orDie(inner.append(stream, id, entry));
        });

      const ledger = Ledger.of({
        append: (name, id, entry, options) =>
          Effect.gen(function* () {
            const now = yield* Ref.get(trouble);

            if (entry.type === "Admitted" && now.rivals !== undefined && now.rivals.times > 0) {
              const left = now.rivals.times - 1;
              yield* Ref.set(trouble, { ...now, rivals: { ...now.rivals, times: left } });
              yield* rival(Option.getOrUndefined(admittedBody(entry.body))?.build ?? "", now.rivals.kind);
            } else if (entry.type === "Admitted" && now.rivals?.afterwards !== undefined && now.rivals.afterwards > 0) {
              // The first stretch is over: this admit lands, and the second stretch starts with the next one.
              yield* Ref.set(trouble, { ...now, rivals: { kind: now.rivals.kind, times: now.rivals.afterwards } });
            }

            const head = yield* headIn(name);
            const failing = now.append !== undefined && now.append.type === entry.type ? now.append.error : undefined;

            const exit = yield* Effect.exit(
              failing === undefined ? inner.append(name, id, entry, options) : Effect.fail(failing),
            );

            yield* note({
              kind: "append",
              stream: name,
              head,
              id,
              type: entry.type,
              ...(options?.expectedRevision === undefined ? {} : { expected: options.expectedRevision }),
              outcome: Exit.isSuccess(exit)
                ? "kept"
                : Option.match(Exit.findErrorOption(exit), { onNone: () => "died", onSome: (error) => error._tag }),
            });

            const foreign = (yield* Ref.get(trouble)).foreign;

            if (foreign !== undefined && Exit.isSuccess(exit) && foreign.after === entry.type) {
              yield* Ref.update(trouble, ({ foreign: _, ...rest }) => rest);
              yield* Effect.orDie(inner.append(name, toRequest(foreign.id), foreign.entry));
            }

            return yield* exit;
          }),
        read: (name, after, options) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const now = yield* Ref.get(trouble);
              const head = yield* headIn(name);

              yield* note({
                kind: "read",
                stream: name,
                head,
                outcome: now.read === undefined ? "read" : now.read._tag,
              });

              return now.read === undefined ? inner.read(name, after, options) : Stream.fail(now.read);
            }),
          ),
      });

      return Context.make(Ledger, ledger).pipe(
        Context.add(Watched, {
          inner,
          log: Ref.get(log),
          trouble: (next) => Ref.set(trouble, next),
          rivals: Ref.get(rivals),
        }),
      );
    }),
  );

/** One failure of the Ledger's of each class, each with a hidden cause of its own. */
export const failures = (): ReadonlyArray<Failure> => [
  new Unreachable({ cause: Redacted.make(new Error("no route")) }),
  new StorageFailed({ cause: Redacted.make(new Error("disk")) }),
  new BadRow({ cause: Redacted.make(new Error("row")) }),
];

// ---- what a run saw: the spans CI made and the lines it logged (this package's copy of the shape `@kalfa/ledger`'s test support has)

/** Every span a tracer made, under a tracer that delegates to the one the test runs under. */
export const watching = Effect.gen(function* () {
  const delegate = yield* Tracer.Tracer;
  const spans: Array<Tracer.Span> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = delegate.span(options);
      spans.push(span);

      return span;
    },
  });

  return { spans, tracer };
});

/** Every line a logger was handed, with its level. */
export const recording = () => {
  const lines: Array<{ readonly level: string; readonly text: string }> = [];

  const logger = Logger.make((options) => {
    lines.push({
      level: options.logLevel,
      text: [
        ...Arr.ensure(options.message).map((part) => Inspectable.toStringUnknown(part)),
        Inspectable.toStringUnknown(options.cause),
      ].join(" "),
    });
  });

  return { lines, layer: Logger.layer([logger]) };
};

/** The attributes of a span in the names CI's spans own: OpenTelemetry's `cicd.*` and `vcs.*`, `kalfa.ci.*` and `error.type`. */
export const ciAttributes = (span: Tracer.Span): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    [...span.attributes].filter(
      ([key]) =>
        key.startsWith("cicd.") || key.startsWith("vcs.") || key.startsWith("kalfa.ci.") || key === "error.type",
    ),
  );

/** The tag of the error a span ended with, or none when it succeeded. */
export const failedTag = (span: Tracer.Span): string | undefined =>
  Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)
    ? Option.match(Cause.findErrorOption(span.status.exit.cause), {
        onNone: () => "defect",
        onSome: (error) => (Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown"),
      })
    : undefined;

// ---- plays: the plan's classes (c) and (d) as calls on CI, walked against a model that admits as soon as a slot is free

/** One call a law makes on CI or on the host: a request, or the host's end of a running build. */
type Play =
  | {
      readonly kind: "request";
      readonly id: string;
      readonly commit: string;
      readonly class: string;
      readonly named: ReadonlyArray<string> | undefined;
    }
  | { readonly kind: "end"; readonly build: string; readonly report: Readonly<Record<string, "passed" | "failed">> };

/** A play and its model: the calls, the settings, and after each call the rows the model holds. */
export interface Played {
  readonly name: string;
  readonly raw: RawSettings;
  readonly calls: ReadonlyArray<{ readonly play: Play; readonly after: ReadonlyArray<Row> }>;
}

/** The jobs a request runs: the setting's when it names none, and else the named ones in the setting's order, each once. */
export const resolved = (raw: RawSettings, named: ReadonlyArray<string> | undefined): ReadonlyArray<RawJob> =>
  named === undefined ? raw.jobs : raw.jobs.filter((job) => named.includes(job.name));

/** Whether a build of these jobs passes with this report: every job that counts passed. */
const passes = (jobs: ReadonlyArray<RawJob>, report: Readonly<Record<string, string>>): boolean =>
  jobs.every((job) => !job.counts || (Object.hasOwn(report, job.name) && report[job.name] === "passed"));

const player = (raw: RawSettings, rolls: ReadonlyArray<number>, pool: string, start: number, name: string) => {
  let cursor = start;
  let rows: ReadonlyArray<Row> = [];
  const calls: Array<{ readonly play: Play; readonly after: ReadonlyArray<Row> }> = [];
  const roll = (): number => rolls[cursor++ % rolls.length] ?? 0;

  // The model's rule: admit while a slot is free, the highest class first and the oldest within it.
  const settle = (): void => {
    for (;;) {
      const running = rows.filter((row) => row.state === "running").length;

      const next = rows
        .filter((row) => row.state === "waiting")
        .toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0];

      if (running >= raw.slots || next === undefined) {
        return;
      }

      rows = rows.map((row) => (row === next ? { ...row, state: "running" } : row));
    }
  };

  return {
    rows: () => rows,
    roll,
    request: (classIndex: number, unnamed = false): void => {
      const id = `${pool.slice(roll() % 60, (roll() % 60) + 12 + (roll() % 40))}.${name.length}.${calls.length}`;

      const commit = [roll(), roll(), roll(), roll(), roll()]
        .map((part) => part.toString(16).padStart(8, "0"))
        .join("");

      const rank = classIndex % raw.classes.length;
      const word = roll() % 3;
      const mask = roll();
      const subset = raw.jobs.filter((_, index) => ((mask >> index) & 1) === 1).map((job) => job.name);

      // Named jobs: none named, the setting's in another order with a repeat, or a drawn few; never an empty list.
      const named =
        unnamed || word === 0 || subset.length === 0
          ? undefined
          : word === 1
            ? [...subset.toReversed(), Arr.getUnsafe(subset, 0)]
            : subset;

      const klass = Arr.getUnsafe(raw.classes, rank);
      const play: Play = { kind: "request", id, commit, class: klass, named };

      rows = [
        ...rows,
        {
          build: buildText(id),
          request: id,
          commit,
          class: klass,
          rank,
          age: rows.length,
          jobs: resolved(raw, named),
          state: "waiting",
          report: {},
        },
      ];
      settle();
      calls.push({ play, after: rows });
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

          return word % 7 === 0 ? [] : [[job.name, Arr.getUnsafe(verdicts, word % 2)] as const];
        }),
      );

      rows = rows.map((each) => (each === row ? { ...each, state: "ended", report } : each));
      settle();
      calls.push({ play: { kind: "end", build: row.build, report }, after: rows });

      return true;
    },
    played: (): Played => ({ name, raw, calls }),
  };
};

/** The plays of one run: a drawn walk of requests and endings, with fewer, as many and more waiting than slots, and (d), an ending that frees the last slot while a higher and a lower class wait, the lower asked first. */
export const plays = (texture: HistoryTexture): ReadonlyArray<Played> => {
  const raw = settingsFrom(texture.settings);
  const ranked = rankedSettings(texture);
  const drawn = player(raw, texture.rolls, texture.pool, 3, "drawn");
  // A request that names no jobs, in every drawn play.
  drawn.request(drawn.roll(), true);

  for (let index = 0; index < 6 + texture.count; index += 1) {
    if (drawn.roll() % 3 !== 0 || !drawn.end(drawn.roll())) {
      drawn.request(drawn.roll());
    }
  }

  while (drawn.end(drawn.roll())) {
    // Every build that runs ends, so the walk also ends with builds admitted after an ending.
  }

  const freed = player(ranked, texture.rolls, texture.pool, 50, "freed");
  const high = freed.roll() % (ranked.classes.length - 1);
  const low = high + 1 + (freed.roll() % (ranked.classes.length - 1 - high));

  for (let index = 0; index < ranked.slots; index += 1) {
    freed.request(low);
  }

  freed.request(low);
  freed.request(high);
  freed.end(freed.roll());

  return [drawn.played(), freed.played()];
};

/** Why a play is not of the class its name says, or none. */
export const playMissed = (played: Played): string | undefined => {
  if (played.name === "drawn") {
    const ends = played.calls.filter((call) => call.play.kind === "end").length;
    const waited = played.calls.some((call) => call.after.some((row) => row.state === "waiting"));
    const unnamed = played.calls.some((call) => call.play.kind === "request" && call.play.named === undefined);

    return ends > 0 && unnamed
      ? undefined
      : `a drawn play with ${ends} endings, ${waited ? "" : "no "}wait, ${unnamed ? "" : "no "}request that names no jobs`;
  }

  const last = played.calls.at(-1);
  const before = played.calls.at(-2);

  if (last === undefined || before === undefined || last.play.kind !== "end") {
    return "no ending last";
  }

  const admitted = last.after.find(
    (row) =>
      row.state === "running" && before.after.some((each) => each.build === row.build && each.state === "waiting"),
  );

  const behind = last.after.find((row) => row.state === "waiting");

  return admitted !== undefined && behind !== undefined && admitted.rank < behind.rank && admitted.age > behind.age
    ? undefined
    : "the ending did not admit a higher class asked after a lower one";
};

/** What a model row must answer as. */
export const expectedTag = (row: Row): string => {
  switch (row.state) {
    case "waiting":
      return "Waiting";
    case "running":
      return "Running";
    case "ended":
      return passes(row.jobs, row.report) ? "Passed" : "Failed";
  }
};

/** The ask of a request play. */
export const toAsk = (play: Extract<Play, { kind: "request" }>): BuildRequest =>
  new BuildRequest({
    commit: toCommit(play.commit),
    class: toClass(play.class),
    ...(play.named === undefined ? {} : { jobs: Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName))(play.named) }),
  });

// ---- asks: the plan's classes (j) to (m), repeats and refused asks

/** What a law of repeats or refusals draws once. */
export const repeatTexture = Arbitrary.all({
  settings: settingsTexture,
  pool: text(ID_CHARS, 120, 120),
  commits: text(HEX, 80, 80),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 8, maxLength: 8 }),
});

type RepeatTexture = typeof repeatTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Settings for repeats and refusals: two classes at least and two jobs at least, so a repeat can change only the class or only the jobs. */
export const repeatSettings = (texture: RepeatTexture): RawSettings => {
  const base = settingsFrom({
    ...texture.settings,
    classCount: Math.max(2, texture.settings.classCount),
    jobCount: Math.max(2, texture.settings.jobCount),
  });

  return { ...base, slots: Math.max(2, base.slots) };
};

/** A job name and a class the settings do not list, each valid by its own pattern. */
export const unlisted = (
  raw: RawSettings,
  texture: RepeatTexture,
): { readonly job: string; readonly class: string } => {
  let job = `Zq${texture.pool.replaceAll(/[^A-Za-z0-9]/gu, "").slice(0, 8)}`;

  let klass = `zq${texture.pool
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/gu, "")
    .slice(0, 8)}`;

  while (raw.jobs.some((each) => each.name === job)) {
    job = `${job}0`;
  }

  while (raw.classes.includes(klass)) {
    klass = `${klass}0`;
  }

  return { job, class: klass };
};

// ---- places: the plan's class (x)

/** What a law of two repositories draws: their names, and the request ids. */
export const placeTexture = Arbitrary.all({
  settings: settingsTexture,
  owner: text([...LOWER, ...DIGITS, "-"], 1, 20),
  names: Arbitrary.array(text([...LOWER, ...DIGITS, "-", "_", "."], 1, 30), { minLength: 2, maxLength: 2 }),
  ids: text(ID_CHARS, 60, 60),
  commits: text(HEX, 80, 80),
});

// ---- ledgers: the plan's classes (n) to (r), the trouble a Ledger puts in CI's way

/** What a law of the Ledger around CI draws once: settings, a conflict bound from 2, the builds already waiting, and the rivals. */
export const ledgerTexture = Arbitrary.all({
  settings: settingsTexture,
  conflicts: between(2, 6),
  waiting: between(1, 3),
  rivals: between(0, 1_000),
  kind: pick(["request", "admit"] as const),
  pool: text(ID_CHARS, 120, 120),
  commits: text(HEX, 80, 80),
});

type LedgerTexture = typeof ledgerTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The settings of a Ledger law: 1 to 3 slots, and the drawn conflict bound. */
export const ledgerSettings = (texture: LedgerTexture): RawSettings => {
  const base = settingsFrom(texture.settings);

  return { ...base, slots: Math.min(3, base.slots), conflicts: texture.conflicts };
};

/** A request fact of a build already waiting on CI's stream before CI's call: written by another writer, of the settings' lowest class. */
export const waitingFact = (raw: RawSettings, texture: LedgerTexture, index: number): Fact =>
  requestFact(
    `${texture.pool.slice(index * 10, index * 10 + 20)}.waiting.${index}`,
    Arr.getUnsafe(commitsFrom(texture.commits, 4), 3),
    Arr.getUnsafe(raw.classes, raw.classes.length - 1),
    raw.jobs,
  );
