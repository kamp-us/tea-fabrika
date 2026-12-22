/**
 * The settings `@kalfa/ci` reads: the priority classes in rank order, how many builds run at once, the jobs and which of them count, and how many conflicts
 * in a row one call takes.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and line. Each rule
 * that joins two values lives inside one setting's schema, so no check spans two settings. Each rule has an exact JSON Schema form, so the editor
 * takes exactly what the start takes.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import * as JsonSchema from "@kalfa/config/JsonSchema";
import { Array as Arr, Effect, Schema, SchemaIssue, SchemaTransformation } from "effect";

import { JobName, PriorityClass } from "./Build.ts";
import { Job } from "./Fact.ts";

/**
 * Schema for the priority classes: at least one, each once, the highest first.
 *
 * @category models
 */
export const Classes = Schema.NonEmptyArray(PriorityClass).check(
  Schema.isUnique({ expected: "each class once" }),
);

/**
 * Schema for how many builds run at once: a whole number from 1.
 *
 * @category models
 */
export const SlotCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("@kalfa/ci/SlotCount"),
);

export type SlotCount = typeof SlotCount.Type;

/** One job as the `ci.jobs` table writes it, under its name: whether it counts. */
const JobEntry = Schema.Struct({ counts: Schema.Boolean });

// "At least one job counts", as JSON Schema can say it: not every job's counts is false. An empty table fails it too.
// The form is the check: the start runs it with ajv, and the editor's JSON Schema holds it.
const atLeastOneCounts = JsonSchema.rule<Readonly<Record<string, typeof JobEntry.Type>>>(
  "object",
  { not: { additionalProperties: { properties: { counts: { const: false } } } } },
  { expected: "at least one job that counts" },
);

// The list the app reads: each name once. A table never breaks it; a list built by hand and encoded can, and is refused rather than losing a job.
const JobList = Schema.NonEmptyArray(Job).check(
  Schema.makeFilter(
    (jobs: ReadonlyArray<Job>) => new Set(jobs.map((job) => job.name)).size === jobs.length,
    {
      expected: "each job name once",
    },
  ),
);

/** The jobs as the `ci.jobs` table writes them: each name once, as a table can only hold it, and at least one that counts. */
const JobTable = Schema.Record(JobName, JobEntry).check(atLeastOneCounts);

/**
 * Schema for the jobs a build runs: in the file, a table from each job's name to whether it counts, with at least one that counts.
 *
 * **Details**
 *
 * A table cannot hold a name twice, so "each name once" is the file's shape, and the editor's JSON Schema takes exactly what the start takes.
 * The app reads the table as a list of jobs, in the order JavaScript keeps an object's keys: a name that is an array index (digits with no
 * leading zero, below 4294967295, such as `7`) first, by its number, then the rest as written (`07` among them).
 *
 * @category models
 */
export const Jobs = JobTable.pipe(
  Schema.decodeTo(
    JobList,
    SchemaTransformation.transformEffect<typeof JobList.Encoded, typeof JobTable.Type>({
      decode: (table, options) =>
        Arr.match(Object.entries(table), {
          // Never taken: the table's own check refuses an empty table before it is read as a list.
          onEmpty: () =>
            Effect.fail(
              new SchemaIssue.InvalidValue({ expected: "at least one job" }, table, options),
            ),
          onNonEmpty: (entries) =>
            Effect.succeed(Arr.map(entries, ([name, { counts }]) => ({ name, counts }))),
        }),
      encode: (jobs) =>
        Effect.succeed(Object.fromEntries(jobs.map((job) => [job.name, { counts: job.counts }]))),
    }),
  ),
).annotate({
  title: "a table of jobs, at least one that counts",
  description:
    'Write each job as its name = { counts = true } or { counts = false }, under [ci.jobs]. Quote a name with a dot: "lint.fast" = { counts = true }.',
});

/**
 * Schema for the most conflicts in a row one call takes before it gives up: a whole number from 1.
 *
 * @category models
 */
export const ConflictLimit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("@kalfa/ci/ConflictLimit"),
);

export type ConflictLimit = typeof ConflictLimit.Type;

/**
 * `ci.classes`, the priority classes, highest first.
 *
 * @category settings
 */
export const classes = Setting.make("ci.classes", Classes).pipe(
  Setting.withDefault([
    PriorityClass.make("fix"),
    PriorityClass.make("main"),
    PriorityClass.make("normal"),
  ]),
  Setting.withDescription(
    "The priority classes, highest first: a waiting build of a higher class is seated before one of a lower class.",
  ),
);

/**
 * `ci.slots`, how many builds run at once.
 *
 * @category settings
 */
export const slots = Setting.make("ci.slots", SlotCount).pipe(
  Setting.withDefault(SlotCount.make(5)),
  Setting.withDescription("How many builds run at once. A build that ended frees its slot."),
);

/**
 * `ci.jobs`, the jobs a build runs when its asker names none, and which of them count toward its verdict. It has no default.
 *
 * @category settings
 */
export const jobs = Setting.make("ci.jobs", Jobs).pipe(
  // The jobs that count are what a merge requires, so a personal file or a variable never changes them.
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "The jobs a build runs, as a table from each job's name to { counts }: a build passes when every job that counts passed. At least one job counts.",
  ),
);

/**
 * `ci.conflicts`, the most conflicts in a row one call takes while another writer moves CI's stream.
 *
 * @category settings
 */
export const conflicts = Setting.make("ci.conflicts", ConflictLimit).pipe(
  Setting.withDefault(ConflictLimit.make(10)),
  Setting.withDescription(
    "The most conflicts in a row one call takes while another writer moves CI's stream, before it fails as unavailable.",
  ),
);

/**
 * Every setting of the package, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [classes, slots, jobs, conflicts] as const;

/**
 * The values an app's group gives for these settings, which `Slots.empty` takes.
 *
 * @category models
 */
export type Values = Pick<
  SettingGroup.Values<typeof all>,
  "classes" | "slots" | "jobs" | "conflicts"
>;
