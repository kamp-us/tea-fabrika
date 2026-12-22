// What the laws of the `ci` settings share: settings the schema takes and refuses, the plan's classes (a), (b), (c) and (g), a settings file
// that writes `ci.jobs` as a table, and the values a group starts from it.
import { SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
} from "effect";

import { DIGITS, JOB_FIRST, LOWER, between, pick, text } from "./BuildHost.test-support.ts";
import { commands } from "./local/index.ts";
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
const className = (index: number, tail: string): string =>
  `${Arr.getUnsafe(LOWER, (index * 5 + 3) % 26)}${tail}`;

/** A job name, distinct from the others in the same way. */
const jobName = (index: number, offset: number, tail: string): string =>
  `${Arr.getUnsafe(JOB_FIRST, (index * 13 + offset) % 62)}${tail}`;

/**
 * Jobs in the order a table keeps them: a name that is an array index (digits with no leading zero, below 4294967295) first, by its
 * number, then the rest as written. This is JavaScript's own order for an object's keys, and the order `ci.jobs` reads its table back in.
 */
export const tableOrder = (jobs: ReadonlyArray<RawJob>): ReadonlyArray<RawJob> =>
  Object.values(Object.fromEntries(jobs.map((each) => [each.name, each])));

/** Jobs as the table a file holds: each name to whether it counts. */
export const toTable = (
  jobs: ReadonlyArray<RawJob>,
): Record<string, { readonly counts: boolean }> =>
  Object.fromEntries(jobs.map((each) => [each.name, { counts: each.counts }]));

/** The settings a texture makes: 1 to 5 classes, 1 to 4 slots and 1 to 5 jobs, at least one of which counts, in the order a table keeps them. */
export const settingsFrom = (texture: SettingsTexture): RawSettings => {
  const jobs = Arr.makeBy(texture.jobCount, (index) => ({
    name: jobName(index, texture.offset, Arr.getUnsafe(texture.jobTails, index)),
    counts: index === texture.forced % texture.jobCount || Arr.getUnsafe(texture.counts, index),
  }));

  // A class named like a key every object inherits, in half the settings: code that keeps classes in a plain object finds it there already.
  const classes = Arr.makeBy(texture.classCount, (index) =>
    className(index, Arr.getUnsafe(texture.classTails, index)),
  );

  return {
    classes: texture.inherited ? [...classes.slice(0, -1), "constructor"] : classes,
    slots: texture.slots,
    jobs: tableOrder(jobs),
    conflicts: texture.conflicts,
  };
};

const BAD_JOBS: ReadonlyArray<readonly [string, string]> = [
  ["a hyphen first", "-check"],
  ["a dot first", ".check"],
  ["an underscore first", "_check"],
  ["a space", "check it"],
  ["a letter past ASCII", "çheck"],
  ["empty", ""],
  ["101 characters", `a${"b".repeat(100)}`],
];

/** A case the settings must take or refuse: the words a failure names it by. */
interface Case<A> {
  readonly label: string;
  readonly value: A;
}

/** The label of the accepted case whose jobs are named constructor, 7, 07 and 4294967295, written last in that order. */
export const NUMBERED = "jobs named constructor, 7, 07 and 4294967295, written last";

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
    {
      label: "the fewest",
      value: { classes: ["a"], slots: 1, jobs: [{ name: "0", counts: true }], conflicts: 1 },
    },
    {
      label: "the most, with the longest names",
      value: { classes: five, slots: 4, jobs: fiveJobs, conflicts: 2_000_000_000 },
    },
    {
      label: "every job counts",
      value: { ...drawn, jobs: drawn.jobs.map((job) => ({ ...job, counts: true })) },
    },
    {
      label: "one job counts and the rest do not",
      value: {
        ...drawn,
        jobs: drawn.jobs.map((job, index) => ({
          ...job,
          counts: index === texture.forced % drawn.jobs.length,
        })),
      },
    },
    { label: "five slots, the default's count", value: { ...drawn, slots: 5 } },
    {
      // A key every object inherits, and whole numbers written last: the table keeps 7, an array index, first, and 07 and 4294967295,
      // which are no array index, where they were written.
      label: NUMBERED,
      value: {
        ...drawn,
        jobs: [
          ...drawn.jobs.filter(
            (each) => !["constructor", "7", "07", "4294967295"].includes(each.name),
          ),
          { name: "constructor", counts: true },
          { name: "7", counts: false },
          { name: "07", counts: false },
          { name: "4294967295", counts: false },
        ],
      },
    },
  ];
};

