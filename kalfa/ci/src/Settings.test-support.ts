// What the laws of the `ci` settings share: settings the schema takes and refuses, the plan's classes (a) and (b), a settings file and the values a
// group starts from it.
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, Array as Arr, ConfigProvider, Effect, Exit, FileSystem, Layer, Path } from "effect";
import { DIGITS, JOB_FIRST, LOWER, between, pick, text } from "./BuildHost.test-support.ts";
import * as Settings from "./Settings.ts";

/** The characters a priority class holds after its first, which is a lowercase letter. */
const CLASS_REST = [...LOWER, ...DIGITS, "-"];

const JOB_REST = [...JOB_FIRST, "_", ".", "-"];

// ---- settings: the plan's classes (a) and (b)

export interface RawJob {
  readonly name: string;
  readonly counts: boolean;
}

/** The four settings as the plain data a file holds. */
export interface RawSettings {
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
