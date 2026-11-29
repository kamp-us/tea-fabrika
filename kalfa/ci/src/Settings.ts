/**
 * The settings `@kalfa/ci` reads: the priority classes in rank order, how many builds run at once, the jobs and which of them count, and how many conflicts
 * in a row one call takes.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and line. Each rule
 * that joins two values lives inside one setting's schema, so no check spans two settings.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Schema } from "effect";
import { PriorityClass } from "./Build.ts";
import { Job } from "./Fact.ts";

/**
 * Schema for the priority classes: at least one, each once, the highest first.
 *
 * @category models
 */
export const Classes = Schema.NonEmptyArray(PriorityClass).check(Schema.isUnique({ expected: "each class once" }));

/**
 * Schema for how many builds run at once: a whole number from 1.
 *
 * @category models
 */
export const SlotCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand("@kalfa/ci/SlotCount"));

export type SlotCount = typeof SlotCount.Type;

/**
 * Schema for the jobs a build runs: at least one, each name once, and at least one that counts.
 *
 * @category models
 */
export const Jobs = Schema.NonEmptyArray(Job).check(
  Schema.makeFilter(
    (jobs: ReadonlyArray<Job>) => new Set(jobs.map((job) => job.name)).size === jobs.length || "each job name once",
  ),
  Schema.makeFilter((jobs: ReadonlyArray<Job>) => jobs.some((job) => job.counts) || "at least one job that counts"),
);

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
  Setting.withDefault([PriorityClass.make("fix"), PriorityClass.make("main"), PriorityClass.make("normal")]),
  Setting.withDescription(
    "The priority classes, highest first: a waiting build of a higher class is admitted before one of a lower class.",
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
  Setting.withDescription(
    "The jobs a build runs, each as { name, counts }: a build passes when every job that counts passed. At least one job counts.",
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
export type Values = Pick<SettingGroup.Values<typeof all>, "classes" | "slots" | "jobs" | "conflicts">;