/** A value for `ci.jobs` as a file's JSON form holds it, and the words a failure names it by. */
interface JobsCase {
  readonly label: string;
  readonly value: unknown;
}

/** Tables `ci.jobs` takes, as a file holds them: each of the plan's (a), as a table. */
export const acceptedJobs = (texture: SettingsTexture): ReadonlyArray<JobsCase> =>
  acceptedSettings(texture).map((each) => ({ label: each.label, value: toTable(each.value.jobs) }));

/**
 * Values for `ci.jobs` that a file can hold and the setting refuses, the plan's (b): an empty table, a table with none that counts, a job
 * with a bad name, a job with a key past `counts`, a `counts` that is not true or false, and today's list of `{ name, counts }`.
 */
export const refusedJobs = (texture: SettingsTexture): ReadonlyArray<JobsCase> => {
  const base = settingsFrom(texture);
  const [first, ...rest] = base.jobs.map((each) => [each.name, { counts: each.counts }] as const);
  const others = Object.fromEntries(rest);
  const name = first?.[0] ?? "lint";

  return [
    { label: "no job", value: {} },
    {
      label: "no job that counts",
      value: toTable(base.jobs.map((each) => ({ ...each, counts: false }))),
    },
    ...BAD_JOBS.map(([label, bad]) => ({
      label: `a job with ${label}`,
      value: { [bad]: { counts: true }, ...others },
    })),
    {
      label: "a job with a key past counts",
      value: { [name]: { counts: true, extra: 1 }, ...others },
    },
    { label: "a job with no counts", value: { [name]: {}, ...others } },
    ...["yes", 1].map((bad) => ({
      label: `a job whose counts is ${JSON.stringify(bad)}`,
      value: { [name]: { counts: bad }, ...others },
    })),
    {
      label: "today's list of jobs",
      value: base.jobs.map((each) => ({ name: each.name, counts: each.counts })),
    },
  ];
};

/** Lists of jobs that hold one name twice, the plan's (c) as a file writes them and (g) as a value built by hand. */
export const twinJobs = (
  texture: SettingsTexture,
): ReadonlyArray<{ readonly label: string; readonly jobs: ReadonlyArray<RawJob> }> => {
  const base = settingsFrom(texture);
  const first = Arr.getUnsafe(base.jobs, 0);

  return [
    { label: "a job twice, next to itself", jobs: [first, first, ...base.jobs.slice(1)] },
    { label: "a job twice, far apart", jobs: [...base.jobs, first] },
    {
      label: "a job twice, counting once and not the other time",
      jobs: [{ ...first, counts: true }, ...base.jobs.slice(1), { ...first, counts: false }],
    },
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

/** Settings the schema refuses, each with the key it must name: the plan's (b), and a name that breaks its own pattern. */
export const refusedSettings = (texture: SettingsTexture): ReadonlyArray<Refusal> => {
  const base = settingsFrom(texture);
  const first = Arr.getUnsafe(base.classes, 0);
  // Each file holds valid jobs unless the jobs are what is refused, so the one fault is the one the file is made to have.
  const valid = { jobs: base.jobs };

  return [
    {
      label: "a class twice, next to itself",
      key: "ci.classes",
      settings: { ...valid, classes: [first, first, ...base.classes.slice(1)] },
    },
    {
      label: "a class twice, far apart",
      key: "ci.classes",
      settings: { ...valid, classes: [...base.classes, first] },
    },
    { label: "no class", key: "ci.classes", settings: { ...valid, classes: [] } },
    ...BAD_CLASSES.map(([label, bad]): Refusal => ({
      label: `a class with ${label}`,
      key: "ci.classes",
      settings: { ...valid, classes: [bad, ...base.classes.slice(1)] },
    })),
    ...refusedJobs(texture).map((each): Refusal => ({
      label: each.label,
      key: "ci.jobs",
      settings: { jobs: { value: each.value } },
    })),
    ...([0, -1, 1.5] as const).flatMap((bad): ReadonlyArray<Refusal> => [
      { label: `${bad} slots`, key: "ci.slots", settings: { ...valid, slots: bad } },
      { label: `${bad} conflicts`, key: "ci.conflicts", settings: { ...valid, conflicts: bad } },
    ]),
  ];
};

// ---- a settings file, and the values a group starts from it

const quote = (value: string): string => JSON.stringify(value);

/**
 * The settings a file holds, as the plain data a person writes: any key may be left out, and a value may be one the settings refuse. Jobs
 * are a list written as the `[ci.jobs]` table one line each, twins kept, or any JSON value written as it is.
 */
interface FileSettings {
  readonly classes?: ReadonlyArray<string>;
  readonly slots?: number;
  readonly jobs?: ReadonlyArray<RawJob> | { readonly value: unknown };
  readonly conflicts?: number;
}

const isTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON value as TOML writes it inline. */
const inline = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(inline).join(", ")}]`
    : isTable(value)
      ? `{ ${Object.entries(value)
          .map(([key, each]) => `${quote(key)} = ${inline(each)}`)
          .join(", ")} }`
      : typeof value === "string"
        ? quote(value)
        : String(value);

/** The entries of `ci.jobs` as the `[ci.jobs]` table writes them, or nothing when the value is no table. A list of jobs keeps its twins. */
const entriesOf = (
  jobs: NonNullable<FileSettings["jobs"]>,
): ReadonlyArray<readonly [string, unknown]> | undefined =>
  "value" in jobs
    ? isTable(jobs.value)
      ? Object.entries(jobs.value)
      : undefined
    : jobs.map((each) => [each.name, { counts: each.counts }] as const);

/**
 * The text of a repo configuration file that holds these settings under `[ci]`, with `ci.jobs` as the `[ci.jobs]` table after the rest. A
 * key left out is left out of the file.
 */
export const toToml = (settings: FileSettings): string => {
  const jobs = settings.jobs;
  const entries = jobs === undefined ? undefined : entriesOf(jobs);

  return [
    "[ci]",
    ...(settings.classes === undefined
      ? []
      : [`classes = [${settings.classes.map(quote).join(", ")}]`]),
    ...(settings.slots === undefined ? [] : [`slots = ${settings.slots}`]),
    ...(jobs !== undefined && "value" in jobs && entries === undefined
      ? [`jobs = ${inline(jobs.value)}`]
      : []),
    ...(settings.conflicts === undefined ? [] : [`conflicts = ${settings.conflicts}`]),
    ...(entries === undefined
      ? []
      : ["[ci.jobs]", ...entries.map(([name, each]) => `${quote(name)} = ${inline(each)}`)]),
    "",
  ].join("\n");
};

const group = SettingGroup.make("demo", ...Settings.all);

/** A group started on a file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({
                exists: (path) => Effect.succeed(path === "/work/.demo/demo.toml"),
                readFileString: (path) =>
                  path === "/work/.demo/demo.toml"
                    ? Effect.succeed(toml)
                    : Effect.die(`no file at ${path}`),
              }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      ),
    ),
    Effect.exit,
  );

const REPO = "/work/.demo/demo.toml";
const USER = "/people/one/.demo/demo.toml";
const withCommands = SettingGroup.make("demo", ...Settings.all, commands);

/** The group with the local host's commands, started on the project's file, a person's own file and variables, all held in memory. */
export const startedWith = (given: {
  readonly repo: string;
  readonly user?: string;
  readonly env?: Readonly<Record<string, string>>;
}) => {
  const files = new Map([
    [REPO, given.repo],
    ...(given.user === undefined ? [] : [[USER, given.user] as const]),
  ]);

  return withCommands.pipe(
    Effect.provide(
      SettingGroup.layer(withCommands, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({
                exists: (path) => Effect.succeed(files.has(path)),
                readFileString: (path) =>
                  Effect.suspend(() => {
                    const text = files.get(path);
                    return text === undefined
                      ? Effect.die(`no file at ${path}`)
                      : Effect.succeed(text);
                  }),
              }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: { ...(given.user === undefined ? {} : { HOME: "/people/one" }), ...given.env },
            }),
          ),
        ),
      ),
    ),
    Effect.exit,
  );
};

/** `[ci.local.commands]` as a file writes it, one line for each job. */
export const commandsToml = (table: Readonly<Record<string, ReadonlyArray<string>>>): string =>
  [
    "[ci.local.commands]",
    ...Object.entries(table).map(([name, each]) => `${quote(name)} = ${inline(each)}`),
    "",
  ].join("\n");

/** The values the settings give for settings the schema takes: a start that fails here is a bug of the generator, so it is a defect. */
export const startedValues = (raw: RawSettings): Effect.Effect<Settings.Values> =>
  Effect.flatMap(started(toToml(raw)), (exit) =>
    Exit.isSuccess(exit)
      ? Effect.succeed(exit.value)
      : Effect.die(`settings the generator made were refused: ${String(exit.cause)}`),
  );
